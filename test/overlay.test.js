'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { bindOverlay } = require('../src/main/overlay');

test('overlay toggles, clamps movement and releases only its own shortcuts', () => {
  const bindings = new Map();
  const shortcuts = {
    register(key, fn) {
      if (key.endsWith('+Up')) return false;
      bindings.set(key, fn);
      return true;
    },
    unregister(key) { bindings.delete(key); },
  };
  const win = Object.assign(new EventEmitter(), {
    visible: true,
    isVisible() { return this.visible; },
    hide() { this.visible = false; },
    isMinimized() { return false; },
    show() { this.visible = true; },
    focus() { this.focusCalls = (this.focusCalls || 0) + 1; },
    showInactive() { this.visible = true; this.hints = (this.hints || 0) + 1; },
    setIgnoreMouseEvents(value) { this.ignore = value; },
    webContents: { send() {} },
    getBounds() { return { x: -710, y: 5, width: 500, height: 300 }; },
    setBounds({x, y, width, height}) {
      assert.deepEqual([width, height], [500, 300]);
      this.position = [x, y];
    },
  });
  const screen = { getDisplayMatching: () => ({ workArea: { x: -720, y: 0, width: 720, height: 640 } }) };
  const invoke = (key) => bindings.get('CommandOrControl+Alt+' + key)();
  const controller=bindOverlay(win, shortcuts, screen,{},'win32');
  assert.deepEqual(controller.unavailable, ['Control+Up','CommandOrControl+Alt+Up']);
  assert.deepEqual(controller.unavailableActions, ['Up']);
  invoke('H');
  assert.equal(win.visible, false);
  invoke('H');
  assert.equal(win.visible, true);
  assert.equal(win.focusCalls,1);
  win.workspaceView='compact';
  win.hide();
  bindings.get('Control+H')();
  assert.equal(win.visible,false);
  bindings.get('Control+Enter')();
  bindings.get('Control+Enter')();
  assert.equal(win.hints,1);
  assert.equal(win.focusCalls,1);
  invoke('P');
  assert.equal(win.ignore, true);
  invoke('P');
  assert.equal(win.ignore, false);
  invoke('Left');
  assert.deepEqual(win.position, [-720, 5]);
  const sent=[];
  win.webContents.send=(channel,action)=>sent.push([channel,action]);
  bindings.get('Control+Enter')();
  win.emit('response-keys',true);
  win.workspaceView='expanded';
  bindings.get('Control+Enter')();
  assert.equal(bindings.has('Alt+2'),false);
  assert.equal(bindings.has('Alt+1'),false);
  bindings.get('Control+Shift+Down')();
  assert.deepEqual(sent.filter(([c])=>c==='gear-action'),[
    ['gear-action','solve'],['gear-action','solve'],['gear-action','scroll-down'],
  ]);
  win.workspaceView = 'dashboard';
  win.hide();
  sent.length = 0;
  for (const key of ['Control+B', 'Control+H', 'Control+Enter']) bindings.get(key)();
  for (const key of ['H', 'P', 'S']) invoke(key);
  assert.equal(win.visible, false);
  assert.equal(win.ignore, false);
  assert.deepEqual(sent, []);
  win.emit('response-keys',false);
  assert.equal(bindings.has('Alt+1'),false);
  bindings.set('Control+A', () => {});
  win.emit('closed');
  assert.deepEqual([...bindings.keys()], ['Control+A']);
});
const { welcomeBounds } = require('../src/main/overlay');

test('welcome is centered on the selected display, including negative coordinates', () => {
  assert.deepEqual(welcomeBounds({x:-1920,y:40,width:1920,height:1040}),
    {x:-1180,y:344,width:440,height:432});
  assert.deepEqual(welcomeBounds({x:10,y:20,width:360,height:300}),
    {x:10,y:20,width:360,height:300});
});

test('welcome keeps its drag position during account refresh and clamps to the work area', () => {
  const area = {x:20,y:30,width:1200,height:760};
  assert.deepEqual(welcomeBounds(area,{x:123,y:88}),{x:123,y:88,width:440,height:432});
  assert.deepEqual(welcomeBounds(area,{x:-500,y:850}),{x:20,y:358,width:440,height:432});
});

test('Windows checks visible overlays on show, restore and periodically without re-raising them', t => {
  let tick, top = false, visible = true, minimized = false;
  const writes = [];
  t.mock.method(globalThis, 'setInterval', (fn, ms) => {
    assert.equal(ms, 2000);
    assert.equal(tick, undefined);
    tick = fn;
    return 1;
  });
  t.mock.method(globalThis, 'clearInterval', () => { tick = undefined; });
  const win = Object.assign(new EventEmitter(), {
    webContents: {send() {}}, isDestroyed: () => false,
    isVisible: () => visible, isMinimized: () => minimized,
    isAlwaysOnTop: () => top,
    setAlwaysOnTop(value, level) { top = value; writes.push([value, level]); },
  });
  bindOverlay(win, {register:()=>true, unregister(){}}, {}, {}, 'win32');
  win.workspaceView = 'welcome';
  win.emit('show');
  win.workspaceView = 'dashboard';
  tick();
  win.workspaceView = 'compact';
  visible = false;
  tick();
  visible = true;
  minimized = true;
  tick();
  assert.equal(writes.length, 0);
  win.emit('minimize');
  assert.equal(tick, undefined);
  minimized = false;
  win.emit('restore');
  win.emit('show');
  tick();
  assert.deepEqual(writes, [[true, 'pop-up-menu']]);
  top = false;
  win.workspaceView = 'expanded';
  tick();
  assert.equal(top, true);
  win.emit('hide');
  assert.equal(tick, undefined);
  top = false;
  win.emit('show');
  assert.equal(writes.length, 3);
  win.emit('closed');
  assert.equal(tick, undefined);
});
