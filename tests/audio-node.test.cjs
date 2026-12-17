const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PicsartAudio}=require('../dist/nodes/PicsartAudio/PicsartAudio.node.js');
const node=new PicsartAudio();
function context(items,responses,keepGoing=false){
 const calls=[];
 return {calls,getInputData:()=>items.map(()=>({json:{}})),getNodeParameter:(key,i,fallback)=>items[i][key]??fallback,getNode:()=>({name:'Audio',type:'picsartAudio',typeVersion:1,parameters:{}}),continueOnFail:()=>keepGoing,helpers:{httpRequestWithAuthentication:async(credential,options)=>{calls.push({credential,options});if(!responses.length)throw new Error('Unexpected request');return responses.shift();}}};
}
const completed={status:'success',response:{id:'task-1',status:'COMPLETED',result:{url:'https://example.com/final.wav'}}};
const accepted={status:'success',response:{id:'task-1',status:'SUBMITTED'}};
const seed15Cases={
 generate_voiceover:{mode:'text-to-audio',input:{prompt:'Hello'}},
 text_to_speech:{mode:'text-to-audio',input:{prompt:'Hello'}},
 generate_audio_from_video:{mode:'video-dubbing',input:{prompt:'Hello',videoUrl:'https://example.com/video.mp4'}},
 dub_audio:{mode:'video-translation',input:{videoUrl:'https://example.com/video.mp4'}},
 isolate_audio:{mode:'stem-separation',input:{prompt:'Separate speech',audioUrl:'https://example.com/audio.wav'}},
};
for(const [operation,{mode,input}] of Object.entries(seed15Cases)){
 test('Seed Audio 1.5 '+operation+' selects correct mode and returns every final file',async()=>{
  const items=[{url:'https://example.com/audio.wav',kind:'audio',type:'speaker',description:'Speech'},{url:'https://example.com/subtitles.srt',kind:'subtitles',format:'srt'}];
  const ctx=context([{operation,model:'seed-audio-1.5',...input}],[accepted,{status:'success',response:{id:'task-1',status:'COMPLETED',result:{items}}}]);
  const out=await node.execute.call(ctx);
  assert.equal(ctx.calls.length,2);assert.deepEqual(ctx.calls[0].options.body,{params:{model:'seed-audio-1.5',params:{mode,...input}}});
  assert.equal(out[0][0].json.completed,true);assert.equal(out[0][0].json.url,items[0].url);assert.deepEqual(out[0][0].json.items,items);
 });
 test('Seed Audio 1.5 '+operation+' rejects a mode from a different operation',async()=>{
  const ctx=context([{operation,model:'seed-audio-1.5',...input,advanced:{mode:mode==='text-to-audio'?'video-translation':'text-to-audio'}}],[]);
  await assert.rejects(node.execute.call(ctx));assert.equal(ctx.calls.length,0);
 });
 for(const required of Object.keys(input))test('Seed Audio 1.5 '+operation+' requires '+required,async()=>{
  const ctx=context([{operation,model:'seed-audio-1.5',...input,[required]:''}],[]);await assert.rejects(node.execute.call(ctx));assert.equal(ctx.calls.length,0);
 });
}
test('Seed Audio 1.5 translation resolves native fields without prompt and preserves false',async()=>{
 const {NodeHelpers}=require('n8n-workflow');
 const parameters={operation:'dub_audio',model:'seed-audio-1.5',videoUrl:'https://example.com/video.mp4',advanced:{includeVideoAndSubtitles:false,targetLanguage:'pt-BR'}};
 const resolved=NodeHelpers.getNodeParameters(node.description.properties,parameters,true,false,{name:'Audio',type:'picsartAudio',typeVersion:1,parameters});
 assert.ok(!Object.hasOwn(resolved,'prompt'));assert.equal(resolved.videoUrl,parameters.videoUrl);
 const ctx=context([parameters],[accepted,completed]);await node.execute.call(ctx);
 assert.equal(ctx.calls[0].options.body.params.params.includeVideoAndSubtitles,false);assert.equal(ctx.calls[0].options.body.params.params.targetLanguage,'pt-BR');
});
for(const operation of ['generate_voiceover','text_to_speech'])for(const model of ['seed-audio-1.0','seed-audio-1.0-multilingual'])test(operation+' preserves one reference kind and rejects mixed inputs for '+model,async()=>{
 const audioUrls=['https://example.com/1.wav','https://example.com/2.wav'],imageUrls=['https://example.com/ref.png'];
 const invalid=context([{operation,model,prompt:'Hello',advanced:{audioUrls:audioUrls.join('\n'),imageUrls:imageUrls[0]}}],[]);
 await assert.rejects(node.execute.call(invalid),/Choose audio references/);assert.equal(invalid.calls.length,0);
 for(const refs of [{audioUrls},{imageUrls},{}]){
  const valid=context([{operation,model,prompt:'Hello',advanced:refs}],[accepted,completed]);
  await node.execute.call(valid);assert.deepEqual(valid.calls[0].options.body.params.params,{prompt:'Hello',...refs});
 }
});
for(const operation of ['generate_voiceover','text_to_speech'])test(operation+' enforces Seed delivery instruction boundary before network',async()=>{
 const invalid=context([{operation,model:'seed-tts-3.0',prompt:'Hello',advanced:{instructions:'x'.repeat(501)}}],[]);
 await assert.rejects(node.execute.call(invalid),/maximum length/);assert.equal(invalid.calls.length,0);
 for(const instructions of ['x'.repeat(500),'😀'.repeat(500)]){
  const valid=context([{operation,model:'seed-tts-3.0',prompt:'Hello',advanced:{instructions}}],[accepted,completed]);
  await node.execute.call(valid);assert.equal(valid.calls[0].options.body.params.params.instructions,instructions);
 }
});
test('music uses n8n OAuth and preserves optional media references',async()=>{
 const ctx=context([{operation:'generate_music',model:'lyria-3-pro',prompt:'Piano',advanced:{imageUrls:'https://example.com/a.png\nhttps://example.com/b.png'}}],[accepted,completed]);
 const out=await node.execute.call(ctx);
 assert.equal(ctx.calls.length,2);assert.equal(ctx.calls[0].credential,'picsartOAuth2Api');
 assert.deepEqual(ctx.calls[0].options.body,{params:{model:'lyria-3-pro',params:{prompt:'Piano',imageUrls:['https://example.com/a.png','https://example.com/b.png']}}});
 assert.equal(out[0][0].json.task_id,'task-1');assert.equal(out[0][0].json.completed,true);assert.equal(out[0][0].json.url,'https://example.com/final.wav');
});
test('voice controls preserve false and zero',async()=>{
 const ctx=context([{operation:'text_to_speech',model:'eleven-v3',prompt:'Hello',advanced:{stability:0,useSpeakerBoost:false}}],[accepted,completed]);
 await node.execute.call(ctx);assert.equal(ctx.calls[0].options.body.params.params.stability,0);assert.equal(ctx.calls[0].options.body.params.params.useSpeakerBoost,false);
});
for(const item of [
 {operation:'generate_music',model:'eleven-v3',prompt:'x'},
 {operation:'generate_music',model:'lyria-3-pro',prompt:' '},
 {operation:'generate_sound_effects',model:'elevenlabs-sfx',prompt:'x',advanced:{duration:31}},
 {operation:'generate_music',model:'lyria-3-pro',prompt:'x',advanced:{unsupported:true}},
 {operation:'isolate_audio',model:'eleven-audio-isolation',audioUrl:'http://example.com/a.mp3'},
 {operation:'isolate_audio',model:'eleven-audio-isolation',audioUrl:'https://user:secret@example.com/a.mp3'},
])test('rejects invalid configuration before network: '+JSON.stringify(item),async()=>{
 const ctx=context([item],[]);await assert.rejects(node.execute.call(ctx));assert.equal(ctx.calls.length,0);
});
test('pending result suppresses stale media and encodes task id',async()=>{
 const ctx=context([{operation:'get_audio_result',taskId:'a_b-1'}],[{status:'success',response:{status:'PROCESSING',result:{url:'https://example.com/old.mp3'}}}]);
 const out=await node.execute.call(ctx);assert.ok(ctx.calls[0].options.url.endsWith('/a_b-1/result'));assert.equal(ctx.calls[0].options.method,'GET');assert.equal(out[0][0].json.url,undefined);
});
for(const response of [{status:'FAILED',result:{url:'https://example.com/old.mp3'}},{status:'COMPLETED'},{status:'UNKNOWN'}])test('rejects unusable result '+response.status,async()=>{
 const ctx=context([{operation:'get_audio_result',taskId:'x'}],[{status:'success',response}]);await assert.rejects(node.execute.call(ctx));assert.equal(ctx.calls.length,1);
});
test('completed result returns actual media without authenticated CDN request',async()=>{
 const ctx=context([{operation:'get_audio_result',taskId:'x'}],[{status:'success',response:{status:'COMPLETED',result:{items:[{url:'https://example.com/audio.wav'}]}}}]);
 const out=await node.execute.call(ctx);assert.equal(out[0][0].json.url,'https://example.com/audio.wav');assert.equal(ctx.calls.length,1);
});
test('continue on fail preserves pairing for following items',async()=>{
 const ctx=context([{operation:'generate_music',model:'bad',prompt:'x'},{operation:'generate_music',model:'lyria-3-pro',prompt:'Piano'}],[accepted,completed],true);
 const out=await node.execute.call(ctx);assert.equal(out[0].length,2);assert.ok(out[0][0].json.error);assert.ok(out[0][0].error instanceof Error);assert.deepEqual(out[0][1].pairedItem,{item:1});
});
test('forms expose creative inputs and place optional controls in Advanced',()=>{
 const props=node.description.properties;
 assert.ok(!props.some(p=>p.name==='params_json'));
 assert.ok(props.some(p=>p.name==='prompt'&&p.required&&p.displayOptions.show.model.includes('lyria-3-pro')));
 assert.ok(props.some(p=>p.name==='advanced'&&p.type==='collection'&&p.displayOptions.show.model.includes('eleven-v3')));
 assert.deepEqual(node.description.credentials,[{name:'picsartOAuth2Api',required:true}]);
});
const registry=require('../nodes/PicsartAudio/registry.json');
const {NodeHelpers}=require('n8n-workflow');
for(const [operation,group] of Object.entries(registry.groups))test('n8n resolves correct model for '+operation,()=>{
 const saved={name:'Audio',type:'picsartAudio',typeVersion:1,parameters:{operation}};
 const params=NodeHelpers.getNodeParameters(node.description.properties,{operation},true,false,saved);
 assert.equal(params.model,group.models[0]);
 assert.ok(!Object.hasOwn(params,'params_json'));
});
test('Seed single-image list and false/zero controls survive normalization',async()=>{
 const ctx=context([{operation:'text_to_speech',model:'seed-audio-1.0',prompt:'Hello',advanced:{imageUrls:'https://example.com/ref.png',speechRate:0,aigcWatermark:false}}],[accepted,completed]);
 await node.execute.call(ctx);assert.deepEqual(ctx.calls[0].options.body.params.params,{prompt:'Hello',imageUrls:['https://example.com/ref.png'],speechRate:0,aigcWatermark:false});
});
test('video soundtrack needs video and submits video list exactly once',async()=>{
 const missing=context([{operation:'generate_audio_from_video',model:'kling-v2a'}],[]);
 await assert.rejects(node.execute.call(missing));assert.equal(missing.calls.length,0);
 const ctx=context([{operation:'generate_audio_from_video',model:'eleven-video-to-music',prompt:'Quiet strings',videoUrls:'https://example.com/clip.mp4'}],[accepted,completed]);
 await node.execute.call(ctx);assert.equal(ctx.calls.length,2);assert.deepEqual(ctx.calls[0].options.body.params.params.videoUrls,['https://example.com/clip.mp4']);
});
test('oversized submission ID is not accepted for later polling',async()=>{
 const ctx=context([{operation:'generate_music',model:'lyria-3-pro',prompt:'Piano'}],[{status:'success',response:{id:'x'.repeat(513)}}]);
 await assert.rejects(node.execute.call(ctx));assert.equal(ctx.calls.length,1);
});
test('completed audio preserves all clips and deduplicates primary URL',async()=>{
 const ctx=context([{operation:'get_audio_result',taskId:'x'}],[{status:'success',response:{status:'COMPLETED',result:{url:'https://example.com/a.wav',items:[{url:'https://example.com/a.wav'},{url:'https://example.com/b.wav'}]}}}]);
 const out=await node.execute.call(ctx);assert.deepEqual(out[0][0].json.urls,['https://example.com/a.wav','https://example.com/b.wav']);assert.equal(out[0][0].json.url,out[0][0].json.urls[0]);
});
for(const items of [[{url:'https://example.com/a.wav'},{url:'http://example.com/b.wav'}],[{url:'https://example.com/a.wav'},{}],{}])test('invalid secondary media is rejected '+JSON.stringify(items),async()=>{
 const ctx=context([{operation:'get_audio_result',taskId:'x'}],[{status:'success',response:{status:'COMPLETED',result:{url:'https://example.com/a.wav',items}}}]);
 await assert.rejects(node.execute.call(ctx));assert.equal(ctx.calls.length,1);
});
test('synthetic voice preview items remain paired with generated voice IDs and are hidden while pending',async()=>{
 const fixture=require('./fixtures/voice-design-result.json');
 for(const status of ['COMPLETED','PROCESSING']){
  const ctx=context([{operation:'get_audio_result',taskId:'saved'}],[{status:'success',response:{status,result:fixture}}]);
  const out=(await node.execute.call(ctx))[0][0];
  assert.deepEqual(out.pairedItem,{item:0});
  if(status==='COMPLETED'){
   assert.deepEqual(out.json.items,fixture.items);
   assert.equal(new Set(out.json.items.map(item=>item.metadata.generatedVoiceId)).size,3);
  }else assert.equal(Object.hasOwn(out.json,'items'),false);
  assert.equal(ctx.calls.length,1);
 }
});

test('Kling-shaped fixture retains MP4 media without downloading or relabeling as audio',async()=>{
 const fixture=require('./fixtures/video-audio-result.json');
 const ctx=context([{operation:'get_audio_result',taskId:fixture.task_id}],[{status:'success',response:{status:fixture.status,result:fixture.result}}]);
 const out=(await node.execute.call(ctx))[0][0];
 assert.equal(out.json.url,fixture.url);assert.deepEqual(out.json.urls,fixture.urls);
 assert.deepEqual(out.json.items,fixture.items);assert.deepEqual(out.json.result,fixture.result);
 assert.equal(out.json.completed,true);assert.equal(out.binary,undefined);
 assert.equal(ctx.calls.length,1);assert.equal(ctx.calls[0].options.method,'GET');
});

for(const status of ['PROCESSING','COMPLETED'])test('reject response belonging to another task '+status,async()=>{
 const ctx=context([{operation:'get_audio_result',taskId:'requested'}],[{status:'success',response:{id:'other',status,result:{url:'https://example.com/wrong.wav'}}}]);
 await assert.rejects(node.execute.call(ctx),/task ID does not match/);assert.equal(ctx.calls.length,1);
});

for(const status of ['ACCEPTED','IN_PROGRESS'])test('gateway queued audio is pending without exposing media '+status,async()=>{
 const ctx=context([{operation:'get_audio_result',taskId:'saved'}],[{status:'success',response:{id:'saved',status,result:{url:'https://example.com/stale.wav'}}}]);
 const out=(await node.execute.call(ctx))[0][0];
 assert.equal(ctx.calls.length,1);assert.equal(ctx.calls[0].options.method,'GET');assert.equal(out.json.completed,false);assert.equal(out.json.status,status);assert.equal(out.json.task_id,'saved');assert.equal(Object.hasOwn(out.json,'url'),false);
});

test('gateway transport includes SDK platform and touchpoint on submit and result',async()=>{
 const ctx=context([{operation:'generate_sound_effects',model:'elevenlabs-sfx',prompt:'Mug on table',advanced:{duration:2}}],[accepted,completed]);await node.execute.call(ctx);
 const get=context([{operation:'get_audio_result',taskId:'task-1'}],[{status:'success',response:{id:'task-1',status:'ACCEPTED'}}]);await node.execute.call(get);
 for(const call of [...ctx.calls,...get.calls]){assert.equal(call.options.headers.platform,'api');assert.equal(call.options.headers['X-Touchpoint'],'sdk');assert.equal(call.credential,'picsartOAuth2Api');}
});

test('retrieval HTTP failure retains saved task and provider detail without resubmitting',async()=>{
 for(const keepGoing of [false,true]){
  const ctx=context([{operation:'get_audio_result',taskId:'saved-audio-job'}],[],keepGoing);
  ctx.helpers.httpRequestWithAuthentication=async(credential,options)=>{ctx.calls.push({credential,options});throw Object.assign(new Error('Payment required'),{description:'Not enough available credits'});};
  if(keepGoing){const [[out]]=await node.execute.call(ctx);assert.equal(out.json.task_id,'saved-audio-job');assert.equal(out.json.completed,false);assert.match(out.json.recovery,/Do not automatically resubmit/);assert.equal(out.json.error,'Payment required');}
  else await assert.rejects(node.execute.call(ctx),e=>e.message.includes('Payment required')&&e.description.includes('saved-audio-job')&&e.description.includes('Not enough available credits')&&e.description.includes('Do not automatically resubmit'));
  assert.equal(ctx.calls.length,1);assert.equal(ctx.calls[0].options.method,'GET');
 }
});
test('retrieval parser failure retains the requested task in continue-on-fail output',async()=>{
 const ctx=context([{operation:'get_audio_result',taskId:'requested-audio-job'}],[{status:'success',response:{id:'different',status:'COMPLETED'}}],true);
 const [[out]]=await node.execute.call(ctx);assert.equal(out.json.task_id,'requested-audio-job');assert.equal(out.json.completed,false);assert.match(out.json.error,/does not match/);assert.equal(ctx.calls.length,1);
});

test('generation failure after acceptance preserves task without another POST',async()=>{
 const ctx=context([{operation:'generate_music',model:'lyria-3-pro',prompt:'Piano'}],[accepted,{status:'success',response:{id:'task-1',status:'FAILED'}}],true);
 const [[out]]=await node.execute.call(ctx);assert.ok(out.json.error);assert.equal(out.json.task_id,'task-1');assert.equal(ctx.calls.filter(c=>c.options.method==='POST').length,1);assert.equal(out.json.url,undefined);
});
test('generation rejects result from another task',async()=>{
 const ctx=context([{operation:'generate_music',model:'lyria-3-pro',prompt:'Piano'}],[accepted,{...completed,response:{...completed.response,id:'other'}}],true);
 const [[out]]=await node.execute.call(ctx);assert.ok(out.json.error);assert.equal(out.json.task_id,'task-1');assert.equal(out.json.url,undefined);
});

for (const language of [undefined, '', '   ', false, 42, []]) test('dubbing rejects invalid target before submission: '+JSON.stringify(language),async()=>{
 const ctx=context([{operation:'dub_audio',model:'eleven-dubbing',audioUrl:'https://example.com/audio.mp3',language}],[]);
 await assert.rejects(node.execute.call(ctx),/Choose a target language/);assert.equal(ctx.calls.length,0);
});
for(const fields of [{language:' es '},{advanced:{language:' es '}},{language:'fr',advanced:{language:'es'}}]) test('dubbing preserves explicit or legacy target '+JSON.stringify(fields),async()=>{
 const ctx=context([{operation:'dub_audio',model:'eleven-dubbing',audioUrl:'https://example.com/audio.mp3',...fields}],[accepted,completed]);
 const out=await node.execute.call(ctx);assert.equal(ctx.calls.filter(c=>c.options.method==='POST').length,1);
 assert.equal(ctx.calls[0].options.body.params.params.language,fields.language==='fr'?'fr':'es');assert.equal(out[0][0].json.completed,true);
});
test('dubbing target is a required primary field',()=>{
 const field=node.description.properties.find(p=>p.name==='language'&&p.displayOptions?.show?.model?.includes('eleven-dubbing'));
 assert.equal(field.required,true);
});

for(const operation of ['get_audio_result','generate_music'])test('audio preserves complete provider body for '+operation,async()=>{
 const body={...completed,trace:'trace-example',response:{...completed.response,usage:{credits:3},future_field:{value:42},url:'https://example.com/not-the-final-alias.wav'}};
 const item=operation==='get_audio_result'?{operation,taskId:'task-1'}:{operation,model:'lyria-3-pro',prompt:'Piano'};
 const ctx=context([item],operation==='get_audio_result'?[body]:[accepted,body]);
 const out=(await node.execute.call(ctx))[0][0].json;
 assert.deepEqual(out.api_response,body);assert.equal(out.url,'https://example.com/final.wav');assert.equal(out.completed,true);
 assert.equal(out.api_response.response.usage.credits,3);assert.equal(out.api_response.response.future_field.value,42);
 assert.equal(out.api_response.headers,undefined);assert.equal(out.api_response.request,undefined);
});
test('pending audio preserves raw body without advertising stale final aliases',async()=>{
 const body={status:'success',response:{id:'task-1',status:'IN_PROGRESS',usage:{credits:3},result:{url:'https://example.com/stale.wav'},completed:true}};
 const ctx=context([{operation:'get_audio_result',taskId:'task-1'}],[body]);const out=(await node.execute.call(ctx))[0][0].json;
 assert.deepEqual(out.api_response,body);assert.equal(out.completed,false);assert.equal(out.url,undefined);assert.equal(out.result,undefined);
});


test('accepted generation replaces generic automatic-retry hint and retains provider metadata',async()=>{
 for(const keepGoing of [false,true]){
  const ctx=context([{operation:'generate_sound_effects',model:'elevenlabs-sfx',prompt:'Mug on table',advanced:{duration:2}}],[],keepGoing);
  ctx.helpers.httpRequestWithAuthentication=async(credential,options)=>{
   ctx.calls.push({credential,options});
   if(options.method==='POST')return accepted;
   throw Object.assign(new Error('Service unavailable - try again later or consider setting this node to retry automatically (in the node settings)'),{description:'Provider maintenance'});
  };
  if(keepGoing){const [[out]]=await node.execute.call(ctx);assert.equal(out.json.task_id,'task-1');assert.equal(out.json.completed,false);assert.match(out.json.error,/Service unavailable/);assert.match(out.json.error,/retrieve the saved task/);assert.doesNotMatch(out.json.error,/retry automatically/);}
  else await assert.rejects(node.execute.call(ctx),e=>e.message.includes('Service unavailable')&&!e.message.includes('retry automatically')&&e.description.includes('task-1')&&e.description.includes('Provider maintenance'));
  assert.deepEqual(ctx.calls.map(c=>c.options.method),['POST','GET']);
 }
});

for(const operation of ['generate_voiceover','text_to_speech'])for(const model of ['seed-tts-3.0','qwen-audio-3.1-tts-next','qwen-audio-3.1-tts-flash'])test(operation+' completes '+model+' using selected controls',async()=>{
 const advanced=model==='seed-tts-3.0'?{voiceId:'multi_male_mpho_v3_uranus_bigtts',instructions:'Speak softly',pitch:0}:model==='qwen-audio-3.1-tts-next'?{audioUrls:'https://example.com/1.wav\nhttps://example.com/2.wav',volume:0}:{voiceId:'longanhuan_v3.1',seed:0};
 const ctx=context([{operation,model,prompt:'Hello',advanced}],[accepted,completed]);
 const out=await node.execute.call(ctx);
 assert.equal(ctx.calls.length,2);assert.equal(ctx.calls[0].options.body.params.model,model);
 const expected={...advanced,prompt:'Hello'};
 if(expected.audioUrls)expected.audioUrls=expected.audioUrls.split('\n');
 assert.deepEqual(ctx.calls[0].options.body.params.params,expected);
 assert.equal(out[0][0].json.url,'https://example.com/final.wav');
});
for(const [model,n] of [['seed-tts-3.0',10000],['qwen-audio-3.1-tts-next',3000]])test(model+' rejects overlong text before submission',async()=>{
 const ctx=context([{operation:'text_to_speech',model,prompt:'x'.repeat(n+1)}],[]);
 await assert.rejects(node.execute.call(ctx),/maximum length/);assert.equal(ctx.calls.length,0);
});

for(const operation of ['generate_voiceover','text_to_speech'])for(const model of ['seed-audio-1.0','seed-audio-1.0-multilingual'])test(operation+' enforces 3000-character prompt limit for '+model,async()=>{
 for(const symbol of ['x','😀']){
  const invalid=context([{operation,model,prompt:symbol.repeat(3001)}],[]);
  await assert.rejects(node.execute.call(invalid),/maximum length/);assert.equal(invalid.calls.length,0);
  const prompt=symbol.repeat(3000),valid=context([{operation,model,prompt}],[accepted,completed]);
  await node.execute.call(valid);assert.equal(valid.calls[0].options.body.params.params.prompt,prompt);
 }
});
for(const keepGoing of [false,true]) test('ambiguous audio submission retains provider context without retry advice '+keepGoing,async()=>{
 const ctx=context([{operation:'generate_sound_effects',model:'elevenlabs-sfx',prompt:'Mug on table',advanced:{duration:2}}],[],keepGoing);
 ctx.helpers.httpRequestWithAuthentication=async(credential,options)=>{ctx.calls.push({credential,options});throw Object.assign(new Error('Gateway timeout - try again later or consider setting this node to retry automatically (in the node settings)'),{description:'Upstream did not acknowledge submission'});};
 if(keepGoing){const [[out]]=await node.execute.call(ctx);assert.equal(out.json.submission_status,'unknown');assert.equal(out.json.task_id,undefined);assert.match(out.json.recovery,/may have accepted/);assert.match(out.json.error,/Gateway timeout/);assert.doesNotMatch(out.json.error,/consider setting/);}
 else await assert.rejects(node.execute.call(ctx),e=>{assert.match(e.message,/Gateway timeout/);assert.doesNotMatch(e.message,/consider setting/);assert.match(e.description,/Submission status is unknown/);assert.match(e.description,/Upstream did not acknowledge/);return true;});
 assert.deepEqual(ctx.calls.map(c=>c.options.method),['POST']);
});
test('audio validation failures do not claim a submission occurred',async()=>{
 const ctx=context([{operation:'generate_sound_effects',model:'elevenlabs-sfx',prompt:' '}],[],true);const [[out]]=await node.execute.call(ctx);assert.equal(ctx.calls.length,0);assert.equal(out.json.submission_status,undefined);assert.equal(out.json.recovery,undefined);
});
for(const [operation,model,input,fields] of [
 ['text_to_speech','qwen-audio-3.1-tts-next',{prompt:'Hello'},{seed:0.5}],
 ['generate_voiceover','qwen-audio-3.1-tts-flash',{prompt:'Hello'},{seed:0.5}],
 ['generate_sound_effects','mirelo-sfx-2.0-text-to-audio',{prompt:'Tap'},{duration:1.5,bitrateKbps:32.5,seed:0.5}],
 ['generate_audio_from_video','mirelo-sfx-2.0-video-to-audio',{videoUrl:'https://example.com/v.mp4'},{duration:1.5,bitrateKbps:32.5,seed:0.5}],
])for(const [key,value] of Object.entries(fields))test(model+' rejects fractional '+key+' before HTTP',async()=>{
 const ctx=context([{operation,model,...input,advanced:{[key]:value}}],[]);await assert.rejects(node.execute.call(ctx),/Invalid range/);assert.equal(ctx.calls.length,0);
});

function versionTwoContext(parameters) {
 const resolved = NodeHelpers.getNodeParameters(node.description.properties, parameters, true, false,
  {name:'Audio', type:'picsartAudio', typeVersion:2, parameters});
 const ctx = context([resolved], [accepted, completed]);
 ctx.getNode = () => ({name:'Audio',type:'picsartAudio',typeVersion:2,parameters:resolved});
 return ctx;
}
function advancedKey(model, operation) {
 const candidates=node.description.properties.filter(p=>p.type==='collection'&&p.displayOptions?.show?.['@version']?.includes(2)&&p.displayOptions.show.model.includes(model)&&p.displayOptions.show.operation.includes(operation));
 assert.equal(candidates.length,1);
 return candidates[0].name;
}
test('version 2 isolates voices and overlapping controls when switching speech models',async()=>{
 const eleven=advancedKey('eleven-v3','text_to_speech'),qwen=advancedKey('qwen-audio-3.1-tts-flash','text_to_speech');
 assert.notEqual(eleven,qwen);
 const parameters={operation:'text_to_speech',model:'qwen-audio-3.1-tts-flash',prompt:'Hello',[eleven]:{voiceId:'JBFqnCBsd6RMkjVDRZzb',stability:0.7},[qwen]:{voiceId:'Emily_v3.1',volume:50,pitch:1}};
 const ctx=versionTwoContext(parameters);await node.execute.call(ctx);
 assert.deepEqual(ctx.calls[0].options.body.params.params,{prompt:'Hello',voiceId:'Emily_v3.1',volume:50,pitch:1});
 const back=versionTwoContext({...parameters,model:'eleven-v3'});await node.execute.call(back);
 assert.deepEqual(back.calls[0].options.body.params.params,{prompt:'Hello',voiceId:'JBFqnCBsd6RMkjVDRZzb',stability:0.7});
});
test('version 2 fresh model selection never submits another model voice',async()=>{
 const old=advancedKey('eleven-v3','text_to_speech');
 const ctx=versionTwoContext({operation:'text_to_speech',model:'qwen-audio-3.1-tts-flash',prompt:'Hello',[old]:{voiceId:'JBFqnCBsd6RMkjVDRZzb'}});
 await node.execute.call(ctx);assert.equal(ctx.calls[0].options.body.params.params.voiceId,undefined);
});
test('version 2 blocks silent migration of legacy Advanced settings before requests',async()=>{
 const ctx=versionTwoContext({operation:'text_to_speech',model:'eleven-v3',prompt:'Hello',advanced:{voiceId:'saved-custom-voice'}});
 await assert.rejects(node.execute.call(ctx),/legacy Advanced settings/);assert.equal(ctx.calls.length,0);
});
test('version 1 preserves existing mapped custom voice and controls',async()=>{
 const ctx=context([{operation:'text_to_speech',model:'eleven-v3',prompt:'Hello',advanced:{voiceId:'saved-custom-voice',stability:0}}],[accepted,completed]);
 await node.execute.call(ctx);assert.equal(ctx.calls[0].options.body.params.params.voiceId,'saved-custom-voice');assert.equal(ctx.calls[0].options.body.params.params.stability,0);
});
test('version 2 separates Seed modes and preserves explicit false values',async()=>{
 const speech=advancedKey('seed-audio-1.5','text_to_speech'),dubbing=advancedKey('seed-audio-1.5','dub_audio');assert.notEqual(speech,dubbing);
 const ctx=versionTwoContext({operation:'dub_audio',model:'seed-audio-1.5',videoUrl:'https://example.com/video.mp4',[speech]:{duration:5},[dubbing]:{includeVideoAndSubtitles:false,targetLanguage:'pt-BR'}});
 await node.execute.call(ctx);assert.equal(ctx.calls[0].options.body.params.params.includeVideoAndSubtitles,false);assert.equal(ctx.calls[0].options.body.params.params.duration,undefined);
});
test('version 2 native guard fixture has a second pre-HTTP guard if legacy metadata is absent',async()=>{
 for(const advanced of [{voiceId:'JBFqnCBsd6RMkjVDRZzb'},{}]){
  const ctx=versionTwoContext({operation:'text_to_speech',model:'qwen-audio-3.1-tts-flash',prompt:'',advanced});
  await assert.rejects(node.execute.call(ctx),Object.keys(advanced).length?/legacy Advanced settings/:/Missing prompt/);
  assert.equal(ctx.calls.length,0);
 }
});
