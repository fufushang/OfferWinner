'use strict';

const {schema,validate} = require('./preferences');
const {revealWindow} = require('./singleInstance');
const panelActions = new Set(['scroll-up','scroll-down']);
const moves = {Left:[-40,0], Right:[40,0], Up:[0,-40], Down:[0,40]};

// Windows rounds both edges outwards. At 125% only every fourth DIP
// starts on a whole pixel. Keep the origin aligned, including at work-area edges.
function pixelStep(scale) {
  // Limit snapping on unusual custom scales to keep the pointer responsive.
  for (let step = 1; step <= 5; step++) {
    if (Math.abs(step * scale - Math.round(step * scale)) < 1e-5) return step;
  }
  return 1;
}

function alignedPosition(value, origin, min, max, step) {
  const first = Math.ceil((min - origin) / step);
  const last = Math.floor((max - origin) / step);
  if (last < first) return min;
  return origin + step * Math.max(first, Math.min(last, Math.round((value - origin) / step)));
}

function bindGeometry(win, screen, platform) {
  let requested, measured;
  function getBounds() {
    const bounds = win.getBounds();
    // A non-integral physical size can also round up on readback. Reuse
    // the requested size only while the native size hasn't changed.
    if (measured && bounds.width === measured.width && bounds.height === measured.height) {
      return {...bounds, width:requested.width, height:requested.height};
    }
    return bounds;
  }
  win.on('will-resize', () => { measured = undefined; });

  function setBounds(bounds, display = screen.getDisplayMatching(bounds), moving = false) {
    const {width, height} = bounds;
    const {workArea:area, bounds:origin = area, scaleFactor = 1} = display;
    const windows = platform === 'win32';
    const step = windows ? pixelStep(scaleFactor) : 1;
    const x = alignedPosition(bounds.x, origin.x, area.x, area.x + area.width - width, step);
    const y = alignedPosition(bounds.y, origin.y, area.y, area.y + area.height - height, step);
    const before = win.getBounds();
    if (moving && x === before.x && y === before.y) return;
    const next = {x,y,width,height};
    const changingScale = windows && (screen.getDisplayMatching(before).scaleFactor || 1) !== scaleFactor;
    win.setBounds(next);
    // The first move between monitors can use the previous monitor's DPI.
    if (changingScale) win.setBounds(next);
    requested = next;
    measured = windows ? win.getBounds() : undefined;
  }
  return {getBounds, setBounds};
}

// Sample in screen DIPs: moving a frameless window underneath the pointer
// changes client coordinates, and fast movement can leave a compact window.
function bindPointerFollow(win, screen, geometry) {
  let finish;
  function stop() {
    finish?.();
    finish = undefined;
  }
  for (const event of ['hide', 'minimize', 'blur', 'will-resize', 'maximize', 'response-keys', 'closed']) {
    win.on(event, stop);
  }
  win.webContents.on?.('did-start-loading', stop);
  win.webContents.on?.('render-process-gone', stop);

  function start(drag = false) {
    if (finish || !['compact', 'expanded'].includes(win.workspaceView) ||
        !win.isVisible() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return;
    let last = screen.getCursorScreenPoint();
    const bounds = geometry.getBounds();
    const offsetX = last.x - bounds.x, offsetY = last.y - bounds.y;
    if (offsetX < 0 || offsetY < 0 || offsetX >= bounds.width || offsetY >= bounds.height) return;
    let movedAt;
    return new Promise(resolve => {
      const timer = setInterval(() => {
        // No animation or inertia. A brief pause also releases the pointer.
        if (!drag && movedAt !== undefined && Date.now() - movedAt >= 800) return stop();
        const point = screen.getCursorScreenPoint();
        if (point.x === last.x && point.y === last.y) return;
        last = point;
        movedAt = Date.now();
        geometry.setBounds({...bounds, x:point.x - offsetX, y:point.y - offsetY},
          screen.getDisplayNearestPoint(point), true);
      }, 16);
      finish = () => {
        clearInterval(timer);
        resolve();
      };
    });
  }
  return { start, stop };
}

function welcomeBounds(area, previous) {
  const width = Math.min(440, area.width);
  const height = Math.min(432, area.height);
  const x = previous?.x ?? area.x + Math.floor((area.width - width) / 2);
  const y = previous?.y ?? area.y + Math.floor((area.height - height) / 2);
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width, height,
  };
}

function watchTopmost(win) {
  function check() {
    if (win.isDestroyed() || !['compact', 'expanded'].includes(win.workspaceView) ||
        !win.isVisible() || win.isMinimized() || win.isAlwaysOnTop()) return;
    // Repair a lost flag only. Never raise over other topmost windows or take focus.
    win.setAlwaysOnTop(true, 'pop-up-menu');
  }
  let timer;
  function start() {
    check();
    timer ??= setInterval(check, 2000);
  }
  function stop() {
    clearInterval(timer);
    timer = undefined;
  }
  win.on('show', start);
  win.on('restore', start);
  win.on('hide', stop);
  win.on('minimize', stop);
  win.once('closed', stop);
}

function bindOverlay(win, shortcuts, screen, initial={}, platform=process.platform) {
  if (platform === 'win32') watchTopmost(win);
  const owned=new Map(), fixed=new Map();
  const geometry = bindGeometry(win, screen, platform);
  const follow = bindPointerFollow(win, screen, geometry);
  let map={...schema.shortcuts,...initial}, expanded=false, passthrough=false, failures=[], unavailableActions=[];
  const native = key => key.replace(/^Mod\+/,platform==='darwin'?'Command+':'Control+');
  function toggle() {
    if (win.workspaceView === 'dashboard') return;
    if (win.isVisible()) win.hide(); else revealWindow(win);
  }
  function act(action) {
    if (win.workspaceView === 'dashboard') return;
    if(action==='visibility') return toggle();
    if(Object.hasOwn(moves,action)){
      follow.stop();
      const b=geometry.getBounds();
      const [dx,dy]=moves[action];
      geometry.setBounds({...b, x:b.x + dx, y:b.y + dy}, screen.getDisplayMatching(b), true);
    } else {
      // The existing topmost window stays interactive on an intentional click.
      // showInactive presents it on Windows and macOS without activating it.
      if(action==='solve' && win.workspaceView && win.workspaceView!=='welcome' && !win.isVisible()) {
        win.showInactive();
      }
      win.webContents.send('gear-action',action);
    }
  }
  function register(key,callback) {
    try {return shortcuts.register(key,callback);} catch {return false;}
  }
  for(const [key,callback] of Object.entries({
    H:toggle,P:()=>{follow.stop();passthrough=!passthrough;win.setIgnoreMouseEvents(passthrough);win.webContents.send('overlay-pointer',passthrough);},
    S:()=>win.webContents.send('practice-capture'),...Object.fromEntries(Object.keys(moves).map(k=>[k,()=>act(k)]))
  })){
    const accelerator='CommandOrControl+Alt+'+key;
    fixed.set(accelerator,register(accelerator,() => {
      if (win.workspaceView !== 'dashboard') callback();
    }));
  }
  function reconcile(next,strict=false){
    const desired=new Map(Object.entries(next).filter(([a])=>expanded||!panelActions.has(a)).map(([a,k])=>[native(k),a]));
    const added=[], missing=[];
    for(const [k,a] of desired){
      if(owned.has(k)) continue;
      if(register(k,()=>act(owned.get(k)))) {owned.set(k,a);added.push(k);} else missing.push(k);
    }
    if(strict && !expanded){
      for(const action of panelActions){
        const key=native(next[action]);
        if(next[action]===map[action] || owned.has(key)) continue;
        if(register(key,()=>{})) shortcuts.unregister(key); else missing.push(key);
      }
    }
    const conflicts=missing.filter(key=>!failures.includes(key) || [...desired].some(([k,a])=>k===key && next[a]!==map[a]));
    if(strict && conflicts.length){
      for(const k of added){shortcuts.unregister(k);owned.delete(k);}
      throw Error('Shortcut unavailable: '+conflicts.join(', '));
    }
    for(const k of owned.keys()) if(!desired.has(k)){shortcuts.unregister(k);owned.delete(k);}
    for(const [k,a] of desired) if(owned.has(k)) owned.set(k,a);
    failures=missing.concat([...fixed].filter(([,ok])=>!ok).map(([k])=>k));
    unavailableActions=missing.filter(key=>desired.has(key)).map(key=>desired.get(key));
    map=next;
    win.webContents.send('overlay-unavailable',failures);
    win.emit('shortcut-conflicts',unavailableActions);
  }
  reconcile(map);
  win.on('response-keys',enabled=>{if(expanded!==enabled){expanded=enabled;reconcile(map);}});
  win.once('closed',()=>{for(const k of owned.keys())shortcuts.unregister(k);for(const [k,ok] of fixed)if(ok)shortcuts.unregister(k);});
  return {
    geometry,
    followPointer(enabled) {
      if (!enabled) return follow.stop();
      if (!passthrough) return follow.start(enabled === 'drag');
    },
    get unavailable(){return failures;},
    get unavailableActions(){return unavailableActions;},
    canShow:()=>owned.has(native(map.visibility)) || fixed.get('CommandOrControl+Alt+H'),
    configure(value,strict=true){validate({shortcuts:value});reconcile({...schema.shortcuts,...value},strict);}
  };
}
module.exports={bindOverlay, welcomeBounds};
