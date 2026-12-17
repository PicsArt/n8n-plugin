"""Verify audio model setting isolation in the packaged native n8n engine."""
import argparse, hashlib, json, pathlib, subprocess, tempfile, uuid

p = argparse.ArgumentParser()
p.add_argument('--archive', type=pathlib.Path, required=True)
p.add_argument('--output', type=pathlib.Path, required=True)
a = p.parse_args()
archive = a.archive.resolve(strict=True)
name = 'picsart-model-isolation-' + uuid.uuid4().hex[:8]
image = 'picsart-n8n-oauth-security-review:latest'

def run(*args):
    r = subprocess.run(['docker', *args], text=True, capture_output=True, timeout=90)
    if r.returncode:
        raise RuntimeError(r.stdout + '\n' + r.stderr)
    return r.stdout

preload = r'''
const http=require('http'),https=require('https'),fs=require('fs');
fs.writeFileSync('/tmp/requests.jsonl','');
const server=http.createServer((req,res)=>{
 let body='';req.on('data',b=>body+=b);req.on('end',()=>{
  const record={method:req.method,path:req.url,oauth:req.headers.authorization==='Bearer synthetic-only',body:body?JSON.parse(body):null};
  fs.appendFileSync('/tmp/requests.jsonl',JSON.stringify(record)+'\n');
  res.setHeader('content-type','application/json');
  if(req.method==='POST')res.end(JSON.stringify({status:'success',response:{id:'fixture-saved-job'}}));
  else if(req.method==='GET')res.end(JSON.stringify({status:'success',response:{id:'fixture-saved-job',status:'FAILED',error:'Fixture provider failure'}}));
  else {res.statusCode=500;res.end('unexpected request');}
 });
});server.listen(18443,'127.0.0.1');server.unref();
https.request=function(options,callback){
 if(typeof options!=='object'||!['api.picsart.io','genai-api.picsart.io','api.picsart.com'].includes(options.hostname||options.host))throw Error('Unexpected fixture destination');
 const local={...options,protocol:'http:',hostname:'127.0.0.1',host:'127.0.0.1',port:18443,agent:false};delete local.href;
 return http.request(local,callback);
};
'''
def advanced(model): return 'advanced_'+'_'.join(format(ord(c),'x') for c in model)
eleven='eleven-v3'; qwen='qwen-audio-3.1-tts-flash'
saved={advanced(eleven):{'voiceId':'JBFqnCBsd6RMkjVDRZzb','stability':0.7},advanced(qwen):{'voiceId':'Emily_v3.1','volume':50,'pitch':1}}
cases=[('to_qwen','picsartAudio',2,{'operation':'text_to_speech','model':qwen,'prompt':'Fixture only',**saved}),
 ('back_to_eleven','picsartAudio',2,{'operation':'text_to_speech','model':eleven,'prompt':'Fixture only',**saved}),
 ('fresh_qwen','picsartAudio',2,{'operation':'text_to_speech','model':qwen,'prompt':'Fixture only',advanced(eleven):saved[advanced(eleven)]})]
expected={'to_qwen':{'prompt':'Fixture only',**saved[advanced(qwen)]},'back_to_eleven':{'prompt':'Fixture only',**saved[advanced(eleven)]},'fresh_qwen':{'prompt':'Fixture only'}}

results = []
with tempfile.TemporaryDirectory(prefix='picsart-error-routing-') as tmp:
    t = pathlib.Path(tmp)
    (t/'preload.cjs').write_text(preload)
    (t/'credentials.json').write_text(json.dumps([{'id': 'SyntheticOnly', 'name': 'Synthetic only', 'type': 'picsartOAuth2Api', 'data': {'oauthTokenData': {'access_token': 'synthetic-only', 'token_type': 'Bearer'}}}]))
    workflows = []
    for key, node_type, version, parameters in cases:
        workflows.append({'id':'Routing'+key,'name':'Isolated routing '+key,'active':False,'nodes':[
            {'id':'start','name':'Start','type':'n8n-nodes-base.manualTrigger','typeVersion':1,'position':[0,0],'parameters':{}},
            {'id':'subject','name':'Subject','type':'@picsart/n8n-nodes-picsart-creative-apis.'+node_type,'typeVersion':version,'position':[300,0],'parameters':{'authentication':'oAuth2',**parameters},'onError':'continueErrorOutput','credentials':{'picsartOAuth2Api':{'id':'SyntheticOnly','name':'Synthetic only'}}},
            *[{'id':branch,'name':branch,'type':'n8n-nodes-base.noOp','typeVersion':1,'position':[600,y],'parameters':{}} for branch,y in [('Success',0),('Failure',200)]]],
            'connections':{'Start':{'main':[[{'node':'Subject','type':'main','index':0}]]},'Subject':{'main':[[{'node':'Success','type':'main','index':0}],[{'node':'Failure','type':'main','index':0}]]}},'settings':{'executionOrder':'v1'}})
    (t/'workflows.json').write_text(json.dumps(workflows))
    try:
        run('run', '--pull', 'never', '-d', '--name', name, '--network', 'none', '--tmpfs', '/home/node/.n8n:uid=1000,gid=1000,mode=0700', '--mount', f'type=bind,src={archive},dst=/tmp/candidate.tgz,readonly', '-e', 'NODE_PATH=/usr/local/lib/node_modules/n8n/node_modules', '-e', 'N8N_DIAGNOSTICS_ENABLED=false', '-e', 'N8N_VERSION_NOTIFICATIONS_ENABLED=false', '--entrypoint', '/bin/sh', image, '-c', 'sleep 600')
        package = '/home/node/.n8n/nodes/node_modules/@picsart/n8n-nodes-picsart-creative-apis'
        run('exec', name, 'mkdir', '-p', package)
        run('exec', name, 'tar', '-xzf', '/tmp/candidate.tgz', '-C', package, '--strip-components=1')
        for f in t.iterdir(): run('cp', str(f), name+':/tmp/'+f.name)
        run('exec', name, 'n8n', 'import:credentials', '--input=/tmp/credentials.json')
        run('exec', name, 'n8n', 'import:workflow', '--input=/tmp/workflows.json')
        for key, node_type, version, parameters in cases:
            execution = subprocess.run(['docker', 'exec', '-e', 'NODE_OPTIONS=--require=/tmp/preload.cjs', name, 'n8n', 'execute', '--id=Routing'+key, '--rawOutput'], text=True, capture_output=True, timeout=90)
            data = json.JSONDecoder().raw_decode(execution.stdout[execution.stdout.index('{\n  "data"'):])[0]
            requests = [json.loads(line) for line in run('exec', name, 'cat', '/tmp/requests.jsonl').splitlines()]
            runs=data['data']['resultData']['runData']
            assert execution.returncode==0 and data['finished'],data
            assert 'Success' not in runs and 'Failure' in runs,runs
            item=runs['Failure'][0]['data']['main'][0][0]
            output=item['json']
            assert output.get('error'),output
            assert 'fixture-saved-job' in output['error'],output
            assert 'do not' in output['error'].lower(),output
            assert sum(r['method']=='POST' for r in requests)==1,requests
            submitted=next(r['body'] for r in requests if r['method']=='POST')
            assert submitted['params']['model']==parameters['model'],submitted
            assert submitted['params']['params']==expected[key],submitted
            assert all(r['oauth'] for r in requests),requests
            results.append({'case':key,'active':False,'exit_code':execution.returncode,'success_branch_executed':False,'error_branch_executed':True,'output':output,'requests':requests})
            print(key+' passed',flush=True)
        evidence={'archive':archive.name,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'n8n_version':run('exec',name,'n8n','--version').strip(),'network':'none','credentials':'synthetic only','credits_spent':0,'scope':'Native n8n packaged-node execution with intercepted fixture transport; not live backend evidence','results':results}
        a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(evidence,indent=2)+'\n')
    finally:
        subprocess.run(['docker','rm','-f',name],capture_output=True,timeout=30)
