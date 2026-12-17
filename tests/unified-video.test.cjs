const {test}=require('node:test');
const a=require('node:assert/strict');
const {NodeHelpers}=require('n8n-workflow');
const {PicsartGeneration}=require('../dist/nodes/PicsartGeneration/PicsartGeneration.node');
const {executeModelVideo,prepareVideoParams,waitForModelVideo,videoParametersKey,videoRequiredKey,videoSchemas}=require('../dist/nodes/PicsartGeneration/unifiedVideo');
const delay=require('../dist/nodes/PicsartGeneration/execute/pollDelay');
const node=new PicsartGeneration();
const accepted={status:'success',response:{id:'saved',status:'ACCEPTED'}};
const items=[{url:'https://example.com/video.mp4',kind:'video'},{url:'https://example.com/frame.png',kind:'image'}];
const done={status:'success',response:{id:'saved',status:'COMPLETED',result:{url:items[0].url,items,model:'seedance-2.5'},usage:3}};
test('general recovery is discoverable in audio and video without changing stored operation keys',()=>{
 for(const resource of ['audio','video']){
  const selector=node.description.properties.find(p=>p.name==='operation'&&p.displayOptions?.show?.resource?.includes(resource));
  a.equal(selector.options.find(o=>o.value==='modelVideoResult').name,'Get Task Result');
 }
});
test('general recovery returns every audio preview and paired metadata without a submission',async()=>{
 const previews=[{url:'https://example.com/one.mp3',metadata:{generatedVoiceId:'one'}},{url:'https://example.com/two.mp3',metadata:{generatedVoiceId:'two'}}];
 const response={status:'success',response:{id:'saved',status:'COMPLETED',result:{items:previews}}};
 const c=context({resource:'audio',operation:'modelVideoResult',authentication:'oAuth2',videoModelTaskId:'saved',videoModelPolls:1},[response]);
 const output=await node.execute.call(c);
 a.equal(c.calls.length,1);a.equal(c.calls[0].options.method,'GET');a.deepEqual(output[0][0].json.items,previews);a.deepEqual(output[0][0].json.urls,previews.map(x=>x.url));a.deepEqual(output[0][0].json.api_response,response);
});
function context(params,responses=[],keepGoing=false){for(const [k,spec] of Object.entries(videoSchemas[params.videoModel]||{}))if(spec.required&&params[videoParametersKey(params.videoModel)]?.[k]!==undefined)params[videoRequiredKey(params.videoModel,k)]=params[videoParametersKey(params.videoModel)][k];const calls=[];return {calls,getInputData:()=>[{json:{}}],getNodeParameter:(key,i,fallback)=>params[key]??fallback,getNode:()=>({name:'Generation',type:'test',typeVersion:2,parameters:params}),continueOnFail:()=>keepGoing,helpers:{httpRequestWithAuthentication:async(credential,options)=>{calls.push({credential,options});if(!responses.length)throw Error('Unexpected HTTP');const r=responses.shift();if(r instanceof Error)throw r;return r;}}};}
const examples={
 'seedance-2.5':{prompt:'A blue cup',duration:4},
 'seedance-2.5-video-extend':{videoUrls:'https://example.com/source.mp4',duration:4},
 'wan-3.0-video':{prompt:'A blue cup',duration:4,generateAudio:false},
 'bytedance-video-enhance':{videoUrl:'https://example.com/source.mp4',fps:30},
};
for(const [model,input] of Object.entries(examples))test(model+' submits once with OAuth and returns complete result and all files',async()=>{
 const c=context({operation:'modelVideo',authentication:'oAuth2',videoModel:model,[videoParametersKey(model)]:{...input}},[accepted,done]);const out=await node.execute.call(c);
 a.equal(c.calls.length,2);a.ok(c.calls.every(c=>c.credential==='picsartOAuth2Api'));a.equal(c.calls[0].options.body.params.model,model);
 a.deepEqual(c.calls[0].options.body.params.params,prepareVideoParams(model,input));a.equal(out[0][0].json.completed,true);a.deepEqual(out[0][0].json.items,items);a.deepEqual(out[0][0].json.api_response,done);a.equal(out[0][0].pairedItem.item,0);
 if(model.startsWith('seedance')){a.equal(c.calls[0].options.body.params.params.resolution,'480p');a.equal(c.calls[0].options.body.params.params.draft,true);a.ok(c.calls[0].options.body.params.options.drive);}
});
for(const [model,input] of Object.entries(examples))test(model+' resolves native model-specific collection without leaking retained inputs',()=>{
 const params={resource:'video',operation:'modelVideo',authentication:'oAuth2',videoModel:model,[videoParametersKey(model)]:{...input},[videoParametersKey('stale-model')]:{prompt:'stale'}};
 const expected={...input};for(const [k,spec] of Object.entries(videoSchemas[model]))if(spec.required){params[videoRequiredKey(model,k)]=input[k];delete params[videoParametersKey(model)][k];delete expected[k];}
 const resolved=NodeHelpers.getNodeParameters(node.description.properties,params,true,false,{name:'Generation',type:'test',typeVersion:2,parameters:params});
 a.deepEqual(resolved[videoParametersKey(model)],expected);a.equal(resolved[videoParametersKey('stale-model')],undefined);
});
test('saved task recovery only performs GET and returns completed media',async()=>{
 const c=context({authentication:'oAuth2',videoModelTaskId:'saved'},[done]);const out=[];await executeModelVideo(c,0,out,true);a.equal(c.calls.length,1);a.equal(c.calls[0].options.method,'GET');a.equal(out[0].json.url,items[0].url);
});
test('pending polls are bounded, delayed, and never repeat submission',async t=>{
 const attempts=[];t.mock.method(delay,'waitBeforeGenerationPoll',async n=>attempts.push(n));const pending={status:'success',response:{id:'saved',status:'IN_PROGRESS'}};
 const c=context({authentication:'oAuth2',videoModel:'seedance-2.5',videoModelPolls:2},[accepted,pending,pending],true);const out=[];await executeModelVideo(c,0,out);
 a.deepEqual(attempts,[0,1]);a.equal(c.calls.filter(c=>c.options.method==='POST').length,1);a.equal(out[0].json.task_id,'saved');a.equal(out[0].json.completed,false);a.match(out[0].json.recovery,/do not automatically resubmit/);a.match(out[0].json.error,/polling limit/);a.ok(out[0].error instanceof Error);
});
for(const response of [
 {status:'success',response:{id:'other',status:'COMPLETED',result:{url:'https://example.com/v.mp4'}}},
 {status:'success',response:{id:'saved',status:'FAILED'}},
 {status:'success',response:{id:'saved',status:'UNKNOWN'}},
 {status:'success',response:{id:'saved',status:'COMPLETED',result:{}}},
 {status:'success',response:{id:'saved',status:'COMPLETED',result:{items:[{url:'http://example.com/v.mp4'}]}}},
 new Error('provider denied'),
])test('post-acceptance failure preserves saved task '+JSON.stringify(response),async()=>{
 const c=context({authentication:'oAuth2',videoModel:'seedance-2.5'},[accepted,response]);await a.rejects(executeModelVideo(c,0,[]),e=>{a.match(e.description,/Saved task ID: saved/);return true;});a.equal(c.calls.length,2);
});
for(const attempts of [0,-1,301,1.5,NaN,'2'])test('invalid polling bound rejected before HTTP '+attempts,async()=>{
 const c=context({authentication:'oAuth2',videoModel:'seedance-2.5',videoModelPolls:attempts});await a.rejects(executeModelVideo(c,0,[]),/integer/);a.equal(c.calls.length,0);
});
for(const id of ['', ' ',null,42,{},'x'.repeat(513)])test('invalid recovery task rejected before HTTP '+String(id).slice(0,10),async()=>{
 const c=context({authentication:'oAuth2',videoModelTaskId:id});await a.rejects(executeModelVideo(c,0,[],true));a.equal(c.calls.length,0);
});
test('API key is not silently reused for unified OAuth operations',async()=>{const c=context({videoModel:'seedance-2.5'});await a.rejects(executeModelVideo(c,0,[]),/OAuth2/);a.equal(c.calls.length,0);});
for(const [model,input] of [
 ['constructor',{}],['seedance-2.5',JSON.parse('{"constructor":"bad"}')],
 ['seedance-2.5',{draft:true,resolution:'4k'}],['seedance-2.5',{startFrame:'https://example.com/i.png',imageUrls:['https://example.com/i.png']}],
 ['seedance-2.5',{endFrame:'https://example.com/i.png'}],['seedance-2.5',{imageUrls:[[]]}],['seedance-2.5',{imageUrls:Array(31).fill('https://example.com/i.png')}],
 ['seedance-2.5',{omniReferenceTaskType:'edit',videoUrls:['https://example.com/v.mp4'],aspectRatio:'adaptive',duration:5}],
 ['bytedance-video-enhance',{}],['wan-3.0-video',{seed:1.5}],['wan-3.0-video',{generateAudio:'false'}],
])test('invalid model mapping rejected before submission '+model+JSON.stringify(input).slice(0,50),async()=>{
 const c=context({authentication:'oAuth2',videoModel:model,[videoParametersKey(model)]:{...input}});await a.rejects(executeModelVideo(c,0,[]));a.equal(c.calls.length,0);
});
test('explicit final parameters and ordered media are preserved',()=>{
 const p={draft:false,resolution:'4k',duration:30,imageUrls:['https://example.com/2.png','https://example.com/1.png'],generateAudio:false};a.deepEqual(prepareVideoParams('seedance-2.5',p),p);
});
test('unconfirmed submission is never described as accepted',async()=>{
 const c=context({authentication:'oAuth2',videoModel:'seedance-2.5'},[{status:'success',response:{}}],true);const out=[];await executeModelVideo(c,0,out);a.equal(out[0].json.task_id,undefined);a.match(out[0].json.error,/not confirmed/);a.equal(c.calls.length,1);
});
test('recovery accepts maximum valid ID length without changing it',async()=>{
 const id='x'.repeat(510)+'_a';const c=context({},[{status:'success',response:{...done.response,id}}]);await waitForModelVideo(c,id,1);a.ok(c.calls[0].options.url.endsWith('/'+id+'/result'));
});
test('unified video operations are selectable in both node versions and defaults stay unchanged',()=>{
 const selectors=node.description.properties.filter(p=>p.name==='operation');
 for(const selector of selectors.filter(p=>p.displayOptions?.show?.['@version']?.includes(1)||p.displayOptions?.show?.resource?.includes('video'))){
  for(const operation of ['modelVideo','modelVideoResult'])a.equal(selector.options.filter(o=>o.value===operation).length,1);
 }
 a.equal(selectors.find(p=>p.displayOptions?.show?.resource?.includes('video')).default,'Generate Video from Prompt');
 a.equal(selectors.find(p=>p.displayOptions?.show?.['@version']?.includes(1)).default,'text2Image');
});
test('native workflow validation scopes required sources to the selected model only',()=>{
 for(const parameters of [
  {resource:'video',operation:'modelVideoResult',authentication:'oAuth2',videoModelTaskId:'saved'},
  {resource:'video',operation:'modelVideo',authentication:'oAuth2',videoModel:'seedance-2.5'},
  {resource:'video',operation:'modelVideo',authentication:'oAuth2',videoModel:'bytedance-video-enhance',[videoRequiredKey('bytedance-video-enhance','videoUrl')]:'https://example.com/v.mp4'},
 ]){
  const n={id:'test',name:'Test',type:'test',typeVersion:2,position:[0,0],parameters};
  a.equal(NodeHelpers.getNodeParametersIssues(node.description.properties,n,node.description),null);
 }
 const n={id:'missing',name:'Missing',type:'test',typeVersion:2,position:[0,0],parameters:{resource:'video',operation:'modelVideo',authentication:'oAuth2',videoModel:'bytedance-video-enhance'}};
 a.ok(NodeHelpers.getNodeParametersIssues(node.description.properties,n,node.description));
});
for (const keepGoing of [false,true]) test('ambiguous submission keeps provider error but removes automatic retry advice '+keepGoing,async()=>{
 const error=new Error('Gateway timeout - try again later or consider setting this node to retry automatically (in the node settings)');
 const c=context({authentication:'oAuth2',videoModel:'seedance-2.5'},[error],keepGoing);const out=[];
 if(keepGoing){await executeModelVideo(c,0,out);a.equal(out[0].json.submission_status,'unknown');a.equal(out[0].json.task_id,undefined);a.match(out[0].json.recovery,/may have accepted/);a.match(out[0].json.error,/Gateway timeout/);a.doesNotMatch(out[0].json.error,/consider setting/);}
 else await a.rejects(executeModelVideo(c,0,out),e=>{a.match(e.message,/Gateway timeout/);a.doesNotMatch(e.message,/consider setting/);a.match(e.description,/Submission status is unknown/);return true;});
 a.equal(c.calls.length,1);a.equal(c.calls[0].options.method,'POST');
});
test('input rejection is not reported as an ambiguous submitted job',async()=>{
 const c=context({authentication:'oAuth2',videoModel:'seedance-2.5',videoModelPolls:0},[],true);const out=[];await executeModelVideo(c,0,out);a.equal(c.calls.length,0);a.equal(out[0].json.submission_status,undefined);a.equal(out[0].json.recovery,undefined);
});
