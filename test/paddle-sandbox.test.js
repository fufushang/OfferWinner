'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const script = fs.readFileSync(path.join(__dirname, '../website/paddle-checkout.js'), 'utf8');

function checkout({ authenticated = true, token = 'test_public', mode = 'sandbox' } = {}) {
  const buttons = ['monthly', 'quarterly'].map(checkout => ({
    dataset: { checkout }, disabled: true,
    addEventListener(type, callback) { this[type] = callback; },
  }));
  const state = { buttons, status: { append(link) { this.link = link; } }, requests: [], payment: 'pending' };
  const Paddle = {
    Environment: { set(env) { state.environment = env; } },
    Initialize(options) { state.initialized = options; },
    Checkout: { open(options) { state.opened = options; } },
  };
  vm.runInNewContext(script, {
    Paddle, window: { Paddle }, URLSearchParams, clearTimeout() {},
    location: { search: '', assign(url) { state.redirect = url; } },
    sessionStorage: { getItem() {}, setItem() {}, removeItem() {} },
    document: {
      currentScript: { dataset: { token, mode } },
      querySelectorAll: () => buttons,
      getElementById: id => id === 'checkout-status' ? state.status : {},
      createElement: () => ({}),
    },
    setTimeout(callback) { state.poll = callback; },
    async fetch(url, options) {
      state.requests.push({ url, options });
      const data = options ? { transactionId: 'txn_' + 'a'.repeat(26) }
        : { state: state.payment, plan: 'quarterly', expiresAt: 1800000000 };
      return { ok: authenticated, status: authenticated ? 200 : 401, json: async () => data };
    },
  });
  return state;
}

test('sandbox opens only the server transaction and waits for verified access', async () => {
  const state = checkout();
  assert.equal(state.environment, 'sandbox');
  assert.equal(state.initialized.checkout.settings.locale, 'en');
  await state.buttons[1].click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(state.requests[0].options.body), { plan: 'quarterly' });
  assert.equal(state.opened.transactionId, 'txn_' + 'a'.repeat(26));
  assert.equal(state.requests[1].url, '/web-api/paddle/orders/' + state.opened.transactionId);
  state.initialized.eventCallback({ name: 'checkout.completed' });
  assert.equal(state.requests.at(-1).url, '/web-api/paddle/recheck/' + state.opened.transactionId);
  assert.equal(state.requests.at(-1).options.method, 'POST');
  assert.match(state.status.textContent, /Waiting for server/);
  assert.equal(state.status.link, undefined);
  state.payment = 'active';
  await state.poll();
  assert.match(state.status.textContent, /Quarterly Pro active/);
  assert.equal(state.status.link.href, '/en/my-account');
});

test('sandbox requires a test token and sends anonymous visitors to sign in', async () => {
  const live = checkout({ token: 'live_not_allowed' });
  assert.equal(live.initialized, undefined);
  assert.ok(live.buttons.every(button => button.disabled));
  const anon = checkout({ authenticated: false });
  await anon.buttons[0].click();
  assert.equal(anon.redirect, '/login?next=/en/pricing');
  assert.equal(anon.opened, undefined);
});

test('live checkout uses the live token, with no sandbox mode or test messaging', async () => {
  const state = checkout({ mode: 'live', token: 'live_client' });
  assert.equal(state.environment, undefined);
  assert.equal(state.initialized.token, 'live_client');
  assert.equal(state.initialized.checkout.settings.locale, 'en');
  await state.buttons[0].click();
  assert.equal(state.opened.transactionId, 'txn_' + 'a'.repeat(26));
  assert.doesNotMatch(state.status.textContent, /sandbox|test/i);
  assert.equal(checkout({ mode: 'live', token: 'test_only' }).initialized, undefined);
});
