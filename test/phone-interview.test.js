'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {voiceFrame, voiceMedian, validVoice, PhoneVoiceTimeline, ReadingDuration} = require('../src/shared/phone-voice');
const {voiceStore, validPhoneSetup} = require('../src/main/phone-voice');

function tone(frequency, rate = 16000) {
  return Int16Array.from({length:rate/10}, (_,i) =>
    Math.round(6500*Math.sin(2*Math.PI*frequency*i/rate) + 1200*Math.sin(4*Math.PI*frequency*i/rate))).buffer;
}
test('phone enrollment ignores silence and clipping, retains only numerical features', () => {
  assert.equal(voiceFrame(tone(0),16000),null);
  assert.equal(voiceFrame(new Int16Array(1600).fill(32767).buffer,16000),null);
  const frames = [138,140,142].map(f => voiceFrame(tone(f),16000));
  assert.ok(validVoice(voiceMedian(frames)));
  assert.equal(validVoice([Infinity,0,0,0,0]),false);
});
test('six seconds of reading includes short unvoiced intervals and excludes isolated silence', () => {
  const clock = new ReadingDuration(), rate = 16000, samples = rate/10;
  const voiced = voiceFrame(tone(150),rate);
  let seed = 1;
  const hiss = Int16Array.from({length:samples}, () => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return (seed / 2**32 - 0.5) * 9000;
  });
  const unvoiced = voiceFrame(hiss.buffer,rate);
  assert.equal(unvoiced,null);
  for (let i=0;i<80;i++) clock.add(unvoiced,samples,rate);
  assert.equal(clock.seconds(rate),0);
  for (let i=0;i<61;i++) clock.add(i%2 ? unvoiced : voiced,samples,rate);
  assert.equal(clock.voiced/rate,3.1);
  assert.equal(clock.seconds(rate),6.1);
  assert.ok(clock.sufficient(rate,6));
  for (let i=0;i<50;i++) clock.add(null,samples,rate);
  clock.add(voiced,samples,rate);
  assert.equal(clock.seconds(rate),6.2);
});
test('phone labels use stream timestamps, abstain on mixed, similar and short samples, and reset on reconnect', () => {
  const self = voiceFrame(tone(125),16000), other = voiceFrame(tone(225),16000);
  const timeline = new PhoneVoiceTimeline(self,other);
  for (const f of [...Array(10).fill(125), ...Array(10).fill(225)]) timeline.sent(tone(f),16000);
  assert.equal(timeline.role(0,1),'interviewee');
  assert.equal(timeline.role(1,2),'interviewer');
  assert.equal(timeline.role(0,2),'unknown');
  assert.equal(timeline.role(0,0.3),'unknown');
  timeline.other = self;
  assert.equal(timeline.role(0,1),'unknown');
  timeline.reset();
  assert.equal(timeline.role(0,1),'unknown');
  const manual = new PhoneVoiceTimeline(null,null);
  manual.sent(tone(125),16000);
  assert.equal(manual.frames.length,0);
});
test('enrollment replacement, deletion and preflight data are scoped and validated', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ia-voice-test-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const profile = {vector:[7,0,0,0,0], device:'test mic'};
  const saved = voiceStore(dir,'a@example.test','save',profile);
  assert.deepEqual(voiceStore(dir,'A@example.test','read'),saved);
  assert.equal(voiceStore(dir,'b@example.test','read'),null);
  assert.throws(() => voiceStore(dir,'a@example.test','save',{...profile,vector:[7]}));
  assert.deepEqual(voiceStore(dir,'a@example.test','read'),saved);
  assert.ok(validPhoneSetup({device:'default',other:profile.vector}));
  assert.ok(validPhoneSetup({device:'default',other:null}));
  assert.ok(!validPhoneSetup({device:'default',other:null,extra:42}));
  voiceStore(dir,'a@example.test','delete');
  assert.equal(voiceStore(dir,'a@example.test','read'),null);
});

test('speaker corrections follow only the same diarized stream and manual mode stays manual', () => {
  const a = voiceFrame(tone(125),16000), b = voiceFrame(tone(225),16000);
  const timeline = new PhoneVoiceTimeline(a,b);
  const first = timeline.identify(0,2,5,true);
  assert.equal(first.role,'unknown');
  first.correctRole('interviewer');
  assert.equal(timeline.identify(4,6,5,true).role,'interviewer');
  assert.equal(timeline.identify(5,5.1,5,true).role,'unknown');
  assert.equal(timeline.identify(4,6,8,true).role,'unknown');
  timeline.reset();
  first.correctRole('interviewee');
  assert.equal(timeline.identify(4,6,5,true).role,'unknown');
  assert.equal(new PhoneVoiceTimeline(null,null).identify(0,2,5,true).correctRole,undefined);
});

test('phone transport splits finalized speakers at word timestamps without merging their question', () => {
  const vm = require('node:vm');
  const sockets = [], turns = [];
  class Socket {
    constructor(url) { this.url = url; sockets.push(this); }
    close() {}
  }
  const context = {window:{}, WebSocket:Socket, URLSearchParams, setTimeout, clearTimeout, clearInterval};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/deepgram.js'),'utf8'),context);
  const timeline = new PhoneVoiceTimeline([7,0,0,0,0],[8,0,0,0,0]);
  timeline.identify(0,1,1,true).correctRole('interviewer');
  timeline.identify(0,1,0,true).correctRole('interviewee');
  const dg = new context.window.DeepgramLive({language:'zh',phoneTimeline:timeline,onTranscript:t=>turns.push(t)});
  dg.connect();
  assert.equal(new URL(sockets[0].url).searchParams.get('diarize_model'),'v1');
  sockets[0].onmessage({data:JSON.stringify({type:'Results',is_final:true,channel:{alternatives:[{
    transcript:'你做什么？我做测试。',words:[
      {speaker:1,start:0,end:0.5,word:'你'},{speaker:1,start:0.5,end:1,word:'做什么？'},
      {speaker:0,start:1,end:2,word:'我做测试。'}]}]}})});
  assert.deepEqual(turns.map(t=>[t.text,t.role]),[['你做什么？','interviewer'],['我做测试。','interviewee']]);
});
