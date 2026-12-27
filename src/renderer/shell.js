'use strict';
/* global listInputDevices, updatePhoneDocument, activePractice:writable, state, toast, $ */

function setView(view, responseKeys=false) {
  document.body.dataset.view = view;
  const menu = view === 'expanded' && !$('toolMenu').hidden;
  if (!menu) delete document.body.dataset.menuDock;
  return window.api.setWorkspaceView(view,responseKeys,!$('tourPreview').hidden,menu,workspaceMode === 'written').then(side => {
    if (menu && !$('toolMenu').hidden) document.body.dataset.menuDock = side || 'overlay';
  }).catch(error => {
    toast(error.message, true);
    return false;
  });
}

function chooseRole() {
  $('welcomeStep').hidden = true;
  $('roleStep').hidden = false;
}
async function openDashboardHome() {
  try {
    await setView('dashboard');
    await window.api.openDashboard('home');
  } catch (error) {
    if (!signedInAccount || document.body.dataset.view !== 'dashboard') return;
    await showPanel('');
    toast(error.message, true);
  }
}
const roleChoices = Array.from($('roleChoices').querySelectorAll('button'));
function selectRole(button) {
  for (const item of roleChoices) item.setAttribute('aria-pressed', String(item === button));
}
for (const button of roleChoices) button.onclick = () => selectRole(button);
selectRole(roleChoices[0]);
$('welcomeEmail').onclick = openAccountDialog;
for (const select of document.querySelectorAll('.setup-interface-language')) {
  select.onchange = async () => {
    select.disabled = true;
    try {
      await window.api.setInterfaceLanguage(select.value);
    } catch (error) {
      select.value = interfaceLanguage;
      toast(error.message, true);
    } finally {
      select.disabled = false;
    }
  };
}
window.addEventListener('account-state', event => {
  const updateReady = () => window.api.updateWindowReady?.().catch(() => {});
  if (!event.detail) {
    cancelInterviewDeadline();
    writtenAccessActive = false;
    pauseTrial();
    $('interviewPaywall').hidden = true;
    if (state.listening || listeningRun) stopListening();
    if (state.generating) $('cancelBtn').click();
    if (activePractice || practiceRecordingUpdate) finishPracticeRecording().catch(error => toast(error.message, true));
    state.questionPreview = null;
    clearChatTurns();
    $('answer').textContent = '';
    $('answerFormatted').hidden = true;
    clearScreenProblem();
    showSavedSession(null);
    setWorkspaceMode('');
    state.phone = null;
    state.preparation = null;
    $('audioPanel').hidden = true;
    inSession = false;
    showSessionControls();
    for (const dialog of document.querySelectorAll('dialog[open]')) {
      if (dialog.id !== 'accountDialog') dialog.close();
    }
    $('welcomeStep').hidden = false;
    $('roleStep').hidden = true;
    setView('welcome').then(updateReady);
  } else if (document.body.dataset.view === 'welcome') {
    $('accountDialog').close();
    if (localStorage.getItem('workspace-onboarded') === '1') openDashboardHome().then(updateReady);
    else { chooseRole(); updateReady(); }
  } else updateReady();
});
$('finishSetup').onclick = async function () {
  this.disabled = true;
  try {
    const s = await window.api.getSettings();
    const role = roleChoices.find(button => button.getAttribute('aria-pressed') === 'true').textContent;
    const language = $('setupLang').value;
    state.settings = await window.api.saveSettings({
      sttLanguage: language, interviewProfile: s.interviewProfile || 'Interview practice profile: ' + role,
    });
    $('langSelect').value = language;
    localStorage.setItem('workspace-onboarded', '1');
    await openDashboardHome();
  } catch (error) { toast(error.message, true); }
  finally { this.disabled = false; }
};
let inSession = false;
let writtenAccessActive = false;
let panel = '';
let workspaceMode = '';
function updateEndButton() {
  const written = workspaceMode === 'written';
  $('finishInterview').hidden = !inSession && !written;
  $('finishLabel').textContent = uiText(written ? 'End test' : 'End interview');
  $('closeCoding').textContent = uiText(written ? 'Collapse worksheet' : 'Back to interview');
}
function setWorkspaceMode(mode) {
  workspaceMode = mode;
  updateEndButton();
  document.body.dataset.workspaceMode = mode;
  $('toolbarWorkspaceMode').hidden = !mode;
  $('toolbarWorkspaceMode').textContent = mode ? uiText(mode === 'written' ? 'Written practice' : 'Interview') : '';
  if (mode === 'interview' && state.phone) $('toolbarWorkspaceMode').textContent = uiText('Phone interview');
  if (mode === 'interview' && state.preparation) $('toolbarWorkspaceMode').textContent = state.preparation.label;
  $('openWorksheet').hidden = mode !== 'written';
  $('answerFromQuestion').textContent = uiText(mode === 'written' ? 'Question' : 'Question / transcript');
  $('gearInterview').setAttribute('aria-pressed', String(mode === 'interview'));
  $('gearWritten').setAttribute('aria-pressed', String(mode === 'written'));
  $('workspaceTitle').textContent = mode === 'interview' && state.preparation ? state.preparation.label :
    uiText(mode === 'interview' ? 'Interview workspace' : mode === 'written' ? 'Written workspace' : 'Practice notebook');
  $('questionBox').placeholder = uiText(mode === 'written' ? 'Paste a problem or add a follow-up…' : 'Type a question or follow-up…');
}

function showPanel(next) {
  panel = next;
  if (next !== 'menu') {
    showTranscript(false);
    if ($('advancedSettings').hidden === false) showAdvancedSettings(false);
  }
  document.body.dataset.panel = next;
  $('toolMenu').hidden = next !== 'menu';
  $('barSettings').setAttribute('aria-expanded', String(next === 'menu'));
  const opened = next === 'chat' || next === 'menu';
  $('livePanel').hidden = !opened;
  $('audioPanel').hidden = next !== 'audio';
  $('interviewPaywall').hidden = next !== 'paywall';
  if (next !== 'chat') setAnswerOptions(false);
  $('openWorkspace').hidden = next === 'paywall';
  $('openWorkspace').setAttribute('aria-expanded', String(opened));
  $('openWorkspace').title = uiText(opened ? 'Close workspace' : 'Open workspace');
  $('openWorkspace').setAttribute('aria-label', $('openWorkspace').title);
  $('openWorkspace').textContent = opened ? '−' : '＋';
  return setView(next ? 'expanded' : 'compact', opened);
}
function showTranscript(on) {
  const page = $('transcriptPage');
  if (!on && page.hidden) return;
  if (on) {
    setAnswerOptions(false);
    if (panel !== 'menu') openGear();
  }
  page.hidden = !on;
  if (on) {
    $('toolMenu').scrollTop = 0;
    refreshTranscriptScroll($('transcript'), true);
    $('backToResponse').focus();
  } else if (panel === 'menu') {
    $('conversationSettings').focus();
  }
}

function setAnswerOptions(open) {
  const toggle = $('toggleAnswerOptions');
  const options = $('answerOptions');
  if (!open && !options.hidden && options.contains(document.activeElement)) toggle.focus();
  options.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
}

$('toggleAnswerOptions').onclick = () => setAnswerOptions($('answerOptions').hidden);
$('chatPage').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('answerOptions').hidden) return;
  event.preventDefault();
  setAnswerOptions(false);
});
function syncAudio() {
  $('suggestions').hidden = !state.listening;
  renderToolbarAudio();
  renderListenControl();
}
function renderListenControl() {
  const button = $('listenSwitch');
  const enabled = $('sessionAudioMode').value === 'audio';
  const label = !inSession ? (enabled ? 'Turn off audio for the next interview' : 'Turn on audio for the next interview') :
    state.listening ? 'Pause audio' : enabled ? 'Resume audio' : 'Enable audio';
  $('interviewMicIcon').toggleAttribute('hidden', inSession);
  $('listenPlaybackIcon').hidden = !inSession;
  $('listenPlaybackIcon').textContent = state.listening ? 'Ⅱ' : '▶';
  $('listenLabel').textContent = uiText(inSession ? (state.listening ? 'Pause' : enabled ? 'Resume' : 'Enable audio') : (enabled ? 'Audio on' : 'Audio off'));
  document.body.dataset.listening = String(state.listening);
  button.toggleAttribute('data-audio-off', !enabled);
  button.title = uiText(label);
  button.setAttribute('aria-label', button.title);
}

async function dashboardAudio(action, input) {
  const mic = $('micSelect');
  const system = $('sysSelect');
  if (action === 'load' || action === 'microphone' || action === 'system') {
    await listInputDevices();
  }
  if (action === 'microphone' || action === 'system') {
    const select = action === 'microphone' ? mic : system;
    if (![...select.options].some(option => option.value === input)) throw Error('The selected device is unavailable.');
    select.value = input;
    if (select === system) renderCaptionStatus();
  }
  const hasAudioSession = inSession && $('sessionAudioMode').value === 'audio';
  if (hasAudioSession && !$('listenSwitch').disabled &&
      ((action === 'pause' && state.listening) || (action === 'resume' && !state.listening))) {
    await toggleAudio();
  }
  if (hasAudioSession && state.listening) {
    if (action === 'retry-microphone') await retryAudioInput('mic');
    if (action === 'retry-system') await retryAudioInput('sys');
  }
  const devices = select => Array.from(select.options, ({ value, text }) => ({ value, text }));
  return {
    sttLanguage: state.settings?.sttLanguage, microphones: devices(mic), systemInputs: devices(system), microphone: mic.value, system: system.value,
    hasAudioSession, listening: state.listening, status: $('listenStatus').textContent,
  };
}
let savedSessionId;
function showSavedSession(id) {
  savedSessionId = id;
  $('sessionSaved').hidden = !id;
  $('sessionSavedStatus').textContent = id ? 'Session saved locally.' : '';
}
$('reviewSavedSession').onclick = () => {
  if (savedSessionId) return openPracticeJournal(savedSessionId).catch(error => toast(error.message, true));
};

function showSessionControls() {
  updateEndButton();
  $('sessionAction').hidden = inSession;
  $('openWorkspace').hidden = !inSession;
  renderListenControl();
}

function clearQuestionInput() {
  state.draftQuestionId = null;
  state.questionPreview = null;
  $('questionBox').value = state.autoQuestion = '';
  renderAnswerSource();
}

$('clearQuestion').onclick = () => {
  clearQuestionInput();
  setAnswerOptions(false);
  $('questionBox').focus();
};

async function toggleAudio() {
  const button = $('listenSwitch');
  if (!inSession || button.disabled) return;
  button.disabled = true;
  try {
    if (state.listening) {
      await stopListening();
    } else {
      $('sessionAudioMode').value = 'audio';
      await startListening();
    }
  } finally {
    syncAudio();
    button.disabled = false;
  }
}
let interviewDeadline;
let trialTicker;
function pauseTrial() {
  return window.api.stopInterview?.().catch(() => {
    toast(uiText('Offline. Trial pauses automatically within 15 seconds.'), true);
  });
}
let interviewGeneration = 0;
let checkInterviewOnFocus;
function cancelInterviewDeadline() {
  clearTimeout(interviewDeadline);
  if (trialTicker) clearInterval(trialTicker);
  trialTicker = null;
  $('trialClock').hidden = true;
  if (checkInterviewOnFocus) window.removeEventListener('focus', checkInterviewOnFocus);
  checkInterviewOnFocus = null;
  interviewGeneration++;
}

function showInterviewPaywall(trial, during, written = false, hourPack = false) {
  $('codingDialog').close();
  setWorkspaceMode(written ? 'written' : 'interview');
  if (hourPack) {
    $('paywallTitle').textContent = uiText('Time balance used up');
    $('paywallMessage').textContent = uiText('Buy more hours to continue.');
    return showPanel('paywall');
  }
  if (written) {
    $('paywallTitle').textContent = uiText(trial ? 'Free trial ended' : 'Written access required');
    $('paywallMessage').textContent = uiText(trial ? 'Your 30-minute trial has ended. Recharge to continue the test.' : 'Recharge to use written mode.');
    return showPanel('paywall');
  }
  $('paywallTitle').textContent = uiText(trial ? 'Free trial ended' : 'Interview access required');
  $('paywallMessage').textContent = uiText(trial
    ? (during ? 'Your 30-minute trial has ended. Recharge to continue interviewing.' :
      'Your 30-minute trial has ended. Recharge to start an interview.')
    : 'Recharge to use interview mode.');
  return showPanel('paywall');
}

function scheduleInterviewDeadline(grant) {
  cancelInterviewDeadline();
  const generation = interviewGeneration;
  const stillCurrent = () => generation === interviewGeneration && (inSession || writtenAccessActive) && signedInAccount?.email === grant.email;
  const remaining = (grant.access.expiresAt - grant.now) * 1000;
  const due = Date.now() + remaining;
  const metered = grant.trial && Number.isInteger(grant.access.trialRemaining);
  const nextCheck = metered ? Math.min(remaining, 5000) : remaining;
  const offlineLimit = Math.min(due, Date.now() + 15000);
  if (metered) {
    const clock = $('trialClock');
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((due - Date.now()) / 1000));
      clock.textContent = globalThis.formatTrialTime(seconds, document.documentElement.lang, grant.access.hourPack);
    };
    clock.hidden = false;
    tick();
    trialTicker = setInterval(tick, 1000);
  }
  async function checkDeadline() {
    if (!stillCurrent()) return;
    clearTimeout(interviewDeadline);
    window.removeEventListener('focus', checkInterviewOnFocus);
    checkInterviewOnFocus = null;
    let interrupted = false;
    try {
      const latest = await window.api.interviewStatus();
      if (!stillCurrent()) return;
      if (latest.access.status === 'active') {
        scheduleInterviewDeadline(latest);
        return;
      }
      interrupted = metered && latest.access.trialRemaining > 0;
    } catch {
      if (!stillCurrent()) return;
      if (metered && Date.now() < offlineLimit) {
        interviewDeadline = setTimeout(checkDeadline, Math.min(1500, offlineLimit - Date.now()));
        return;
      }
      interrupted = metered && Date.now() < due;
    }
    if (!stillCurrent()) return;
    cancelInterviewDeadline();
    const written = writtenAccessActive;
    writtenAccessActive = false;
    $('endDialog').close();
    pauseTrial();
    inSession = false;
    state.phone = null;
    showSessionControls();
    if (state.generating) { $('cancelBtn').click(); state.reqId++; }
    const action = $('sessionAction');
    action.disabled = true;
    try {
      if (state.listening || listeningRun) await stopListening();
      if (interrupted) {
        if (written) $('codingDialog').close();
        await showPanel(written ? '' : 'chat');
        toast(uiText('Trial paused. Check your connection and start again.'), true);
      } else await showInterviewPaywall(grant.trial, true, written, grant.access.hourPack);
      await finishPracticeRecording();
    } catch (error) { toast(error.message, true); }
    finally { action.disabled = false; }
  }
  const checkAt = Date.now() + nextCheck;
  checkInterviewOnFocus = () => { if (Date.now() >= checkAt) checkDeadline(); };
  window.addEventListener('focus', checkInterviewOnFocus);
  interviewDeadline = setTimeout(checkDeadline, Math.min(nextCheck, 2147483647));
}

$('paywallRecharge').onclick = async () => {
  const button = $('paywallRecharge');
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (panel === 'paywall') await showPanel('');
    await window.api.openPricing();
  } catch { toast(uiText('Could not open the pricing page.'), true); }
  finally { button.disabled = false; }
};

async function startSession(withAudio, phoneSetup = null, preparation = null) {
  const action = $('sessionAction');
  const mode = $('sessionAudioMode');
  if (inSession || action.disabled || $('finishInterview').disabled || $('listenSwitch').disabled) return;
  action.disabled = mode.disabled = true;
  let started = false;
  try {
    if (!await canStartPractice() || !signedInAccount) return;
    if (phoneSetup) {
      await listInputDevices();
      if (![...$('micSelect').options].some(item => item.value === phoneSetup.device)) {
        toast(uiText('The selected microphone disconnected. Repeat the sound check.'), true);
        return false;
      }
    }
    if (writtenAccessActive) {
      writtenAccessActive = false;
      cancelInterviewDeadline();
      await pauseTrial();
    }
    const grant = await window.api.startInterview(preparation?.id);
    if (!signedInAccount || signedInAccount.email !== grant.email) return false;
    if (phoneSetup && grant.email !== phoneSetup.email) return false;
    if (preparation && grant.email !== preparation.email) return false;
    if (grant.access.status !== 'active') {
      return await showInterviewPaywall(grant.trial, false, false, grant.access.hourPack) !== false;
    }
    if (workspaceMode === 'written' && (activePractice || practiceRecordingUpdate)) {
      await finishPracticeRecording();
      if (activePractice || signedInAccount?.email !== grant.email) return;
    }
    $('codingDialog').close();
    state.phone = phoneSetup;
    if (phoneSetup) $('micSelect').value = phoneSetup.device;
    mode.value = withAudio ? 'audio' : 'silent';
    state.preparation = preparation;
    setWorkspaceMode('interview');
    showSavedSession(null);
    inSession = true;
    scheduleInterviewDeadline(grant);
    showSessionControls();
    showTranscript(false);
    if (!withAudio && (state.listening || listeningRun)) await stopListening();
    state.sessionStart=Date.now();
    resetPracticeContext();
    if (activePractice) {
      const record = {...activePractice, mode:phoneSetup ? 'phone' : withAudio ? 'interview' : 'silent',preparationId:preparation?.id,title:preparation?.label};
      if (phoneSetup) await updatePhoneDocument(record,null,true);
      else await practiceRequest('sessions','readwrite',s=>s.put(record));
      activePractice = record;
    }
    if (await showPanel('chat') === false) return;
    started = true;
    if (inSession && withAudio && !state.listening && (state.settings?.managedAI || state.settings?.deepgramApiKey)) await toggleAudio();
    if (inSession && typeof grant.resumeName === 'string') {
      const label = grant.resumeName ? uiText('Resume loaded') + ' · ' + grant.resumeName : uiText('No resume selected');
      toast(label + (grant.syncState && ['conflict','limit','offline'].includes(grant.syncState) ?
        ' · ' + uiText('Using local materials') : ''), !grant.resumeName);
    }
    return inSession;
  } finally {
    if (!started) {
      cancelInterviewDeadline();
      inSession = false;
      state.phone = null;
      showSessionControls();
      pauseTrial();
    }
    syncAudio();
    action.disabled = mode.disabled = false;
  }
}
async function endSession() {
  const action = $('finishInterview');
  if (!inSession || action.disabled || $('sessionAction').disabled || $('listenSwitch').disabled) return;
  action.disabled = true;
  cancelInterviewDeadline();
  pauseTrial();
  try {
    if (state.listening || listeningRun) await stopListening();
    if (!inSession) return;
    if (state.generating) {
      $('cancelBtn').click();
      state.reqId++;
    }
    inSession = false;
    showSessionControls();
    const finishedId = await finishPracticeRecording();
    if (activePractice || document.body.dataset.view === 'welcome') return false;
    state.phone = null;
    showSavedSession(finishedId);
    return true;
  } finally {
    syncAudio();
    action.disabled = false;
  }
}

function resetPracticeContext() {
  if (state.generating) {
    $('cancelBtn').click();
    state.reqId++;
  }
  clearScreenProblem();
  clearQuestionInput();
  clearPracticeConversation();
}

function clearChatTurns() {
  state.visibleTurn = null;
  $('answerQuestion').textContent = '';
  $('answerQuestion').hidden = true;
  $('chatHistory').replaceChildren();
  $('jumpTurns').hidden = true;
  $('jumpTurns').dataset.latest = 'false';
}

function clearPracticeConversation() {
  $('clearTranscript').click();
  clearChatTurns();
  $('answer').textContent = '';
  $('answerFormatted').hidden = true;
  $('answerSource').value = 'auto';
  setAnswerOptions(false);
  renderAnswerSource();
}

let switchingWorkspace = false;
async function openPracticeWorkspace(mode, exampleId, preparation) {
  if (!signedInAccount || switchingWorkspace) return false;
  if ($('endDialog').open) return false;
  if (typeof pendingExit !== 'undefined' && pendingExit?.retry) {
    await requestSessionExit();
    return false;
  }
  switchingWorkspace = true;
  try {
    if (mode !== 'written') {
      if (preparation) return !inSession && Boolean(await startSession(mode !== 'interview-silent',mode === 'interview-phone' ? exampleId : null,preparation));
      if (mode === 'interview-phone') return !inSession && Boolean(await startSession(true, exampleId));
      if (!inSession) return Boolean(await startSession(mode === 'interview-audio'));
      $('codingDialog').close();
      return await showPanel('chat') !== false;
    }
    if (!await canStartPractice() || !signedInAccount || $('sessionAction').disabled || $('finishInterview').disabled) return false;
    const endingInterview = inSession;
    if (endingInterview) {
      if (!await endSession()) return false;
      clearScreenProblem();
      clearQuestionInput();
    } else if (workspaceMode === 'interview' && (activePractice || practiceRecordingUpdate)) await finishPracticeRecording();
    if (inSession || !signedInAccount || (workspaceMode === 'interview' && activePractice)) return false;
    if (!writtenAccessActive) {
      const grant = await window.api.startInterview();
      if (signedInAccount?.email !== grant.email) return false;
      if (grant.access.status !== 'active') {
        return await showInterviewPaywall(grant.trial, false, true, grant.access.hourPack) !== false;
      }
      writtenAccessActive = true;
      scheduleInterviewDeadline(grant);
    }
    if (workspaceMode !== 'written') {
      state.preparation = null;
      if (endingInterview) clearPracticeConversation();
      else resetPracticeContext();
      setWorkspaceMode('written');
      showTranscript(false);
    }
    if (await showPanel('chat') === false || !signedInAccount) {
      writtenAccessActive = false;
      cancelInterviewDeadline();
      await pauseTrial();
      return false;
    }
    if (exampleId) openPracticeExample(exampleId);
    else openCoding();
    return true;
  } finally {
    switchingWorkspace = false;
  }
}

function openInterviewWorkspace() {
  const mode = $('sessionAudioMode').value === 'audio' ? 'interview-audio' : 'interview-silent';
  return openPracticeWorkspace(mode).catch(error => toast(error.message, true));
}
$('sessionAction').onclick = openInterviewWorkspace;
$('finishInterview').onclick = () => requestSessionExit();
$('listenSwitch').onclick = () => {
  if (inSession) return toggleAudio();
  if ($('sessionAction').disabled || $('finishInterview').disabled) return;
  const mode = $('sessionAudioMode');
  mode.value = mode.value === 'audio' ? 'silent' : 'audio';
  syncAudio();
};
new MutationObserver(syncAudio).observe($('toggleBtn'), {childList:true,subtree:true});
$('openWorkspace').onclick = () => {
  if (panel === 'chat' || panel === 'menu') return showPanel('');
  showTranscript(false);
  return showPanel('chat');
};
$('conversationSettings').onclick = () => showTranscript(true);
function renderSessionClock() {
  const clock = $('sessionClock');
  clock.hidden = !inSession || !$('trialClock').hidden || !state.sessionStart;
  if (clock.hidden) return;
  clock.textContent = formatElapsed(Date.now() - state.sessionStart);
}
setInterval(renderSessionClock, 1000);
$('closeAudioPanel').onclick=()=>showPanel(inSession ? 'chat' : '');
$('smartMode').onclick = event => {
  const button = event.currentTarget;
  button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed') !== 'true'));
};
$('editInterviewerQuestion').onclick = () => {
  const question = state.questions.latest;
  if (!question) return;
  const box = $('questionBox');
  box.value = question.text;
  box.dispatchEvent(new Event('input'));
  state.draftQuestionId = question.id;
  $('answerSource').value = 'conversation';
  renderAnswerSource();
  box.focus();
  box.select();
};
$('speakerHistory').onclick = () => {
  const list = $('interviewerEarlier');
  list.hidden = !list.hidden;
  $('speakerHistory').setAttribute('aria-expanded', String(!list.hidden));
  if (!list.hidden) renderEarlierSpeech();
  $('interviewerCaption').scrollTop = 0;
};
$('quickAnswer').onclick = () => { if (!state.generating) triggerGenerate('quick'); };
for (const button of $('suggestions').querySelectorAll('button')) button.onclick = () => {
  if (!state.generating) { clearQuestionInput(); $('questionBox').value = button.textContent; triggerGenerate(); }
};
$('questionBox').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!$('generateBtn').disabled) $('generateBtn').click();
  }
};
$('exitBar').onclick = () => requestSessionExit('quit');
$('exitWelcome').onclick = () => window.api.closeWindow();
$('minimizeWelcome').onclick = $('minimizeAccount').onclick = () => window.api.minimizeWelcome();
new MutationObserver(() => {
  if (document.body.dataset.view === 'compact' && document.querySelector('dialog[open]')) showPanel('menu');
}).observe(document.body, { subtree:true, attributes:true, attributeFilter:['open'] });
setView('welcome');

function updateTurnJump() {
  const count = $('chatHistory').childElementCount;
  const button = $('jumpTurns');
  button.hidden = !count;
  if (!count) return;
  const log = $('chatLog');
  const readingHistory = state.visibleTurn && $('answerRegion').getBoundingClientRect().top > log.getBoundingClientRect().top + 12 &&
    !isTranscriptAtEnd(log);
  button.dataset.latest = String(!!readingHistory);
  const label = readingHistory ? '↓ ' + uiText('Latest answer') : '↑ ' + uiText('Earlier Q&A') + ' · ' + count;
  if (button.textContent !== label) button.textContent = label;
}

$('jumpTurns').onclick = () => {
  if ($('jumpTurns').dataset.latest === 'true') $('answerRegion').scrollIntoView({block:'start'});
  else $('chatLog').scrollTop = 0;
  updateTurnJump();
};
$('chatLog').addEventListener('scroll', updateTurnJump, {passive:true});

function archiveChatTurn() {
  const current = state.visibleTurn;
  if (!current) return;
  const history = $('chatHistory');
  const answer = $('answer').textContent;
  if (current.textContent || answer) {
    const turn = document.createElement('details');
    turn.className = 'past-turn';
    turn.open = true;
    const heading = document.createElement('summary');
    heading.textContent = current.textContent || uiText('Question');
    const reply = document.createElement('div');
    reply.className = 'prior-reply formatted-answer';
    if (answer) formatAnswer(answer, reply, {checkCode:false});
    turn.append(heading, reply);
    history.append(turn);
  }
  current.textContent = '';
  current.hidden = true;
  state.visibleTurn = null;
  updateTurnJump();
}

function beginChatTurn(question, written = false, automatic = false) {
  const keepPosition = automatic && $('jumpTurns').dataset.latest === 'true';
  const previousTop = $('chatLog').scrollTop;
  document.body.dataset.writtenAnswer = String(written && inSession);
  $('retryPixels').hidden=true;
  $('answerFormatted').hidden = true;
  if (document.body.dataset.view === 'welcome') return;
  $('codingDialog').close();
  showPanel('chat');
  showTranscript(false);
  setAnswerOptions(false);
  const autoId = automatic ? state.answerSnapshot?.questionId : null;
  if (!autoId || state.visibleAutoId !== autoId) archiveChatTurn();
  state.visibleAutoId = autoId;
  const current = $('answerQuestion');
  state.visibleTurn = current;
  current.textContent = question;
  current.hidden = !question || (!written && !$('interviewerCaption').hidden &&
    question === $('interviewerCaptionText').textContent);
  $('answer').textContent = '';
  $('answer').classList.add('generating');
  if (keepPosition) $('chatLog').scrollTop = previousTop;
  else $('answerRegion').scrollIntoView({block:'start'});
  updateTurnJump();
}
