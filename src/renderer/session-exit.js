'use strict';

// The worksheet can also be a temporary panel inside an interview. Its
// visibility never determines which session a user is about to end.
let pendingExit = null;
let ending = false;

async function requestSessionExit(intent = 'dashboard') {
  const dialog = $('endDialog');
  if (ending || dialog.open) return;
  const written = workspaceMode === 'written';
  const quit = intent === 'quit';
  if (!inSession && !written && !pendingExit) {
    if (quit) window.api.closeWindow();
    return;
  }
  if (capturing || $('sessionAction').disabled || $('listenSwitch').disabled) {
    toast(uiText('Please wait for the current operation to finish.'), true);
    return;
  }
  const compact = document.body.dataset.view === 'compact';
  if (compact && await showPanel('chat') === false) return;
  if (dialog.open || (!written && !inSession && !pendingExit)) return;
  const retry = Boolean(pendingExit?.retry && activePractice);
  pendingExit = { quit, compact, retry };
  $('endTitle').textContent = uiText(quit
    ? written ? 'End the test and quit?' : 'End the interview and quit?'
    : written ? 'End this test?' : 'End this interview?');
  $('endMessage').textContent = [
    uiText(state.listening ? 'Audio capture and answers will stop.' : 'Answer generation will stop.'),
    uiText(quit ? 'OfferWinner will close.' : 'You will return to the dashboard.'),
  ].join(interfaceLanguage === 'zh-CN' ? '' : ' ');
  $('endStorage').textContent = uiText(activePractice || practiceRecordingUpdate
    ? 'The session will be saved on this device.'
    : 'Local saving is off. You cannot review this session later.');
  $('endDraft').hidden = !($('codingPrompt').value.trim() || $('questionBox').value.trim() ||
    pendingScreens.length || codingImages.length);
  $('endMessage').hidden = $('endStorage').hidden = retry;
  $('endError').hidden = !retry;
  $('keepWorking').textContent = uiText(retry ? 'Keep open' : written ? 'Continue test' : 'Continue interview');
  $('confirmEnd').textContent = uiText(retry ? 'Retry saving' : quit ? 'End and quit' : written ? 'End test' : 'End interview');
  dialog.showModal();
  $('keepWorking').focus();
}

function dismissExit() {
  if (ending || !pendingExit) return;
  const {compact, retry} = pendingExit;
  $('endDialog').close();
  if (!retry) pendingExit = null;
  if (compact && !retry) showPanel('');
}

$('keepWorking').onclick = dismissExit;
$('endDialog').oncancel = event => {
  event.preventDefault();
  dismissExit();
};

$('confirmEnd').onclick = async () => {
  if (ending || !pendingExit || !$('endDialog').open) return;
  const request = pendingExit;
  ending = true;
  $('keepWorking').disabled = $('confirmEnd').disabled = true;
  $('confirmEnd').textContent = uiText('Finishing…');
  try {
    if (inSession) {
      if (!await endSession()) throw Error('Session did not finish');
    } else {
      if (writtenAccessActive) {
        writtenAccessActive = false;
        cancelInterviewDeadline();
        await pauseTrial();
      }
      if (state.generating) {
        $('cancelBtn').click();
        state.reqId++;
      }
      await finishPracticeRecording();
      if (activePractice) throw Error('Recording still open');
    }
    if (!$('endDialog').open || request !== pendingExit) return;
    pendingExit = null;
    $('endDialog').close();
    if (request.quit) {
      window.api.closeWindow();
      return;
    }
    $('codingDialog').close();
    $('codingPrompt').value = '';
    codingImages.length = 0;
    renderCodingImages();
    clearScreenProblem();
    clearQuestionInput();
    clearPracticeConversation();
    state.phone = state.preparation = null;
    setWorkspaceMode('');
    showTranscript(false);
    await openDashboardHome();
  } catch {
    if (!$('endDialog').open || request !== pendingExit) return;
    request.retry = true;
    $('finishInterview').hidden = false;
    $('sessionAction').hidden = true;
    $('endMessage').hidden = $('endStorage').hidden = true;
    $('endError').hidden = false;
    $('endError').textContent = uiText('Saving failed. Your content is still here.');
    $('keepWorking').textContent = uiText('Keep open');
    $('confirmEnd').textContent = uiText('Retry saving');
  } finally {
    ending = false;
    $('keepWorking').disabled = $('confirmEnd').disabled = false;
  }
};
