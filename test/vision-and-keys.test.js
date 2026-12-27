'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { encode, decode } = require('../src/main/keyStore');
const { localVision } = require('../src/main/localVision');
const { solve, solveScreenshot } = require('../src/main/deepseekCoding');
const { readScreenText } = require('../src/main/screenText');
const { codingCommentRule } = require('../src/main/codingLanguage');

test('international coding keeps Chinese explanations and requires English comments across engines', async t => {
  const prompts = [];
  t.mock.method(global, 'fetch', async (_, options) => {
    prompts.push(JSON.parse(options.body).messages[0].content);
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
  });
  const commentRule = codingCommentRule('intl', 'zh-CN');
  assert.match(commentRule, /all code comments and docstrings in English/);
  assert.equal(codingCommentRule(undefined, 'en'), commentRule);
  assert.equal(codingCommentRule(undefined, 'zh-CN'), '');
  const settings = { deepseekApiKey: 'fixture', answerLanguage: 'zh', commentRule };
  const input = { question: 'Example', images: [], model: 'local' };
  await solve(input, settings, {});
  await solveScreenshot('/9j/test', settings, {});
  await localVision(input, commentRule);
  for (const prompt of prompts.slice(0, 2)) assert.match(prompt, /Write the explanation in Chinese/);
  for (const prompt of prompts) assert.ok(prompt.includes(commentRule));

  const domestic = codingCommentRule('cn', 'en');
  assert.equal(domestic, '');
  await solve(input, { ...settings, commentRule: domestic }, {});
  await localVision(input, domestic);
  assert.equal(prompts.length, 5);
  assert.equal(prompts[3], prompts[0].replace('\n' + commentRule, ''));
  assert.equal(prompts[4], prompts[2].replace('\n' + commentRule, ''));
});

test('screen OCR rejects missing, malformed and oversized captures before launching recognition', async () => {
  for (const input of [undefined, '', 'not JPEG', '/9j/\ninvalid', '/9j/' + 'A'.repeat(4000000)]) {
    await assert.rejects(readScreenText(input), /Invalid screenshot/);
  }
});

test('DeepSeek coding sends only the selected text to the official endpoint', async t => {
  const settings = { deepseekApiKey: 'fixture', jobDescription: 'private fixture' };
  assert.throws(() => solve({ question: 'q', images: ['anything'] }, settings, {}));
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.messages[1].content, 'q');
    assert.ok(!options.body.includes('private fixture'));
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
  });
  assert.equal(await solve({ question: 'q', images: [] }, settings, {}), 'ok');
});

test('screenshot solve sends the captured pixels to DeepSeek Flash without history', async t => {
  const settings = { deepseekApiKey: 'fixture', deepseekModel: 'text-only', jobDescription: 'unrelated profile' };
  await assert.rejects(solveScreenshot('not an image', settings, {}), /Invalid screenshot/);
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.messages.length, 2);
    assert.deepEqual(body.messages[1].content[1], {type:'image_url', image_url:{url:'data:image/jpeg;base64,/9j/test'}});
    assert.ok(!options.body.includes('unrelated profile'));
    return new Response('data: {"choices":[{"delta":{"content":"an answer"}}]}\n\n');
  });
  assert.equal(await solveScreenshot('/9j/test', settings, {}), 'an answer');
});

test('legacy keys round trip without plaintext fields and insecure storage fails closed', () => {
  const vault = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() };
  const legacy = { provider: 'gemini', geminiApiKey: 'test-value' };
  const disk = encode(legacy, vault);
  assert.equal(disk.geminiApiKey, undefined);
  assert.deepEqual(decode(disk, vault), legacy);
  assert.throws(() => encode(legacy, { ...vault, isEncryptionAvailable: () => false }));
});

test('screenshot follow-up carries the previous pixels, response and selected language', async t => {
  t.mock.method(global,'fetch',async (_url,options)=>{
    const content=JSON.parse(options.body).messages[1].content;
    assert.match(content[0].text,/Use Java for code/);
    assert.match(content[0].text,/previous code fixture/);
    assert.deepEqual(content.slice(1).map(x=>x.image_url.url),['data:image/jpeg;base64,/9j/prev','data:image/jpeg;base64,/9j/next']);
    return new Response('data: {"choices":[{"delta":{"content":"corrected"}}]}\n\n');
  });
  await solveScreenshot('/9j/next',{deepseekApiKey:'test'}, {}, 'Java',{jpeg:'/9j/prev',answer:'previous code fixture'});
});

test('vision streams from the fixed loopback endpoint with redirects disabled', async t => {
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(options.redirect, 'error');
    assert.equal(JSON.parse(options.body).messages[1].content[1].type, 'image_url');
    return new Response('data: {"choices":[{"delta":{"content":"solution"}}]}\n\n');
  });
  assert.equal(await localVision({ model: 'local', images: ['/9j/test'], question: 'solve' }), 'solution');
  await assert.rejects(localVision({ images: ['invalid'], model: 'local', question: 'solve' }));
});

test('image, OCR and review carry the active preferences and only relevant context', async t => {
  const { screenInstructions } = require('../src/main/deepseekCoding');
  const languages = require('../src/shared/code-languages');
  const settings = {deepseekApiKey:'fixture', answerLanguage:'zh'};
  const context = {transcript:'Interviewer: Road C–B is closed.', supplement:'List the route.', guidance:'Give two edge cases first.'};
  const bodies = [];
  t.mock.method(global, 'fetch', async (_url, options) => {
    bodies.push(JSON.parse(options.body).messages);
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
  });
  for (const language of ['C#','R','Ruby','Kotlin','Swift']) {
    assert.ok(languages.includes(language));
    const instructions = screenInstructions(language, undefined, context);
    await solveScreenshot('/9j/test', settings, {}, language, undefined, context);
    await solve({question:instructions+'\nCurrent OCR: sample', guidance:context.guidance}, settings, {});
    await solve({question:'Review the preceding solution.', language, guidance:context.guidance}, settings, {});
    const [image, ocr, review] = bodies.splice(0);
    for (const request of [image, ocr, review]) {
      assert.ok(JSON.stringify(request).includes('quote the exact condition from your code'));
      assert.ok(request[0].content.includes('in Chinese'));
      assert.ok(request[0].content.includes(context.guidance));
      assert.ok(JSON.stringify(request).includes('Use '+language+' for code'));
    }
    for (const text of [image[1].content[0].text, ocr[1].content]) {
      assert.ok(text.includes(context.transcript) && text.includes(context.supplement));
      assert.match(text,/selected programming language from the editor toolbar/);
      assert.ok(text.includes('Use '+language+' for code when the current editor selection is absent or unreadable'));
    }
  }
  await solveScreenshot('/9j/test', { ...settings, answerLanguage:'en' }, {}, 'Java');
  assert.match(bodies[0][0].content, /in English/);
  assert.ok(!JSON.stringify(bodies[0]).includes(context.guidance));
});
