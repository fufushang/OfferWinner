'use strict';
// Exercise the distributed EXE with a disposable profile. Never upload the desktop capture.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {visit}=require('./check-windows-upgrade.cjs');
async function run(){
  const exe=path.resolve(process.argv[2]),output=path.resolve(process.argv[3]);
  await fs.mkdir(output,{recursive:true});
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'interview-third-'));
  const result=await visit(exe,profile,'('+desktop.toString()+')()');
  assert.ok(result.capture && result.disconnected && result.queue===2 && result.removed===1 && result.survivor && result.roles && result.paused && result.bothFailed);
  const restored=await visit(exe,profile,"window.api.getSettings().then(s=>s.captureDisplay)");
  assert.equal(restored,result.display);
  await fs.writeFile(path.join(output,'installed.json'),JSON.stringify({...result,selectionRestored:true},null,2));
  console.log('PASS installed EXE: capture queue and removal, display selection persistence, disconnected source, audio channel isolation, speaker attribution and pause');
}
async function desktop(){
  $('welcomeGuest').click();await $('finishSetup').onclick();
  await showPanel('menu');openCoding();await loadCaptureDisplays();
  const displays=await window.api.captureDisplays();
  const display=displays.find(d=>d.primary).id;
  $('gearDisplay').value=display;await $('gearDisplay').onchange();
  $('codingDialog').close();
  await $('barCapture').onclick();await $('barCapture').onclick();
  const capture=Boolean(screenProblem?.preview),queue=$('tourPreview').querySelectorAll('button').length;
  $('tourPreview').querySelector('button').click();
  const removed=$('tourPreview').querySelectorAll('button').length;
  await gearAction('reset');
  const absent=Array.from({length:displays.length+1},(_,i)=>String(10000000+i)).find(id=>!displays.some(d=>d.id===id));
  await window.api.saveSettings({captureDisplay:absent});
  let disconnected=false;
  try{await window.api.capturePractice();}catch(e){disconnected=e.message.includes('disconnected');}
  await window.api.saveSettings({captureDisplay:display});
  // Inject independent local tracks and transport events. No live audio leaves the device.
  const channels=[],contexts=[];
  const healthy=async()=>{const ctx=new AudioContext(),dest=ctx.createMediaStreamDestination();contexts.push(ctx);return dest.stream;};
  const unavailable=async()=>{throw Error('test device unavailable');};
  window.DeepgramLive=class{
    constructor(options){this.options=options;channels.push(this);}
    connect(){this.options.onState('open');} close(){} send(){}
  };
  state.settings.deepgramApiKey='local-transport-fixture';
  getMicStream=unavailable;getSystemStream=healthy;
  await startListening();
  const survivor=state.listening && !state.dgMic && state.dgSys && /Mic: unavailable.*System: open/.test($('audioChannels').textContent);
  await stopListening();
  getMicStream=healthy;await startListening();
  const mic=state.dgMic,sys=state.dgSys;
  mic.options.onTranscript({text:'I would use edges',isFinal:false});
  mic.options.onTranscript({text:'I would use graph edges.',isFinal:true});
  sys.options.onTranscript({text:'Which edge is closed?',isFinal:true});
  sys.options.onState('reconnecting');mic.options.onState('open');
  const roles=Boolean($('transcript').querySelector('.you')?.textContent.includes('graph edges') && $('transcript').querySelector('.interviewer')?.textContent.includes('closed') && !$('transcript').querySelector('.interim') && $('audioChannels').textContent.includes('System: reconnecting'));
  await stopListening();const paused=!state.listening && !$('transcript').querySelector('.interim');
  getSystemStream=unavailable;await startListening();
  if(!state.dgMic || state.dgSys)throw Error('System failure interrupted microphone');
  await stopListening();getMicStream=unavailable;await startListening();
  const bothFailed=!state.listening && $('statusText').textContent.includes('Failed to start');
  for(const ctx of contexts)await ctx.close();
  return {display,displayCount:displays.length,capture,queue,removed,disconnected,survivor:Boolean(survivor),roles,paused,bothFailed};
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
