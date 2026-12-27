'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');

test('initial locale uses a bounded anonymous IP hint before OS defaults but below explicit settings', async () => {
  const {detectLanguage, interfaceLanguage} = require('../src/main/interfaceLanguage');
  const chinese = {getLocale: () => 'zh-CN'};
  const english = {getLocale: () => 'en-US'};
  const origin = 'https://test.offerwinner.com';
  const response = language => ({ok:true,headers:{get:()=> 'application/json'},json:async()=>({language})});
  await detectLanguage(origin,async()=>{throw Error('offline');});
  assert.equal(interfaceLanguage(null,chinese),'zh-CN');
  await detectLanguage(origin,async()=>response('invalid'));
  assert.equal(interfaceLanguage(null,english),'en');
  let call;
  await detectLanguage(origin,async(url,options)=>{call={url,options};return response('en');});
  assert.equal(call.url,origin+'/ui-language');
  assert.equal(call.options.credentials,'omit');
  assert.equal(call.options.redirect,'error');
  assert.ok(call.options.signal);
  assert.equal(interfaceLanguage(null,chinese),'en');
  assert.equal(interfaceLanguage('zh-CN',chinese),'zh-CN');
  await detectLanguage(origin,async()=>response('zh-CN'));
  assert.equal(interfaceLanguage(undefined,english),'zh-CN');
  assert.equal(interfaceLanguage('en',english),'en');
});
