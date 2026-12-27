'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { accountOrigin } = require('../src/main/accounts');

function readSource(file) {
  return fs.readFileSync(require.resolve('../src/' + file), 'utf8');
}

const main = readSource('main/main.js');
const gear = readSource('renderer/gear.js');
const preload = readSource('main/preload.js');
const html = fs.readFileSync(require.resolve('../src/renderer/index.html'), 'utf8');

function bindWebLinks(origin, openExternal) {
  const senderFrame = {};
  const dashboardFrame = {};
  const space = {};
  const settings = { interfaceLanguage: 'en' };
  const handlers = new Map();
  vm.runInNewContext(
    main.slice(main.indexOf("ipcMain.handle('web-dashboard'"), main.indexOf("ipcMain.handle('dashboard-manage'")),
    {
      URL,
      ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
      mainWindow: { webContents: { mainFrame: senderFrame } },
      dashboardWindow: { webContents: { mainFrame: dashboardFrame } },
      space, currentSettings: settings,
      accountOrigin: () => accountOrigin(origin),
      shell: { openExternal },
    },
  );
  return { senderFrame, dashboardFrame, settings, handlers, space };
}

test('the quick settings upgrade button opens configured web pricing through the preload bridge', async () => {
  const menu = html.match(/<section id="toolMenu"[\s\S]*?<\/section>/)[0];
  assert.match(menu, /<button id="upgradePro" type="button"><span>Upgrade to Pro<\/span>/);
  const opened = [];
  const button = {};
  const notices = [];
  let fail = false;
  const { senderFrame, handlers } = bindWebLinks('https://interview.example', async url => {
    if (fail) throw Error('Browser unavailable');
    opened.push(url);
  });
  const window = {};
  vm.runInNewContext(preload, {
    process: { argv: [] },
    require: () => ({
      contextBridge: { exposeInMainWorld: (name, api) => { window[name] = api; } },
      ipcRenderer: { invoke: async (channel, ...args) => handlers.get(channel)({ senderFrame }, ...args) },
    }),
  });
  assert.equal(window.api.googleAccount, undefined);
  vm.runInNewContext(
    gear.slice(gear.indexOf("$('upgradePro').onclick"), gear.indexOf('let account;')),
    {
      window,
      $: () => button,
      uiText: text => text,
      toast: (message, isError) => notices.push([message, isError]),
    },
  );
  await button.onclick();
  assert.deepEqual(opened, ['https://interview.example/en/pricing']);
  assert.deepEqual(notices, []);
  fail = true;
  await button.onclick();
  assert.deepEqual(notices, [['Could not open the pricing page.', true]]);
});

test('pricing IPC serves both desktop windows in their selected language and rejects other requests', () => {
  const { senderFrame, dashboardFrame, settings, handlers } = bindWebLinks('http://127.0.0.1:18745', url => url);
  const openPricing = handlers.get('open-pricing');
  assert.throws(() => openPricing({ senderFrame: {} }), /Invalid pricing page request/);
  assert.throws(() => openPricing({ senderFrame: null }), /Invalid pricing page request/);
  assert.throws(() => openPricing({ senderFrame }, 'https://other.example'), /Invalid pricing page request/);
  assert.throws(() => openPricing({ senderFrame: dashboardFrame }, '/checkout'), /Invalid pricing page request/);
  assert.equal(openPricing({ senderFrame }), 'http://127.0.0.1:18745/en/pricing');
  settings.interfaceLanguage = 'zh-CN';
  assert.equal(openPricing({ senderFrame: dashboardFrame }), 'http://127.0.0.1:18745/pricing?lang=zh');
});

test('signed-in purchase market wins over UI language', () => {
  const { senderFrame, settings, handlers, space } = bindWebLinks('http://127.0.0.1:18745', url => url);
  space.user = {market:'cn'};
  assert.equal(handlers.get('open-pricing')({senderFrame}), 'http://127.0.0.1:18745/pricing?lang=zh');
  settings.interfaceLanguage = 'zh-CN';
  space.user.market = 'intl';
  assert.equal(handlers.get('open-pricing')({senderFrame}), 'http://127.0.0.1:18745/en/pricing');
});

test('the desktop account button opens the localized My account page directly', () => {
  assert.match(html, /id="webDashboard">Open My account on the web<\/button>/);
  const { senderFrame, dashboardFrame, settings, handlers } = bindWebLinks('http://127.0.0.1:18745', url => url);
  const openAccount = handlers.get('web-dashboard');
  assert.throws(() => openAccount({ senderFrame: {} }), /Invalid account page request/);
  assert.throws(() => openAccount({ senderFrame }, '/dashboard'), /Invalid account page request/);
  assert.equal(openAccount({ senderFrame }), 'http://127.0.0.1:18745/en/my-account');
  settings.interfaceLanguage = 'zh-CN';
  assert.equal(openAccount({ senderFrame: dashboardFrame }), 'http://127.0.0.1:18745/my-account');
});
