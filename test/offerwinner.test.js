const {test}=require('node:test');
const assert=require('node:assert/strict');
const pkg=require('../package.json');
test('OfferWinner package, setup metadata and old installation identification agree',()=>{
  assert.equal(pkg.productName,'OfferWinner');
  assert.equal(pkg.build.productName,pkg.productName);
  assert.equal(pkg.name,'offerwinner');
  assert.equal(pkg.build.appId,'com.offerwinner.desktop');
  assert.equal(require('../package-lock.json').packages[''].name,pkg.name);
  const script=require('node:fs').readFileSync('tools/Install-Windows.ps1','utf8');
  for(const id of ['com.interview.copilot',pkg.build.appId])assert.ok(script.includes(id));
});

test('Gemini retries a rejected optional budget and decodes fragmented UTF-8 without placing keys in URLs', async t=>{
  const calls=[];
  const bytes=Buffer.from('data: {"candidates":[{"content":{"parts":[{"text":"中"},{"text":"文"}]}}]}');
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.ok(!url.includes('fixture-key'));
    assert.equal(options.headers['x-goog-api-key'],'fixture-key');
    calls.push(JSON.parse(options.body));
    if(calls.length===1)return new Response('',{status:400});
    return new Response(new ReadableStream({start(stream){
      for(const value of bytes)stream.enqueue(Uint8Array.of(value));
      stream.close();
    }}));
  });
  const output=[];
  const result=await require('../src/main/gemini').generateAnswerStream({
    apiKey:'fixture-key',model:'demo',userText:'sample',onStart:()=>output.push('start'),onChunk:v=>output.push(v)
  });
  assert.equal(result,'中文');
  assert.deepEqual(output,['start','中','文']);
  assert.equal(calls[0].generationConfig.thinkingConfig.thinkingBudget,0);
  assert.equal(calls[1].generationConfig.thinkingConfig,undefined);
});

test('provider retry waits can be cancelled before the next network call',async()=>{
  const {generateWithFallback,GenError}=require('../src/main/llm');
  const controller=new AbortController();
  let count=0;
  const pending=generateWithFallback({models:['one','two'],signal:controller.signal,streamFn:async()=>{
    count++;throw new GenError(503,'busy');
  }});
  setImmediate(()=>controller.abort());
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(count,1);
});

test('credential fields and controls remain in the workspace, with no duplicate ids',()=>{
  const page=require('node:fs').readFileSync('src/renderer/index.html','utf8');
  const ids=Array.from(page.matchAll(/\sid="([^"]+)"/g),entry=>entry[1]);
  for(const id of ['setProvider','setGemini','setOllamaURL','setOpenai','setDeepgram','setDeepseek','setModel','saveModelCredentials'])assert.equal(ids.filter(key=>key===id).length,1);
});
