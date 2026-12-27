'use strict';
// Run only against the isolated Electron fixture, with --native-move on Windows.
const {screen, globalShortcut, BrowserWindow} = require('electron');
const {execFile} = require('node:child_process');
const assert = require('node:assert/strict');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = require('node:util').promisify(execFile);

module.exports = async function checkPointer(win) {
  assert.equal(process.platform, 'win32');
  const wc = win.webContents;
  const initial = screen.getCursorScreenPoint();
  const home = win.getBounds();
  const move = async point => {
    const {x,y} = screen.dipToScreenPoint(point);
    await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      `Add-Type -Namespace Test -Name Cursor -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr SetThreadDpiAwarenessContext(System.IntPtr value);'; [Test.Cursor]::SetThreadDpiAwarenessContext([IntPtr](-4)); [Test.Cursor]::SetCursorPos(${x},${y})`],{windowsHide:true});
  };
  const active = () => wc.executeJavaScript("document.body.classList.contains('following-pointer')");
  win.setOpacity(1);
  win.show();
  win.focus();
  try {
    assert.equal(BrowserWindow.getAllWindows().filter(w=>w.isVisible()).length,1);
    assert.equal(globalShortcut.isRegistered('Alt+1'),false);
    const point = await wc.executeJavaScript("(()=>{const r=document.querySelector('.brand-token').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
    const at = dx => ({x:home.x+point.x+dx,y:home.y+point.y});
    await move(at(0));
    await wait(600);
    const start = screen.getCursorScreenPoint();
    assert.ok(Math.abs(start.x-at(0).x)<=2 && Math.abs(start.y-at(0).y)<=2,
      'Cursor moved outside the test target: '+JSON.stringify([start,at(0)]));
    assert.ok(await active(),'brand hover did not arm');
    await move(at(65));
    await wait(120);
    assert.ok(Math.abs(win.getBounds().x-home.x-65)<=2,'window did not follow: '+JSON.stringify([home,win.getBounds(),screen.getCursorScreenPoint()]));
    assert.ok(await active(),'DPI rounding interrupted movement');
    await wait(850);
    assert.ok(!await active(),'idle release failed');
    console.log('PASS native hover, movement, release, single window and Alt+1 unregistered');
    wc.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});
    await wait(950);
    assert.ok(await active(),'drag dropped while held');
    await move(at(12));
    await wait(100);
    wc.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});
    await wait(100);
    assert.ok(!await active(),'drag release failed');
    assert.ok(Math.abs(win.getBounds().x-home.x-12)<=2,'drag failed: '+JSON.stringify([home,win.getBounds(),screen.getCursorScreenPoint()]));
    console.log('PASS left button drag and release');
  } finally {
    win.setOpacity(0);
    await move(initial);
    win.setBounds(home);
  }
};
