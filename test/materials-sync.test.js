'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {syncLibrary} = require('../src/main/materialsSync');
const {forAccount} = require('../src/main/store');
const {planResumeAnswer} = require('../src/main/resumeAnswer');

function clientFixture(t) {
  let revision = 0, library;
  const client = {async materials(id, body) {
    assert.equal(id, 'acct');
    if (!body.library) return body.revision === revision ? {revision} : {revision, library:structuredClone(library)};
    if (revision !== body.revision) return {conflict:true, revision};
    library = structuredClone(body.library);
    return {revision:++revision};
  }};
  return function device() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(),'interview-materials-'));
    t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
    const store = forAccount(directory);
    const user = {email:'qa@example.org', storageId:'acct'};
    const space = {directory,store,user,controller:new AbortController()};
    const settings = {apiKey:'excluded',jobDescription:'',interviewProfile:''};
    return {...space,settings,client,sync:syncLibrary(space,client,()=>settings,patch=>Object.assign(settings,patch))};
  };
}

test('explicit sync restores the linked resume on another device and preserves offline edits', async t=>{
  const device = clientFixture(t), a = device(), b = device();
  const [doc]=a.store.add('cv','Source A');
  a.store.savePreparation(a.user.email,{id:null,revision:0,resume:doc.id,resumes:[doc.id],job:'role',company:'A',position:'B'});
  a.settings.interviewProfile='Style';
  assert.equal(await a.sync.refresh(),'local');
  assert.equal(await b.sync.refresh(),'local');
  assert.equal(await a.sync.refresh('enable'),'synced');
  assert.equal(await b.sync.refresh(),'synced');
  assert.equal(b.store.resumeFor(b.user.email).text,'Source A');
  assert.equal(b.settings.interviewProfile,'Style');
  assert.equal(b.store.preparations(b.user.email)[0].job,'role');
  assert.equal(b.store.snapshot().apiKey,undefined);
  await a.sync.run('add',()=>a.store.add('notes','new'));
  b.store.add('different','offline');
  assert.equal(await b.sync.refresh(),'conflict');
  assert.equal(b.store.preview('doc_2'),'offline');
  assert.equal(await b.sync.refresh('restore'),'synced');
  assert.equal(b.store.preview('doc_2'),'new');
  assert.ok(fs.readdirSync(b.directory).some(name=>name.startsWith('materials-backup-')));
  b.controller.abort();
  await assert.rejects(b.sync.refresh());
});

test('an interrupted upload recovers on retry without overwriting another account',async t=>{
  const device=clientFixture(t), a=device(), b=device();
  await a.sync.refresh('enable');
  const online=a.client.materials;
  a.client.materials=async()=>{throw Error('offline');};
  await a.sync.run('add',()=>a.store.add('resume','private'));
  assert.equal(a.sync.status(),'offline');
  a.client.materials=online;
  assert.equal(await a.sync.refresh(),'synced');
  await b.sync.refresh();
  assert.equal(b.store.preview('doc_1'),'private');
});

test('compound introduction selects ongoing project, never invents a role when evidence is missing',()=>{
  const sample = '个人简介\n有数据处理经验。\n核心项目经验\n早期计划 2020.01 - 2021.03\n参与维护\n现行计划 2025.02 - 至今\n负责查询服务\n工作经历\n其他岗位';
  const q = '请简单介绍一下你自己，以及最近负责的项目。';
  const answer = planResumeAnswer(q,sample).text;
  assert.match(answer,/数据处理/);
  assert.match(answer,/现行计划/);
  assert.match(answer,/负责查询服务/);
  assert.doesNotMatch(answer,/早期计划|其他岗位|订单服务/);
  assert.match(planResumeAnswer(q,'').text,/未选中简历/);
  assert.match(planResumeAnswer(q,'Foo').text,/未找到/);
  assert.equal(planResumeAnswer('如何使用数据库索引？',sample), null);
});

test('resume answers translate only selected evidence when the output language differs', () => {
  const q = 'Could you briefly introduce yourself?';
  const sample = '个人简介\n参与开发。\n邮箱：a@example.com\n项目经历\n查询服务 2025 至今\n维护索引\n教育背景\n其他资料';
  for (const language of ['en', 'auto']) {
    const plan = planResumeAnswer(q, sample, language);
    assert.equal(plan.text, undefined);
    assert.match(plan.systemInstruction, /into English only/);
    assert.match(plan.systemInstruction, /Use no Chinese characters/);
    assert.equal(plan.userText, '参与开发。\n- Project: 查询服务 2025 至今\n- 维护索引');
  }
  assert.match(planResumeAnswer('最近的项目', sample, 'en').systemInstruction, /into English only/);
  assert.match(planResumeAnswer(q, sample, 'zh').text, /参与开发/);
  assert.match(planResumeAnswer(q, '', 'en').text, /Select your resume/);
  const english = 'Projects\nSearch service 2025 - Present';
  assert.match(planResumeAnswer(q, english, 'zh').systemInstruction, /Simplified Chinese/);
  assert.match(planResumeAnswer(q, english, 'en').text, /Project: Search service/);
});
