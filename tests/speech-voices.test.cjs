const {test}=require('node:test');
const assert=require('node:assert/strict');
const {speechVoices}=require('../dist/nodes/PicsartAudio/speechVoices.js');
const envelope=(items,nextCursor=null)=>({status:'success',response:{status:'COMPLETED',result:{items,nextCursor}}});
test('catalog follows cursor, filters Seed model and deduplicates IDs',async()=>{
 const calls=[];const pages=[envelope([{id:'b',name:'Blair',tags:['en']}],'page2'),envelope([{id:'b',name:'Blair'},{id:'a',name:'Alex',tags:['en']}])];
 const voices=await speechVoices(async options=>{calls.push(options);return pages.shift();},'seed-tts-3.0');
 assert.deepEqual(voices.map(v=>v.value),['a','b']);assert.equal(calls[0].body.params.modelId,'seed-tts-3.0');assert.equal(calls[1].body.params.cursor,'page2');assert.ok(calls.every(c=>c.url==='https://api.picsart.com/workflows/bytedance/v1/catalog/voices/execute'));
});
test('Qwen endpoint is fixed and does not inherit Seed filter',async()=>{
 await speechVoices(async options=>{assert.equal(options.url,'https://api.picsart.com/workflows/qwen/v1/catalog/voices/execute');assert.deepEqual(options.body.params,{limit:100});return envelope([]);},'qwen-audio-3.1-tts-flash');
});
for(const model of ['unknown','__proto__','constructor'])test('unsupported catalog fails before network '+model,async()=>{
 let calls=0;await assert.rejects(speechVoices(async()=>{calls++;},model),/No voice catalog/);assert.equal(calls,0);
});
test('repeated cursor fails rather than returning partial options',async()=>{
 let calls=0;await assert.rejects(speechVoices(async()=>{calls++;return envelope([],'repeat');},'seed-tts-3.0'),/pagination/);assert.equal(calls,2);
});
for(const bad of [{status:'success',response:{status:'IN_PROGRESS'}},envelope([{id:'bad'}]),{status:'error'}])test('malformed or pending catalog fails',async()=>{
 await assert.rejects(speechVoices(async()=>bad,'qwen-audio-3.1-tts-flash'));
});
const {PicsartAudio}=require('../dist/nodes/PicsartAudio/PicsartAudio.node.js');
for(const version of [1,2])for(const model of ['seed-tts-3.0','qwen-audio-3.1-tts-flash'])test(model+' v'+version+' native option method uses OAuth and preserves voice IDs',async()=>{
 const node=new PicsartAudio();const advanced=node.description.properties.find(p=>p.type==='collection'&&p.displayOptions?.show?.model?.includes(model)&&p.displayOptions.show['@version'].includes(version));const voice=advanced.options.find(p=>p.name==='voiceId');
 assert.equal(voice.type,'options');assert.equal(voice.typeOptions.loadOptionsMethod,'getSpeechVoices');assert.deepEqual(voice.typeOptions.loadOptionsDependsOn,['model']);
 let calls=0;const context={getCurrentNodeParameter:()=>model,helpers:{httpRequestWithAuthentication:async(credential,options)=>{calls++;assert.equal(credential,'picsartOAuth2Api');assert.ok(options.url.endsWith('/catalog/voices/execute'));return envelope([{id:voice.default,name:'Default voice',tags:['en']}]);}}};
 const options=await node.methods.loadOptions.getSpeechVoices.call(context);assert.equal(calls,1);assert.deepEqual(options,[{name:'Default voice (en)',value:voice.default}]);
});
