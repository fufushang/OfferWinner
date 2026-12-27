'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {visit} = require('./check-windows-upgrade.cjs');

async function exercise() {
  const wait = async (check,label) => {
    for (let i=0; i<120; i++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve,50));
    }
    throw Error(label);
  };
  const assert = (value,label) => { if (!value) throw Error(label); };
  const shot = async name => {
    window.saveTestFrame(name);
    await wait(() => window.testFrameDone === name,name);
  };
  const sockets = [];
  window.WebSocket = class {
    static OPEN = 1;
    constructor() {
      sockets.push(this);
      queueMicrotask(() => { this.readyState=1; this.onopen(); });
    }
    send() {}
    close() { this.readyState=3; }
    disconnect(code) { this.close(); this.onclose({code}); }
    caption(text,final=true) {
      this.onmessage({data:JSON.stringify({type:'Results',is_final:final,channel:{alternatives:[{transcript:text}]}})});
    }
  };
  const source = new AudioContext();
  const stream = () => source.createMediaStreamDestination().stream;
  let micAvailable = false;
  getMicStream = async () => {
    if (!micAvailable) throw Error('Test microphone disconnected');
    return stream();
  };
  getSystemStream = async () => stream();
  state.settings.deepgramApiKey='test-only';
  await $('sessionAction').onclick();
  showTranscript(true);
  const sys = sockets[0];
  const status = () => $('audioChannels').textContent;
  const transcript = () => $('transcript').textContent;
  assert(!state.dgMic && state.dgSys && !$('retryMic').hidden,'missing per-input retry');
  sys.caption('Which road is closed?');
  const degraded = status();
  await shot('audio-degraded');
  await $('retryMic').onclick();
  assert(sockets.length===1 && !$('retryMic').hidden,'failed retry disturbed healthy socket');
  micAvailable=true;
  await $('retryMic').onclick();
  const mic = sockets[1];
  mic.caption('I would check the graph.');
  sys.caption('Which alternative route is shorter?');
  assert(transcript().includes('alternative route') && transcript().includes('check the graph'),'missing captions');
  sys.caption('stale interim',false);
  sys.disconnect(1008);
  assert(!transcript().includes('stale interim') && !$('retrySys').hidden,'terminal failure');
  await $('retrySys').onclick();
  const replacement=sockets[2];
  sys.caption('late obsolete result');
  replacement.caption('The system input recovered.');
  assert(!transcript().includes('late obsolete') && state.dgMic.ws===mic,'late callback or microphone interrupted');
  replacement.disconnect(1006);
  assert($('retrySys').hidden && status().includes('reconnecting'),'automatic reconnect status');
  await wait(() => sockets.length===4 && state.dgSys.ws===sockets[3],'automatic reconnect');
  const recovered=status();
  assert(recovered.includes('Mic: open') && recovered.includes('System: open'),'both inputs open');
  await wait(() => $('toast').classList.contains('hidden'),'toast dismissed');
  await shot('audio-recovered');
  mic.disconnect(1008);
  let finish;
  getMicStream = () => new Promise(resolve => { finish=resolve; });
  const pending=$('retryMic').onclick();
  await wait(()=>finish,'pending permission');
  await stopListening();
  const late=stream();
  finish(late);
  await pending;
  assert(late.getAudioTracks()[0].readyState==='ended' && !state.listening && sockets.length===4,'pause cancelled retry');
  await source.close();
  return {degraded,recovered,failedRetryKeptSystem:true,systemRetryKeptMic:true,staleCaptionDiscarded:true,
    automaticReconnect:true,pauseReleasedLateTrack:true,transport:'local fixture'};
}

async function run() {
  const [exe,out]=process.argv.slice(2);
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'audio-recovery-'));
  const result=await visit(exe,profile,'('+exercise.toString()+')()',{evidence:out,timeoutMs:45000});
  await fs.writeFile(path.join(out,'audio.json'),JSON.stringify(result,null,2));
  console.log('Passed packaged channel recovery and cancellation.');
}
run().catch(error=>{ console.error(error); process.exitCode=1; });
