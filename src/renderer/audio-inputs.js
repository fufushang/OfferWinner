'use strict';

const automaticSystemInput = '__auto__';
const systemLoopbackInput = '__loopback__';
const loopbackInputLabel = /\b(?:stereo mix|what u hear|wave out mix|cable output|voicemeeter|blackhole|soundflower|loopback|monitor of)\b/i;

// Windows localizes the endpoint type separately from the manufacturer's name.
function microphoneDisplayName(label, language) {
  const parts = /^(?:(默认|default|通讯|通信|communications)(\s*[-–]\s*))?(麦克风阵列|microphone array|麦克风|microphone)(\s*(?:[（(].*|\d+)?)$/i.exec(label);
  if (!parts) return label;
  const [, role, separator, type, model] = parts;
  const chinese = language === 'zh-CN';
  const array = /阵列|array/i.test(type);
  let prefix = '';
  if (role) {
    const isDefault = /^(默认|default)$/i.test(role);
    prefix = (isDefault ? (chinese ? '默认' : 'Default') : (chinese ? '通信' : 'Communications')) + separator;
  }
  return prefix + (chinese ? (array ? '麦克风阵列' : '麦克风') : (array ? 'Microphone Array' : 'Microphone')) + model;
}

async function getMicStream(deviceId) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: true,
      noiseSuppression: true,
    },
  });
}

async function getSystemStream(deviceId, onSource = () => {}, media = navigator.mediaDevices) {
  async function open(source) {
    const stream = source === systemLoopbackInput
      ? await media.getDisplayMedia({ video: true, audio: true })
      : await media.getUserMedia({ audio: { deviceId: { exact: source } } });
    stream.getVideoTracks().forEach(track => track.stop());
    if (stream.getAudioTracks().some(track => track.readyState === 'live')) return stream;
    stream.getTracks().forEach(track => track.stop());
    throw Error('No live audio track. Check the device and recording permission.');
  }

  if (deviceId !== automaticSystemInput) return open(deviceId);

  let stream;
  try {
    stream = await open(systemLoopbackInput);
  } catch (loopbackError) {
    const devices = await media.enumerateDevices().catch(() => []);
    for (const device of devices) {
      if (device.kind !== 'audioinput' || !device.deviceId || device.deviceId === 'default' ||
          device.deviceId === 'communications' || !loopbackInputLabel.test(device.label)) continue;
      try {
        stream = await open(device.deviceId);
      } catch {
        continue;
      }
      onSource(device.label);
      return stream;
    }
    throw loopbackError;
  }
  onSource(null);
  return stream;
}

if (typeof module !== 'undefined') module.exports = {getSystemStream, automaticSystemInput, systemLoopbackInput, microphoneDisplayName};
