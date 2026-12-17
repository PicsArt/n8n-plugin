const {test}=require('node:test');
const assert=require('node:assert/strict');
const {NodeHelpers,NodeApiError}=require('n8n-workflow');
const {PicsartVideo}=require('../dist/nodes/PicsartVideo/PicsartVideo.node');
const {numericInput,optionalNumericInput}=require('../dist/nodes/numericInput');
const {httpStatus}=require('../dist/nodes/httpStatus');
test('legacy saved Highlights object does not crash n8n parameter loading',()=>{
 const description=new PicsartVideo().description;
 for(const disabled of [true,false]) {
 const node={typeVersion:1,disabled};
 const parameters={operation:'Video Highlights',mode:'simple',trimSegments:{segment:{start:0,end:1000}}};
 const result=NodeHelpers.getNodeParameters(description.properties,parameters,true,false,node,description);
 assert.ok(result);assert.equal(description.properties.some(p=>p.name==='trimSegments'),false);
 assert.deepEqual(result.highlightSegments,{});
 }
});
test('numeric mapping rejects coercion hazards and preserves optional absence',()=>{
 for(const value of ['', ' ',true,false,[],[42],{},null,undefined,'0x10','Infinity']) assert.ok(Number.isNaN(numericInput(value)));
 assert.equal(numericInput(' 5000 '),5000);assert.equal(numericInput('0.5625'),0.5625);
 assert.equal(optionalNumericInput(null),undefined);assert.equal(optionalNumericInput(undefined),undefined);
});
test('real n8n NodeApiError status is recognized alongside transport shapes',()=>{
 const e=new NodeApiError({name:'test',parameters:{}},{message:'missing'},{httpCode:'404'});
 assert.equal(httpStatus(e),404);
 for(const e of [{statusCode:404},{response:{status:404}},{httpCode:404}])assert.equal(httpStatus(e),404);
 for(const e of [null,{},new Error('404'),{httpCode:'bogus'}])assert.equal(httpStatus(e),undefined);
});
