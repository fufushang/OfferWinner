'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = file => fs.readFileSync(path.join(__dirname, '../website', file), 'utf8');

test('the unified help pages keep the compact manual layout and current actions', () => {
  for (const [file, label, account, support, alternate] of [
    ['manual.html', '帮助', '/my-account', '/support', '/en/manual'],
    ['manual-en.html', 'Help', '/en/my-account', '/en/support', '/manual?lang=zh'],
  ]) {
    const manual = read(file);
    assert.ok(manual.includes('<h1>' + label + '</h1>'));
    assert.ok(manual.includes('href="' + alternate + '"'));
    assert.ok(manual.includes('href="' + account + '"'));
    assert.ok(manual.includes('href="' + support + '"'));
    assert.match(manual, /class="wrap manual-layout"[\s\S]*class="manual-sidebar"/);
    assert.doesNotMatch(manual, /<kbd>Alt<\/kbd> \+ <kbd>1<\/kbd>/);
    assert.doesNotMatch(manual, /校验代码|验证代码|Check code|Check answer|AlmaLinux|href="\/(?:en\/)?guide[#"]/i);
  }
});

test('both help pages resolve old article bookmarks in the single manual', () => {
  const legacy = [
    'guide-top', 'guide-main', 'start', 'voice', 'voice-check', 'voice-results', 'solve', 'check',
    'solve-screenshot', 'solve-text', 'solve-follow-up', 'solve-troubleshooting', 'solve-faq-display',
    'solve-faq-shortcut', 'solve-faq-context', 'solve-faq-language', 'solve-faq-waiting', 'review',
    'account-support', 'account-access', 'account-cancel', 'account-refunds', 'account-contact',
    'install-package', 'install-launch', 'install-version',
  ];
  for (const file of ['manual.html', 'manual-en.html']) {
    const manual = read(file);
    for (const id of legacy) assert.equal(manual.split('id="' + id + '"').length - 1, 1, id);
  }
});
