'use strict';
/* global uiText, interfaceLanguage, location, el, button, detail, getMicStream, voiceFrame, voiceMedian, voiceDistance, ReadingDuration, Option */
/* exported renderPhoneTools */
let closePhoneTools;
function voiceError(error) {
  return uiText(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
}

async function renderPhoneTools() {
  closePhoneTools?.();
  const [,step,preparationId] = location.hash.split('/');
  const preparing = step === 'prepare';
  const title = el('h1', preparing ? uiText('Phone interview · Sound check') : uiText('Tools · My voice profile'));
  const card = el('section', '', 'audio-input-card');
  const select = el('select');
  const device = el('label', uiText('Recording microphone'));
  device.append(select);
  const status = el('p');
  status.setAttribute('role', 'status');
  const saved = el('p');
  const level = el('meter');
  const waveform = el('div','','phone-wave');
  waveform.setAttribute('aria-hidden','true');
  const bars = Array.from({length:48}, () => el('meter'));
  waveform.append(...bars);
  level.max = 1;
  level.setAttribute('aria-label',uiText('Microphone level'));
  const progress = el('progress');
  progress.setAttribute('aria-label',uiText('Usable speech duration'));
  const selfButton = button(uiText('Record my voice profile'), openRecorder);
  const confirm = button(uiText('Stop and confirm'), () => active?.finish?.());
  const passage = el('blockquote');
  const reading = el('section');
  reading.append(el('h2',uiText('Read this passage aloud')), passage);
  const otherButton = button(uiText('Check the other speaker'), () => capture('other'));
  const verify = button(uiText('Test my voice'), () => capture('verify'));
  const privacy = button(uiText('Open microphone settings'), () => window.dashboardAccount.microphoneSettings()
    .catch(error => { status.textContent = voiceError(error); }));
  privacy.hidden = true;
  const cancel = button(uiText('Cancel'), () => {
    if (dialog.open) closeRecorder();
    else { stop(); status.textContent = uiText('Recording canceled.'); }
  });
  const remove = button(uiText('Delete my voice profile'), async () => {
    if (!window.confirm(uiText('Delete the voice profile saved on this device?'))) return;
    try { await window.dashboardAccount.phoneVoice('delete'); record = other = null; refresh(); }
    catch (err) { status.textContent = voiceError(err); }
  });
  const actions = el('div','','audio-input-actions');
  const start = button(uiText('Start phone interview'), () => launch(other));
  const manual = button(uiText('Label speakers manually'), () => launch(null));
  const inputs = el('div'), feedback = el('div');
  inputs.append(device);
  feedback.append(waveform, level, progress, status);
  actions.append(selfButton, cancel, remove, verify, otherButton, privacy);
  card.append(inputs, saved, el('p', uiText('Use speakerphone. Speak alone when recording your voice, then stay quiet while the other person speaks.')), feedback, actions,
    el('p',uiText('Your voice profile stays on this device. The other speaker’s sample is used only for this interview. Sound check recordings are discarded. Interview audio goes to your transcription service.')));
  if (preparing) card.append(start, manual);
  const dialog = el('dialog','','voice-recorder');
  dialog.setAttribute('aria-label',uiText('My voice profile'));
  const heading = el('header');
  const dismiss = button('×', closeRecorder);
  dismiss.setAttribute('aria-label',uiText('Close voice recorder'));
  heading.append(el('h2',uiText('My voice profile')),dismiss);
  const body = el('div','','voice-body'), controls = el('div','','voice-controls');
  const live = el('div','','voice-live'), clock = el('time');
  const result = el('div','','voice-result'), mark = el('span'), summary = el('h3'), hint = el('p');
  result.setAttribute('role','status');
  mark.setAttribute('aria-hidden','true');
  result.append(mark,summary,hint);
  const footer = el('footer');
  footer.append(el('small',uiText('Voice profile stored on this device')),controls);
  dialog.append(heading,body,footer);
  detail.append(title, card, dialog);
  const begin = button(uiText('Start recording'), () => capture('self'));
  const retry = button(uiText('Record again'), () => capture('self'));
  const done = button(uiText('Done'), closeRecorder);
  const choose = button(uiText('Choose microphone'), () => { showStage('ready'); select.focus(); });
  function showStage(stage, message, guidance) {
    dialog.dataset.stage = stage;
    const outcome = stage === 'success' || stage === 'failure';
    device.hidden = reading.hidden = outcome;
    live.hidden = stage !== 'recording';
    result.hidden = !outcome;
    if (outcome) {
      mark.textContent = stage === 'success' ? '✓' : '!';
      summary.textContent = message;
      hint.textContent = guidance;
    }
    if (stage === 'ready') controls.replaceChildren(begin);
    if (stage === 'recording') controls.replaceChildren(cancel,confirm);
    if (stage === 'success') controls.replaceChildren(retry,done);
    if (stage === 'failure') controls.replaceChildren(privacy,choose,retry);
    for (const control of controls.children) control.classList.toggle('voice-primary',control === controls.lastElementChild);
    if (outcome && dialog.open) controls.lastElementChild.focus();
  }
  function openRecorder() {
    status.textContent = '';
    privacy.hidden = true;
    body.replaceChildren(device,reading,live,result);
    live.replaceChildren(el('span',uiText('Recording'),'voice-recording-label'),waveform,status,clock);
    showStage('ready');
    dialog.showModal();
    begin.focus();
  }
  dialog.addEventListener('cancel',event => { event.preventDefault(); if (!busy) closeRecorder(); });
  function closeRecorder() {
    stop();
    dialog.close();
    device.hidden = false;
    inputs.append(device);
    feedback.replaceChildren(waveform,level,progress,status);
    actions.append(cancel,privacy);
    privacy.hidden = true;
    status.textContent = '';
    refresh();
    selfButton.focus();
  }
  let record, other, active, disposed = false, ready = false, busy = false;
  function refresh() {
    saved.textContent = record ? uiText('Recorded · {device} · {date}', {device:microphoneDisplayName(record.device,interfaceLanguage), date:new Date(record.updatedAt).toLocaleString(interfaceLanguage)}) : uiText('No voice profile recorded');
    selfButton.textContent = record ? uiText('Re-record my voice profile') : uiText('Record my voice profile');
    cancel.hidden = progress.hidden = level.hidden = waveform.hidden = !active;
    confirm.hidden = active?.kind !== 'self';
    confirm.disabled = !active?.finish;
    dismiss.disabled = busy;
    cancel.disabled = busy;
    selfButton.hidden = active?.kind === 'self';
    select.disabled = selfButton.disabled = !ready || !!active || busy;
    remove.hidden = !record;
    remove.disabled = select.disabled;
    otherButton.hidden = !preparing;
    verify.hidden = !record || !preparing;
    verify.disabled = select.disabled;
    otherButton.disabled = select.disabled || !record;
    start.disabled = select.disabled || !other;
    manual.disabled = select.disabled;
  }
  function stop() {
    const attempt = active;
    active = null;
    clearTimeout(attempt?.timer);
    attempt?.stream?.getTracks().forEach(t => t.stop());
    attempt?.context?.close().catch(() => {});
    refresh();
  }
  closePhoneTools = () => { disposed = true; stop(); if (dialog.open) dialog.close(); closePhoneTools = null; };
  select.onchange = () => { other = null; refresh(); };
  async function launch(reference) {
    busy = true; refresh();
    try {
      const ok = await window.dashboardAccount.openWorkspace('interview-phone', {device:select.value, other:reference}, preparationId);
      if (!ok) throw Error(uiText('End the current interview and try again.'));
      other = null;
    } catch (err) { status.textContent = voiceError(err); }
    finally { busy = false; refresh(); }
  }
  async function capture(kind) {
    if (active || busy || disposed) return;
    if (kind === 'other') other = null;
    const attempt = {kind};
    active = attempt;
    const frames = [];
    const target = kind === 'self' ? 6 : 2;
    const readingTime = new ReadingDuration();
    let enough = false;
    let seconds = 0;
    function durationText() { return uiText('Usable speech: {seconds} / {target} s', {seconds:(Math.floor(seconds * 10) / 10).toFixed(1), target}); }
    progress.max = target; progress.value = level.value = 0;
    privacy.hidden = true;
    bars.forEach(bar => { bar.value = 0; });
    if (kind === 'self') { clock.textContent = '00:00'; showStage('recording'); }
    status.textContent = kind === 'other' ? uiText('Ask the other person to say a sentence or two on their own.') :
      kind === 'verify' ? uiText('Say a sentence or two at your normal volume.') : uiText('Read the passage at your usual interview volume.');
    refresh();
    function failed(message,guidance) {
      status.textContent = message + ' ' + guidance;
      if (kind === 'self' && !disposed) showStage('failure',message,guidance);
    }
    let elapsed = 0, loudest = 0;
    function insufficient() {
      if (elapsed >= 2 && loudest < 0.015) failed(uiText('Recording too quiet'),uiText('Move closer to the microphone and read again at your normal volume.'));
      else if (seconds >= target) failed(uiText('Too little clear speech'),uiText('Check the microphone and move closer before reading again.'));
      else failed(durationText(),uiText('Read at a natural pace until you see “Ready to confirm”.'));
    }
    try {
      const stream = await getMicStream(select.value);
      if (active !== attempt) { stream.getTracks().forEach(t => t.stop()); return; }
      attempt.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw Error(uiText('No microphone available.'));
      track.onended = () => { if (active === attempt) { stop(); failed(uiText('Microphone disconnected'),uiText('Reconnect the device or choose another microphone and record again.')); } };
      const ctx = attempt.context = new AudioContext({sampleRate:16000});
      await ctx.audioWorklet.addModule('pcm-worklet.js');
      if (active !== attempt) return;
      const worklet = new AudioWorkletNode(ctx, 'pcm-worklet');
      const mute = ctx.createGain(); mute.gain.value = 0;
      ctx.createMediaStreamSource(stream).connect(worklet).connect(mute).connect(ctx.destination);
      attempt.timer = setTimeout(() => {
        if (active !== attempt) return;
        if (kind === 'self' && enough) {
          track.stop();
          worklet.port.onmessage = null;
          status.textContent = uiText('Capture finished. Select “Stop and confirm” to save.');
        } else { stop(); insufficient(); }
      }, 45000);
      attempt.finish = async () => {
        if (active !== attempt) return;
        busy = true; stop();
        try {
          if (!enough) { insufficient(); return; }
          const vector = voiceMedian(frames);
          if (frames.filter(frame => voiceDistance(frame,vector) > 0.6).length > frames.length * 0.35) {
            failed(uiText('Inconsistent voice sample'),uiText('Record again in a quiet place with only you speaking.')); return;
          }
          if (kind === 'self') {
            record = await window.dashboardAccount.phoneVoice('save', {vector, device:track.label.slice(0,256)});
            other = null;
            if (!disposed) showStage('success',uiText('Voice profile saved'),uiText('Your speech can now be labeled in phone interviews.'));
          } else if (kind === 'verify') {
            status.textContent = voiceDistance(vector,record.vector) < 0.45 ? uiText('Your sample matches your voice profile.') : uiText('Your sample differs from your voice profile. Record your profile again.');
            return;
          } else {
            other = voiceDistance(vector, record.vector) >= 0.35 ? vector : null;
          }
          status.textContent = kind === 'self' ? uiText('Recording complete. Your voice profile is saved.') : other ? uiText('Other speaker detected. You can start the interview.') : uiText('The voices are difficult to distinguish. Try again or label speakers manually.');
        } catch (err) { failed(uiText('Could not save the recording'),uiText('{error} Please record again.', {error:voiceError(err)})); }
        finally { busy = false; refresh(); }
      };
      refresh();
      worklet.port.onmessage = ({data:{pcm,peak}}) => {
        if (active !== attempt) return;
        level.value = Math.min(1, peak * 3);
        elapsed += pcm.byteLength / (2*ctx.sampleRate);
        loudest = Math.max(loudest,peak);
        clock.textContent = '00:' + String(Math.floor(elapsed)).padStart(2,'0');
        for (let i=0; i<bars.length-1; i++) bars[i].value = bars[i+1].value;
        bars.at(-1).value = level.value;
        const frame = voiceFrame(pcm, ctx.sampleRate);
        if (frame) frames.push(frame);
        readingTime.add(frame, pcm.byteLength / 2, ctx.sampleRate);
        seconds = readingTime.seconds(ctx.sampleRate);
        progress.value = seconds;
        if (!enough && readingTime.sufficient(ctx.sampleRate,target)) {
          enough = true;
          if (kind === 'self') status.textContent = uiText('Ready to confirm. Select “Stop and confirm” when you finish reading.');
          else attempt.finish();
        } else if (!enough && kind === 'self') {
          const text = seconds >= target ? uiText('Keep reading to capture more clear speech.') : durationText();
          if (status.textContent !== text) status.textContent = text;
        }
      };
      await ctx.resume();
    } catch (err) {
      if (active === attempt) {
        stop();
        privacy.hidden = !['NotAllowedError','SecurityError'].includes(err.name);
        failed(privacy.hidden ? uiText('Microphone unavailable') : uiText('Microphone access denied'),uiText('Check microphone permissions and your input device, then record again.'));
      }
    }
  }
  refresh();
  try {
    try { record = await window.dashboardAccount.phoneVoice('read'); }
    catch (error) { status.textContent = voiceError(error); }
    const audio = await window.dashboardAccount.audio('load');
    if (disposed) return;
    for (const item of audio.microphones) select.add(new Option(item.text, item.value));
    select.value = audio.microphone;
    const chinese = audio.sttLanguage === 'zh' || (audio.sttLanguage !== 'en-US' && interfaceLanguage === 'zh-CN');
    passage.lang = chinese ? 'zh-CN' : 'en';
    passage.textContent = chinese ? '最近，我和同事一起完成了一个项目。我们先明确目标，再比较方案，最后检查结果。' :
      'Recently, my colleagues and I finished a project together. First we agreed on a goal, then we compared our options and checked the results.';
    ready = true;
    refresh();
  } catch (err) { status.textContent = voiceError(err); }
}
