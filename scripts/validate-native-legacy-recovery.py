"""Execute packaged legacy generation nodes against isolated download-failure fixtures."""
import argparse,hashlib,json,pathlib,subprocess,tempfile,uuid
p=argparse.ArgumentParser();p.add_argument('--archive',type=pathlib.Path,required=True);p.add_argument('--output',type=pathlib.Path,required=True);args=p.parse_args()
archive=args.archive.resolve(strict=True);name='picsart-legacy-recovery-'+uuid.uuid4().hex[:8];image='picsart-n8n-oauth-security-review:latest'
def run(*a):
 r=subprocess.run(['docker',*a],text=True,capture_output=True,timeout=90)
 if r.returncode:raise RuntimeError(r.stdout+'\n'+r.stderr)
 return r.stdout
cases=[('speech','audio','Generate Speech from Prompt',{'text2SpeechText':'Hello','text2SpeechModel':'fixture'}),('sound','audio','Generate Music/Sound from Prompt',{'text2SoundPrompt':'Rain','text2SoundModel':'fixture'}),('textvideo','video','Generate Video from Prompt',{'text2VideoPrompt':'A mug','text2VideoModel':'fixture'}),('imagevideo','video','Generate Video from Prompt and Image',{'image2VideoPrompt':'A mug','image2VideoModel':'fixture','image2VideoImageUrl':'https://fixture.invalid/source.png'}),('painting','image','Edit Image with Prompt',{'paintingEditPrompt':'A mug','paintingEditModel':'fixture','paintingEditImageUrl':'https://fixture.invalid/source.png','paintingEditCount':1})]
preload=r'''
const http=require('http'),https=require('https'),fs=require('fs');
fs.writeFileSync('/tmp/requests.jsonl','');
const server=http.createServer((req,res)=>{req.resume();req.on('end',()=>{
 fs.appendFileSync('/tmp/requests.jsonl',JSON.stringify({method:req.method,path:req.url,oauth:req.headers.authorization==='Bearer synthetic-only'})+'\n');
 let body;
 if(req.method==='POST')body={inference_id:'accepted-legacy-task'};
 else if(req.url==='/completed-media'){res.statusCode=503;body={message:'Synthetic completed-media download failure'};}
 else body={status:'completed',data:[{url:'https://fixture.invalid/completed-media'}]};
 res.setHeader('content-type','application/json');res.end(JSON.stringify(body));
});});server.listen(18443,'127.0.0.1');server.unref();
https.request=function(options,callback){if(typeof options!=='object'||!['genai-api.picsart.io','fixture.invalid'].includes(options.hostname||options.host))throw Error('Unexpected fixture destination');const local={...options,protocol:'http:',hostname:'127.0.0.1',host:'127.0.0.1',port:18443,agent:false};delete local.href;return http.request(local,callback);};
'''
with tempfile.TemporaryDirectory(prefix='picsart-legacy-recovery-') as tmp:
 t=pathlib.Path(tmp);(t/'preload.cjs').write_text(preload)
 (t/'credentials.json').write_text(json.dumps([{'id':'SyntheticOnly','name':'Synthetic only','type':'picsartOAuth2Api','data':{'oauthTokenData':{'access_token':'synthetic-only','token_type':'Bearer'}}}]))
 workflows=[]
 for key,resource,operation,params in cases:
  workflows.append({'id':'LegacyRecovery'+key,'name':'Synthetic legacy '+key,'active':False,'nodes':[{'id':'start','name':'Start','type':'n8n-nodes-base.manualTrigger','typeVersion':1,'position':[0,0],'parameters':{}},{'id':'subject','name':'Subject','type':'@picsart/n8n-nodes-picsart-creative-apis.picsartGeneration','typeVersion':2,'position':[300,0],'parameters':{'resource':resource,'operation':operation,'authentication':'oAuth2',**params},'credentials':{'picsartOAuth2Api':{'id':'SyntheticOnly','name':'Synthetic only'}}}],'connections':{'Start':{'main':[[{'node':'Subject','type':'main','index':0}]]}},'settings':{'executionOrder':'v1'}})
 (t/'workflows.json').write_text(json.dumps(workflows));results=[]
 try:
  run('run','--pull','never','-d','--name',name,'--network','none','--tmpfs','/home/node/.n8n:uid=1000,gid=1000,mode=0700','--mount',f'type=bind,src={archive},dst=/tmp/candidate.tgz,readonly','-e','NODE_PATH=/usr/local/lib/node_modules/n8n/node_modules','-e','N8N_DIAGNOSTICS_ENABLED=false','-e','N8N_VERSION_NOTIFICATIONS_ENABLED=false','--entrypoint','/bin/sh',image,'-c','sleep 600')
  package='/home/node/.n8n/nodes/node_modules/@picsart/n8n-nodes-picsart-creative-apis';run('exec',name,'mkdir','-p',package);run('exec',name,'tar','-xzf','/tmp/candidate.tgz','-C',package,'--strip-components=1')
  for f in t.iterdir():run('cp',str(f),name+':/tmp/'+f.name)
  run('exec',name,'n8n','import:credentials','--input=/tmp/credentials.json');run('exec',name,'n8n','import:workflow','--input=/tmp/workflows.json')
  for w in workflows:
   r=subprocess.run(['docker','exec','-e','NODE_OPTIONS=--require=/tmp/preload.cjs',name,'n8n','execute','--id='+w['id'],'--rawOutput'],text=True,capture_output=True,timeout=90)
   result=json.JSONDecoder().raw_decode(r.stdout[r.stdout.index('{\n  "data"'):])[0];error=result['data']['resultData']['error'];message=error.get('message','')+' '+error.get('description','')
   assert r.returncode!=0 and result['status']=='error',(w['id'],result)
   assert 'accepted-legacy-task' in message and 'do not resubmit generation automatically' in message,message
   assert '503' in message,message
   assert 'data' not in result['data']['resultData']['runData']['Subject'][0]
   requests=[json.loads(x) for x in run('exec',name,'cat','/tmp/requests.jsonl').splitlines()]
   assert [q['method'] for q in requests]==['POST','GET','GET'],requests
   assert requests[0]['oauth'] and requests[1]['oauth'] and not requests[2]['oauth'],requests
   results.append({'workflow':w['id'],'active':False,'exit_code':r.returncode,'message':message,'requests':requests});print(w['id']+' passed',flush=True)
  evidence={'archive':archive.name,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'n8n_version':run('exec',name,'n8n','--version').strip(),'image_id':run('image','inspect',image,'--format','{{.Id}}').strip(),'network':'none','credentials':'synthetic only','credits_spent':0,'scope':'Native packaged-node execution against mock submission/result/media transport; no live backend execution','results':results};args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(evidence,indent=2)+'\n')
 finally:subprocess.run(['docker','rm','-f',name],capture_output=True,timeout=30)
