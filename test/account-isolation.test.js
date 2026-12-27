'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const vm=require('node:vm');
const {forAccount,ownedLegacy}=require('../src/main/store');
const {accountClient}=require('../src/main/accounts');

test('an account, a re-created email and a different service each have a different storage partition', async t=>{
  let id='a'.repeat(32);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ow-profile-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const vault={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'os',encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
  t.mock.method(global,'fetch',async()=>new Response(JSON.stringify({email:'user@example.invalid',token:'t'.repeat(43),accountId:id})));
  const first=accountClient(dir,vault,'https://one.example.invalid');
  const second=accountClient(dir,vault,'https://two.example.invalid');
  const a=await first('login',{});
  assert.match(a.storageId,/^[0-9a-f]{64}$/);
  assert.equal((await first('account')).storageId,a.storageId);
  assert.notEqual((await second('login',{})).storageId,a.storageId);
  id='b'.repeat(32);
  assert.notEqual((await first('login',{})).storageId,a.storageId);
});

test('isolated documents with colliding IDs never share default AI context, links or deletes',t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'ow-library-'));
  t.after(()=>fs.rmSync(base,{force:true,recursive:true}));
  const a=forAccount(path.join(base,'a')), b=forAccount(path.join(base,'b'));
  const [doc]=a.add('test','a-only');
  assert.throws(()=>b.preview(doc.id),/unavailable/);
  assert.throws(()=>b.savePreparation('b',{company:'C',position:'X',job:'',id:null,revision:0,resume:doc.id,resumes:[doc.id]}),/unavailable/);
  assert.equal(b.interviewMaterials({},'b').context,'');
  const [another]=b.add('test','b-only');
  assert.equal(doc.id,another.id);
  assert.doesNotMatch(b.interviewMaterials({},'b').context,/a-only/);
  b.clear();
  assert.equal(forAccount(path.join(base,'a')).preview(doc.id),'a-only');
});
test('legacy migration quarantines unowned and multiply linked files',()=>{
  const source={seq:4,docs:[1,2,3,4].map(id=>({id})),preparations:[
    {owner:'a',resume:2,resumes:[1,2]}, {owner:'b',resume:3,resumes:[2,3]}]};
  const result=ownedLegacy(source,'a');
  assert.deepEqual(result.docs,[{id:1}]);
  assert.deepEqual(result.preparations,[{owner:'a',resume:null,resumes:[1]}]);
  assert.equal(source.docs.length,4);
  assert.equal(ownedLegacy(source,'c').docs.length,0);
});
test('a queued request cannot run after identity replacement and active provider signals abort',async()=>{
  const main=fs.readFileSync(require.resolve('../src/main/main'),'utf8');
  const ctx=vm.createContext({space:{user:{},controller:new AbortController()},AbortSignal});
  vm.runInContext(main.slice(main.indexOf('let accountWork ='),main.indexOf('async function requirePracticeAccount()')),ctx);
  let signal;
  const send=ctx.scopedProvider(ctx.space,(_,s)=>{signal=s;});
  send({},new AbortController().signal);
  const queued=ctx.serialAccount(()=>assert.fail('stale operation ran'));
  ctx.space.controller.abort();
  ctx.space={user:{},controller:new AbortController()};
  assert(signal.aborted);
  await assert.rejects(queued,/Account changed/);
  assert.throws(()=>send({}),/Account changed/);
});
