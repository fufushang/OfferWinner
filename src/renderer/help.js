'use strict';
let checkRun=0;
let activeStream;
let audioContext;
let activeCheck;
let cancelAudioOpen;
const AUDIO_OPEN_TIMEOUT = 8000;

function stopDeviceCheck(){
  checkRun++;
  cancelAudioOpen?.();
  if(activeCheck) {
    activeCheck.button.disabled=false;
    activeCheck.output.textContent=uiText('Check cancelled.');
    activeCheck=null;
  }
  activeStream?.getTracks().forEach(t=>t.stop());activeStream=null;
  if(audioContext) audioContext.close().catch(()=>{});
  audioContext=null;
}

function bindSoundCheck(button, output, system, input) {
  button.onclick = async () => {
    stopDeviceCheck();
    const run = checkRun;
    button.disabled = true;
    activeCheck = { button, output };
    const update = message => { if (run === checkRun) output.textContent = uiText(message); };
    try {
      update(await checkSound(system, input.value, run, update));
    } catch (error) {
      update(error.message);
    } finally {
      if (run === checkRun) {
        activeCheck = null;
        button.disabled = false;
        stopDeviceCheck();
      }
    }
  };
}
async function checkSound(system,deviceId,run,progress){
  const context=new AudioContext();
  audioContext=context;
  let acceptStream=true;
  let timer;
  let cancel;
  const timedOut='Audio input timed out. Check system permissions and the selected device, then retry.';
  progress('Opening the audio input…');
  try {
    // Start both operations from the button event so the audio context can use that gesture.
    const resume=context.resume();
    const capture=(system ? getSystemStream(deviceId) : getMicStream(deviceId)).then(stream=>{
      if(!acceptStream || run!==checkRun){stream.getTracks().forEach(track=>track.stop());return null;}
      activeStream=stream;
      return stream;
    });
    const interrupted=new Promise((resolve,reject)=>{
      cancel=()=>resolve([null]);
      cancelAudioOpen=cancel;
      timer=setTimeout(()=>reject(Error(timedOut)),AUDIO_OPEN_TIMEOUT);
    });
    const [stream]=await Promise.race([Promise.all([capture,resume]),interrupted]).catch(error=>{
      if(error.message!==timedOut)throw Error('Could not open the audio input. Check system permissions and the selected device, then retry.');
      throw error;
    });
    clearTimeout(timer);
    if(cancelAudioOpen===cancel)cancelAudioOpen=null;
    if(!stream || run!==checkRun)return;
    const tracks=stream.getAudioTracks();
    const unavailable='No live audio track. Check the selected device and system permissions.';
    if(!tracks.length)throw Error(unavailable);
    const analyser=context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    const samples=new Float32Array(analyser.fftSize);
    for(let i=0;i<30 && run===checkRun;i++){
      if(tracks.every(track=>track.readyState==='ended'))throw Error(unavailable);
      if(i%10===0){
        const seconds=3-Math.floor(i/10);
        progress((system ? 'Play a test sound or ask the other person to speak' : 'Speak into your microphone now')+' ('+seconds+'s left).');
      }
      analyser.getFloatTimeDomainData(samples);
      if(samples.some(v=>Math.abs(v)>0.006))return 'Audio signal detected.';
      await new Promise(r=>setTimeout(r,100));
    }
    if(run!==checkRun)return;
    return system ? 'Connected, but no system audio was detected in 3 seconds. Play a test sound or ask the other person to speak, then retry.'
      : 'Connected, but no microphone audio was detected in 3 seconds. Speak into your microphone during the check.';
  } finally {
    acceptStream=false;
    clearTimeout(timer);
    if(cancel && cancelAudioOpen===cancel)cancelAudioOpen=null;
  }
}
