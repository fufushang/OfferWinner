'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { accountOrigin } = require('../src/main/accounts');
const config = require('../src/shared/beta.json');

test('the HTTPS proxy serves OfferWinner and accepts the existing desktop origin', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '../deploy', name), 'utf8');
  const service = read('interview.service');
  const proxy = read('interview.nginx');
  const origin = accountOrigin(config.accountOrigin);
  const { protocol, host } = new URL(origin);
  assert.equal(protocol, 'https:');
  assert.ok(service.includes('Environment=ACCOUNT_PUBLIC_ORIGIN=https://offerwinner.com'));
  const aliases = service.match(/^Environment=ACCOUNT_PUBLIC_ALIASES=(.+)$/m)[1].trim().split(',');
  assert.ok(aliases.includes(origin));
  assert.ok(aliases.includes('https://api.offerwinner.com'));
  for (const name of ['offerwinner.com','api.offerwinner.com','admin.offerwinner.com','www.offerwinner.com','download.offerwinner.com']) {
    assert.ok(proxy.split('listen 443 ssl;').slice(1).some(block =>
      block.match(/server_name ([^;]+)/)[1].split(' ').includes(name)));
  }
  assert.ok(proxy.includes('return 302 https://offerwinner.com/admin;'));
  assert.ok(proxy.includes('return 302 https://offerwinner.com/downloads/windows-setup.exe;'));
  assert.ok(proxy.split('listen 443 ssl;').slice(1).some(block => block.match(/server_name ([^;]+)/)[1].split(' ').includes(host)));
  assert.ok(proxy.includes('return 308 https://$host$request_uri;'));
  assert.ok(proxy.includes('include /etc/nginx/snippets/interview-app.conf;'));
  const app = read('interview-app.conf');
  assert.ok(app.includes('proxy_set_header Upgrade $http_upgrade;'));
  assert.ok(app.includes('proxy_buffering off;'));
});

test('public demo photos use an explicit allowlist of available media', () => {
  const config = fs.readFileSync(path.join(__dirname, '../deploy/interview-app.conf'), 'utf8');
  const route = new RegExp(config.match(/location ~ (\^\/site\/demo\/\S+) \{/)[1]);
  for (const name of ['offerwinner-interview-zh.webp', 'offerwinner-interview-en.jpg', 'offerwinner-cpp.jpg', 'offerwinner-mark.webp']) {
    assert.equal(route.exec('/site/demo/' + name)?.[1], name);
    assert.ok(fs.statSync(path.join(__dirname, '../website/demo-media', name)).size > 0);
  }
  assert.ok(!route.test('/site/demo/offerwinner-private.jpg'));
  assert.ok(!route.test('/site/demo/../offerwinner-cpp.jpg'));
});

test('only Windows downloads are exposed to customers', () => {
  for (const file of ['src/main/main.js', 'src/renderer/dashboard-pages.js', 'backend/server.py', 'tools/package-demo-downloads.sh']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.doesNotMatch(source, /mac-silicon|mac-intel|Interview-Assistant-mac-/i);
  }
});

test('dashboard allows only the intended OfferWinner download paths on the release origin', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
  const main = read('main/main.js');
  const match = main.match(/target\.origin===releaseOrigin && \/(.+?)\/\.test\(target\.pathname\) && !target\.username && !target\.password && !target\.search && !target\.hash/);
  assert.ok(match);
  const allowed = new RegExp(match[1]);
  const ui = read('renderer/dashboard-pages.js');
  for (const slug of ['windows-setup.exe', 'offerwinner.zip']) {
    assert.ok(ui.includes("'/downloads/" + slug + "'"));
    assert.ok(allowed.test('/downloads/' + slug));
    assert.ok(!allowed.test('/downloads/' + slug + '.other'));
  }
  assert.ok(read('renderer/dashboard.html').includes('data-download="windows-setup.exe"'));
  assert.ok(!allowed.test('/downloads/offerwinnerXzip'));
  assert.ok(allowed.test('/downloads/windows-1.16.39'));
});
