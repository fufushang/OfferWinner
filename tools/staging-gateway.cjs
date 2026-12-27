'use strict';
// Only copied into the isolated Windows QA package.
const fs = require('node:fs');
const path = require('node:path');
const {available}=require('./keyStore');

function stagingGateway(directory, vault, origin) {
  if (origin !== 'https://test.offerwinner.com') throw Error('Test server required');
  const file = path.join(directory, 'test-gateway.bin');
  return async function stageFetch(url, options) {
    if (new URL(url).origin !== origin) throw Error('Invalid test destination');
    const headers = {...options.headers};
    if (headers.Authorization) {
      headers['X-OW-Session'] = headers.Authorization;
      delete headers.Authorization;
    }
    let supplied;
    let body = options.body;
    if (body && ['/login', '/register', '/request-reset','/reset-password'].includes(new URL(url).pathname)) {
      const data = JSON.parse(body);
      supplied = data.previewPassword;
      delete data.previewPassword;
      body = JSON.stringify(data);
    }
    let pass = supplied;
    if (!pass && fs.existsSync(file)) pass = vault.decryptString(fs.readFileSync(file));
    if (typeof pass !== 'string' || !/^[a-f0-9]{32}$/.test(pass)) {
      throw Error('Enter the test site access password / 请填写测试站访问密码');
    }
    headers.Authorization = 'Basic ' + Buffer.from('preview:' + pass).toString('base64');
    const response = await fetch(url, {...options, redirect:'error', headers, body});
    if (response.headers.get('x-offerwinner-environment') !== 'sandbox') {
      throw Error('Sandbox verification failed / 无法验证测试环境');
    }
    if (response.status === 401 && response.headers.has('www-authenticate')) {
      throw Error('Check the test site password / 请检查测试站访问密码');
    }
    if (supplied && response.ok && available(vault)) {
      fs.mkdirSync(directory,{recursive:true,mode:0o700});
      fs.writeFileSync(file, vault.encryptString(pass), {mode:0o600});
    }
    return response;
  };
}
module.exports = {stagingGateway};
