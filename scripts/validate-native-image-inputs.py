"""Exercise packaged Text2Image boundaries in n8n with network disabled."""
import argparse, hashlib, json, pathlib, subprocess, tempfile, uuid

p = argparse.ArgumentParser()
p.add_argument('--archive', type=pathlib.Path, required=True)
p.add_argument('--output', type=pathlib.Path, required=True)
a = p.parse_args()
archive = a.archive.resolve(strict=True)
name = 'picsart-image-validation-' + uuid.uuid4().hex[:8]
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
  if(req.method==='POST'&&req.url==='/v1/text2image')res.end(JSON.stringify({inference_id:'fixture-image-id'}));
  else if(req.method==='GET'&&req.url==='/v1/text2image/inferences/fixture-image-id')res.end(JSON.stringify({status:'success',data:[{url:'https://fixture.invalid/image.png'}]}));
  else if(req.method==='GET'&&req.url==='/image.png'){
   res.setHeader('content-type','image/png');res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5WQAAAAASUVORK5CYII=','base64'));
  } else {res.statusCode=500;res.end('unexpected request');}
 });
});server.listen(18443,'127.0.0.1');server.unref();
https.request=function(options,callback){
 if(typeof options!=='object'||!['genai-api.picsart.io','fixture.invalid'].includes(options.hostname||options.host))throw Error('Unexpected fixture destination');
 const local={...options,protocol:'http:',hostname:'127.0.0.1',host:'127.0.0.1',port:18443,agent:false};delete local.href;
 return http.request(local,callback);
};
'''
cases = [('width63', {'width':63}, False), ('height63', {'height':63}, False),
         ('width1025', {'width':1025}, False), ('count0', {'count':0}, False),
         ('count11', {'count':11}, False), ('emptyPrompt', {'prompt':''}, False),
         ('minimum', {'width':64,'height':64}, True), ('maximum', {'width':1024,'height':1024}, True)]
results = []
with tempfile.TemporaryDirectory(prefix='picsart-image-validation-') as tmp:
    t = pathlib.Path(tmp)
    (t/'preload.cjs').write_text(preload)
    (t/'credentials.json').write_text(json.dumps([{'id': 'SyntheticOnly', 'name': 'Synthetic only', 'type': 'picsartOAuth2Api', 'data': {'oauthTokenData': {'access_token': 'synthetic-only', 'token_type': 'Bearer'}}}]))
    workflows = []
    for key, overrides, _ in cases:
        workflows.append({'id': 'ImageValidation'+key, 'name': 'Isolated image validation '+key, 'active': False, 'nodes': [
            {'id': 'start', 'name': 'Start', 'type': 'n8n-nodes-base.manualTrigger', 'typeVersion': 1, 'position': [0, 0], 'parameters': {}},
            {'id': 'subject', 'name': 'Subject', 'type': '@picsart/n8n-nodes-picsart-creative-apis.picsartGeneration', 'typeVersion': 2, 'position': [300, 0], 'parameters': {'resource':'image','operation':'text2Image','authentication':'oAuth2','prompt':'Fixture image','width':1024,'height':1024,'count':1,**overrides}, 'credentials': {'picsartOAuth2Api': {'id': 'SyntheticOnly', 'name': 'Synthetic only'}}}
        ], 'connections': {'Start': {'main': [[{'node': 'Subject', 'type': 'main', 'index': 0}]]}}, 'settings': {'executionOrder': 'v1'}})
    (t/'workflows.json').write_text(json.dumps(workflows))
    try:
        run('run', '--pull', 'never', '-d', '--name', name, '--network', 'none', '--tmpfs', '/home/node/.n8n:uid=1000,gid=1000,mode=0700', '--mount', f'type=bind,src={archive},dst=/tmp/candidate.tgz,readonly', '-e', 'NODE_PATH=/usr/local/lib/node_modules/n8n/node_modules', '-e', 'N8N_DIAGNOSTICS_ENABLED=false', '-e', 'N8N_VERSION_NOTIFICATIONS_ENABLED=false', '--entrypoint', '/bin/sh', image, '-c', 'sleep 600')
        package = '/home/node/.n8n/nodes/node_modules/@picsart/n8n-nodes-picsart-creative-apis'
        run('exec', name, 'mkdir', '-p', package)
        run('exec', name, 'tar', '-xzf', '/tmp/candidate.tgz', '-C', package, '--strip-components=1')
        for f in t.iterdir(): run('cp', str(f), name+':/tmp/'+f.name)
        run('exec', name, 'n8n', 'import:credentials', '--input=/tmp/credentials.json')
        run('exec', name, 'n8n', 'import:workflow', '--input=/tmp/workflows.json')
        for key, overrides, success in cases:
            execution = subprocess.run(['docker', 'exec', '-e', 'NODE_OPTIONS=--require=/tmp/preload.cjs', name, 'n8n', 'execute', '--id=ImageValidation'+key, '--rawOutput'], text=True, capture_output=True, timeout=90)
            data = json.JSONDecoder().raw_decode(execution.stdout[execution.stdout.index('{\n  "data"'):])[0]
            requests = [json.loads(line) for line in run('exec', name, 'cat', '/tmp/requests.jsonl').splitlines()]
            if success:
                assert execution.returncode==0 and data['finished'], data
                assert len(requests)==3,requests
                assert [r['method'] for r in requests]==['POST','GET','GET'],requests
                assert requests[0]['oauth'] and requests[1]['oauth'] and not requests[2]['oauth'],requests
                assert requests[0]['body']['width']==overrides['width'],requests
                assert requests[0]['body']['height']==overrides['height'],requests
                item=data['data']['resultData']['runData']['Subject'][0]['data']['main'][0][0]
                output=item['json']
                assert output['imageUrl']=='https://fixture.invalid/image.png' and output['transactionId']=='fixture-image-id',output
                assert item['binary']['data']['mimeType']=='image/png',item
            else:
                assert execution.returncode!=0 and data['status']=='error',data
                assert requests==[],requests
                error=data['data']['resultData']['error'];output={'error':error.get('message',''),'description':error.get('description','')}
            results.append({'case':key,'active':False,'expected_success':success,'exit_code':execution.returncode,'output':output,'requests':requests})
            print(key+' passed',flush=True)
        evidence={'archive':archive.name,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'n8n_version':run('exec',name,'n8n','--version').strip(),'network':'none','credentials':'synthetic only','credits_spent':0,'scope':'Native n8n packaged-node execution with intercepted fixture transport; not live backend evidence','results':results}
        a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(evidence,indent=2)+'\n')
    finally:
        subprocess.run(['docker','rm','-f',name],capture_output=True,timeout=30)
