'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const { createServer } = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { accountClient } = require('../src/main/accounts');
const { googleLogin } = require('../src/main/googleLogin');

const randomToken = () => randomBytes(32).toString('base64url');
const fixtureVault = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from(value).reverse(),
  decryptString: value => Buffer.from(value).reverse().toString(),
};
const user = { email: 'member@example.test', billing: { plan: 'free' }, preferences: {}, googleLinked: true };

async function fixture(t) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-google-test-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const loginToken = randomToken();
  const passwordToken = randomToken();
  const flow = randomToken();
  const handoff = randomToken();
  const calls = [];
  let start;
  let linked = false;
  const api = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const auth = req.headers.authorization;
    calls.push({ route: req.url, auth });
    function reply(status, value) {
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    }
    if (req.url === '/login') return reply(200, { ...user, googleLinked: false, token: passwordToken });
    if (req.url === '/logout') return reply(200, {});
    if (req.url === '/account') {
      return reply(200, { ...user, googleLinked: linked || auth === 'Bearer ' + loginToken });
    }
    if (req.url === '/auth/google/start') {
      start = body;
      return reply(200, { flow });
    }
    if (req.url === '/auth/google/finish') {
      const valid = body.handoff === handoff &&
        createHash('sha256').update(body.verifier).digest('hex') === start.challenge;
      if (!valid) return reply(400, { error: 'Invalid handoff' });
      if (start.mode === 'login') return reply(200, { ...user, token: loginToken });
      if (auth !== 'Bearer ' + passwordToken) return reply(401, { error: 'Missing account session' });
      linked = true;
      return reply(200, user);
    }
    return reply(404, {});
  });
  await once(api.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = 'http://127.0.0.1:' + api.address().port;
  let browserResponse;
  function callback() {
    return 'http://127.0.0.1:' + start.port + '/google/' + start.callback + '?handoff=' + handoff;
  }
  async function openExternal(url) {
    assert.equal(url, origin + '/auth/google/browser?flow=' + flow);
    // Neither an unrelated route nor a duplicate handoff parameter can consume the callback.
    const { origin: loopback } = new URL(callback());
    assert.equal((await fetch(loopback + '/unexpected')).status, 404);
    assert.equal((await fetch(callback() + '&handoff=' + handoff)).status, 404);
    browserResponse = fetch(callback());
    await browserResponse;
  }
  return {
    client: accountClient(profile, fixtureVault, origin), origin, profile, calls, loginToken, passwordToken,
    openExternal, callback, browserResponse: () => browserResponse,
  };
}

test('desktop Google sign-in opens the system browser, redeems the handoff and restores the encrypted session', async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.client.google('login', f.openExternal, new AbortController().signal), user);
  const response = await f.browserResponse();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(await response.text(), /return to OfferWinner/);
  assert.deepEqual(f.calls.map(call => call.auth), [undefined, undefined]);
  const [name] = fs.readdirSync(f.profile);
  const encrypted = fs.readFileSync(path.join(f.profile, name));
  assert.ok(!encrypted.includes(f.loginToken));
  assert.equal(fixtureVault.decryptString(encrypted), f.loginToken);
  const reopened = accountClient(f.profile, fixtureVault, f.origin);
  assert.deepEqual(await reopened('account'), user);
  assert.equal(f.calls.at(-1).auth, 'Bearer ' + f.loginToken);
  await assert.rejects(fetch(f.callback()));
});

test('desktop binding uses the signed-in session and keeps that session on disk', async t => {
  const f = await fixture(t);
  const signal = new AbortController().signal;
  await assert.rejects(f.client.google('link', f.openExternal, signal), /Sign in before linking/);
  await f.client('login', { email: user.email, password: 'fixture-password' });
  await assert.rejects(f.client.google('login', f.openExternal, signal), /Sign out/);
  assert.deepEqual(await f.client.google('link', f.openExternal, signal), user);
  assert.equal(f.calls.at(-2).auth, 'Bearer ' + f.passwordToken);
  assert.equal(f.calls.at(-1).auth, 'Bearer ' + f.passwordToken);
  assert.deepEqual(await f.client('account'), user);
  assert.equal(f.calls.at(-1).auth, 'Bearer ' + f.passwordToken);
});

test('cancelling Google sign-in closes the local callback and does not redeem or persist a session', async t => {
  const f = await fixture(t);
  const attempt = new AbortController();
  const signIn = f.client.google('login', async () => attempt.abort(), attempt.signal);
  await assert.rejects(signIn, /cancelled/);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(fs.readdirSync(f.profile), []);
  await assert.rejects(fetch(f.callback()));
});

test('a browser cancellation and an expired desktop attempt both leave the local session untouched', async () => {
  for (const cancelInBrowser of [true, false]) {
    const signal = new AbortController().signal;
    let local;
    await assert.rejects(googleLogin({
      origin: 'https://accounts.example.test', mode: 'login', signal, timeout: cancelInBrowser ? 5000 : 100,
      request: async (step, { port, callback }) => {
        assert.equal(step, 'start');
        local = 'http://127.0.0.1:' + port + '/google/' + callback;
        return { flow: randomToken() };
      },
      openExternal: async () => {
        if (cancelInBrowser) await fetch(local + '?error=cancelled');
      },
    }), cancelInBrowser ? /cancelled/ : /expired/);
    await assert.rejects(fetch(local));
  }
});

test('Google sign-in and linking stay hidden until enabled, including after password recovery', () => {
  const vm = require('node:vm');
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
  const html = read('src/renderer/index.html');
  assert.match(html, /id="googleAccount"[^>]* hidden>/);
  assert.notEqual(JSON.parse(read('src/shared/beta.json')).googleSignIn, true);
  const code = read('src/renderer/accounts.js');
  const controls = {googleAccount:{}, googleAccountLabel:{}, recoverAccount:{hidden:true}};
  const context = vm.createContext({$: id => controls[id], uiText: text => text, window: {api:{}}});
  vm.runInContext(code.slice(0,code.indexOf('async function displayAccount')),context);
  for (const hidden of [true,false,true]) {
    controls.recoverAccount.hidden = hidden;
    vm.runInContext('displayGoogleOption()',context);
    assert.equal(controls.googleAccount.hidden,true);
  }
  vm.runInContext('signedInAccount = {googleLinked:false}; displayGoogleOption()',context);
  assert.equal(controls.googleAccount.hidden,true);
  assert.match(read('deploy/interview-app.conf'), /location \^~ \/auth\/google\/ \{ return 404; \}/);
});
