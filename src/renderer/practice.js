'use strict';
/* global state, toast */

// Each event is committed independently so a closed window preserves completed turns.
function openPracticeDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('practice-sessions', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('sessions', { keyPath: 'id' });
      request.result.createObjectStore('events', { autoIncrement: true }).createIndex('session', 'sessionId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let practiceDB;
let activePractice;
let practiceRecordingUpdate;
let practiceRestoration;
let reviewPending = false;
// Keep the phone timeline as one versioned local JSON document. Reading and
// patching inside one transaction also serializes corrections and late answers.
async function updatePhoneDocument(session, mutate, metadata = false) {
  const db = await (practiceDB ||= openPracticeDB());
  const key = 'phone:' + session.id;
  return new Promise((resolve,reject) => {
    const tx = db.transaction(['sessions','events'],'readwrite');
    const events = tx.objectStore('events');
    const request = events.get(key);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error(uiText('Could not save the phone interview.')));
    request.onsuccess = () => {
      const write = previous => {
        const document = request.result ? JSON.parse(request.result) : {...session, events:previous};
        if (metadata) {
          Object.assign(document, session);
          tx.objectStore('sessions').put(session);
        }
        mutate?.(document.events);
        document.events.sort((a,b) => a.timestamp.localeCompare(b.timestamp));
        events.put(JSON.stringify(document),key);
      };
      if (request.result) write([]);
      else {
        // A late speaker correction must not recreate a deleted phone document.
        const exists=tx.objectStore('sessions').getKey(session.id);
        exists.onsuccess=()=>{
          if (!metadata && exists.result===undefined) return;
          const legacy = events.index('session').getAll(session.id);
          legacy.onsuccess = () => write(legacy.result);
        };
      }
    };
  });
}
async function practiceRequest(table, mode, operation) {
  const db = await (practiceDB ||= openPracticeDB());
  return new Promise((resolve, reject) => {
    const tx = db.transaction(table, mode);
    const request = operation(tx.objectStore(table));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error('Session storage unavailable'));
  });
}

function practiceEvent(type, text, source, speaker, requestId = null, questionId) {
  if (!activePractice || !text) return;
  const event = { eventId:crypto.randomUUID(), sessionId: activePractice.id, timestamp: new Date().toISOString(), type, text, source, speaker, requestId };
  if (questionId) event.questionId = questionId;
  if (activePractice.mode === 'phone') {
    return updatePhoneDocument(activePractice, events => events.push(event)).catch(e => toast(e.message,true));
  }
  practiceRequest('events', 'readwrite', table => table.add(event)).catch(e => toast(e.message, true));
}

function savePracticeAnswer(snapshot, answer) {
  if (!snapshot.sessionId || snapshot.sessionId !== activePractice?.id || !answer) return;
  const common = {sessionId:snapshot.sessionId, timestamp:new Date().toISOString(), source:'app',
    requestId:snapshot.reqId, questionId:snapshot.questionId, answerId:snapshot.answerId};
  if (activePractice.mode === 'phone') {
    return updatePhoneDocument(activePractice, events => {
      if (events.some(event => event.answerId === snapshot.answerId)) return;
      events.push({...common,eventId:crypto.randomUUID(),type:'question',speaker:'prompt',text:snapshot.text},
        {...common,eventId:crypto.randomUUID(),type:'answer',speaker:'assistant',text:answer});
    }).catch(e => toast(e.message,true));
  }
  return practiceRequest('events', 'readwrite', table => {
    table.add({...common, eventId:crypto.randomUUID(), type:'question', speaker:'prompt', text:snapshot.text});
    return table.add({...common, eventId:crypto.randomUUID(), type:'answer', speaker:'assistant', text:answer});
  }).catch(e => toast(e.message, true));
}

function interruptedPractice(sessions, account) {
  return sessions.filter(session => account && session.endedAt === null && session.recordingAccount === account)
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))[0];
}

function restorePracticeRecording(account) {
  if (practiceRestoration?.account === account && practiceRestoration.promise) return practiceRestoration.promise;
  const restoration = { account };
  practiceRestoration = restoration;
  restoration.promise = (async () => {
    await practiceRecordingUpdate?.promise;
    if (practiceRestoration !== restoration) return;
    if (activePractice?.recordingAccount === account) return;
    activePractice = null;
    el('recordPractice').textContent = uiText('Start saving locally');
    el('recordingStatus').textContent = '';
    const sessions = await practiceRequest('sessions', 'readonly', table => table.getAll());
    if (practiceRestoration !== restoration) return;
    const interrupted = interruptedPractice(sessions, account);
    if (!interrupted) return;
    activePractice = interrupted;
    el('recordPractice').textContent = uiText('Finish saved session');
    el('recordingStatus').textContent = uiText('Previous recording restored. New activity will be added to this session.');
  })().catch(error => {
    if (practiceRestoration === restoration) restoration.promise = undefined;
    throw error;
  });
  return restoration.promise;
}

function cancelPracticeRestoration() {
  practiceRestoration = undefined;
  el('recordingStatus').textContent = '';
}

function practiceMarkdown(session, events, language = 'en') {
  const candidate = events.filter(e => e.speaker === 'candidate');
  const questions = events.filter(e => e.type === 'question' || (e.speaker === 'interviewer' && /[?？]/.test(e.text)));
  const words = candidate.reduce((n, e) => n + e.text.trim().split(/\s+/).length, 0);
  if (language === 'zh-CN') {
    const speakers = {candidate:'我',interviewer:'面试官',assistant:'助手',prompt:'问题',unknown:'未知',validator:'校验'};
    const types = {transcript:'转写',answer:'回答',question:'问题',validation:'校验'};
    const lines = events.map(e => `[${e.timestamp}] ${speakers[e.speaker] || e.speaker}（${types[e.type] || e.type}）：${e.text}`);
    return ['# 面试练习',session.startedAt,'## 参与情况',`本人发言 ${candidate.length} 段，记录问题 ${questions.length} 个。`,
      '## 待回顾的问题',...questions.map(e => '- '+e.text),'## 下一步练习',
      candidate.length ? '回顾下方的一次回答，找出核心观点、支撑案例和可衡量的结果。' : '录下一次口头回答，再与建议思路对照。',
      ...(session.report ? ['## AI 复盘',session.report] : []),'## 转写与回答建议',...lines].join('\n\n');
  }
  const lines = events.map(e => `[${e.timestamp}] ${e.speaker} (${e.type}): ${e.text}`);
  return ['# Interview practice', session.startedAt, '## Participation',
    `Candidate: ${candidate.length} transcript segments, ${words} words. Recorded prompts: ${questions.length}.`,
    '## Questions to revisit', ...questions.map(e => '- ' + e.text),
    '## Next practice', candidate.length ? 'Replay one answer below. Identify the claim, supporting example and measurable outcome.' : 'Record a spoken answer, then compare it with the suggested approach.',
    ...(session.report ? ['## Coach review', session.report] : []), '## Transcript and suggestions', ...lines].join('\n\n');
}

function practiceTotals(sessions) {
  const totals = {finished: 0, milliseconds: 0, reviews: 0};
  for (const session of sessions) {
    const duration = Date.parse(session.endedAt) - Date.parse(session.startedAt);
    if (!Number.isFinite(duration) || duration < 0) continue;
    totals.finished++;
    totals.milliseconds += duration;
    if (typeof session.report === 'string' && session.report.trim()) totals.reviews++;
  }
  return totals;
}

if (typeof module !== 'undefined') module.exports = { practiceMarkdown, practiceTotals };

const el = id => document.getElementById(id);

async function selectedPractice(id = el('sessionChoice').value) {
  const account = signedInAccount?.email;
  if (!id || !account) return null;
  const session = await practiceRequest('sessions', 'readonly', s => s.get(id));
  if (!session || session.recordingAccount !== account || account !== signedInAccount?.email) return null;
  if (session.mode === 'phone') {
    const json = await practiceRequest('events','readonly', s => s.get('phone:' + id));
    if (json) return {...JSON.parse(json), ...session};
  }
  const events = await practiceRequest('events', 'readonly', s => s.index('session').getAll(id));
  return { ...session, events };
}

function practiceExport(session, format) {
  const { recordingAccount, ...record } = session;
  return {
    filename: 'practice-' + session.id + '.' + format,
    mimeType: format === 'json' ? 'application/json' : 'text/markdown',
    text: format === 'json' ? JSON.stringify(record, null, 2) : practiceMarkdown(record, record.events, typeof interfaceLanguage === 'undefined' ? 'en' : interfaceLanguage),
  };
}

async function generatePracticeReview(session, includeMaterials) {
  if (!signedInAccount?.email || session?.recordingAccount !== signedInAccount.email) throw Error('Session unavailable.');
  if (!session?.events.length) throw new Error('Save some practice events first.');
  if (!session.endedAt) throw new Error('Finish the session before generating a review.');
  if (reviewPending) throw new Error('A session review is already in progress.');
  const { events } = session;
  reviewPending = true;
  try {
    const result = await window.api.reviewPractice({ events, withReferences:true, includeMaterials:!!session.preparationId && includeMaterials, ...(session.preparationId ? {preparationId:session.preparationId} : {}) });
    const report=typeof result==='string' ? result : result.report;
    await practiceRequest('sessions', 'readwrite', s => {
      const request=s.openCursor(session.id);
      request.onsuccess=()=>{
        const cursor=request.result;
        if(cursor && cursor.value.recordingAccount===signedInAccount?.email &&
           session.recordingAccount===signedInAccount?.email) cursor.update({...cursor.value,report,citations:result.citations || []});
      };
      return request;
    });
  } finally {
    reviewPending = false;
  }
}

async function deletePracticeSession(id,account) {
  const db=await (practiceDB ||= openPracticeDB());
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(['sessions','events'],'readwrite');
    const sessions=tx.objectStore('sessions'), events=tx.objectStore('events');
    let reason;
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(reason || tx.error || Error(uiText('Could not delete session.')));
    const request=sessions.get(id);
    request.onsuccess=()=>{
      const record=request.result;
      if (!account || signedInAccount?.email!==account || !record || record.recordingAccount!==account) {
        reason=Error(uiText('Session unavailable.'));tx.abort();return;
      }
      if(activePractice?.id===id) {
        reason=Error(uiText('Finish recording before deleting this session.'));tx.abort();return;
      }
      const keys=events.index('session').getAllKeys(id);
      keys.onsuccess=()=>{for(const key of keys.result) events.delete(key);};
      events.delete('phone:'+id);
      sessions.delete(id);
    };
  });
  if(savedSessionId===id)showSavedSession(null);
  if(el('practiceDialog').open)await refreshPracticeJournal();
}

async function dashboardPracticeJournal(action, id, setting) {
  const account = signedInAccount?.email;
  if (!account) throw new Error('Sign in to open the session journal.');
  await restorePracticeRecording(account);
  if (signedInAccount?.email !== account) throw new Error('Sign in to open the session journal.');
  if (action==='delete') return deletePracticeSession(id,account);
  const belongsToAccount = session => session && session.recordingAccount === account;
  if (action === 'start' || action === 'finish') {
    if (action === 'finish') await finishPracticeRecording();
    else {
      await practiceRecordingUpdate?.promise;
      if (!activePractice) await updatePracticeRecording();
    }
    if (Boolean(activePractice) !== (action === 'start')) throw new Error('Could not update local recording.');
    return;
  }
  if (action === 'list') {
    const sessions = (await practiceRequest('sessions', 'readonly', s => s.getAll())).filter(belongsToAccount);
    return {
      sessions: sessions.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).map(({ id, startedAt, endedAt, mode, title, preparationId }) => ({ id, startedAt, endedAt, mode, title, preparationId })),
      totals: practiceTotals(sessions),
      recordingId: activePractice?.id || '',
    };
  }
  const session = await selectedPractice(id);
  if (!belongsToAccount(session)) throw new Error('Session unavailable.');
  if (action === 'export') return practiceExport(session, setting);
  if (action === 'review') return generatePracticeReview(session, setting);
  return { endedAt: session.endedAt, report: session.report, citations:session.citations, events: session.events };
}

async function showPracticeReview() {
  const id = el('sessionChoice').value;
  el('aiReview').disabled = el('exportPractice').disabled = true;
  const session = await selectedPractice(id);
  if (el('sessionChoice').value !== id) return;
  renderPracticeReview(el('practiceReview'), session);
  el('aiReview').textContent = practiceReviewButtonLabel(session);
  el('reviewMaterials').disabled=!session?.preparationId;
  if(!session?.preparationId)el('reviewMaterials').checked=false;
  el('aiReview').disabled = reviewPending || !session?.events.length || !session.endedAt;
  el('exportPractice').disabled = !session;
  el('deletePractice').disabled = !session || session.id===activePractice?.id;
}

async function refreshPracticeJournal(selectedId) {
  const account = signedInAccount?.email;
  if (!account) return;
  const sessions = (await practiceRequest('sessions', 'readonly', s => s.getAll()))
    .filter(s => s.recordingAccount === account);
  if (signedInAccount?.email !== account) return;
  const {finished, milliseconds, reviews} = practiceTotals(sessions);
  const seconds = Math.floor(milliseconds / 1000);
  el('practiceStats').textContent = finished + ' finished · ' + Math.floor(seconds / 3600) + 'h ' +
    Math.floor(seconds % 3600 / 60) + 'm ' + seconds % 60 + 's · ' + reviews + ' reviews';
  sessions.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
  const choice = el('sessionChoice');
  const id = selectedId || choice.value;
  choice.replaceChildren(...sessions.map(s => new Option(new Date(s.startedAt).toLocaleString(), s.id)));
  if (sessions.some(session => session.id === id)) choice.value = id;
  choice.disabled = sessions.length === 0;
  await showPracticeReview();
}

async function openPracticeJournal(sessionId) {
  const account = practiceRestoration?.account;
  if (account) {
    await restorePracticeRecording(account);
    if (practiceRestoration?.account !== account) return;
  }
  const dialog = el('practiceDialog');
  if (!dialog.open) dialog.showModal();
  await refreshPracticeJournal(sessionId || activePractice?.id);
}

function updatePracticeRecording() {
  if (practiceRecordingUpdate) return practiceRecordingUpdate.promise;
  const button = el('recordPractice');
  const recording = activePractice;
  const restoration = practiceRestoration;
  button.disabled = true;
  const promise = (async () => {
    if (!restoration?.account || (recording && recording.recordingAccount !== restoration.account)) return null;
    if (!recording && (!await canStartPractice() || restoration !== practiceRestoration)) return null;
    const scoped = typeof inSession!=='undefined' && inSession;
    const record = recording ? { ...recording, endedAt: new Date().toISOString() } :
      { id: crypto.randomUUID(), schemaVersion: 1, mode: state.phone ? 'phone' : scoped && el('sessionAudioMode').value==='silent' ? 'silent' :
        typeof workspaceMode!=='undefined' && workspaceMode==='written' ? 'written' : 'interview', startedAt: new Date().toISOString(),
        endedAt: null, recordingAccount: restoration?.account, ...(scoped && state.preparation ? {preparationId:state.preparation.id,title:state.preparation.label} : {}) };
    if (record.mode === 'phone') await updatePhoneDocument(record, null, true);
    else await practiceRequest('sessions', 'readwrite', s => s.put(record));
    if (!recording && restoration !== practiceRestoration) return null;
    activePractice = recording ? null : record;
    button.textContent = uiText(recording ? 'Start saving locally' : 'Finish saved session');
    el('recordingStatus').textContent = '';
    await refreshPracticeJournal(record.id).catch(e => toast(e.message, true));
    return recording ? record.id : null;
  })().catch(e => {
    toast(e.message, true);
    return null;
  }).finally(() => {
    practiceRecordingUpdate = null;
    button.disabled = false;
  });
  practiceRecordingUpdate = { finishing: Boolean(recording), promise };
  return promise;
}

async function finishPracticeRecording() {
  const pending = practiceRecordingUpdate;
  if (pending) {
    if (pending.finishing) return pending.promise;
    await pending.promise;
  }
  return activePractice ? updatePracticeRecording() : null;
}

if (typeof document !== 'undefined') {
  el('deletePractice').onclick=async()=>{
    const id=el('sessionChoice').value;
    const name=el('sessionChoice').selectedOptions[0]?.textContent;
    if (!id || !window.confirm(uiText('Delete {name}, including its transcript and AI review? This cannot be undone.',{name}))) return;
    try {await deletePracticeSession(id,signedInAccount?.email);el('reviewStatus').textContent=uiText('Session deleted.');}
    catch(error){toast(error.message,true);}
  };
  el('sessionChoice').onchange = () => showPracticeReview().catch(e => toast(e.message, true));
  el('closePractice').onclick = () => el('practiceDialog').close();
  el('aiReview').onclick = async function () {
    if (reviewPending) return;
    this.disabled = true;
    let saved = false;
    el('reviewStatus').textContent=uiText('Generating review…');
    try {
      const session = await selectedPractice();
      await generatePracticeReview(session, el('reviewMaterials').checked);
      saved = true;
      el('reviewStatus').textContent=uiText('Review saved to the session.');
    } catch (e) { el('reviewStatus').textContent = e.message; }
    finally {
      await (saved ? refreshPracticeJournal() : showPracticeReview()).catch(error => toast(error.message, true));
    }
  };
  el('recordPractice').onclick = updatePracticeRecording;
  el('exportPractice').onclick = async () => {
    try {
      const session = await selectedPractice();
      if (!session) return;
      downloadPractice(practiceExport(session, 'md'));
    } catch (e) { toast(e.message, true); }
  };
}
