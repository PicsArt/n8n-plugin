const {test}=require('node:test');
const a=require('node:assert/strict');
const {NodeApiError}=require('n8n-workflow');
const {isTransientResultTransportError:isTransient}=require('../dist/nodes/PicsartGeneration/execute/resultTransportError');
const delay=require('../dist/nodes/PicsartGeneration/execute/pollDelay');
const waits={audio:require('../dist/nodes/PicsartAudio/PicsartAudio.node').waitForAudioResult,video:require('../dist/nodes/PicsartGeneration/unifiedVideo').waitForModelVideo};
const done={status:'success',response:{id:'saved',status:'COMPLETED',result:{url:'https://example.com/media'}}};
function ctx(responses){const calls=[];return {calls,getNode:()=>({name:'Test',type:'test',typeVersion:1,parameters:{}}),helpers:{httpRequestWithAuthentication:async(c,o)=>{calls.push(o);const r=responses.shift();if(r instanceof Error)throw r;if(!r)throw Error('Unexpected request');return r;}}};}
for(const [family,wait] of Object.entries(waits)){
 test(family+' recovers transport interruption with delayed GETs of the same task',async t=>{
  const pauses=[];t.mock.method(delay,'waitBeforeGenerationPoll',async n=>pauses.push(n));
  const wrapped=new NodeApiError({name:'test',type:'test',typeVersion:1,parameters:{}},{code:'ECONNABORTED',message:'timeout'});
  a.equal(isTransient(wrapped),true);
  const c=ctx([wrapped,Object.assign(Error('reset'),{code:'ECONNRESET'}),done]);const out=await wait(c,'saved',10);
  a.equal(out.completed,true);a.deepEqual(pauses,[0,1,2]);a.equal(c.calls.length,3);a.ok(c.calls.every(o=>o.method==='GET'&&o.url.endsWith('/saved/result')));
 });
 test(family+' stops after two transport retries and preserves the last failure',async t=>{
  t.mock.method(delay,'waitBeforeGenerationPoll',async()=>{});const errors=[1,2,3].map(n=>Object.assign(Error('timeout '+n),{code:'ETIMEDOUT'}));const c=ctx([...errors,done]);await a.rejects(wait(c,'saved',300),e=>{a.ok([e.message,...(e.messages||[])].includes(errors[2].message));return true;});a.equal(c.calls.length,3);
 });
 test(family+' never exceeds configured polling bound for transport retry',async t=>{
  t.mock.method(delay,'waitBeforeGenerationPoll',async()=>{});const error=Object.assign(Error('reset'),{code:'ECONNRESET'});const c=ctx([error,done]);await a.rejects(wait(c,'saved',1),e=>{a.ok([e.message,...(e.messages||[])].includes(error.message));return true;});a.equal(c.calls.length,1);
 });
 for(const code of ['401','402','403','404','429','503','ENOTFOUND','CERT_HAS_EXPIRED'])test(family+' does not retry '+code,async()=>{
  const error=Object.assign(Error('provider error'),{httpCode:code});const c=ctx([error,done]);await a.rejects(wait(c,'saved',300),e=>{a.ok([e.message,...(e.messages||[])].includes(error.message));return true;});a.equal(c.calls.length,1);
 });
}
test('transport classification ignores message text and terminates on cyclic causes',()=>{
 const e=new Error('ECONNRESET');e.cause=e;a.equal(isTransient(e),false);a.equal(isTransient({reason:{code:'EAI_AGAIN'}}),true);
});
