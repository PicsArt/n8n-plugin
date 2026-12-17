const {test}=require('node:test');
const assert=require('node:assert/strict');
for (const stem of ['Speech','Sound']) {
 const execute=require('../dist/nodes/PicsartGeneration/execute/executeText2'+stem)['executeText2'+stem];
 for (const failure of ['download','binary']) test(`legacy ${stem}: ${failure} failure preserves accepted task without resubmitting`,async()=>{
  const calls=[];const output=[];
  const params={text2SpeechText:'Hello',text2SpeechModel:'fixture',text2SoundPrompt:'Rain',text2SoundModel:'fixture'};
  const context={getNode:()=>({name:'Legacy audio',type:'test',typeVersion:1,parameters:{}}),getNodeParameter:(name,index,fallback)=>params[name]??fallback,helpers:{
   httpRequestWithAuthentication:async(credential,request)=>{calls.push(request);return request.method==='POST'?{inference_id:'accepted-audio-123'}:{status:'completed',data:[{url:'https://fixture.invalid/completed.mp3'}]};},
   httpRequest:async()=>{if(failure==='download')throw new Error('Download connection reset');return Buffer.from('synthetic media');},
   prepareBinaryData:async()=>{throw new Error('Binary storage unavailable');}
  }};
  await assert.rejects(()=>execute(context,0,output),error=>{
   assert.match(error.message,/accepted-audio-123/);assert.match(error.message,/do not resubmit generation automatically/);assert.match(error.message,failure==='download'?/Download connection reset/:/Binary storage unavailable/);return true;
  });
  assert.deepEqual(calls.map(x=>x.method),['POST','GET']);assert.equal(output.length,0);
 });
}
