'use strict';
/* global state, renderInterviewerCaption, renderAnswerSource, activePractice, updatePhoneDocument,
   toast, updateInterim, clearInterim, crypto, clearEmptyState, $, isTranscriptAtEnd, Option,
   formatElapsed, scheduleAuto, refreshTranscriptScroll, Event */
/* exported receivePhoneTurn */
const phoneTurns = [];
const phoneRoles = {unknown:'Unknown', interviewee:'Me', interviewer:'Interviewer'};

function refreshPhoneQuestion() {
  const question = phoneTurns.findLast(turn => turn.role === 'interviewer');
  state.questions.reset();
  if (question) {
    state.questions.latest = {id:question.id, text:question.text, segments:[{text:question.text, language:question.language}]};
    state.questions.open = question === phoneTurns.at(-1);
  }
  state.lastFinalSpeaker = phoneTurns.at(-1)?.role;
  renderInterviewerCaption();
  renderAnswerSource();
}

function phoneEvent(turn) {
  const sessionId = activePractice?.id;
  if (!sessionId) return;
  const event = {sessionId, eventId:turn.id, questionId:turn.id, timestamp:new Date().toISOString(),
    source:'microphone', type:'transcript', text:turn.text, speaker:phoneSpeaker(turn.role)};
  const session = activePractice;
  const saved = updatePhoneDocument(session, events => events.push(event)).then(() => true)
    .catch(error => { toast(error.message,true); return false; });
  return {session, saved};
}
function phoneSpeaker(role) { return role === 'interviewee' ? 'candidate' : role; }

function receivePhoneTurn(result) {
  const {text, language, isFinal} = result;
  if (!isFinal) { clearTimeout(state.autoTimer); updateInterim('unknown',text); return; }
  clearInterim('unknown');
  const turn = {id:crypto.randomUUID(), role:result.role || 'unknown', text, language};
  const recording = phoneEvent(turn);
  phoneTurns.push(turn);
  state.history.push(turn);
  if (state.history.length > 60) state.history.shift();
  clearEmptyState();
  const list = $('transcript');
  const follow = isTranscriptAtEnd(list);
  const row = document.createElement('div');
  const main = document.createElement('div');
  main.className = 'msg-main';
  const header = document.createElement('div');
  header.className = 'msg-meta';
  const select = document.createElement('select');
  select.className = 'phone-speaker';
  select.setAttribute('aria-label',uiText('Change speaker'));
  for (const [value,label] of Object.entries(phoneRoles)) select.add(new Option(uiText(label),value));
  select.value = turn.role;
  const stamp = document.createElement('span');
  stamp.textContent = formatElapsed(Date.now() - state.sessionStart);
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  function renderRole() { row.className = 'msg ' + (turn.role === 'interviewee' ? 'you' : 'interviewer'); }
  renderRole();
  header.append(select, stamp); main.append(header,bubble); row.append(main); list.append(row);
  select.onchange = async () => {
    turn.role = select.value;
    result.correctRole?.(turn.role);
    renderRole();
    refreshPhoneQuestion();
    clearTimeout(state.autoTimer);
    if (recording) {
      const speaker = phoneSpeaker(turn.role);
      if (await recording.saved) {
        try { await updatePhoneDocument(recording.session, events => {
          const event = events.find(e => e.questionId === turn.id && e.type === 'transcript');
          if (event) event.speaker = speaker;
        }); }
        catch (error) { toast(error.message,true); }
      }
    }
  };
  refreshPhoneQuestion();
  scheduleAuto(turn.role);
  refreshTranscriptScroll(list,follow);
}
