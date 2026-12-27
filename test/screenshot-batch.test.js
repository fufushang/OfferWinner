'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {solveScreenshot,screenImages}=require('../src/main/deepseekCoding');
test('three rounds retain page order and bound image count',async t=>{
  const images=n=>Array.from({length:n},(_,i)=>'/9j/'+i+'AAA');
  const history=[{images:images(2),answer:'first response'},{images:images(1),answer:'second response'}];
  t.mock.method(global,'fetch',async(_,opts)=>{
    const content=JSON.parse(opts.body).messages[1].content;
    assert.match(content[0].text,/first response[\s\S]*second response/);
    assert.deepEqual(content.slice(1).map(p=>p.image_url.url.split(',')[1]),[...images(2),...images(1),...images(3)]);
    return new Response('data: {"choices":[{"delta":{"content":"verified"}}]}\n\n');
  });
  assert.equal(await solveScreenshot(images(3),{deepseekApiKey:'fixture'}, {}, 'Python',history),'verified');
  assert.throws(()=>screenImages(images(4)),/three/);
  await assert.rejects(solveScreenshot(images(1),{}, {},'Python',[...history,history[0]]),/Too many/);
});

test('image mode retains the original pixels and annotates only current pages in order', async () => {
  const images = ['/9j/AAAA', '/9j/BBBB', '/9j/CCCC'];
  const history = [{images:['/9j/DDDD'],answer:'prior'}];
  const seen = [];
  let content;
  const streaming = {
    async readScreenText(image, signal) {
      assert.ok(signal instanceof AbortSignal);
      seen.push(image);
      if (image === images[1]) throw Error('OCR unavailable');
      return image === images[0] ? 'First question' : 'Last question';
    },
    async managedRequest(body) {
      content = body.messages[1].content;
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
    },
  };
  await solveScreenshot(images, {}, streaming, 'Python', history);
  assert.deepEqual(seen, images);
  assert.deepEqual(content.slice(1).map(p=>p.image_url.url.split(',')[1]), [...history[0].images,...images]);
  assert.match(content[0].text,/Current page 1 OCR:\nFirst question[\s\S]*Current page 3 OCR:\nLast question/);
  assert.doesNotMatch(content[0].text,/Current page 2 OCR/);
});

test('OCR failure preserves image-only requests while user cancellation stops submission', async () => {
  let requests = 0;
  const control = new AbortController();
  const streaming = {
    signal: control.signal,
    async readScreenText() { throw Error('OCR timeout'); },
    async managedRequest(body) {
      requests++;
      assert.doesNotMatch(body.messages[1].content[0].text,/Current page 1 OCR/);
      assert.equal(body.messages[1].content[1].type,'image_url');
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
    },
  };
  assert.equal(await solveScreenshot('/9j/AAAA', {}, streaming), 'ok');
  streaming.readScreenText = async () => { control.abort(); return 'page'; };
  await assert.rejects(solveScreenshot('/9j/AAAA', {}, streaming), {name:'AbortError'});
  assert.equal(requests, 1);
});
