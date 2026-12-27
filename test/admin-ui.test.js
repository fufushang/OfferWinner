'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../website/admin.js'), 'utf8');

function adminUI() {
  const elements = new Map();
  function byId(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        elements: { days: { addEventListener() {} }, expiry: { addEventListener() {} } },
        addEventListener() {},
        value: id === 'channel-page' ? '/en/affiliate' : '',
        add(option) { this.value ||= option.value; },
        classList: {toggle() {}},
        setAttribute(name, value) { this[name] = value; },
        prepend(child) { child.parentElement = this; },
      });
    }
    return elements.get(id);
  }
  class FixedDate extends Date {
    static now() { return 1800000000000; }
  }
  const context = vm.createContext({
    document: { getElementById: byId },
    window: { addEventListener() {} },
    location: {hash:'',origin:'https://offerwinner.com'},
    Option: class {constructor(label,value){this.value=value;}},
    URL,
    formatAccessTime: String,
    fetch: () => new Promise(() => {}),
    Date: FixedDate,
  });
  vm.runInContext(source, context);
  return { byId, evaluate: code => vm.runInContext(code, context) };
}

test('expiry preview adds to current access, and supports fixed dates and immediate end', () => {
  const { evaluate, byId } = adminUI();
  evaluate('const now = 1800000000; setClock(now); selected = { access: { expiresAt: now + 7 * day } };');
  assert.equal(evaluate("adjustment('30').end"), 1800000000 + 37 * 86400);
  assert.equal(evaluate("adjustment('custom').valid"), false);
  byId('adjust').elements.days.value = '2';
  assert.equal(evaluate("adjustment('custom').end"), 1800000000 + 9 * 86400);
  byId('adjust').elements.expiry.value = '2027-02-20T12:00';
  assert.equal(evaluate("adjustment('set').end"), Date.parse('2027-02-20T12:00+08:00') / 1000);
  assert.equal(evaluate("adjustment('end').value"), null);
  assert.equal(evaluate("selected.access.expiresAt = null; adjustment('7').end"), 1800000000 + 7 * 86400);
});

test('the Usage and Users views share one usage panel while Audit has its own view', () => {
  const { evaluate, byId } = adminUI();
  evaluate("selected = { id: 'fixture' }; updatePanel('usage');");
  assert.equal(byId('usage').parentElement, byId('usage-view'));
  assert.equal(byId('detail').hidden, true);
  assert.equal(byId('show-usage')['aria-pressed'], 'true');
  evaluate("updatePanel('audit');");
  assert.equal(byId('audit').hidden, false);
  assert.equal(byId('users').hidden, true);
  evaluate("updatePanel('users');");
  assert.equal(byId('usage').parentElement, byId('detail-grid'));
  assert.equal(byId('detail').hidden, false);
});

test('ticket inbox isolates customer details from other admin panels and preserves the current user', () => {
  const { evaluate, byId } = adminUI();
  evaluate("selected = { id: 'fixture' }; updatePanel('tickets')");
  assert.equal(byId('tickets').hidden, false);
  assert.equal(byId('show-tickets')['aria-pressed'], 'true');
  assert.equal(byId('page-title').textContent, '工单管理');
  for (const id of ['users', 'detail', 'usage-view', 'model', 'audit']) assert.equal(byId(id).hidden, true);
  assert.equal(evaluate('ticketTime(null)'), '时间未知');
  evaluate("updatePanel('users')");
  assert.equal(byId('tickets').hidden, true);
  assert.equal(byId('detail').hidden, false);
});

test('channel reporting has its own panel and generates tagged links without personal referrals', () => {
  const {evaluate,byId}=adminUI();
  evaluate("updatePanel('channels')");
  assert.equal(byId('channels').hidden,false);
  assert.equal(byId('partners').hidden,true);
  assert.equal(byId('users').hidden,true);
  byId('channel-campaign').value='Earn01';
  evaluate('buildChannelLink()');
  assert.equal(byId('channel-url').value,'https://offerwinner.com/en/affiliate?utm_source=linkedin&utm_campaign=earn01');
  byId('channel-campaign').value='private@example.invalid';
  evaluate('buildChannelLink()');
  assert.equal(byId('channel-url').value,'');
  evaluate("updatePanel('users')");
  assert.equal(byId('channels').hidden,true);
});
