'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {accountClient} = require('../src/main/accounts');
const {buildPrompt, useFastSpeech} = require('../src/main/prompt');

test('live prompt puts constraints before one copy of a multi-part question and preserves supporting facts', () => {
  const {systemInstruction, userText} = buildPrompt({
    live:true, question:'怎么优化查询？', maxChars:500, answerLanguage:'zh',
    transcript:'Interviewer: 禁止添加缓存。\nCandidate: 用索引\nInterviewer: 怎么\nInterviewer: 优化查询？',
    profile:'使用中文', context:'P99 下降 230 ms', jobDescription:'后台开发',
  });
  assert.match(systemInstruction,/首行.*结论/);
  assert.match(systemInstruction,/后台开发/);
  assert.match(userText,/230 ms/);
  assert.match(userText,/禁止添加缓存/);
  assert.match(userText,/Candidate: 用索引/);
  assert.equal(userText.split('怎么').length,2);
  assert.equal(useFastSpeech('怎么优化查询？',systemInstruction,userText),true);
  for (const question of ['请手写二分查找', '更正，假设不能新增索引', 'Prove the time complexity']) {
    assert.equal(useFastSpeech(question,systemInstruction,userText),false);
  }
  assert.equal(useFastSpeech('为什么？','Explain the key reasoning and relevant trade-offs.',userText),false);
  assert.equal(useFastSpeech('为什么？','', 'a'.repeat(12001)),false);
});

test('interview start retries a timeout once, never retries access denial or status checks', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'interview-start-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,'account.token'),'fixture');
  const client = accountClient(dir,{decryptString:b=>b.toString()},'http://127.0.0.1:18745');
  const calls = [];
  let deny = false;
  t.mock.method(global,'fetch',async (url, options) => {
    calls.push(options.headers['X-Interview-Run']);
    if (deny) return Response.json({error:'Denied'}, {status:403});
    throw new DOMException('timeout','TimeoutError');
  });
  await assert.rejects(client.interviewAccess(true), /Account service unavailable/);
  assert.equal(calls.length,2);
  assert.ok(calls[0] && calls[0] === calls[1]);
  assert.equal(client.hasTrial(),false);
  await assert.rejects(client.interviewAccess(false), /Account service unavailable/);
  assert.equal(calls.length,3);
  deny = true;
  await assert.rejects(client.interviewAccess(true), /Denied/);
  assert.equal(calls.length,4);
  assert.notEqual(calls[0],calls[3]);
});

function harness() {
  const app = fs.readFileSync(path.join(__dirname,'../src/renderer/app.js'),'utf8');
  const state = {questions:{open:true},settings:{autoAnswer:true},listening:true};
  let now = 20000;
  const sys = {attempt:{lastSignalAt:now-800}};
  const sent = [];
  let pending;
  const ctx = vm.createContext({
    state, Date:{now:()=>now}, debugTurn:false, document:{body:{dataset:{}}},
    $:()=>({hidden:true,open:false}), captureChannels:{sys},
    clearTimeout:()=>{pending=null},setTimeout:(call,delay)=>{pending={call,delay}},
    triggerGenerate:()=>sent.push(state.questions.latest.id),
  });
  vm.runInContext(app.slice(app.indexOf('function isQuestion('),app.indexOf('function avatarEl(')) +
    app.slice(app.indexOf('function scheduleAuto('),app.indexOf('async function listInputDevices(')),ctx);
  return {state,sys,ctx,sent,delay:()=>pending?.delay,
    schedule(text,id,final=true) {
      state.questions.latest = {text,id};
      ctx.scheduleAuto('interviewer',final);
    },
    run() { const job = pending; pending=null; now+=job.delay; job.call(); },
  };
}

test('auto interview handles Chinese ASR spaces, short questions, repeated finishes and late corrections', () => {
  const h = harness();
  h.schedule('怎么 保证 幂等','a');
  assert.equal(h.delay(),0);
  h.run();
  h.schedule('怎么保证幂等','a'); h.run();
  h.schedule('补充一下，不能用缓存','b'); h.run();
  assert.deepEqual(h.sent,['a','b']);
  for (const text of ['谢谢', '接下来我介绍一下团队', '请问', '我想问一下','How would you handle the']) {
    h.schedule(text,text); h.run();
  }
  assert.deepEqual(h.sent,['a','b']);
});

test('a self introduction allows time for the second speech endpoint and still answers a standalone request', () => {
  const h = harness();
  const intro = '请简单介绍一下你自己';
  h.schedule(intro, 'intro');
  assert.ok(h.delay() > 710);
  h.schedule(intro+'以及最近负责的项目','intro');
  h.run();
  assert.deepEqual(h.sent,['intro']);
  h.schedule(intro, 'next');
  h.run();
  assert.deepEqual(h.sent,['intro','next']);
});

test('a late continuation can update an auto-answer once after the first request finishes', () => {
  const h = harness();
  h.schedule('请介绍一下你自己','first'); h.run();
  h.state.generating = true;
  h.schedule('请介绍一下你自己以及最近负责的项目','first'); h.run();
  assert.ok(h.state.queuedAuto);
  h.state.generating = false;
  h.ctx.maybeAutoAnswer(h.state.queuedAuto);
  h.ctx.maybeAutoAnswer(h.state.queuedAuto);
  assert.deepEqual(h.sent,['first','first']);
});

test('new voice, interim results, pause, manual changes and a busy answer cannot launch a stale request', () => {
  const h = harness();
  h.schedule('What is a transaction?', 'q',false);
  h.sys.attempt.lastSignalAt=20000;
  h.run();
  assert.ok(h.delay()>0);
  h.state.questions.interim={text:'correction'}; h.run();
  h.state.questions.interim=null;
  h.schedule('如何处理超时','b'); h.state.generating=true; h.run();
  assert.equal(h.state.queuedAuto.id,'b');
  h.state.generating=false;
  h.state.questions.latest={id:'new',text:'How do you recover?'};
  h.ctx.maybeAutoAnswer(h.state.queuedAuto);
  h.schedule('如何处理异常','c'); h.state.listening=false; h.run();
  assert.deepEqual(h.sent,[]);
});

test('fast path binds the saved token to the verified account without another profile request', async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'live-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const client = accountClient(dir,{isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'os',
    encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}, 'http://127.0.0.1:18745');
  const sent=[];
  t.mock.method(global,'fetch',async(url,opt)=>{
    sent.push([new URL(url).pathname,opt.headers['X-Interview-Task']]);
    return Response.json({email:'qa@example.invalid',accountId:'a'.repeat(32),token:'1'.repeat(43)});
  });
  const {storageId}=await client('login',{});
  await client.spokenAnswer(storageId,{},undefined,true);
  await client.spokenAnswer(storageId,{},undefined,false);
  await assert.rejects(client.spokenAnswer('b'.repeat(64),{},undefined,true),/Account changed/);
  fs.writeFileSync(path.join(dir,'account.token'),'2'.repeat(43));
  await assert.rejects(client.spokenAnswer(storageId,{},undefined,true),/Account changed/);
  assert.deepEqual(sent,[['/login',undefined],['/managed/deepseek','live-interview'],['/managed/deepseek',undefined]]);
});
