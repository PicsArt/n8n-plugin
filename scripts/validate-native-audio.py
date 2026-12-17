"""Native packaged-node execution with synthetic loopback fixtures; no live API calls."""
import argparse, hashlib, json, pathlib, subprocess, tempfile, uuid

parser=argparse.ArgumentParser()
parser.add_argument('--media',choices=['audio','video'],default='audio',help='Packaged node family to execute')
parser.add_argument('--poll-checks',type=int,default=300,help='Video polling limit; audio retains its production limit of300')
parser.add_argument('--case',choices=['completed','mismatched','failed','missing-media','service-unavailable','pending-expiry','submission-unavailable','transport-recovery','invalid-integer','oauth-refresh'],default='completed')
parser.add_argument('--stop-on-error',action='store_true',help='Assert native execution fails while preserving the accepted task')
parser.add_argument('--archive',type=pathlib.Path,required=True,help='Candidate npm tarball to test')
parser.add_argument('--image',default='picsart-n8n-oauth-security-review:latest',help='Existing local image with n8n on PATH; no image installation performed')
parser.add_argument('--output',type=pathlib.Path,required=True,help='Evidence JSON output path')
args=parser.parse_args()
case=args.case
is_video=args.media=='video'
if case=='invalid-integer' and is_video: parser.error('Integer fixture currently covers the audio node only')
if not 2 <= args.poll_checks <= 300: parser.error('--poll-checks must be2..300')
if not is_video and args.poll_checks!=300: parser.error('Audio fixture retains its fixed300-check limit')
if args.stop_on_error and case=='completed': parser.error('--stop-on-error requires a failure case')

archive=args.archive.resolve(strict=True)
image=args.image
name='picsart-completion-'+uuid.uuid4().hex[:8]
fixture={'status':'success','response':{'id':'synthetic-audio-task','status':'COMPLETED','result':{'url':'https://fixture.invalid/audio.mp3','items':[{'url':'https://fixture.invalid/audio.mp3','metadata':{'fixture':True}}],'model':'elevenlabs-music-v2'},'usage':{'credits':0},'futureField':{'preserve':True}}}
if is_video:
    fixture['response']['id']='synthetic-video-task'
    fixture['response']['result']={'url':'https://fixture.invalid/video.mp4','items':[{'url':'https://fixture.invalid/video.mp4','metadata':{'fixture':True,'draftTask':{'id':'synthetic-drive-file'}}}],'model':'seedance-2.5'}
live={'url':fixture['response']['result']['url'],'urls':[fixture['response']['result']['url']]}
task=fixture['response']['id']
if case=='mismatched': fixture['response']['id']='different-task'
if case=='failed': fixture['response']['status']='FAILED'
if case=='missing-media': fixture['response']['result']={}
if case=='pending-expiry': fixture['response']={'id':task,'status':'IN_PROGRESS'}

def run(*args):
    p = subprocess.run(['docker', *args], capture_output=True, text=True, timeout=90)
    if p.returncode: raise RuntimeError(p.stdout + '\n' + p.stderr)
    return p.stdout

# Transport interception is test-only. The packaged node, OAuth helper, workflow
# engine, polling delay and output processing remain unmodified. Network is none.
preload = r'''
const http=require('http'),https=require('https'),fs=require('fs');
const fixture=JSON.parse(fs.readFileSync('/tmp/fixture.json'));
const task=fs.readFileSync('/tmp/task.txt','utf8');
const testCase=fs.readFileSync('/tmp/case.txt','utf8');
let gets=0;
fs.writeFileSync('/tmp/requests.jsonl','');
const server=http.createServer((req,res)=>{
 let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{
  const path='/workflows/v1/models/';
  const log={method:req.method,path:req.url,time:Date.now(),oauth:['Bearer synthetic-invalid-not-a-secret','Bearer synthetic-refreshed-token'].includes(req.headers.authorization),refreshed:req.headers.authorization==='Bearer synthetic-refreshed-token',platform:req.headers.platform,touchpoint:req.headers['x-touchpoint']};
  let output;
  if(req.method==='POST'&&req.url==='/api/oauth2/token'&&testCase==='oauth-refresh'){
   const form=new URLSearchParams(body);log.refreshGrant=form.get('grant_type')==='refresh_token';log.correctRefreshToken=form.get('refresh_token')==='synthetic-refresh-token';
   output={access_token:'synthetic-refreshed-token',refresh_token:'synthetic-rotated-refresh-token',token_type:'Bearer',expires_in:3600};
  }else if(req.method==='POST'&&req.url===path+'submit'){
   log.body=JSON.parse(body);output={status:'success',response:{id:task,status:'ACCEPTED'}};
   if(testCase==='submission-unavailable'){res.statusCode=503;output={error:'Synthetic ambiguous submission'};}
  }else if(req.method==='GET'&&req.url===path+task+'/result'){
   gets++;output=gets===1?{status:'success',response:{id:task,status:'IN_PROGRESS'}}:fixture;
   if(gets===2&&testCase==='oauth-refresh'){res.statusCode=401;output={error:'invalid_token',message:'Synthetic expired access token'};}
   if(gets>=3&&testCase==='oauth-refresh'&&!log.refreshed){res.statusCode=401;output={error:'invalid_token'};}
   if(gets===2&&testCase==='service-unavailable'){res.statusCode=503;output={error:'Synthetic result service unavailable'};}
  }else{res.statusCode=500;output={error:'Unexpected fixture request'};}
  fs.appendFileSync('/tmp/requests.jsonl',JSON.stringify(log)+'\n');
  if(req.method==='GET'&&gets===2&&testCase==='transport-recovery'){req.socket.destroy();return;}
  res.setHeader('content-type','application/json');res.end(JSON.stringify(output));
 });
});
server.listen(18443,'127.0.0.1');server.unref();
https.request=function(options,callback){
 if(typeof options!=='object'||!['api.picsart.com','auth.picsart.com'].includes(options.hostname||options.host))throw new Error('Fixture transport refuses unexpected destination');
 const local={...options,protocol:'http:',hostname:'127.0.0.1',host:'127.0.0.1',port:18443,agent:false};delete local.href;
 return http.request(local,callback);
};
'''
nodes=[dict(id='start',name='Start',type='n8n-nodes-base.manualTrigger',typeVersion=1,position=[0,0],parameters={}),dict(id='audio',name='Music',type='@picsart/n8n-nodes-picsart-creative-apis.picsartAudio',typeVersion=1,position=[300,0],parameters={'operation':'generate_music','model':'elevenlabs-music-v2','prompt':'Isolated completion fixture','advanced':{'duration':10,'isInstrumental':True}},credentials={'picsartOAuth2Api':{'id':'SyntheticOnly','name':'Synthetic only'}})]
workflow=dict(id='AudioCompletionDec10',name='Isolated recorded audio completion',active=False,nodes=nodes,connections={'Start':{'main':[[{'node':'Music','type':'main','index':0}]]}},settings={'executionOrder':'v1'})
if is_video:
    nodes[1].update(type='@picsart/n8n-nodes-picsart-creative-apis.picsartGeneration',typeVersion=2,parameters={'resource':'video','operation':'modelVideo','authentication':'oAuth2','videoModel':'seedance-2.5','videoModelPolls':args.poll_checks,'videoParameters_seedance_2_5':{'prompt':'Isolated completion fixture','duration':4,'draft':True,'resolution':'480p','generateAudio':False}})
if case=='invalid-integer':
    nodes[1]['parameters']={'operation':'text_to_speech','model':'qwen-audio-3.1-tts-next','prompt':'Isolated input validation','advanced':{'seed':0.5}}
if case!='completed' and not args.stop_on_error: nodes[1]['continueOnFail']=True
with tempfile.TemporaryDirectory(prefix='picsart-audio-completion-') as temp:
    t=pathlib.Path(temp)
    (t/'workflow.json').write_text(json.dumps(workflow))
    (t/'fixture.json').write_text(json.dumps(fixture))
    (t/'task.txt').write_text(task)
    (t/'case.txt').write_text(case)
    (t/'preload.cjs').write_text(preload)
    (t/'credentials.json').write_text(json.dumps([{'id':'SyntheticOnly','name':'Synthetic only','type':'picsartOAuth2Api','data':{'accessTokenUrl':'https://auth.picsart.com/api/oauth2/token','clientId':'synthetic-client','grantType':'pkce','authentication':'header','oauthTokenData':{'access_token':'synthetic-invalid-not-a-secret','refresh_token':'synthetic-refresh-token','token_type':'Bearer'}}}]))
    try:
        run('run','--pull','never','-d','--name',name,'--network','none','--tmpfs','/home/node/.n8n:uid=1000,gid=1000,mode=0700','--mount',f'type=bind,src={archive},dst=/tmp/candidate.tgz,readonly','-e','NODE_PATH=/usr/local/lib/node_modules/n8n/node_modules','-e','N8N_DIAGNOSTICS_ENABLED=false','-e','N8N_VERSION_NOTIFICATIONS_ENABLED=false','--entrypoint','/bin/sh',image,'-c','sleep 900' if case=='pending-expiry' else 'sleep 300')
        package='/home/node/.n8n/nodes/node_modules/@picsart/n8n-nodes-picsart-creative-apis'
        run('exec',name,'mkdir','-p',package)
        run('exec',name,'tar','-xzf','/tmp/candidate.tgz','-C',package,'--strip-components=1')
        for f in t.iterdir(): run('cp',str(f),name+':/tmp/'+f.name)
        run('exec',name,'n8n','import:credentials','--input=/tmp/credentials.json')
        run('exec',name,'n8n','import:workflow','--input=/tmp/workflow.json')
        execution=subprocess.run(['docker','exec','-e','NODE_OPTIONS=--require=/tmp/preload.cjs',name,'n8n','execute','--id=AudioCompletionDec10','--rawOutput'],capture_output=True,text=True,timeout=720 if case=='pending-expiry' else 90)
        raw=execution.stdout
        result=json.JSONDecoder().raw_decode(raw[raw.index('{\n  "data"'):])[0]
        if case=='invalid-integer':
            if args.stop_on_error:
                assert execution.returncode != 0 and result['status']=='error'
                error=result['data']['resultData']['error']
                assert 'Invalid range for seed' in error['message'],error
                assert 'Submission status is unknown' not in error.get('description','')
                assert error['context']['itemIndex']==0
                o={'error':error['message']};item={}
            else:
                assert execution.returncode==0 and result['finished']
                item=result['data']['resultData']['runData']['Music'][0]['data']['main'][0][0]
                o=item['json']
                assert 'Invalid range for seed' in o['error'],o
                assert 'task_id' not in o and 'submission_status' not in o and 'recovery' not in o
                assert item['pairedItem']=={'item':0}
        elif case=='submission-unavailable':
            if args.stop_on_error:
                assert execution.returncode != 0 and result['status']=='error'
                error=result['data']['resultData']['error']
                assert 'Submission status is unknown' in error['description']
                assert 'may have accepted' in error['description']
                assert 'consider setting' not in error['message']
                assert error['context']['itemIndex']==0
                o={'error':error['message'],'description':error['description']}
                item={}
            else:
                assert execution.returncode==0 and result['finished']
                item=result['data']['resultData']['runData']['Music'][0]['data']['main'][0][0]
                o=item['json']
                assert o['submission_status']=='unknown' and 'task_id' not in o
                assert 'may have accepted' in o['recovery']
                assert 'consider setting' not in o['error']
                assert item['pairedItem']=={'item':0}
            assert 'Service unavailable' in o['error']
        elif args.stop_on_error:
            assert execution.returncode != 0 and result['status']=='error'
            error=result['data']['resultData']['error']
            assert task in error['description']
            assert 'do not automatically resubmit' in error['description'].lower()
            assert 'retry automatically' not in error['message']
            assert error['context']['itemIndex']==0
            assert 'data' not in result['data']['resultData']['runData']['Music'][0]
            o={'task_id':task,'completed':False,'error':error['message'],'description':error['description'],'context':error['context']}
            item={}
        else:
            if execution.returncode: raise RuntimeError(raw+'\n'+execution.stderr)
            assert result['finished'] and result['status']=='success'
            item=result['data']['resultData']['runData']['Music'][0]['data']['main'][0][0]
            o=item['json']
            assert o['task_id']==task
            if case in ['completed','transport-recovery','oauth-refresh']:
                assert o['completed'] is True,o
                assert o['api_response']==fixture and o['result']==fixture['response']['result']
                assert o['url']==live['url'] and o['urls']==live['urls']
            else:
                assert o['completed'] is False and 'url' not in o and 'urls' not in o
                expected={'mismatched':'mismatched task ID','failed':'failed or returned an unknown status','missing-media':'contains no media','service-unavailable':'Service unavailable','pending-expiry':'exceeded the polling limit'}[case]
                assert expected in o['error'],o
                if case=='service-unavailable':
                    assert 'retry automatically' not in o['error'],o
                    assert 'retrieve the saved task' in o['error'],o
                assert 'do not automatically resubmit' in o['recovery'].lower()
            assert item['pairedItem']=={'item':0}
        requests=[json.loads(line) for line in run('exec',name,'cat','/tmp/requests.jsonl').splitlines()]
        expected_gets=(args.poll_checks if is_video else 300) if case=='pending-expiry' else 2
        if case in ['submission-unavailable','invalid-integer']: expected_gets=0
        if case in ['transport-recovery','oauth-refresh']: expected_gets=3
        refresh_requests=[r for r in requests if r['path']=='/api/oauth2/token']
        if case=='oauth-refresh':
            assert len(refresh_requests)==1 and refresh_requests[0]['refreshGrant'] and refresh_requests[0]['correctRefreshToken'],requests
            assert requests[-1]['refreshed'] is True,requests
            # Only this disposable fixture's synthetic credential is exported.
            run('exec',name,'n8n','export:credentials','--id=SyntheticOnly','--decrypted','--output=/tmp/synthetic-refreshed.json')
            refreshed=json.loads(run('exec',name,'cat','/tmp/synthetic-refreshed.json'))[0]['data']['oauthTokenData']
            assert refreshed['access_token']=='synthetic-refreshed-token'
            assert refreshed['refresh_token']=='synthetic-rotated-refresh-token'
            assert float(refreshed['n8n_expires_at'])>requests[-1]['time']
        else: assert not refresh_requests,requests
        all_requests=requests
        requests=[r for r in requests if r['path']!='/api/oauth2/token']
        assert [r['method'] for r in requests]==([] if case=='invalid-integer' else ['POST']+['GET']*expected_gets),requests
        if case=='pending-expiry':
            assert requests[-1]['time']-requests[1]['time']>=(expected_gets-1)*2000
            assert all(b['time']-a['time']>=1900 for a,b in zip(requests[1:-1],requests[2:]))
        assert all(r['oauth'] and r['platform']=='api' and r['touchpoint']=='sdk' for r in requests)
        if expected_gets: assert requests[2]['time']-requests[1]['time']>=1900
        if case=='transport-recovery': assert requests[3]['time']-requests[2]['time']>=1900
        if is_video:
            command=requests[0]['body']['params']
            assert command['model']=='seedance-2.5'
            assert command['params']==nodes[1]['parameters']['videoParameters_seedance_2_5']
            drive=command['options']['drive']
            assert drive['name']=='Picsart video draft.mp4' and drive['attributes']['model']=='seedance-2.5'
            assert json.loads(drive['attributes']['aiSDKPayload'])==command['params']
        elif case!='invalid-integer':
            assert requests[0]['body']=={'params':{'model':'elevenlabs-music-v2','params':{'duration':10,'isInstrumental':True,'prompt':'Isolated completion fixture'}}}
        evidence={'package_sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'image_id':run('image','inspect',image,'--format','{{.Id}}').strip(),'n8n_version':run('exec',name,'n8n','--version').strip(),'network':'none','active':False,'credentials':'synthetic only','requests':all_requests,'output':o,'pairedItem':item.get('pairedItem'),'stop_on_error':args.stop_on_error,'execution_exit_code':execution.returncode,'credits_spent':0,'scope':'Native packaged-node import/execution with intercepted loopback HTTP and synthetic fixture; not live OAuth or provider execution'}
        if case=='oauth-refresh': evidence['rotated_tokens_persisted']=True
        evidence['case']=case
        evidence['media']=args.media
        evidence['poll_checks']=args.poll_checks if is_video else 300
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(json.dumps(evidence,indent=2)+'\n')
        print(json.dumps({'passed':True,'case':case,'requests':len(all_requests),'poll_delay_ms':requests[2]['time']-requests[1]['time'] if expected_gets else None,'task_id':o.get('task_id'),'completed':o.get('completed'),'credits_spent':0}))
    finally:
        subprocess.run(['docker','rm','-f',name],capture_output=True,timeout=30)
