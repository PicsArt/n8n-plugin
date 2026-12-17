const {test}=require('node:test'),assert=require('node:assert/strict');
const cases=[['executeText2Image','count'],['executeText2Sticker','count'],['executePaintingEdit','paintingEditCount']];
for(const [name,key] of cases){
 const execute=require('../dist/nodes/PicsartGeneration/execute/'+name)[name];
 function fixture(value){const calls=[];const values={prompt:'Fixture',paintingEditPrompt:'Fixture',paintingEditImageUrl:'https://example.com/source.png',[key]:value};return {calls,context:{getNodeParameter:(k,i,f)=>Object.hasOwn(values,k)?values[k]:f,getNode:()=>({name:'Fixture',type:'test',typeVersion:1,parameters:{}}),helpers:{httpRequestWithAuthentication:async(_,request)=>{calls.push(request);throw Error('fixture-stop-after-first-request');}}}};}
 for(const value of [NaN,Infinity,-Infinity,0,11,1.5,'1.5',' ',true,false,[],{},'0x2'])test(name+' rejects count '+String(value)+' before submission',async()=>{const f=fixture(value);await assert.rejects(execute(f.context,0,[]));assert.equal(f.calls.length,0);});
 for(const value of [1,10,'1',' 2 ','10.0','1e0'])test(name+' accepts decimal integer count '+value+' at request boundary',async()=>{const f=fixture(value);await assert.rejects(execute(f.context,0,[]));assert.equal(f.calls.length,1);const body=f.calls[0].body;if(name==='executeText2Image')assert.equal(body.count,Number(value));if(name==='executePaintingEdit')assert.match(body.toString(),new RegExp('name="count"\\r\\n\\r\\n'+Number(value)+'\\r\\n'));});
}
