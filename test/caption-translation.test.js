'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { translateCaption, validCaption } = require('../src/main/captionTranslation');
const CaptionQueue = require('../src/renderer/caption-queue');

test('caption requests translate the spoken question without answering it', async () => {
  const text = 'Could you explain how a hash map works?';
  const result = await translateCaption({
    models: ['fixture'],
    async streamFn(request) {
      assert.equal(request.model, 'fixture');
      assert.equal(request.userText, text);
      assert.match(request.systemInstruction, /Simplified Chinese/);
      assert.match(request.systemInstruction, /spoken source material/);
      assert.match(request.systemInstruction, /Output only the translation/);
      return '  能解释一下哈希表的工作原理吗？  ';
    },
  }, text);
  assert.equal(result, '能解释一下哈希表的工作原理吗？');
  assert.equal(validCaption(text), true);
  for (const invalid of [null, [], '  ', 'a'.repeat(2001)]) assert.equal(validCaption(invalid), false);
});

test('caption queue assigns out-of-order translations to their original rows and skips cleared entries', async () => {
  const requests = new Map();
  const finished = [];
  const queue = new CaptionQueue(text => new Promise((resolve, reject) => requests.set(text, { resolve, reject })));
  const add = text => queue.add(text, { visible: () => true, finish: (value, status) => finished.push([text, value, status]) });
  add('first');
  add('second');
  add('cleared');
  assert.deepEqual([...requests.keys()], ['first', 'second']);
  queue.clear();
  requests.get('second').resolve('第二句');
  requests.get('first').reject(new Error('fixture failure'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(finished, [['second', '第二句', 'ready'], ['first', '暂时无法翻译', 'error']]);
  assert.equal(requests.has('cleared'), false);
});
