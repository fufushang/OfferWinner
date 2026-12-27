const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {inspect}=require('../tools/audit-release.cjs');
const {localService}=require('../src/main/localService');
const {publicSettings,directVoiceHeaders}=require('../src/main/credentialBoundary');
const {customize}=require('../tools/export-site.cjs');
const {provision}=require('../tools/qa-profile.cjs');

function scratch(t){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ow-check-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('renderer receives only credential presence; managed sessions omit every secret field',()=>{
  const input={interfaceLanguage:'en',encryptedKeys:{value:'fixture'}};
  const keys=require('../src/main/keyStore').fields;
  for(const name of keys)input[name]='private-test-value';
  for(const managed of [true,false]){
    const output=publicSettings(input,managed);
    for(const key of keys)assert.equal(output[key],managed?undefined:true);
    assert.equal(output.encryptedKeys,undefined);
    assert.equal(output.interfaceLanguage,'en');
    assert.equal(JSON.stringify(output).includes('private-test-value'),false);
  }
  assert.equal(input.deepgramApiKey,'private-test-value');
});

test('voice authentication stays on the correct window and the fixed direct voice endpoint',()=>{
  const request={webContentsId:10,url:'wss://api.deepgram.com/v1/listen?language=zh',requestHeaders:{Other:'keep'}};
  const header=directVoiceHeaders(request,10,'test-only');
  assert.equal(header.requestHeaders.Authorization,'Token test-only');
  assert.equal(header.requestHeaders.Other,'keep');
  assert.ok(directVoiceHeaders(request,9,'test-only').cancel);
  assert.ok(directVoiceHeaders(request,10,'').cancel);
  for(const url of ['ws://api.deepgram.com/v1/listen','wss://example.invalid/v1/listen','wss://api.deepgram.com/v1/other']){
    assert.ok(directVoiceHeaders({...request,url},10,'test-only').cancel);
  }
  assert.equal(request.requestHeaders.Authorization,undefined);
});

test('private service selection is bound to this installation and expected default origin',t=>{
  const dir=scratch(t),file=path.join(dir,'override.json');
  const policy={accountOrigin:'https://legacy.example',defaultOrigin:'https://api.example',roots:[dir]};
  assert.equal(localService(file,dir,policy.defaultOrigin),'');
  fs.writeFileSync(file,JSON.stringify(policy));
  assert.equal(localService(file,dir,policy.defaultOrigin),policy.accountOrigin);
  assert.equal(localService(file,dir,'https://staging.example'),'');
  assert.equal(localService(file,path.dirname(dir),policy.defaultOrigin),'');
  fs.writeFileSync(file,JSON.stringify({...policy,accountOrigin:'http://legacy.example'}));
  assert.throws(()=>localService(file,dir,policy.defaultOrigin));
});

test('private site export restores only explicit fields and keeps public files free of live identifiers',()=>{
  const input={legacy:'legacy.example',chinese:'qa-cn@example.org',english:'qa@example.org',
    community:'https://discord.gg/fixture',contact:'Example',recipient:'Demo',verification:[
    ['baidu-site-verification','demo-baidu'],['bytedance-verification-code','demo-toutiao']]};
  const html=fs.readFileSync('website/index.html','utf8');
  const result=customize(html,input);
  for(const value of ['demo-baidu','demo-toutiao',input.community,input.chinese]){
    assert.ok(result.includes(value));
    assert.ok(!html.includes(value));
  }
  assert.throws(()=>customize(html,{...input,community:'javascript:example'}));
  assert.ok(!fs.readFileSync('website/wechat.js','utf8').includes('**'));
});

test('release scanner rejects private files and credentials without disclosing matched content',()=>{
  for(const file of ['.env','a/.env.prod','secrets/key.txt','Local State','test-mailbox/body','settings.json','data.sqlite3','x.token','capture.har'])assert.ok(inspect(file,Buffer.alloc(0)).length,file);
  const token='sk-'+'A'.repeat(36);
  const labels=inspect('file.js',Buffer.from(token));
  assert.ok(labels.length&&!labels.join().includes(token));
  assert.deepEqual(inspect('.env.example',Buffer.from('API_KEY=')),[]);
  assert.ok(inspect('.env.example',Buffer.from(token)).length);
});

test('live QA cannot silently reuse application profiles',async t=>{
  const dir=scratch(t);
  await assert.rejects(provision(dir,{}),/dedicated QA/);
  const user=path.join(dir,'OfferWinner','profiles','test');
  fs.mkdirSync(user,{recursive:true});
  await assert.rejects(provision(dir,{APPDATA:dir,OFFERWINNER_QA_PROFILE:user}),/desktop account/);
});

test('application packaging uses a reviewed explicit file list',()=>{
  const files=require('../package.json').build.files;
  assert.ok(!files.some(f=>f.includes('*')||f.includes('..')||f.startsWith('backend/')));
  for(const file of files)assert.ok(fs.lstatSync(file).isFile(),file);
  assert.ok(files.includes('src/main/credentialBoundary.js'));
  assert.ok(files.includes('src/main/localService.js'));
});
