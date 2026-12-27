'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('audio checks use the selected inputs and release each track', async () => {
  const opened = [];
  let stopped = 0;
  const acquire = async id => {
    opened.push(id);
    const tracks = [{stop() { stopped++; }}];
    return {getAudioTracks: () => tracks, getTracks: () => tracks};
  };
  class AudioContext {
    async resume() {}
    async close() {}
    createMediaStreamSource() { return {connect() {}}; }
    createAnalyser() {
      return {fftSize: 32, getFloatTimeDomainData(samples) { samples[0] = 0.1; }};
    }
  }
  const context = vm.createContext({AudioContext, getSystemStream: acquire, getMicStream: acquire,
    setTimeout, clearTimeout});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/help.js'), 'utf8'), context);
  for (const [system, input] of [[false, 'usb-mic'], [true, 'virtual-cable']]) {
    assert.equal(await vm.runInContext(`checkSound(${system}, ${JSON.stringify(input)}, checkRun, () => {})`, context), 'Audio signal detected.');
    vm.runInContext('stopDeviceCheck()', context);
  }
  assert.deepEqual(opened, ['usb-mic', 'virtual-cable']);
  assert.equal(stopped, 2);
});

async function clickFixture({ signal = 0, open, connectDelay = 100 } = {}) {
  let released = 0;
  const track = {readyState:'live', stop() { released++; }};
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class AudioContext {
    async resume() {}
    async close() {}
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() {
      return { fftSize: 8, getFloatTimeDomainData(samples) { samples[0] = signal; } };
    }
  }
  const acquire = () => open ? open(stream) : Promise.resolve(stream);
  const context = vm.createContext({
    AudioContext, getSystemStream:acquire, getMicStream:acquire, clearTimeout, uiText: text => text,
    setTimeout: (callback, ms) => setTimeout(callback, ms === 8000 ? connectDelay : 0),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/help.js'), 'utf8'), context);
  const [microphone, system] = [false, true].map(isSystem => {
    const button = {disabled:false}, output = {textContent:''};
    context.bindSoundCheck(button, output, isSystem, {value: 'device'});
    return [button, output];
  });
  return { microphone, system, cancel: () => context.stopDeviceCheck(), released:()=>released };
}

test('audio check buttons give immediate progress and separate positive and quiet results', async () => {
  const positive = await clickFixture({signal:0.12});
  const [mic, micOutput] = positive.microphone;
  const running = mic.onclick();
  assert.equal(mic.disabled, true);
  assert.equal(micOutput.textContent, 'Opening the audio input…');
  await running;
  assert.equal(micOutput.textContent, 'Audio signal detected.');
  assert.equal(mic.disabled, false);
  assert.equal(positive.released(), 1);

  const quiet = await clickFixture();
  const [system, systemOutput] = quiet.system;
  await system.onclick();
  assert.match(systemOutput.textContent, /Connected, but no system audio was detected/);
  assert.equal(quiet.released(), 1);
});

test('audio diagnostics stop late streams after a device timeout or cancellation', async () => {
  for (const cancelled of [false,true]) {
    let deliver;
    const fixture = await clickFixture({connectDelay:20, open:stream=>new Promise(resolve=>{deliver=()=>resolve(stream);})});
    const [button, output] = fixture.system;
    const result = button.onclick();
    if(cancelled)fixture.cancel();
    await result;
    assert.match(output.textContent, cancelled ? /Check cancelled/ : /Audio input timed out/);
    assert.equal(button.disabled, false);
    deliver();
    await Promise.resolve();
    assert.equal(fixture.released(), 1);
  }
});
