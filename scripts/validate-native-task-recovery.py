"""Exercise packaged general task recovery in n8n with network disabled."""
import argparse, hashlib, json, pathlib, subprocess, tempfile, uuid

p = argparse.ArgumentParser()
p.add_argument('--archive', type=pathlib.Path, required=True)
p.add_argument('--output', type=pathlib.Path, required=True)
a = p.parse_args()
archive = a.archive.resolve(strict=True)
name = 'picsart-task-recovery-' + uuid.uuid4().hex[:8]
image = 'picsart-n8n-oauth-security-review:latest'

def run(*args):
    r = subprocess.run(['docker', *args], text=True, capture_output=True, timeout=90)
    if r.returncode:
        raise RuntimeError(r.stdout + '\n' + r.stderr)
    return r.stdout

preload = r'''
const http=require('http'),https=require('https'),fs=require('fs');
const fixture=JSON.parse(fs.readFileSync('/tmp/fixture.json'));
fs.writeFileSync('/tmp/requests.jsonl','');
const server=http.createServer((req,res)=>{
 req.resume();req.on('end',()=>{
  fs.appendFileSync('/tmp/requests.jsonl',JSON.stringify({method:req.method,path:req.url,oauth:req.headers.authorization==='Bearer synthetic-only',time:Date.now()})+'\n');
  if(req.method!=='GET'||req.url!=='/workflows/v1/models/saved-task/result'){
   res.statusCode=500;res.end('{"error":"Unexpected fixture request"}');return;
  }
  res.setHeader('content-type','application/json');res.end(JSON.stringify(fixture));
 });
});server.listen(18443,'127.0.0.1');server.unref();
https.request=function(options,callback){
 if(typeof options!=='object'||(options.hostname||options.host)!=='api.picsart.com')throw Error('Unexpected fixture destination');
 const local={...options,protocol:'http:',hostname:'127.0.0.1',host:'127.0.0.1',port:18443,agent:false};delete local.href;
 return http.request(local,callback);
};
'''
previews = [{'url': 'https://fixture.invalid/one.mp3', 'metadata': {'generatedVoiceId': 'one'}}, {'url': 'https://fixture.invalid/two.mp3', 'metadata': {'generatedVoiceId': 'two'}}]
cases = [('audio', 'audio', 'COMPLETED', {'items': previews}, 'saved-task'),
         ('video', 'video', 'COMPLETED', {'url': 'https://fixture.invalid/video.mp4'}, 'saved-task'),
         ('mismatch', 'audio', 'COMPLETED', {'items': previews}, 'different-task'),
         ('expiry', 'audio', 'IN_PROGRESS', {'items': previews}, 'saved-task'),
         ('invalidGeneral', 'audio', 'IN_PROGRESS', {}, 'saved-task'),
         ('invalidAudio', 'audio', 'IN_PROGRESS', {}, 'saved-task'),
         ('invalidResize', 'audio', 'IN_PROGRESS', {}, 'saved-task')]
results = []
with tempfile.TemporaryDirectory(prefix='picsart-task-recovery-') as tmp:
    t = pathlib.Path(tmp)
    (t/'preload.cjs').write_text(preload)
    (t/'credentials.json').write_text(json.dumps([{'id': 'SyntheticOnly', 'name': 'Synthetic only', 'type': 'picsartOAuth2Api', 'data': {'oauthTokenData': {'access_token': 'synthetic-only', 'token_type': 'Bearer'}}}]))
    workflows = []
    for key, resource, _, _, _ in cases:
        workflows.append({'id': 'TaskRecovery'+key, 'name': 'Isolated recovery '+key, 'active': False, 'nodes': [
            {'id': 'start', 'name': 'Start', 'type': 'n8n-nodes-base.manualTrigger', 'typeVersion': 1, 'position': [0, 0], 'parameters': {}},
            {'id': 'subject', 'name': 'Subject', 'type': '@picsart/n8n-nodes-picsart-creative-apis.picsartGeneration', 'typeVersion': 2, 'position': [300, 0], 'parameters': {'resource': resource, 'operation': 'modelVideoResult', 'authentication': 'oAuth2', 'videoModelTaskId': 'saved-task', 'videoModelPolls': 2}, 'credentials': {'picsartOAuth2Api': {'id': 'SyntheticOnly', 'name': 'Synthetic only'}}}
        ], 'connections': {'Start': {'main': [[{'node': 'Subject', 'type': 'main', 'index': 0}]]}}, 'settings': {'executionOrder': 'v1'}})
    for workflow in workflows:
        key = workflow['id'].removeprefix('TaskRecovery')
        subject = workflow['nodes'][1]
        if key == 'invalidGeneral': subject['parameters']['videoModelTaskId'] = '../invalid-task'
        elif key == 'invalidAudio':
            subject['type'] = '@picsart/n8n-nodes-picsart-creative-apis.picsartAudio'
            subject['parameters'] = {'operation':'get_audio_result','taskId':'../invalid-task'}
        elif key == 'invalidResize':
            subject['type'] = '@picsart/n8n-nodes-picsart-creative-apis.picsartAiResize'
            subject['parameters'] = {'operation':'get_ai_resize_result','task_id':'../invalid-task','requested_width':300,'requested_height':250}
    (t/'workflows.json').write_text(json.dumps(workflows))
    try:
        run('run', '--pull', 'never', '-d', '--name', name, '--network', 'none', '--tmpfs', '/home/node/.n8n:uid=1000,gid=1000,mode=0700', '--mount', f'type=bind,src={archive},dst=/tmp/candidate.tgz,readonly', '-e', 'NODE_PATH=/usr/local/lib/node_modules/n8n/node_modules', '-e', 'N8N_DIAGNOSTICS_ENABLED=false', '-e', 'N8N_VERSION_NOTIFICATIONS_ENABLED=false', '--entrypoint', '/bin/sh', image, '-c', 'sleep 600')
        package = '/home/node/.n8n/nodes/node_modules/@picsart/n8n-nodes-picsart-creative-apis'
        run('exec', name, 'mkdir', '-p', package)
        run('exec', name, 'tar', '-xzf', '/tmp/candidate.tgz', '-C', package, '--strip-components=1')
        for f in t.iterdir(): run('cp', str(f), name+':/tmp/'+f.name)
        run('exec', name, 'n8n', 'import:credentials', '--input=/tmp/credentials.json')
        run('exec', name, 'n8n', 'import:workflow', '--input=/tmp/workflows.json')
        for key, resource, status, media, task in cases:
            fixture = {'status': 'success', 'response': {'id': task, 'status': status, 'result': media, 'usage': {'credits': 0}}}
            (t/'fixture.json').write_text(json.dumps(fixture));run('cp', str(t/'fixture.json'), name+':/tmp/fixture.json')
            execution = subprocess.run(['docker', 'exec', '-e', 'NODE_OPTIONS=--require=/tmp/preload.cjs', name, 'n8n', 'execute', '--id=TaskRecovery'+key, '--rawOutput'], text=True, capture_output=True, timeout=90)
            data = json.JSONDecoder().raw_decode(execution.stdout[execution.stdout.index('{\n  "data"'):])[0]
            requests = [json.loads(line) for line in run('exec', name, 'cat', '/tmp/requests.jsonl').splitlines()]
            assert len(requests) == (0 if key.startswith('invalid') else 2 if key == 'expiry' else 1), requests
            assert all(r['method']=='GET' and r['oauth'] for r in requests), requests
            if key in ['audio', 'video']:
                assert execution.returncode==0 and data['finished'], data
                output=data['data']['resultData']['runData']['Subject'][0]['data']['main'][0][0]['json']
                assert output['completed'] and output['task_id']=='saved-task', output
                assert output['api_response']==fixture, output
                if key=='audio': assert output['items']==previews and output['urls']==[i['url'] for i in previews], output
                else: assert output['url']==media['url'], output
            else:
                assert execution.returncode!=0 and data['status']=='error', data
                error=data['data']['resultData']['error'];output={'error':error.get('message',''),'description':error.get('description','')}
                if key.startswith('invalid'):
                    assert 'not a URL or path' in output['error'] + output['description'], output
                else: assert 'saved-task' in output['description'], output
                assert 'data' not in data['data']['resultData']['runData']['Subject'][0], data
                if key=='expiry':
                    assert 'polling limit' in output['error'], output
                    assert requests[1]['time']-requests[0]['time']>=1900, requests
            results.append({'case':key,'resource':resource,'active':False,'exit_code':execution.returncode,'output':output,'requests':requests})
            print(key+' passed', flush=True)
        evidence={'archive':archive.name,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'n8n_version':run('exec',name,'n8n','--version').strip(),'network':'none','credentials':'synthetic only','credits_spent':0,'scope':'Native n8n packaged-node execution with intercepted fixture transport; not live backend evidence','results':results}
        a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(evidence,indent=2)+'\n')
    finally:
        subprocess.run(['docker','rm','-f',name],capture_output=True,timeout=30)
