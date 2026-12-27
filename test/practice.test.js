'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { practiceMarkdown } = require('../src/renderer/practice');

function recorder(sessions, events = []) {
  const elements = new Map();
  const context = vm.createContext({
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, {});
        return elements.get(id);
      },
    },
    crypto: { randomUUID: () => 'unexpected-new-session' },
    canStartPractice: async () => true,
    uiText: text => text,
    toast(message) { assert.fail(message); },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/practice'), 'utf8'), context);
  context.refreshPracticeJournal = async () => {};
  context.practiceRequest = async (table, _mode, operation) => operation(table === 'sessions' ? {
    getAll: () => [...sessions.values()],
    put: record => sessions.set(record.id, record),
  } : {
    add: event => events.push(event),
  });
  return { context, elements, active: () => vm.runInContext('activePractice', context) };
}

test('the Dashboard journal lists local history and exports only an accessible session', async () => {
  const own = { id: 'own', recordingAccount: 'student@example.invalid', startedAt: '2026-12-11T10:00:00Z', endedAt: '2026-12-11T10:01:00Z' };
  const legacy = { id: 'older', startedAt: '2026-12-10T10:00:00Z', endedAt: '2026-12-10T10:01:00Z' };
  const other = { ...own, id: 'other', recordingAccount: 'different@example.invalid' };
  const sessions = new Map([own, legacy, other].map(session => [session.id, session]));
  const { context } = recorder(sessions);
  context.signedInAccount = { email: own.recordingAccount };
  const events = [{ timestamp: own.startedAt, text: 'Practice response', type: 'transcript', speaker: 'candidate' }];
  context.selectedPractice = async id => sessions.has(id) ? { ...sessions.get(id), events } : null;
  const journal = context.dashboardPracticeJournal;
  const list = await journal('list');
  assert.deepEqual(Array.from(list.sessions, session => session.id), ['own']);
  assert.equal(list.totals.finished, 1);
  assert.equal(list.sessions[0].endedAt,own.endedAt);
  assert.ok(!Object.hasOwn(list.sessions[0],'recordingAccount'));
  await assert.rejects(journal('session', 'other'), /Session unavailable/);
  await assert.rejects(journal('export', 'other', 'json'), /Session unavailable/);
  const json = await journal('export', 'own', 'json');
  await assert.rejects(journal('export', 'older', 'md'), /Session unavailable/);
  const markdown = await journal('export', 'own', 'md');
  assert.equal(json.filename, 'practice-own.json');
  assert.deepEqual(JSON.parse(json.text), { id: own.id, startedAt: own.startedAt, endedAt: own.endedAt, events });
  assert.match(markdown.text, /Practice response/);
});

test('local review distinguishes candidate speech from generated suggestions', () => {
  const report = practiceMarkdown({ startedAt: 'today' }, [
    { speaker: 'candidate', type: 'transcript', text: 'Two words', timestamp: '10:00' },
    { speaker: 'assistant', type: 'answer', text: 'Suggested answer only', timestamp: '10:01' },
  ]);
  assert.match(report, /1 transcript segments, 2 words/);
  assert.match(report, /10:01.*assistant/);
});

test('restarting resumes the newest owned recording and appends to its original session', async () => {
  const previous = { id: 'old-session', recordingAccount:'student@example.invalid', schemaVersion: 1, mode: 'interview', startedAt: '2026-01-01T12:00:00Z', endedAt: null };
  const older = { ...previous, id: 'earlier-session', startedAt: '2026-01-01T11:00:00Z' };
  const sessions = new Map([[older.id, older], [previous.id, previous]]);
  const events = [{ sessionId: previous.id, text: 'Before restart' }];
  const restarted = recorder(sessions, events);

  await restarted.context.restorePracticeRecording('student@example.invalid');
  assert.equal(restarted.active().id, previous.id);
  assert.equal(restarted.elements.get('recordPractice').textContent, 'Finish saved session');
  assert.equal(sessions.get(previous.id).recordingAccount, 'student@example.invalid');
  assert.equal(sessions.get(older.id), older);

  restarted.context.practiceEvent('transcript', 'After restart', 'microphone', 'candidate');
  assert.equal(await restarted.context.finishPracticeRecording(), previous.id);
  assert.deepEqual(events.map(event => [event.sessionId, event.text]), [
    [previous.id, 'Before restart'], [previous.id, 'After restart'],
  ]);
  assert.equal(sessions.size, 2);
  assert.equal(sessions.get(previous.id).startedAt, previous.startedAt);
  assert.ok(sessions.get(previous.id).endedAt);
});

test('recovery selects the newest unfinished session of the signed-in account', async () => {
  const account = 'student@example.invalid';
  const row = (id, startedAt, recordingAccount) => ({ id, startedAt, endedAt: null, recordingAccount });
  const own = row('own', '2026-01-01T12:00:00Z', account);
  const earlier = row('earlier', '2026-01-01T11:00:00Z', account);
  const other = row('other', '2026-01-01T13:00:00Z', 'other@example.invalid');
  const legacy = row('unowned', '2026-01-01T14:00:00Z');
  const sessions = new Map([own, earlier, other, legacy].map(item => [item.id, item]));

  const signedIn = recorder(sessions);
  await signedIn.context.restorePracticeRecording(account);
  assert.equal(signedIn.active(), own);
  const unrelated = recorder(sessions);
  await unrelated.context.restorePracticeRecording('new@example.invalid');
  assert.equal(unrelated.active(), null);
  assert.equal(sessions.get(legacy.id), legacy);
  assert.equal(sessions.size, 4);
});

test('signing out while recovery is pending does not reactivate a recording', async () => {
  const previous = { id: 'unfinished', startedAt: '2026-01-01T12:00:00Z', endedAt: null };
  const { context, active } = recorder(new Map([[previous.id, previous]]));
  let release;
  let reading;
  const started = new Promise(resolve => { reading = resolve; });
  context.practiceRequest = async () => new Promise(resolve => {
    release = resolve;
    reading();
  });
  const recovery = context.restorePracticeRecording('student@example.invalid');
  await started;
  context.cancelPracticeRestoration();
  release([previous]);
  await recovery;
  assert.equal(active(), null);
  assert.equal(previous.recordingAccount, undefined);
});

test('finishing while local saving starts closes the same record only once', async () => {
  const elements = new Map();
  const writes = [];
  let releaseFirstWrite;
  const firstWrite = new Promise(resolve => { releaseFirstWrite = resolve; });
  const context = vm.createContext({
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, {});
        return elements.get(id);
      },
    },
    crypto: { randomUUID: () => 'saved-session' },
    state: {phone:null},
    uiText: text => text,
    canStartPractice: async () => true,
    toast(message) { assert.fail(message); },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/practice'), 'utf8'), context);
  context.refreshPracticeJournal = async () => {};
  vm.runInContext("practiceRestoration = {account:'student@example.invalid'}", context);
  context.practiceRequest = async (_table, _mode, operation) => {
    operation({ put(record) { writes.push(record); } });
    if (writes.length === 1) await firstWrite;
  };
  const starting = context.updatePracticeRecording();
  const ending = context.finishPracticeRecording();
  const concurrentEnd = context.finishPracticeRecording();
  releaseFirstWrite();
  assert.equal(await starting, null);
  assert.equal(await ending, 'saved-session');
  assert.equal(await concurrentEnd, 'saved-session');
  assert.equal(writes.length, 2);
  assert.equal(writes[0].endedAt, null);
  assert.equal(writes[1].id, writes[0].id);
  assert.ok(writes[1].endedAt);
  assert.equal(await context.finishPracticeRecording(), null);
});

test('Chinese Markdown localizes generated headings while preserving the original transcript and report',()=>{
  const report=practiceMarkdown({startedAt:'today',report:'### 技术准确性\n\n说明依据。'},[
    {timestamp:'10:00',type:'transcript',speaker:'candidate',text:'Original spoken answer.'}
  ],'zh-CN');
  assert.match(report,/# 面试练习/);assert.match(report,/## AI 复盘/);
  assert.match(report,/我（转写）：Original spoken answer\./);assert.match(report,/说明依据。/);
  assert.doesNotMatch(report,/Participation|Coach review/);
});
