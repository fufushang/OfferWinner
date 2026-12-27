'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {AudioChannel, audioToolbarText} = require('../src/renderer/audio-channel');
const {getSystemStream, automaticSystemInput, systemLoopbackInput, microphoneDisplayName} = require('../src/renderer/audio-inputs');

test('microphone labels follow the UI language while preserving model and custom names', () => {
  for (const model of ['Realtek High Definition Audio','Logi C270 HD WebCam']) {
    assert.equal(microphoneDisplayName('麦克风 (' + model + ')','en'),'Microphone (' + model + ')');
    assert.equal(microphoneDisplayName('Microphone (' + model + ')','zh-CN'),'麦克风 (' + model + ')');
  }
  assert.equal(microphoneDisplayName('通信 - 麦克风阵列 (USB)','en'),'Communications - Microphone Array (USB)');
  assert.equal(microphoneDisplayName('我的麦克风','en'),'我的麦克风');
});

function mediaStream(hasAudio) {
  const video = { stop() { this.stopped = true; } };
  const audio = { readyState: 'live', stop() { this.readyState = 'ended'; } };
  return {
    video,
    getVideoTracks: () => [video],
    getAudioTracks: () => hasAudio ? [audio] : [],
    getTracks: () => hasAudio ? [video, audio] : [video],
  };
}

test('automatic system audio uses loopback and stops video capture', async () => {
  const stream = mediaStream(true);
  const selected = [];
  const result = await getSystemStream(automaticSystemInput, source => selected.push(source), {
    getDisplayMedia: async () => stream,
    enumerateDevices: () => assert.fail('Loopback worked'),
  });
  assert.equal(result, stream);
  assert.deepEqual(selected, [null]);
  assert.ok(stream.video.stopped);
});

test('automatic fallback tries recognized loopback inputs without opening physical microphones', async () => {
  const silent = mediaStream(false);
  const capture = mediaStream(true);
  const tried = [], selected = [];
  const devices = [
    { kind: 'audioinput', deviceId: 'headset', label: 'USB Headset Microphone' },
    { kind: 'audioinput', deviceId: 'default', label: 'Default - Stereo Mix' },
    { kind: 'audioinput', deviceId: 'unplugged', label: 'Stereo Mix' },
    { kind: 'audioinput', deviceId: 'cable', label: 'CABLE Output' },
  ];
  const result = await getSystemStream(automaticSystemInput, source => selected.push(source), {
    getDisplayMedia: async () => silent,
    enumerateDevices: async () => devices,
    getUserMedia: async ({audio}) => {
      const id = audio.deviceId.exact;
      tried.push(id);
      if (id === 'unplugged') throw Error('Disconnected');
      return capture;
    },
  });
  assert.equal(result, capture);
  assert.ok(silent.video.stopped);
  assert.deepEqual(tried, ['unplugged', 'cable']);
  assert.deepEqual(selected, ['CABLE Output']);
});

test('explicit system input is honored and loopback failure does not change it', async () => {
  const stream = mediaStream(true);
  const failure = Error('Loopback denied');
  const media = {
    getDisplayMedia: async () => { throw failure; },
    getUserMedia: async ({audio}) => {
      assert.equal(audio.deviceId.exact, 'manual');
      return stream;
    },
    enumerateDevices: () => assert.fail('Manual input must not fall back'),
  };
  assert.equal(await getSystemStream('manual', undefined, media), stream);
  await assert.rejects(getSystemStream(systemLoopbackInput, undefined, media), failure);
});

test('the toolbar distinguishes audio choice, connection failures and live signal', () => {
  const status = patch => audioToolbarText({
    enabled: true, starting: false, listening: true, failed: false,
    statuses: ['open', 'open'], receivingSignal: true, ...patch,
  });
  assert.equal(status({enabled: false}), 'Audio off');
  assert.equal(status({listening: false}), 'Audio paused');
  assert.equal(status({listening: false, starting: true}), 'Connecting audio');
  assert.equal(status({statuses: ['reconnecting', 'connecting']}), 'Connecting audio');
  assert.equal(status({statuses: ['open', 'unavailable']}), 'Audio issue');
  assert.equal(status({listening: false, failed: true}), 'Audio issue');
  assert.equal(status({receivingSignal: false}), 'No audio signal');
  assert.equal(status({}), 'Listening');
});

function fixture() {
  const sockets = [], tracks = [], messages = [], states = [];
  function stream() {
    const track = new EventTarget();
    track.stop = () => { track.stopped = true; };
    tracks.push(track);
    return {getTracks:() => [track], getAudioTracks:() => [track]};
  }
  const channel = new AudioChannel({
    acquire:stream, wire:async () => {},
    transport(transcript,status) {
      const socket = {transcript,status,connect:() => status('open'),close:() => status('closed')};
      sockets.push(socket);
      return socket;
    },
    transcript:text => messages.push(text), status:value => states.push(value)
  });
  return {channel,stream,sockets,tracks,messages,states};
}

test('a failed track stops its transport and late callbacks cannot change the replacement', async () => {
  const f = fixture();
  await f.channel.start();
  f.tracks[0].dispatchEvent(new Event('ended'));
  assert.ok(f.tracks[0].stopped);
  assert.equal(f.states.at(-1),'unavailable');
  await f.channel.start();
  f.sockets[0].status('closed');
  f.sockets[0].transcript('late');
  f.sockets[1].transcript('new');
  assert.deepEqual(f.messages,['new']);
  assert.equal(f.states.at(-1),'open');
});

test('pause during acquisition releases the eventual stream without connecting', async () => {
  const f = fixture();
  let resolve;
  f.channel.acquire = () => new Promise(accept => { resolve = accept; });
  const pending = f.channel.start();
  f.channel.stop();
  resolve(f.stream());
  await pending;
  assert.ok(f.tracks[0].stopped);
  assert.equal(f.sockets.length,0);
});

test('signal level separates silence from activity and discards readings after reconnect', async () => {
  const { channel } = fixture();
  await channel.start();
  const original = channel.attempt;
  assert.equal(original.reportLevel(0.001, 1000), true);
  assert.equal(original.lastSignalAt, null);
  original.reportLevel(0.12, 1200);
  original.reportLevel(0.001, 1400);
  assert.equal(original.lastSignalAt, 1200);
  assert.equal(original.sampledAt, 1400);
  await channel.start();
  assert.equal(original.reportLevel(1, 1600), false);
  assert.equal(channel.attempt.lastSignalAt, null);
});

test('PCM worklet reports a peak without altering the samples sent for transcription', () => {
  let Worklet, message, transfer;
  class AudioWorkletProcessor {
    port = { postMessage(data, moved) { message = data; transfer = moved; } };
  }
  const context = vm.createContext({
    AudioWorkletProcessor, sampleRate: 16000,
    registerProcessor(_name, processor) { Worklet = processor; },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/pcm-worklet.js'), 'utf8'), context);
  const samples = new Float32Array(1600);
  samples[0] = 0.5;
  samples[1] = -0.75;
  new Worklet().process([[samples]]);
  assert.equal(message.peak, 0.75);
  assert.equal(transfer[0], message.pcm);
  assert.deepEqual([...new Int16Array(message.pcm).slice(0, 3)], [16383, -24576, 0]);
});
