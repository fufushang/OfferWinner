'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {generateAnswerStream} = require('../src/main/openaiCompat');

test('managed DeepSeek uses its authenticated transport without a local provider key', async () => {
  const response = await generateAnswerStream({
    model:'deepseek-flash', systemInstruction:'fixture', userText:'question',
    managedRequest:async (body) => {
      assert.equal(body.messages[1].content, 'question');
      assert.equal(body.stream, true);
      return new Response('data: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n');
    },
  });
  assert.equal(response, 'answer');
});

test('a managed answer stream must finish before its partial text is accepted', async () => {
  await assert.rejects(generateAnswerStream({
    model:'deepseek-flash', systemInstruction:'fixture', userText:'question',
    managedRequest:async () => new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'),
  }), /interrupted/);
});

test('managed voice refreshes the ticket on reconnect and stops pending ticket use after pause', async () => {
  const sockets = [], timers = [];
  class Socket {
    static OPEN = 1;
    constructor(url, protocols) { this.url = url; this.protocols = [...protocols]; sockets.push(this); }
    close() { this.onclose({code:1000}); }
  }
  const env = {window:{}, WebSocket:Socket, URLSearchParams, setTimeout:callback=>{timers.push(callback);return 1;},
    clearTimeout(){}, clearInterval(){}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/renderer/deepgram.js'), 'utf8'),env);
  const settle = () => new Promise(resolve=>setImmediate(resolve));
  let issues = 0;
  const voice = new env.window.DeepgramLive({language:'zh', managedVoice:async()=>({url:'ws://127.0.0.1/managed/voice',ticket:'ticket-'+ ++issues})});
  voice.connect();
  await settle();
  assert.deepEqual(sockets[0].protocols,['interview-audio','ticket-1']);
  assert.match(sockets[0].url,/language=zh&sample_rate=16000$/);
  sockets[0].onclose({code:1006});
  timers.shift()();
  await settle();
  assert.deepEqual(sockets[1].protocols,['interview-audio','ticket-2']);
  voice.close();
  voice.connect();
  voice.close();
  await settle();
  assert.equal(sockets.length,2);
});
