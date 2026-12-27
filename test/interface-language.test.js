'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('the latest explicit device interface language survives login, existing accounts and logout', () => {
  const source = fs.readFileSync(path.join(__dirname,'../src/main/accountSpace.js'),'utf8');
  const functions = source.slice(source.indexOf('function profileDirectory'),source.indexOf('// A single surviving'));
  const root = path.join('root','test-profile');
  const guest = path.join(root,'profiles','signed-out');
  const user = {storageId:'a'.repeat(64),email:'fixture@example.invalid'};
  const profile = path.join(root,'profiles',user.storageId);
  const disk = new Map([[profile,{interfaceLanguage:'zh-CN',sttLanguage:'zh'}]]);
  const settings = {
    settingsPath: directory => directory || root,
    load: directory => ({interfaceLanguage:'zh-CN',...disk.get(directory)}),
    save: (patch,directory) => { disk.set(directory,{...disk.get(directory),...patch}); },
  };
  const context = vm.createContext({path,settings,app:{getPath:()=>root},AbortController,
    fs:{existsSync:file=>disk.has(file),mkdirSync(){},writeFileSync(){},readFileSync(){throw Error('No legacy settings');}},
    library:{forAccount:()=>({})},
  });
  vm.runInContext(functions,context);
  const openSpace = vm.runInContext('openSpace',context);
  assert.equal(openSpace(user).settings.interfaceLanguage,'zh-CN');
  settings.save({interfaceLanguage:'en'},guest);
  assert.equal(openSpace(user).settings.interfaceLanguage,'en');
  assert.equal(disk.get(profile).interfaceLanguage,'en');
  assert.equal(disk.get(profile).sttLanguage,'zh');
  assert.equal(openSpace(null).settings.interfaceLanguage,'en');
  settings.save({interfaceLanguage:'zh-CN'},guest);
  assert.equal(openSpace(user).settings.interfaceLanguage,'zh-CN');
});
