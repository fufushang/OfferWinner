const {test}=require('node:test');
const check=require('node:assert/strict');
const llm=require('../src/main/llm');

for(const [description,errors,retries,order] of [
  ['use the preferred model',[],0,['primary']],
  ['skip unavailable provider',[503],0,['primary','backup']],
  ['retry a rate limit before switching',[429,429],1,['primary','primary','backup']],
  ['non-retryable errors advance immediately',[400],3,['primary','backup']]
]){
  test(description,async()=>{
    const trace=[];
    const started=[];
    const result=await llm.generateWithFallback({
      models:['primary','backup'],retries,
      onStart:id=>started.push(id),
      streamFn:async call=>{
        trace.push(call.model);
        const status=errors.shift();
        if(status)throw new llm.GenError(status,'unavailable');
        call.onStart();
        return 'ok';
      }
    });
    check.deepEqual(trace,order);
    check.deepEqual(started,[order.at(-1)]);
    check.deepEqual(result,{model:order.at(-1),text:'ok'});
  });
}
test('last failure is returned after each candidate rejects the request',async()=>{
  await check.rejects(llm.generateWithFallback({models:['p','q'],streamFn:async({model})=>{
    throw new llm.GenError(400,model);
  }}),{status:400,message:'q'});
});
for(const abort of [true,false]){
  test(abort?'abort stops fallback':'no duplicate output after acknowledged start',async()=>{
    let calls=0;
    const failure=abort?Object.assign(Error(),{name:'AbortError'}):new llm.GenError(503,'late');
    const pending=llm.generateWithFallback({models:['one','two'],streamFn:async request=>{
      calls++;
      if(!abort)request.onStart();
      throw failure;
    }});
    await check.rejects(pending,e=>e===failure);
    check.equal(calls,1);
  });
}
