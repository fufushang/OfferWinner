'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const {available} = require('../src/main/keyStore');

function fixture() {
  const files=new Map(), calls=[];
  const context=vm.createContext({
    module:{exports:{}},Buffer,URL,
    require: name=>{
      if(name==='node:fs')return {readFileSync:f=>files.get(f),existsSync:f=>files.has(f),
        mkdirSync(){},writeFileSync:(f,data)=>files.set(f,data)};
      if(name==='node:path')return path;
      if(name==='./keyStore')return {available};
      throw Error('Unexpected dependency');
    },
    fetch:async(url,options)=>{
      calls.push({url,options});
      return new Response('{}',{headers:{'x-offerwinner-environment':'sandbox'}});
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../tools/staging-gateway.cjs'),'utf8'),context);
  const vault={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'fixture',
    encryptString:value=>Buffer.from('protected:'+value),decryptString:b=>b.toString().slice(10)};
  const gateway=context.module.exports.stagingGateway;
  return {calls,files,open:origin=>gateway('fixture',vault,origin)};
}

test('test gateway is origin locked and keeps site credentials out of the login payload',async()=>{
  const {calls,files,open}=fixture();
  const host='https://test.offerwinner.com';
  assert.throws(()=>open('https://offerwinner.com'));
  const send=open(host);
  await assert.rejects(send('https://offerwinner.com/login',{}));
  await assert.rejects(send(host+'/login',{body:'{}'}));
  assert.equal(calls.length,0);
  await send(host+'/login',{body:JSON.stringify({email:'qa@example.invalid',previewPassword:'a'.repeat(32)})});
  assert.deepEqual(JSON.parse(calls[0].options.body),{email:'qa@example.invalid'});
  assert.equal(files.size,1);
  assert.equal(calls[0].options.redirect,'error');
  await send(host+'/account',{headers:{Authorization:'Bearer fixture-token'}});
  assert.match(calls[1].options.headers.Authorization,/^Basic /);
  assert.equal(calls[1].options.headers['X-OW-Session'],'Bearer fixture-token');
});
