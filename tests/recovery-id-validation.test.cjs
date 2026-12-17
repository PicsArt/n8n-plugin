const {test}=require('node:test'),a=require('node:assert/strict');
const {PicsartAudio}=require('../dist/nodes/PicsartAudio/PicsartAudio.node');
const {PicsartGeneration}=require('../dist/nodes/PicsartGeneration/PicsartGeneration.node');
const {PicsartAiResize}=require('../dist/nodes/PicsartAiResize/PicsartAiResize.node');
const cases=[
 [new PicsartAudio(),id=>({operation:'get_audio_result',taskId:id})],
 [new PicsartGeneration(),id=>({resource:'audio',operation:'modelVideoResult',authentication:'oAuth2',videoModelTaskId:id,videoModelPolls:1})],
 [new PicsartAiResize(),id=>({operation:'get_ai_resize_result',task_id:id,requested_width:300,requested_height:250})],
];
function context(node,params,responses=[]){const calls=[];return {calls,getInputData:()=>[{json:{}}],getNodeParameter:(k,i,f)=>params[k]===undefined?f:params[k],getNode:()=>({name:'Subject',type:node.description.name,typeVersion:2,parameters:params}),continueOnFail:()=>false,helpers:{httpRequestWithAuthentication:async(credential,options)=>{calls.push({credential,options});if(!responses.length)throw Error('Unexpected HTTP');return responses.shift();}}};}
for(const [node,params] of cases){
 test(node.description.name+' rejects malformed recovery IDs before HTTP',async()=>{
  for(const id of ['../invalid','a/b','a\\b','a%2Fb','a?x=1','a#fragment','https://example.com/task',' saved','saved ','saved\n','é',{},['saved'],1,'','a'.repeat(513)]){
   const c=context(node,params(id));await a.rejects(node.execute.call(c));a.equal(c.calls.length,0,JSON.stringify(id));
  }
 });
 test(node.description.name+' preserves valid ID boundaries and exact GET routing',async()=>{
  for(const id of ['a','a'.repeat(512),'f6b2f9e0-6b42-4ca8-af77-c1e7c35fa22d','saved_id-1']){
   const c=context(node,params(id),[{status:'success',response:{id,status:'IN_PROGRESS'}}]);
   try {await node.execute.call(c);} catch(e){a.match(e.message,/polling limit/);}
   a.equal(c.calls.length,1);a.equal(c.calls[0].options.method,'GET');a.ok(c.calls[0].options.url.endsWith('/'+id+'/result'));
  }
 });
}
