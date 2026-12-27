'use strict';
/* global PhoneVoiceTimeline, receivePhoneTurn, phoneTurns */

const $ = (id) => document.getElementById(id);
const captionQueue = new CaptionQueue(text => window.api.translateSystemCaption(text));
let latestCaptionTranslation;

const state = {
  listening: false,
  phone: null,
  settings: null,
  get dgMic() { return captureChannels.mic.attempt?.dg; },
  get dgSys() { return captureChannels.sys.attempt?.dg; },
  history:[], lastFinalSpeaker:null, interim:{interviewee:null,interviewer:null},
  questions: new InterviewQuestions(window.DeepgramLive.correctTerms),
  draftQuestionId: null,
  answerSnapshot: null,
  visibleTurn: null,
  sessionStart: null,
  autoQuestion:'',
  questionPreview: null,
  autoTimer:null,lastAutoKey:null,
  queuedAuto: null,
  lastAutoAt: 0,
  generating:false, reqId:0
};

let noticeTimeout;
function toast(message,isError=false){
  const notice=$('toast');
  clearTimeout(noticeTimeout);
  notice.classList.remove('hidden');
  notice.classList.toggle('error',!!isError);
  notice.textContent=message;
  noticeTimeout=setTimeout(()=>notice.classList.add('hidden'),3500);
}
function setStatus(message,kind){
  const classes=$('statusDot').classList;
  for(const tag of ['error','live'])classes.toggle(tag,tag===kind);
  $('statusText').textContent=message;
}
function charCount(text){return Array.from(text??'').length;}

function transcriptNode(className,text='',tag='div'){
  const element=document.createElement(tag);
  element.className=className;
  element.textContent=text;
  return element;
}
function showEmptyState(){
  const panel=transcriptNode('transcript-empty');
  const mark=transcriptNode('empty-mic');
  const symbol=document.querySelector('#speakerHistory svg')?.cloneNode(true);
  if(symbol){symbol.setAttribute('fill','none');symbol.setAttribute('stroke','currentColor');symbol.setAttribute('stroke-width','1.8');symbol.setAttribute('width','24');symbol.setAttribute('height','24');mark.appendChild(symbol);}
  const note=document.createElement('p');
  note.textContent='Once you start listening, the conversation between the interviewer and candidate will appear here.';
  panel.append(mark,note);
  $('transcript').replaceChildren(panel);
}
function clearEmptyState(){
  $('transcript').querySelector('.transcript-empty')?.remove();
}
function isTranscriptAtEnd(transcript) {
  return !transcript.clientHeight || transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 32;
}

function refreshTranscriptScroll(transcript, follow = false) {
  if (follow) transcript.scrollTop = transcript.scrollHeight;
  $('transcriptLatest').hidden = isTranscriptAtEnd(transcript);
}

function setLive(enabled){
  const indicator=$('liveIndicator');
  indicator.classList.toggle('hidden',!enabled);
}
function formatElapsed(duration){
  const whole=Math.floor(Math.max(0,duration)/1000);
  return [Math.trunc(whole/60),whole%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function addDaySeparator(){
  const time=new Date().toLocaleTimeString([],{minute:'2-digit',hour:'numeric'});
  $('transcript').appendChild(transcriptNode('day-sep','Today · '+time));
}

function isQuestion(text) {
  const compact = text.replace(/\s/g,'').replace(/(?:谢谢|謝謝|多谢)[。！.]*$/, '');
  return (
    /请(?:你|您)?(?:简单|简要|详细|具体)(?:介绍|解释|描述|分析|说说|谈谈|讲讲)/.test(compact) ||
    /[?？]|怎么|怎样|如何|为什么|为何|什么|是否|能否|哪些|哪个|哪[里儿]|多少|可不可以|能不能|有没有|请(?:你)?(?:介绍|解释|描述|分析|说说|谈谈|讲讲)|[吗嗎呢嘛][呀啊。！.]*$/.test(compact) ||
    /(?:请问|我想(?:请教|问|询问|了解|知道)|能帮我|可否).{4,}/.test(compact) ||
    /^(?:wh(?:at|y|en|ere|o|ich)|how|(?:can|could|would|do|have) you|(?:tell|walk) me|describe|explain)\b/i.test(text.trim())
  );
}

function avatarEl(role){
  const initials={unknown:'?',interviewee:'YOU',interviewer:'IV'};
  return transcriptNode(role==='interviewee'?'avatar you-av':'avatar',initials[role]||'IV');
}
function metaEl(role,rightText){
  const meta=transcriptNode('msg-meta');
  const name=uiText(({unknown:'Unknown',interviewee:'You'})[role]||'Interviewer');
  const nodes=[transcriptNode('who',name,'span'),' ',transcriptNode('ts',rightText,'span')];
  meta.append(...(role==='interviewee'?nodes.reverse():nodes));
  return meta;
}

let questionRow = null;
const playbackTranscripts = new PlaybackTranscriptFilter(handleTranscript);

function rowForQuestion(question) {
  return questionRow && questionRow.id === question?.id && questionRow.bubble.isConnected ? questionRow : null;
}

function appendFinalLine(role, text, translate, language) {
  const question = role === 'interviewer' ? state.questions.confirm(text, Date.now(), language) : null;
  if (question && question.text.length >= text.length) text = question.text.slice(-text.length);
  practiceEvent('transcript', text, role === 'interviewee' ? 'microphone' : 'system', role === 'interviewee' ? 'candidate' : 'interviewer', null, question?.id);
  clearEmptyState();
  const t = $('transcript');
  const follow = isTranscriptAtEnd(t);
  const elapsed = formatElapsed(state.sessionStart ? Date.now() - state.sessionStart : 0);

  const previous = rowForQuestion(question);
  const msg = previous?.msg || document.createElement('div');
  msg.className = `msg ${role === 'interviewee' ? 'you' : 'interviewer'}`;

  const main = previous?.main || document.createElement('div');
  const bubble = previous?.bubble || document.createElement('div');
  if (!previous) {
    main.className = 'msg-main';
    main.appendChild(metaEl(role, elapsed));
    bubble.className = 'bubble';
    main.appendChild(bubble);
    msg.appendChild(avatarEl(role));
    msg.appendChild(main);
    t.appendChild(msg);
  }
  const combined = question?.text || text;
  bubble.textContent = combined;
  if (question) questionRow = {id:question.id, msg, main, bubble};

  if (role === 'interviewer' && isQuestion(combined) && !main.querySelector('.badge')) {
    const badge=transcriptNode('badge','✧ Question detected');
    main.appendChild(badge);
  }

  if (translate) addCaptionTranslation(bubble, question, question.segments.at(-1));
  refreshTranscriptScroll(t, follow);
  return text;
}

function captionTranslationEnabled() {
  return state.settings?.translateSystemCaptions === true && state.settings.sttLanguage === 'en-US';
}

function renderCaptionTranslationSetting() {
  const english = state.settings?.sttLanguage === 'en-US';
  const option = $('translateSystemCaptions');
  option.disabled = !english;
  option.checked = captionTranslationEnabled();
  $('cardTranslationOption').hidden = !english;
  $('cardTranslate').checked = option.checked;
  $('cardTranslate').disabled = !english;
  const question = state.questions.latest;
  const row = rowForQuestion(question);
  if (option.checked && row) {
    for (const segment of question.segments) {
      if (segment.language === 'en-US' && !segment.translation) addCaptionTranslation(row.bubble, question, segment);
    }
  }
  $('captionTranslationHint').hidden = english;
  document.body.classList.toggle('translated-captions', option.checked);
  renderCaptionStatus();
  renderInterviewerCaption();
}

function systemSourceLabel() {
  const select = $('sysSelect');
  return select.value === '__loopback__' ? uiText('System loopback (computer audio)') :
    select.selectedOptions[0]?.textContent || uiText('No input selected');
}

function captionAudioStatus(connection, hasSignal, hasInterim, hasFinal) {
  switch (connection) {
    case 'connecting': return 'Connecting system audio';
    case 'reconnecting': return 'Reconnecting system audio';
    case 'closed':
    case 'error':
    case 'unavailable': return 'System audio unavailable. Reconnect the input.';
    case 'open':
      if (hasInterim) return 'Transcribing speech';
      if (!hasSignal) return 'Waiting for system audio';
      return hasFinal ? 'Transcript available' : 'Audio detected. Waiting for transcription.';
    default: return 'Not listening';
  }
}

const captionTranslationLabels = {
  pending: 'Translating',
  ready: 'Latest caption translated',
  error: 'Translation failed. Original caption available.',
  skipped: 'Latest caption skipped while the queue catches up.',
};

function renderCaptionStatus(now = Date.now()) {
  const captionChannel = state.phone ? 'mic' : 'sys';
  const attempt = captureChannels[captionChannel].attempt;
  const language = attempt?.dg?.language || state.settings?.sttLanguage || 'en-US';
  const selectedLanguage = Array.from($('langSelect').options).find(option => option.value === language);
  const hasSignal = attempt?.lastSignalAt != null && now - attempt.lastSignalAt < 1200;
  const translation = language !== 'en-US' || state.settings?.sttLanguage !== 'en-US' ? 'Available for English transcription only' :
    !captionTranslationEnabled() ? 'Off' :
    captionTranslationLabels[latestCaptionTranslation?.status] || 'On, waiting for English speech';
  const labels = {
    captionAudioSource: state.phone ? uiText('Phone interview · Microphone') : attempt?.sourceLabel || systemSourceLabel(),
    captionSpeechLanguage: uiText(language === 'en-US' ? 'English' : language === 'zh' ? 'Chinese' :
      language === 'multi' ? 'Multilingual' : selectedLanguage?.textContent || language),
    captionAudioStatus: state.phone ? (hasSignal ? uiText('Receiving sound') : uiText('Waiting for speech')) : uiText(captionAudioStatus(audioChannelStatus.sys, hasSignal, !!state.interim.interviewer, attempt?.hasFinal)),
    captionTranslationStatus: uiText(translation),
  };
  for (const [id, text] of Object.entries(labels)) {
    const element = $(id);
    if (element.textContent !== text) element.textContent = text;
  }
}

function addCaptionTranslation(bubble, question, segment) {
  let translations = bubble.parentElement.querySelector('.caption-translation');
  if (!translations) {
    translations = document.createElement('div');
    translations.className = 'caption-translation';
    translations.lang = 'zh-CN';
    bubble.after(translations);
  }
  const row = document.createElement('span');
  translations.appendChild(row);
  row.textContent = uiText('Translating…');
  const progress = { status: 'pending', text:'' };
  segment.translation = progress;
  latestCaptionTranslation = progress;
  captionQueue.add(segment.text, {
    visible: () => row.isConnected && captionTranslationEnabled(),
    finish(translation, status) {
      if (!row.isConnected) return;
      const transcript = $('transcript');
      const follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 32;
      row.textContent = translation;
      if (follow) transcript.scrollTop = transcript.scrollHeight;
      progress.status = status;
      progress.text = translation;
      if (!status) { delete segment.translation; row.remove(); }
      if (state.questions.latest?.id === question.id) renderInterviewerCaption();
      if (latestCaptionTranslation === progress) renderCaptionStatus();
    },
  });
}

function updateInterim(role, text) {
  clearEmptyState();
  const t = $('transcript');
  const follow = isTranscriptAtEnd(t);
  let el = state.interim[role];
  const preview = role === 'interviewer' ? state.questions.preview(text) : null;
  const previous = rowForQuestion(preview);
  if (previous && (!el || el.parentElement === previous.bubble)) {
    if (!el) {
      el = document.createElement('span');
      previous.bubble.appendChild(el);
      state.interim[role] = el;
    }
    el.textContent = preview.text.slice(state.questions.latest.text.length);
    refreshTranscriptScroll(t, follow);
    renderInterviewerCaption();
    return;
  }
  if (el?.tagName === 'SPAN') { el.remove(); state.interim[role] = null; el = null; }
  if(!el){
    const content=transcriptNode('msg-main');
    content.append(metaEl(role,'live'),transcriptNode('bubble'));
    const row=transcriptNode(role==='interviewee'?'msg you interim':'msg interviewer interim');
    row.append(avatarEl(role),content);
    t.appendChild(row);
    state.interim[role]=el=row;
  }
  const pending=el.querySelector('.bubble');
  pending.textContent=text;
  refreshTranscriptScroll(t, follow);
  if (role === 'interviewer') renderInterviewerCaption();
}

function clearInterim(role) {
  if (role === 'interviewer') state.questions.interim = null;
  const pending=state.interim[role];
  if(!pending)return;
  state.interim[role]=null;
  pending.remove();
  if(role==='interviewer')renderInterviewerCaption();
}

function renderInterviewerCaption() {
  const finalized = state.questions.latest?.text || '';
  const latest = state.questions.interim?.text || finalized;
  const message = $('interviewerCaptionText');
  if (message.textContent !== latest) message.textContent = latest;
  $('interviewerCaption').hidden = !latest;
  if (state.visibleTurn) {
    state.visibleTurn.hidden = !state.visibleTurn.textContent ||
      (document.body.dataset.writtenAnswer !== 'true' && state.visibleTurn.textContent === latest);
  }
  $('editInterviewerQuestion').disabled = !finalized;
  const question = state.questions.latest;
  const displayId = state.questions.interim ? state.questions.interim.id : question?.id;
  const translated = $('interviewerTranslation');
  const parts = captionTranslationEnabled() && question && displayId === question.id
    ? question.segments.map(segment => segment.translation).filter(Boolean) : [];
  const lines = parts.map(part => part.status === 'pending' ? '…' : part.text);
  const value = lines.join(' ').replace(/…(?: …)+/g, '…').trim();
  if (translated.textContent !== value) translated.textContent = value;
  translated.hidden = !value;
  const earlier = $('interviewerEarlier');
  if (earlier && !earlier.hidden) renderEarlierSpeech();
}

function renderEarlierSpeech() {
  const list = $('interviewerEarlier');
  const turns = state.phone ? phoneTurns.filter(t => t.role === 'interviewer').slice(0,-1) : state.questions.earlier;
  if (!state.phone && list.childElementCount === turns.length) return;
  if (state.phone || list.childElementCount > turns.length) list.replaceChildren();
  for (const turn of turns.slice(list.childElementCount)) {
    const line = document.createElement('li');
    line.textContent = turn.text;
    list.append(line);
  }
}

function applyRecognizedQuestion({ reqId, question }) {
  const preview = state.questionPreview;
  if (reqId !== state.reqId || reqId !== preview?.reqId || !question) return;
  if (state.visibleTurn) {
    state.visibleTurn.textContent = question;
    state.visibleTurn.hidden = false;
  }
  const box = $('questionBox');
  if (box.value !== preview.draft) return;
  state.questionPreview = null;
  box.value = question;
  state.autoQuestion = question;
  renderAnswerSource();
}
function buildRecentDialogue(count=12){
  const recent=state.history.slice(-count);
  return formatDialogue(recent);
  return formatDialogue(state.history.slice(-maxItems));
}

function handleTranscript(role, { text, isFinal, language, speechFinal, overlapping }) {
  if (!isFinal) {
    clearTimeout(state.autoTimer);
    updateInterim(role, text);
    if (role === 'interviewer') renderCaptionStatus();
    return;
  }
  clearInterim(role);
  const preserveQuestion = role !== 'interviewer' && !state.questions.candidate(overlapping);
  text = appendFinalLine(role, text, role === 'interviewer' && language === 'en-US' && captionTranslationEnabled(), language);
  appendFinalTurn(state.history, role, text);
  if (role === 'interviewer') renderCaptionStatus();
  renderInterviewerCaption();
  renderAnswerSource();
  state.lastFinalSpeaker = role;
  if (!preserveQuestion) scheduleAuto(role, speechFinal);
}

// ---------------- 自动作答（监测到问题就触发） ----------------
function scheduleAuto(role, speechFinal = false) {
  clearTimeout(state.autoTimer);
  state.queuedAuto = null;
  if (role !== 'interviewer') state.lastAutoAt = 0;
  if (!state.settings.autoAnswer || !state.listening) return;
  if (role !== 'interviewer') return;
  const question = state.questions.latest;
  if (!state.questions.open || !question || state.questions.interim) return;
  const channel = state.phone ? captureChannels.mic : captureChannels.sys;
  const lastSignal = channel.attempt?.lastSignalAt;
  const quiet = lastSignal == null ? 0 : Date.now() - lastSignal;
  // Recognition sometimes finalizes one segment while the next is still
  // audible. Only count the part of the pause that hasn't already elapsed.
  // If the endpoint arrived while the speaker was still audible, allow the
  // recognition service to deliver the last clause before committing the turn.
  const compact = question.text.replace(/\s/g, '');
  const possibleLead = /(?:介绍(?:一下)?(?:你自己|您自己|自己)|自我介绍|introduceyourself|tellmeaboutyourself)[，,。.!！]*$/i.test(compact);
  const delay = possibleLead ? 1100 : speechFinal && quiet >= 300 ? 0 : Math.max(60, 680 - quiet);
  const attempt = channel.attempt;
  const scheduled = Date.now();
  function checkPause() {
    if (channel.attempt !== attempt || state.questions.latest !== question) return;
    const since = Date.now() - (attempt?.lastSignalAt ?? 0);
    const pause = attempt?.lastSignalAt > scheduled ? 680 : 400;
    if (since < pause && Date.now() - scheduled < 1200) {
      // New speech can reach the audio worklet before another interim arrives.
      state.autoTimer = setTimeout(checkPause, pause - since);
      return;
    }
    maybeAutoAnswer(question);
  }
  state.autoTimer = setTimeout(checkPause, delay);
}

function maybeAutoAnswer(expected) {
  if (!state.settings.autoAnswer || !state.listening || debugTurn) return;
  if ($('codingDialog').open || !$('tourPreview').hidden || document.body.dataset.writtenAnswer === 'true') return;
  const question = state.questions.latest;
  if (!state.questions.open || !question || expected !== question || state.questions.interim) return;
  const text = question.text.trim();
  const correction = state.lastAutoAt && Date.now() - state.lastAutoAt < 10000 &&
    /^(?:再补充|补充一下|更正|不对|改成|前提是|注意|不能用|不允许|只能用|correction\b|actually\b|without\b)/i.test(text);
  if (text.length < 4 || (!isQuestion(text) && !correction) ||
      /(?:如果|但是|比如|那么|以及|然后|请问|[,，:：]|\b(?:and|or|the|if|to|for))\s*$/i.test(text)) return;
  if (/^(?:你好|您好)?(?:请问|我想问(?:一下)?)?(?:怎么|如何|什么|请问|我想问一下)[，。\s]*$/.test(text)) return;
  const normalized = text.replace(/\s/g, '');
  if (question.id === state.lastAutoKey && normalized === state.lastAutoText) return;
  if (state.generating) {
    state.queuedAuto = question;
    return;
  }
  state.lastAutoKey = question.id;
  state.lastAutoText = normalized;
  state.lastAutoAt = Date.now();
  triggerGenerate('auto');
}

async function listInputDevices() {
  try {
    const all=await navigator.mediaDevices.enumerateDevices();
    const inputs=all.filter(({deviceId,kind})=>deviceId&&kind==='audioinput');
    const micSel=$('micSelect'), sysSel=$('sysSelect');
    const prevSys=sysSel.value,prevMic=micSel.value;

    micSel.replaceChildren(new Option(uiText('Default microphone'), 'default'));
    inputs.forEach((d, i) => {
      if (d.deviceId === 'default') return;
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = microphoneDisplayName(d.label || `Microphone ${i + 1}`, interfaceLanguage);
      micSel.appendChild(opt);
    });
    if (inputs.some(d => d.deviceId === prevMic)) micSel.value = prevMic;

    sysSel.replaceChildren(
      new Option(uiText('Automatic system audio'), automaticSystemInput),
      new Option(uiText('System Audio (Loopback)'), systemLoopbackInput),
    );
    for(const [index,device] of inputs.entries()){
      const label=device.label?microphoneDisplayName(device.label,interfaceLanguage):uiText('Input {number}',{number:index+1});
      sysSel.appendChild(new Option(label,device.deviceId));
    }
    if (prevSys === systemLoopbackInput || inputs.some(d => d.deviceId === prevSys)) sysSel.value = prevSys;
    renderCaptionStatus();
  } catch { return; }
}

async function wireStream(attempt){
  const context=new AudioContext({sampleRate:16000});
  attempt.context=context;
  await context.audioWorklet.addModule('pcm-worklet.js');
  const sink=context.createGain();
  sink.gain.value=0;
  const encoder=new AudioWorkletNode(context,'pcm-worklet');
  encoder.port.onmessage=event=>{
    const {peak,pcm}=event.data;
    if(attempt.reportLevel(peak))attempt.dg.send(pcm);
  };
  context.createMediaStreamSource(attempt.stream).connect(encoder);
  encoder.connect(sink);
  sink.connect(context.destination);
  attempt.dg.sampleRate=context.sampleRate;
}
function setListeningUI(active){
  const control=$('toggleBtn');
  control.querySelector('.label').textContent=(active?'Stop':'Start')+' Listening';
  control.classList.toggle('danger',active);
  control.classList.toggle('primary',!active);
  const icon=control.querySelector('svg');
  icon.setAttribute('viewBox','0 0 16 16');
  icon.innerHTML=active?'<rect x="3" y="3" width="10" height="10"/>':'<path d="M4 2L14 8L4 14Z"/>';
}

let listeningRun = null;
let audioMeterTimer;
let audioStartFailed = false;
let audioDeviceTimer;
let audioDeviceRevision = 0;
let pendingAudioDeviceChange = false;
const endedAudioInputs = new Set();
const audioChannelStatus = {mic:'idle', sys:'idle'};
const retryButtons = {mic:$('retryMic'), sys:$('retrySys')};
const captureChannels = {};
for (const [channel, role] of [['mic','interviewee'], ['sys','interviewer']]) {
  captureChannels[channel] = new AudioChannel({
    async acquire(attempt) {
      if (channel === 'mic') {
        attempt.input = $('micSelect').value;
        if (state.phone && attempt.input !== state.phone.device) {
          throw Error(uiText('The phone interview microphone changed. Select the original input or end the interview and repeat the sound check.'));
        }
        await window.api.ensureMicPermission();
        return getMicStream(attempt.input);
      }
      const source = $('sysSelect').value;
      attempt.input = source;
      attempt.sourceLabel = systemSourceLabel();
      renderCaptionStatus();
      if (source === systemLoopbackInput && await window.api.getScreenPermission() === 'denied') {
        throw Error('Allow screen recording in system settings and retry.');
      }
      return getSystemStream(source, label => {
        if (captureChannels.sys.attempt !== attempt) return;
        attempt.sourceLabel = label || uiText('System loopback (computer audio)');
        renderCaptionStatus();
      });
    },
    trackEnded: () => scheduleAudioRecovery(channel),
    transport(onTranscript, onState) {
      const language = state.settings.sttLanguage || 'en-US';
      return new window.DeepgramLive({
        autoEndpoint: channel === 'sys' && state.settings.autoAnswer,
        phoneTimeline: state.phone && channel === 'mic' ? new PhoneVoiceTimeline(state.phone.self, state.phone.other) : null,
        managedVoice: state.settings.managedAI ? () => window.api.managedVoice() : null,
        language, onTranscript: result => onTranscript({ ...result, language }), onState,
      });
    },
    wire:wireStream,
    transcript(result) {
      if (state.phone) { if (channel === 'mic') receivePhoneTurn(result); return; }
      if (channel === 'sys' && result.isFinal) captureChannels.sys.attempt.hasFinal = true;
      const lastPlayback = captureChannels.sys.attempt?.lastSignalAt;
      const overlapping = lastPlayback != null && Date.now() - lastPlayback <= 3000;
      if (role === 'interviewee' && overlapping) clearInterim(role);
      playbackTranscripts.receive(role, result, overlapping);
    },
    status(status,info) {
      audioChannelStatus[channel] = status;
      if (['closed','unavailable','reconnecting'].includes(status)) clearInterim(role);
      if (state.phone && ['closed','unavailable','reconnecting'].includes(status)) clearInterim('unknown');
      renderAudioStatus();
      if (info && status !== 'closed') toast((channel === 'mic' ? 'Microphone: ' : 'System audio: ') + info,true);
    }
  });
  retryButtons[channel].onclick = () => retryAudioInput(channel);
}

// A single headset transition can emit multiple device and track events.
function scheduleAudioRecovery(ended = null) {
  if (ended) endedAudioInputs.add(ended);
  else pendingAudioDeviceChange = true;
  const run = listeningRun;
  const revision = ++audioDeviceRevision;
  clearTimeout(audioDeviceTimer);
  audioDeviceTimer = setTimeout(async () => {
    await listInputDevices();
    if (revision !== audioDeviceRevision) return;
    const endedInputs = new Set(endedAudioInputs);
    endedAudioInputs.clear();
    const devicesChanged = pendingAudioDeviceChange;
    pendingAudioDeviceChange = false;
    if (!run || run !== listeningRun || !state.listening) return;
    const mic = $('micSelect').value;
    const sys = $('sysSelect').value;
    // An ended track alone only needs its own channel reopened.
    const inputs = [
      ['mic', mic, ['default', 'communications'], 'interviewee'],
      ['sys', sys, [automaticSystemInput, systemLoopbackInput], 'interviewer'],
    ];
    await Promise.all(inputs.map(async ([channel, selected, defaults, role]) => {
      if (state.phone && channel === 'sys') return;
      const capture = captureChannels[channel];
      if (endedInputs.has(channel) || (devicesChanged &&
          (defaults.includes(selected) || capture.attempt?.input !== selected || canRetry(channel)))) {
        clearInterim(role);
        await capture.start();
      }
    }));
  }, 300);
}

function canRetry(channel) {
  return ['unavailable','closed','error'].includes(audioChannelStatus[channel]);
}

function retryAudioInput(channel) {
  if (state.phone && channel === 'sys') return;
  if (state.listening && (canRetry(channel) || audioChannelStatus[channel] === 'open')) {
    return captureChannels[channel].start();
  }
}

async function startListening() {
  if (listeningRun) return;
  if (!await canStartPractice() || listeningRun) return;
  if (!state.settings.managedAI && !state.settings.deepgramApiKey) {
    toast(uiText('Add your Deepgram API key in Model and transcription credentials first.'), true);
    openModelCredentials();
    return;
  }

  const run = {};
  listeningRun = run;
  audioStartFailed = false;
  setStatus('Initializing…');
  try {
    const sources = state.phone ? ['mic'] : ['mic','sys'];
    for (const source of sources) {
      const channel = captureChannels[source];
      await channel.start();
      if (run !== listeningRun) return;
    }
    if (sources.every(source => audioChannelStatus[source] === 'unavailable')) {
      throw Error('Check microphone permissions and the selected audio device.');
    }
    if (Object.keys(captureChannels).some(canRetry)) toast('Reconnect the unavailable input under Audio & devices.',true);
    state.listening = true;
    if(!inSession || !state.sessionStart)state.sessionStart=Date.now();
    clearEmptyState();
    state.lastAutoKey=null;
    if(!$('transcript').querySelector('.day-sep'))addDaySeparator();
    setLive(state.listening);
    setListeningUI(state.listening);
    renderAudioStatus();
    audioMeterTimer = setInterval(renderAudioLevels, 200);
    void listInputDevices();
  } catch (e) {
    const systemUnavailable = audioChannelStatus.sys === 'unavailable';
    await stopListening();
    audioStartFailed = true;
    renderToolbarAudio();
    if (systemUnavailable) {
      audioChannelStatus.sys = 'unavailable';
      renderCaptionStatus();
    }
    setStatus('Failed to start: '+e.message,'error');
    toast('Failed to start: '+e.message,true);
  }
}

function renderAudioLevels() {
  const now = Date.now();
  for (const [channel, capture] of Object.entries(captureChannels)) {
    const attempt = capture.attempt;
    const freshSample = attempt?.sampledAt != null && now - attempt.sampledAt < 700;
    $(channel+'Level').value = freshSample ? Math.min(attempt.level * 4, 1) : 0;
    const elapsed = attempt?.lastSignalAt == null ? null : Math.max(0, now - attempt.lastSignalAt);
    let text = uiText('Waiting for sound');
    if (elapsed != null) text = elapsed < 1200 ? uiText('Receiving sound') : uiText('Last sound {seconds}s ago',{seconds:Math.floor(elapsed / 1000)});
    else if (audioChannelStatus[channel] !== 'open') text = uiText('Input {status}',{status:uiText(audioChannelStatus[channel])});
    const info = $(channel+'Signal');
    if (info.textContent !== text) info.textContent = text;
  }
  renderToolbarAudio(now);
  renderCaptionStatus(now);
}

function renderToolbarAudio(now = Date.now()) {
  const enabled = $('sessionAudioMode').value === 'audio';
  const receivingSignal = Object.entries(captureChannels).some(([channel, capture]) => {
    const lastSignalAt = capture.attempt?.lastSignalAt;
    return audioChannelStatus[channel] === 'open' && lastSignalAt != null && now - lastSignalAt < 3000;
  });
  const text = !inSession && enabled ? 'Audio on at start' : audioToolbarText({
    enabled,
    starting: Boolean(listeningRun) && !state.listening,
    listening: state.listening,
    failed: audioStartFailed || (!state.settings?.managedAI && !state.settings?.deepgramApiKey),
    statuses: Object.values(audioChannelStatus),
    receivingSignal,
  });
  const status = $('listenStatus');
  const label = (state.phone ? uiText('Phone interview') + ' · ' : '') + uiText(text);
  if (status.textContent !== label) status.textContent = label;
  const title = label + '\n' + $('commandBar').title;
  if (status.title !== title) status.title = title;
}

function renderAudioStatus(){
  $('audioDiagnostics').hidden = !state.listening;
  for (const [channel,button] of Object.entries(retryButtons)) {
    button.hidden = !state.listening || (!canRetry(channel) && audioChannelStatus[channel] !== 'open');
  }
  if (!state.listening) {
    renderToolbarAudio();
    renderCaptionStatus();
    return;
  }
  setLive(Object.values(audioChannelStatus).includes('open'));
  const text=state.phone ? uiText('Phone interview') + ' · '+uiText(audioChannelStatus.mic) :
    uiText('Mic: {mic} · System: {system}',{mic:uiText(audioChannelStatus.mic),system:uiText(audioChannelStatus.sys)});
  setStatus(text,Object.values(audioChannelStatus).includes('open')?'live':'');
  if ($('audioChannels').textContent !== text) $('audioChannels').textContent=text;
  renderAudioLevels();
}
async function stopListening() {
  state.questions.close();
  audioChannelStatus.mic=audioChannelStatus.sys="idle";
  audioStartFailed = false;
  clearInterval(audioMeterTimer);
  clearTimeout(audioDeviceTimer);
  audioDeviceRevision++;
  pendingAudioDeviceChange = false;
  endedAudioInputs.clear();
  state.listening = false;
  clearTimeout(state.autoTimer);
  state.queuedAuto = null;
  state.lastAutoAt = 0;
  listeningRun = null;
  for (const channel of Object.values(captureChannels)) channel.stop();
  playbackTranscripts.flush();
  playbackTranscripts.reset();
  state.questions.close();
  renderAudioStatus();

  for(const role of ['interviewer','interviewee','unknown'])clearInterim(role);
  setLive(state.listening);
  setListeningUI(state.listening);
  setStatus('Idle');
}

// ---------------- 生成答案 ----------------
function manualWorkspaceQuestion() {
  const manual = $('questionBox').value.trim();
  // 框里若只是上次自动识别的问题（用户没改），仍按"自动从最近对话提取"处理
  return manual === state.autoQuestion ? '' : manual;
}

function triggerGenerate(style) {
  if (debugTurn) return;
  const manual = style === 'auto' ? '' : manualWorkspaceQuestion();
  if (state.phone && !manual && !state.questions.latest) {
    toast(uiText('Label the question as interviewer speech or type a question first.'));
    return;
  }
  // Keep roughly fifteen recent turns for follow-ups.
  const transcript = buildRecentDialogue(15);
  if (!manual && !transcript) {
    toast('Nothing to answer yet — start listening or type a question', true);
    if (document.hasFocus()) $('questionBox').focus();
    return;
  }
  state.reqId += 1;
  const spoken = state.questions.latest;
  const snapshot = state.questions.snapshot(state.reqId, manual || spoken?.text || transcript,
    manual ? state.draftQuestionId : spoken?.id, activePractice?.id);
  state.answerSnapshot = snapshot;
  if (spoken?.id === snapshot.questionId && !state.questions.interim) {
    state.questions.close({automatic:style === 'auto' && !state.phone});
  }
  renderAnswerSource();
  state.questionPreview = manual || spoken ? null : { reqId: state.reqId, draft: $('questionBox').value };
  recordTypedTurn(manual);
  // A fallback transcript can include both speakers. Wait for the extracted question.
  beginChatTurn(manual || spoken ? snapshot.text : '', false, style === 'auto');
  state.generating = true;
  updateCounter('');
  setAnswerGenerating(true);
  if (!manual && !spoken) {
    toast('Detecting the question from the last '+transcript.split('\n').length+' turns…');
  }
  const guidance = style === 'quick' ? 'Answer directly in one or two sentences.' :
    $('smartMode').getAttribute('aria-pressed') === 'true' ? 'Explain the key reasoning and relevant trade-offs.' : '';
  const language = $('gearCode').value;
  const codePreference = codeLanguages.includes(language) ? 'If code is needed, use ' + language + ' unless the question requires another language.' : '';
  window.api.generateAnswer({ reqId: state.reqId, preparationId:state.preparation?.id, spoken:!!spoken && !manual, question: manual || spoken ? snapshot.text : '', transcript, guidance: [codePreference, guidance].filter(Boolean).join('\n') });
}

function recordTypedTurn(manual) {
  if (manual && inSession) {
    clearEmptyState();
    const row=document.createElement('div');
    row.className='msg you typed-turn';
    const label=document.createElement('small');
    label.textContent='Typed question';
    const bubble=document.createElement('div');
    bubble.className='bubble';
    bubble.textContent=manual;
    row.append(label,bubble);
    const transcript = $('transcript');
    const follow = isTranscriptAtEnd(transcript);
    transcript.append(row);
    refreshTranscriptScroll(transcript, follow);
  }
}

function setAnswerGenerating(generating) {
  const answer = $('generateBtn');
  const stop = $('cancelBtn');
  const transferFocus = document.activeElement === (generating ? answer : stop);
  answer.disabled = generating;
  stop.disabled = !generating;
  if (transferFocus) (generating ? stop : answer).focus();
}

function endGenerate() {
  state.generating=false;
  setAnswerGenerating(state.generating);
  $('answer').classList.remove('generating');
  renderAnswerSource();
}

function updateCounter(value){
  const count=charCount(value),limit=state.settings?.maxChars||500;
  const counter=$('charCounter');
  counter.classList.toggle('over',count>limit);
  counter.textContent=[count,'/',limit,'chars'].join(' ');
}

const credentialInputs = {
  Deepgram: 'deepgramApiKey', Deepseek: 'deepseekApiKey', Gemini: 'geminiApiKey', Openai: 'openaiApiKey',
};

function credentialChanges() {
  const patch = {};
  for (const [input, key] of Object.entries(credentialInputs)) {
    const value = $('set' + input).value.trim();
    if (value) patch[key] = value;
    else if ($('remove' + input).checked) patch[key] = '';
  }
  return patch;
}

function openModelCredentials() {
  const s = state.settings;
  const dialog = $('modelCredentials');
  if (s.managedAI || dialog.open) return;
  for (const [input, key] of Object.entries(credentialInputs)) {
    const field = $('set' + input);
    const remove = $('remove' + input);
    field.value = '';
    field.placeholder = s[key] ? 'Saved — leave blank to keep' : 'Enter an API key';
    remove.checked = false;
    remove.closest('label').hidden = !s[key];
  }
  for(const [field,id,fallback] of modelFields)$('set'+id).value=s[field]||fallback;
  dialog.showModal();
}

const modelFields=[
  ['provider','Provider','gemini'],['deepseekModel','DeepseekModel','deepseek-flash'],
  ['genModel','Model','gemini-2.5-flash'],['openaiModel','OpenaiModel','gpt-4o-mini'],
  ['ollamaBaseURL','OllamaURL','http://localhost:11434/v1/chat/completions'],
  ['ollamaModel','OllamaModel','llama3.1']
];
async function saveModelCredentials(){
  const partial=credentialChanges();
  for(const [field,id,fallback] of modelFields)partial[field]=$('set'+id).value.trim()||fallback;
  const button = $('saveModelCredentials');
  if (button.disabled) return;
  button.disabled = true;
  try { state.settings = await window.api.saveSettings(partial); }
  catch (error) { toast(error.message, true); return; }
  finally { button.disabled = false; }
  renderCaptionTranslationSetting();
  $('modelCredentials').close();
  toast('Settings saved');
}

// ---------------- 事件绑定 ----------------
function bindEvents() {
  $('toggleBtn').onclick=()=>{const action=state.listening?stopListening:startListening;return action();};
  $('openModelCredentials').onclick = openModelCredentials;
  $('closeModelCredentials').onclick = () => $('modelCredentials').close();
  $('saveModelCredentials').onclick = saveModelCredentials;
  $('modelCredentials').addEventListener('close', () => {
    for (const input of Object.keys(credentialInputs)) $('set' + input).value = '';
  });

  $('generateBtn').onclick = submitWorkspaceQuestion;
  $('transcript').addEventListener('scroll', event => refreshTranscriptScroll(event.currentTarget), { passive: true });
  $('transcriptLatest').onclick = () => {
    $('transcript').focus({ preventScroll: true });
    refreshTranscriptScroll($('transcript'), true);
  };
  $('cancelBtn').onclick = () => {
    state.queuedAuto = null;
    state.questionPreview = null;
    window.api.cancelGenerate();
    endGenerate();
  };

  $('clearTranscript').onclick = () => {
    clearTimeout(state.autoTimer);
    state.queuedAuto = null;
    state.lastAutoAt = 0;
    phoneTurns.length = 0;
    playbackTranscripts.reset();
    state.questions.reset();
    $('interviewerEarlier').replaceChildren();
    $('interviewerEarlier').hidden = true;
    $('speakerHistory').setAttribute('aria-expanded','false');
    questionRow = null;
    state.draftQuestionId = null;
    state.dgMic?.resetPrefix();
    state.dgSys?.resetPrefix();
    Object.assign(state,{history:[],interim:{interviewee:null,interviewer:null},lastFinalSpeaker:null});
    captionQueue.clear();
    latestCaptionTranslation = undefined;
    if (captureChannels.sys.attempt) captureChannels.sys.attempt.hasFinal = false;
    renderCaptionStatus();
    renderInterviewerCaption();
    renderAnswerSource();
    if(!state.listening)showEmptyState();
    else{
      $('transcript').replaceChildren();
      addDaySeparator();
    }
  };

  $('cardTranslate').onchange = $('translateSystemCaptions').onchange = async ({ target }) => {
    $('cardTranslate').disabled = $('translateSystemCaptions').disabled = true;
    try {
      state.settings = await window.api.saveSettings({ translateSystemCaptions: target.checked });
    } catch {
      toast(uiText('Could not save caption translation settings'), true);
    } finally {
      renderCaptionTranslationSetting();
    }
  };

  // Restore the current device selection after reconnecting.
  navigator.mediaDevices.addEventListener('devicechange', () => scheduleAudioRecovery());
  $('sysSelect').addEventListener('change', () => renderCaptionStatus());

  // An edit takes precedence over an in-flight transcription.
  $('questionBox').addEventListener('input', () => {
    if (!$('questionBox').value.trim()) state.draftQuestionId = null;
    state.autoQuestion = '';
    state.questionPreview = null;
    renderAnswerSource();
  });

  // Save the per-profile preference.
  $('autoAnswer').onchange = async ({target}) => {
    target.disabled = true;
    const previous = state.settings.autoAnswer;
    state.settings.autoAnswer = target.checked;
    if (!target.checked) {
      clearTimeout(state.autoTimer);
      state.queuedAuto = null;
    }
    try {
      state.settings = await window.api.saveSettings({ autoAnswer: target.checked });
      toast(uiText(target.checked ? 'Auto-answer on' : 'Auto-answer off'));
    } catch {
      state.settings.autoAnswer = previous;
      toast(uiText('Could not save auto-answer setting'), true);
    } finally {
      target.checked = state.settings.autoAnswer;
      target.disabled = false;
    }
  };

  window.api.onHotkeyGenerate(()=>triggerGenerate());
  window.api.onAnswerQuestion(applyRecognizedQuestion);
  window.api.onAnswerStart(event=>{
    if(state.reqId!==event.reqId)return;
    const output=$('answer');
    output.replaceChildren();
    updateCounter(output.textContent);
    const {model,primary}=event;
    if(primary&&model&&primary!==model)toast(primary+' is busy — answered with '+model+' instead');
  });
  window.api.onAnswerChunk(event=>{
    if(state.reqId!==event.reqId)return;
    const viewport=$('chatLog'),output=$('answer');
    const follow=isTranscriptAtEnd(viewport);
    output.textContent+=event.delta;
    updateCounter(output.textContent);
    if(follow)viewport.scrollTop=viewport.scrollHeight;
  });
  window.api.onAnswerDone(({ reqId, aborted }) => {
    if (reqId !== state.reqId) return;
    if (!aborted) {
      const snapshot = state.answerSnapshot;
      if (snapshot?.reqId === reqId) {
        savePracticeAnswer(snapshot, $('answer').textContent);
      }
      state.answerSnapshot = null;
      const log = $('chatLog');
      const follow = isTranscriptAtEnd(log);
      formatAnswer($('answer').textContent, $('answerFormatted'));
      $('answerFormatted').hidden = !$('answer').textContent;
      if (follow) {
        $('answerRegion').scrollIntoView({block:'start'});
        updateTurnJump();
      }
    }
    endGenerate();
    const queued = state.queuedAuto;
    state.queuedAuto = null;
    if (!aborted && queued) maybeAutoAnswer(queued);
  });
  window.api.onAnswerError(error=>{
    if(error.reqId&&state.reqId!==error.reqId)return;
    state.queuedAuto=null;
    endGenerate();
    toast(error.message,true);
  });
}

// Bind the current account before attaching UI handlers.
async function init() {
  state.settings = await window.api.getSettings();
  applyInterfaceLanguage(state.settings.interfaceLanguage);
  $('gearCode').value = codeLanguages.includes(state.settings.codeLanguage) ? state.settings.codeLanguage : 'C++';
  $('openModelCredentials').hidden = !!state.settings.managedAI;
  const {autoAnswer,sttLanguage}=state.settings;
  $('autoAnswer').checked=Boolean(autoAnswer);
  $('langSelect').value=sttLanguage||'en-US';
  showEmptyState();
  renderCaptionTranslationSetting();
  updateCounter('');
  bindEvents();
  renderWorkspaceLanguage();
  await listInputDevices();
  if (!state.settings.managedAI && !state.settings.deepgramApiKey) setStatus(uiText('Configure voice transcription in Model and transcription credentials.'));
}

window.addEventListener('DOMContentLoaded', init);

document.getElementById('closeWindow').addEventListener('click', () => requestSessionExit('quit'));
window.api.onOverlayPointer((enabled) => {
  toast(uiText(enabled ? 'Click-through on' : 'Click-through off'));
});
