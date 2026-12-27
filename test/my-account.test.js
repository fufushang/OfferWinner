'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../website/my-account.js'), 'utf8');
const accessTimeSource = fs.readFileSync(path.join(__dirname, '../src/shared/access-time.js'), 'utf8');

function openAccount(responses = {}) {
  const nodes = new Map();
  const requests = [];
  const redirects = new Set();
  const orders = [];
  const submit = { disabled: true };
  const form = {
    elements: { password: { value: 'previous-test-password' }, newPassword: { value: 'updated-test-password' } },
    querySelector: () => submit,
    addEventListener(event, handler) { this.submit = handler; },
    reset() { Object.values(this.elements).forEach(field => { field.value = ''; }); },
  };
  nodes.set('account-password', form);
  nodes.set('billing-history', {
    insertRow() {
      const cells = [];
      orders.push(cells);
      return { insertCell() { const cell = {}; cells.push(cell); return cell; } };
    },
  });
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, { hidden: true });
    return nodes.get(id);
  }
  const context = vm.createContext({
    document: { getElementById: get },
    location: { pathname: '/my-account', replace: target => redirects.add(target) },
    fetch: async (url, options) => {
      requests.push({ url, options });
      const [status, body] = responses[url] || [200, {}];
      return { status, ok: status < 400, json: async () => body };
    },
  });
  vm.runInContext(accessTimeSource, context);
  vm.runInContext(source, context);
  return { get, submit, form, requests, redirects, orders };
}

test('account page displays its signed-in account and simulated orders', async () => {
  const page = openAccount({
    '/web-api/account': [200, { email: 'member@example.invalid' }],
    '/web-api/billing': [200, { plan: 'monthly', expires: 1770000000, history: [{ plan: 'monthly', confirmedAt: 1769000000 }] }],
  });
  await new Promise(setImmediate);
  assert.equal(page.get('account-name').textContent, 'member');
  assert.equal(page.get('account-email').textContent, 'member@example.invalid');
  assert.equal(page.get('billing-plan').textContent, '月度 Pro');
  assert.equal(page.get('billing-expiry-row').hidden, false);
  assert.equal(page.get('billing-table').hidden, false);
  assert.equal(page.orders[0][2].textContent, '未扣款');
  await page.form.submit({ preventDefault() {} });
  const change = page.requests.at(-1);
  assert.equal(change.url, '/web-api/change-password');
  assert.equal(change.options.method, 'POST');
  assert.deepEqual(JSON.parse(change.options.body), {
    password: 'previous-test-password',
    newPassword: 'updated-test-password',
  });
  assert.equal(page.form.elements.password.value, '');
  assert.equal(page.form.elements.newPassword.value, '');
  assert.equal(page.get('account-password-status').textContent, '密码已更新。');
});

test('account displays the managed service expiry with the same timezone as desktop', async () => {
  const expiresAt = Date.UTC(2026, 11, 12, 17, 2, 3) / 1000;
  const page = openAccount({
    '/web-api/account': [200, { email: 'member@example.invalid', admin: true, access: { status: 'active', expiresAt } }],
    '/web-api/billing': [200, { plan: 'free', history: [] }],
  });
  await new Promise(setImmediate);
  const shared = vm.createContext({});
  vm.runInContext(accessTimeSource, shared);
  assert.equal(shared.formatAccessTime(expiresAt), '2026/12/13 01:02:03 (UTC+08:00)');
  assert.equal(page.get('account-access').textContent, '有效 · ' + shared.formatAccessTime(expiresAt));
  assert.equal(page.get('account-access-row').hidden, false);
  assert.equal(page.get('admin-link').hidden, false);
});

test('expired sessions return to account sign-in and keep the password form disabled', async () => {
  const page = openAccount({
    '/web-api/account': [401, {}],
    '/web-api/billing': [401, {}],
  });
  await new Promise(setImmediate);
  assert.deepEqual([...page.redirects], ['/login?next=/my-account']);
  assert.equal(page.get('account-details').hidden, true);
  assert.equal(page.get('account-billing').hidden, true);
  assert.equal(page.submit.disabled, true);
});
