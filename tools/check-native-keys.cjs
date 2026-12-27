'use strict';
const assert=require('node:assert/strict');
const {globalShortcut}=require('electron');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
// Send only combinations registered by this Electron process to its synthetic workspace.
async function press(binding,keys){
  assert.ok(globalShortcut.isRegistered(binding),'Test process does not own '+binding);
  const script=[
    "Add-Type -Namespace Acceptance -Name Keys -MemberDefinition '[System.Runtime.InteropServices.DllImport(\"user32.dll\")] public static extern void keybd_event(byte key,byte scan,uint flags,System.UIntPtr extra);'",
    '$combo=@('+keys.join(',')+')',
    'try {foreach($k in $combo){$flag=[uint32]([int]($k -in 37,38,39,40));[Acceptance.Keys]::keybd_event($k,0,$flag,[UIntPtr]::Zero)}} finally {[Array]::Reverse($combo);foreach($k in $combo){$flag=[uint32](2+[int]($k -in 37,38,39,40));[Acceptance.Keys]::keybd_event($k,0,$flag,[UIntPtr]::Zero)}}'
  ].join('\n');
  await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true});
  await pause(300);
  console.log('Native input: '+binding);
}
module.exports=async function verifyNativeKeys(win){
  const evaluate=expression=>win.webContents.executeJavaScript(expression);
  win.show();win.focus();
  await evaluate("(async()=>{if(tourStep>=0)endTour();await showPanel('chat');await window.api.saveSettings({shortcuts:{capture:'Mod+K'}});$('codingEngine').value='deepseek';$('screenImage').checked=true;clearScreenProblem();})()");
  await press('Control+K',[17,75]);
  assert.ok(await evaluate("(async()=>{for(let i=0;i<40 && !screenProblem?.preview;i++)await new Promise(r=>setTimeout(r,50));return Boolean(screenProblem?.preview)})()"),'Screenshot shortcut did not create a preview');
  assert.ok(await evaluate("$('barCapture').textContent.includes('K')"));
  await press('Control+Enter',[17,13]);
  assert.match(await evaluate("$('answer').textContent"),/Solve fixture/);
  assert.equal(globalShortcut.isRegistered('Alt+1'),false);
  const before=await evaluate("($('chatLog').scrollTop=$('chatLog').scrollHeight,$('chatLog').scrollTop)");
  await press('Control+Shift+Up',[17,16,38]);
  const after=await evaluate("[$('chatLog').scrollTop,$('chatLog').scrollHeight,$('chatLog').clientHeight,document.body.dataset.view,$('livePanel').hidden]");
  assert.ok(after[0]<before,'Scroll position before '+before+', after '+JSON.stringify(after));
  const position=win.getPosition();
  const leftRoom=position[0]>require('electron').screen.getDisplayMatching(win.getBounds()).workArea.x;
  await press(leftRoom?'Control+Left':'Control+Right',[17,leftRoom?37:39]);
  assert.notEqual(win.getPosition()[0],position[0]);
  await press('Control+B',[17,66]);assert.ok(!win.isVisible());
  await press('Control+B',[17,66]);assert.ok(win.isVisible());
  await press('Control+G',[17,71]);assert.ok(await evaluate("!$('answer').textContent && !screenProblem"));
  console.log('PASS Windows native remapped capture, Solve, tabs, long-answer scrolling, movement, hide/show and reset');
};
