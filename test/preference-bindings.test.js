'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {bindOverlay}=require('../src/main/overlay');
const {migratePreferences, validate}=require('../src/main/preferences');

test('registration conflicts identify their action and clear after a successful rebind', () => {
  const win = Object.assign(new EventEmitter(), { webContents: {send() {}} });
  const updates = [];
  win.on('shortcut-conflicts', actions => updates.push(actions));
  const ctrl = bindOverlay(win, {
    register: key => key !== 'Control+H',
    unregister() {},
  }, {}, {}, 'win32');
  assert.deepEqual(ctrl.unavailableActions, ['capture']);
  ctrl.configure({ capture: 'Mod+K' });
  assert.deepEqual(ctrl.unavailableActions, []);
  assert.deepEqual(updates, [['capture'], []]);
});
test('custom shortcut conflicts roll back, including collapsed panel bindings',()=>{
  const bindings=new Map(),calls=[];
  const win=Object.assign(new EventEmitter(),{webContents:{send:(...args)=>calls.push(args)}});
  const native={register:(key,fn)=>{if(bindings.has(key))return false;bindings.set(key,fn);return true;},unregister:key=>bindings.delete(key)};
  const ctrl=bindOverlay(win,native,{}, {},'darwin');
  bindings.set('Alt+9',()=>{});
  assert.throws(()=>ctrl.configure({capture:'Mod+K','scroll-up':'Alt+9'}),/unavailable/);
  assert.ok(bindings.has('Command+H'));
  assert.ok(!bindings.has('Command+K'));
  assert.throws(()=>validate({shortcuts:{capture:'Mod+B'}}),/unique/);
  ctrl.configure({capture:'Mod+K','scroll-up':'Alt+7'});
  assert.ok(!bindings.has('Command+H'));
  bindings.get('Command+K')();
  win.emit('response-keys',true);bindings.get('Alt+7')();
  assert.ok(calls.some(([channel,action])=>channel==='gear-action' && action==='scroll-up'));
  win.emit('closed');
  assert.deepEqual([...bindings.keys()],['Alt+9']);
});

test('retired transcript bindings are dropped from saved preferences without changing other bindings', () => {
  const saved = { sttLanguage: 'zh', shortcuts: { responses: 'Alt+7', transcripts: 'Alt+9', capture: 'Mod+K' } };
  const current = validate(migratePreferences(saved));
  assert.deepEqual(current, { sttLanguage: 'zh', shortcuts: { capture: 'Mod+K' } });
  assert.equal(saved.shortcuts.transcripts, 'Alt+9');
  assert.throws(() => validate({ shortcuts: { responses: 'Alt+2' } }));
  assert.throws(() => validate({ shortcuts: { transcripts: 'Alt+2' } }), /Unknown shortcut/);
});
