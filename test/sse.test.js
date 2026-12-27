const {test}=require('node:test');
const assert=require('node:assert/strict');
const {deltaFromSSEData}=require('../src/main/openaiCompat');
for(const [description,frame,text] of [
  ['plain delta',{content:'answer'},'answer'],
  ['ignore private reasoning',{reasoning_content:'hidden'},''],
  ['ignore missing content',{content:null},''],
  ['ignore non-text fragments',{content:[]},'']
]){
  test(description,()=>assert.equal(deltaFromSSEData(JSON.stringify({choices:[{delta:frame}]})),text));
}
test('ignore stream end, empty and malformed payloads',()=>{
  for(const input of ['[DONE]','','{broken','null'])assert.equal(deltaFromSSEData(input),'');
});
const {generateAnswerStream} = require('../src/main/openaiCompat');
const official = 'https://api.deepseek.com/chat/completions';

function streamFixture(t, frames) {
  let sent;
  t.mock.method(globalThis,'fetch',async (_url, options)=>{
    sent = JSON.parse(options.body);
    return new Response(frames.map(f=>'data: '+JSON.stringify(f)+'\r\n').join('')+'data: [DONE]\r\n');
  });
  return ()=>sent;
}

test('DeepSeek length-only reasoning cannot finish as an empty successful answer',async t=>{
  streamFixture(t,[{choices:[{delta:{reasoning_content:'internal'},finish_reason:'length'}]}]);
  const chunks=[];
  await assert.rejects(generateAnswerStream({model:'deepseek-flash',onChunk:c=>chunks.push(c)}),/长度上限/);
  assert.deepEqual(chunks,[]);
});

test('empty stop and errors embedded in HTTP 200 reject',async t=>{
  for(const [frame,pattern] of [[{choices:[{delta:{content:' '},finish_reason:'stop'}]},/没有可显示/],[{error:{code:'unavailable'}},/服务在输出/]]){
    streamFixture(t,[frame]);
    await assert.rejects(generateAnswerStream({model:'deepseek-flash'}),pattern);
    t.mock.restoreAll();
  }
});

test('direct answers scope the thinking option to the official flash model',async t=>{
  const read=streamFixture(t,[{choices:[{delta:{content:'first'}}]},{choices:[{delta:{content:' answer'},finish_reason:'stop'}]}]);
  for (const [baseURL,model,directAnswer,disabled] of [[official,'deepseek-flash',true,true],[official,'deepseek-flash',false,false],[official,'custom',true,false],['http://localhost:11434/v1/chat/completions','deepseek-flash',true,false]]) {
    const chunks=[];
    assert.equal(await generateAnswerStream({baseURL,model,directAnswer,onChunk:c=>chunks.push(c)}),'first answer');
    assert.deepEqual(chunks,['first',' answer']);
    assert.deepEqual(read().thinking,disabled?{type:'disabled'}:undefined);
  }
});
