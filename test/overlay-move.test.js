'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const { bindOverlay } = require('../src/main/overlay');

test('the move hint covers the title bar and stops at buttons', () => {
  const html = fs.readFileSync(require.resolve('../src/renderer/index.html'), 'utf8');
  const bar = html.match(/<nav id="commandBar"[^]*?<\/nav>/)[0];
  assert.match(bar, /^<nav [^>]*title="Drag or hover/);
  for (const [button] of bar.matchAll(/<button\b[^>]*>/g)) {
    assert.match(button, / title="/, button);
  }
});

function fixture(t, scaleFactor = 1) {
  let now = 0, tick;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', fn => { tick = fn; return 1; });
  t.mock.method(globalThis, 'clearInterval', () => { tick = undefined; });
  const keys = new Map(), positions = [];
  const win = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { send() {} }),
    workspaceView: 'compact',
    isVisible: () => true, isMinimized: () => false,
    isMaximized: () => false, isFullScreen: () => false,
    setIgnoreMouseEvents() {},
    getBounds() {
      const [x, y] = positions.at(-1) || [100, 80];
      return { x, y, width: 500, height: 300 };
    },
    setBounds({x,y,width,height}) {
      assert.deepEqual([width,height],[500,300]);
      positions.push([x,y]);
    },
    setPosition(x, y) { positions.push([x, y]); },
  });
  let point = { x: 120, y: 90 };
  const display = ({x}) => ({ scaleFactor, workArea: { x: x < 0 ? -1000 : 0, y: 20, width: 1000, height: 700 } });
  const overlay = bindOverlay(win, {
    register(key, fn) { keys.set(key, fn); return true; },
    unregister(key) { keys.delete(key); },
  }, { getCursorScreenPoint: () => point, getDisplayNearestPoint: display, getDisplayMatching: display }, {}, 'win32');
  return {
    win, keys, positions, geometry: overlay.geometry, follow: overlay.followPointer,
    step(x, y, ms = 16) { point = {x, y}; now += ms; tick?.(); },
    tracking: () => !!tick,
  };
}

test('125% Windows drag, hover and keyboard moves never accumulate rounded dimensions', t => {
  const f = fixture(t, 1.25);
  let native, requested;
  const original = f.win.getBounds;
  f.win.getBounds = () => native || original();
  f.win.setBounds = bounds => {
    requested = bounds;
    // Enclose in physical pixels, then round back out to logical pixels.
    const round = size => Math.ceil(Math.ceil(size * 1.25) / 1.25);
    native = {...bounds, width:round(bounds.width), height:round(bounds.height)};
  };
  f.geometry.setBounds({x:101,y:81,width:501,height:303});
  assert.deepEqual(native, {x:100,y:80,width:502,height:304});
  for (const mode of ['drag', true, 'drag']) {
    f.follow(mode);
    f.step(native.x + 37, native.y + 25);
    f.follow(false);
    assert.equal(native.x % 4, 0);
    assert.equal(native.y % 4, 0);
    assert.deepEqual([requested.width, requested.height], [501,303]);
  }
  assert.deepEqual([native.x,native.y], [148,128]);
  f.keys.get('Control+Right')();
  assert.deepEqual(requested, {x:188,y:128,width:501,height:303});
  f.win.emit('will-resize');
  native = {...native, width:612, height:400};
  f.keys.get('Control+Left')();
  assert.deepEqual(requested, {x:148,y:128,width:612,height:400});
});

test('follow preserves the grab point across monitors, clamps to work areas and releases on idle', async t => {
  const f = fixture(t);
  const done = f.follow(true);
  f.step(120, 90, 1200);
  assert.deepEqual(f.positions, []);
  f.step(200, 150);
  f.step(200, 150, 100);
  assert.deepEqual(f.positions, [[180, 140]]);
  f.step(990, 705);
  f.step(-990, 21);
  f.step(-700, 200);
  assert.deepEqual(f.positions.slice(1), [[500, 420], [-1000, 20], [-720, 190]]);
  f.step(-700, 200, 500);
  assert.equal(f.tracking(), true);
  f.step(-700, 200, 300);
  assert.equal(f.tracking(), false);
  await done;
  f.step(-600, 190);
  assert.equal(f.positions.length, 4);
});

test('drag ignores idle and position rounding until release', async t => {
  const f = fixture(t);
  const done = f.follow('drag');
  f.step(160, 100);
  f.win.emit('resize');
  f.step(160, 100, 1200);
  f.step(200, 150);
  assert.deepEqual(f.positions, [[140, 90], [180, 140]]);
  f.follow(false);
  await done;
  assert.equal(f.tracking(), false);
});

test('keyboard takes over from follow and teardown never keeps moving a hidden or inactive overlay', t => {
  const f = fixture(t);
  f.win.workspaceView = 'expanded';
  f.follow(true);
  f.keys.get('Control+Left')();
  f.step(240, 140);
  assert.deepEqual(f.positions, [[60, 80]]);
  for (const event of ['blur', 'hide', 'minimize', 'will-resize', 'maximize', 'response-keys', 'render-process-gone', 'closed']) {
    f.follow(true);
    assert.ok(f.tracking());
    (event === 'render-process-gone' ? f.win.webContents : f.win).emit(event);
    assert.equal(f.tracking(), false, event);
  }
});

test('follow requires a visible, interactive overlay with the pointer inside', t => {
  const f = fixture(t);
  for (const view of ['welcome', 'dashboard']) {
    f.win.workspaceView = view;
    assert.equal(f.follow(true), undefined);
  }
  f.win.workspaceView = 'compact';
  f.keys.get('CommandOrControl+Alt+P')();
  assert.equal(f.follow(true), undefined);
  f.keys.get('CommandOrControl+Alt+P')();
  f.win.isVisible = () => false;
  assert.equal(f.follow(true), undefined);
  f.win.isVisible = () => true;
  f.step(90, 60);
  assert.equal(f.follow(true), undefined);
  assert.equal(f.tracking(), false);
});

test('only the workspace main frame can send one boolean to the follow handler', () => {
  const js = fs.readFileSync(require.resolve('../src/main/main.js'), 'utf8');
  const frame = {}, calls = [];
  let handle;
  vm.runInNewContext(js.slice(js.indexOf("ipcMain.handle('overlay-follow'"), js.indexOf("ipcMain.handle('workspace-view'")), {
    mainWindow: {webContents: {mainFrame: frame}},
    overlayController: {followPointer(value) { calls.push(value); }},
    ipcMain: {handle(_name, fn) { handle = fn; }},
  });
  for (const args of [[{}, true], [{senderFrame: {}}, true], [{senderFrame: frame}, 1], [{senderFrame: frame}, true, 42]]) {
    assert.throws(() => handle(...args), /Invalid overlay/);
  }
  handle({senderFrame: frame}, true);
  handle({senderFrame: frame}, false);
  assert.deepEqual(calls, [true, false]);
});

test('half a second of stable mouse hover arms movement, but controls, scrolling and clicks do not', async t => {
  const f = fixture(t), events = {}, classes = new Set();
  let pending;
  const register = (name, fn) => { events[name] = fn; };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/overlay-move.js'), 'utf8'), {
    document: {addEventListener: register, body: {classList: {add: v => classes.add(v), remove: v => classes.delete(v)}}},
    window: {addEventListener: register, api: {followPointer: f.follow}},
    setTimeout(fn, ms) { assert.equal(ms, 500); pending = () => fn(); return 1; },
    clearTimeout() { pending = undefined; },
  });
  const move = (selector, buttons = 0, screenX = 120, pointerType = 'mouse') => {
    const matches = rule => rule.split(', ').includes(selector);
    const closest = rule => matches(rule) || (selector === 'button' && rule.includes('.workspace-header'));
    events.pointermove({pointerType, buttons, screenX, screenY: 90, target: {closest, matches}});
  };
  for (const selector of ['button', 'textarea', 'input', 'select', 'a', '#answer', '#transcript']) {
    move(selector);
    assert.equal(pending, undefined);
  }
  move('.workspace-header', 1);
  assert.equal(pending, undefined);
  move('#chatPage', 0, 120, 'touch');
  assert.equal(pending, undefined);
  move('#commandBar', 0, 120, '');
  assert.ok(pending);
  events.pointerout();
  for (const event of ['pointerout', 'pointerdown', 'keydown', 'wheel', 'blur', 'visibilitychange']) {
    move('#chatPage');
    assert.ok(pending);
    events[event]({button:1});
    assert.equal(pending, undefined);
  }
  move('.workspace-header');
  const first = pending;
  move('.workspace-header', 0, 122);
  assert.equal(pending, first);
  move('.workspace-header', 0, 130);
  assert.notEqual(pending, first);
  const done = pending();
  assert.ok(classes.has('following-pointer'));
  events.pointerout();
  f.step(320, 190);
  assert.deepEqual(f.positions, [[300, 180]]);
  events.pointerdown({button:1});
  await done;
  assert.equal(classes.size, 0);
  assert.equal(f.tracking(), false);
});
