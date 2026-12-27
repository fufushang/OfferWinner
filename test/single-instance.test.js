'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {acquireInstance, revealWindow} = require('../src/main/singleInstance');

test('separate profiles request the same lock and retain their own settings paths', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'instance-test-'));
  t.after(() => fs.rmSync(base, {recursive:true, force:true}));
  const requests = [];
  for (const profile of ['first', 'second']) {
    let current = path.join(base, profile);
    const app = {
      getPath: name => name === 'appData' ? base : current,
      setPath: (_, value) => { current = value; },
      requestSingleInstanceLock: () => { requests.push(current); return requests.length === 1; },
    };
    assert.equal(acquireInstance(app), profile === 'first');
    assert.equal(current, path.join(base, profile));
  }
  assert.equal(requests[0], requests[1]);
});

test('a repeat launch shows and focuses the original window, restoring it when minimized', () => {
  for (const minimized of [true, false]) {
    const calls = [];
    revealWindow({isMinimized: () => minimized, restore: () => calls.push('restore'),
      show: () => calls.push('show'), focus: () => calls.push('focus')});
    assert.deepEqual(calls, minimized ? ['restore','show','focus'] : ['show','focus']);
  }
});
