'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const coding = fs.readFileSync(path.join(__dirname, '../src/renderer/coding.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');

function workspace() {
  const elements = new Map();
  const requests = [];
  const notices = [];
  const state = { reqId: 1, history: [], generating: false };
  const element = () => ({
    value: '', setAttribute() {}, removeAttribute() {}, replaceChildren() {}, append() {},
    classList: { remove() {}, toggle() {} },
    focus() { this.focused = true; },
  });
  function $(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  $('answerSource').value = 'conversation';
  $('answer').textContent = 'Original code';
  const context = vm.createContext({
    $, state, workspaceMode: '', uiText: text => text, document: { createElement: element, body: { dataset: {} } },
    navigator: { platform: 'Win32' }, localStorage: { getItem: () => null },
    tourStep: -1, window: { api: {
      onAnswerDone(fn) { context.answerDone = fn; },
      onAnswerError(fn) { context.answerError = fn; },
    } },
    showPanel() {}, triggerGenerate() { throw Error('Debug fell through to conversation'); },
    manualWorkspaceQuestion: () => $('questionBox').value.trim(),
    continuedScreenDialogue: () => ({ transcript: '', hasNewSpeech: false }),
    recordTypedTurn() {}, formatAnswer() {}, toast(message) { notices.push(message); },
    startCodingAnswer(label, payload) {
      state.reqId++;
      state.generating = true;
      requests.push({ label, payload });
      context.renderAnswerSource();
    },
  });
  vm.runInContext(coding.slice(0, coding.indexOf('async function loadCaptureDisplays()')), context);
  vm.runInContext(app.slice(app.indexOf('function setAnswerGenerating('), app.indexOf('function updateCounter(')), context);
  vm.runInContext("displayedScreenTurn = { images: ['original'], reqId: 1, engine: 'deepseek-image', answer: 'Original code' }; renderAnswerSource()", context);
  return { $, context, requests, notices, state };
}

test('screenshot debug opens a composer and sends the original problem with typed evidence', async () => {
  const { $, context, requests, notices } = workspace();
  assert.equal($('debugScreenAnswer').hidden, false);
  $('debugScreenAnswer').onclick();
  assert.equal($('questionBox').focused, true);
  assert.equal($('answerActionLabel').textContent, 'Debug solution');
  assert.equal($('screenDebugControls').hidden, false);
  assert.equal(requests.length, 0);
  await context.submitWorkspaceQuestion();
  assert.match(notices[0], /Describe the error/);
  assert.equal(requests.length, 0);
  $('questionBox').value = 'Fails on an empty array';
  await context.submitWorkspaceQuestion();
  assert.equal(requests[0].payload.jpeg, 'original');
  assert.match(requests[0].payload.supplement, /minimal correction.*regression example[\s\S]*empty array[\s\S]*Original code/);
  assert.equal($('answerSource').value, 'conversation');
});

test('capture failures describe the next step without exposing Electron IPC errors', () => {
  const { context } = workspace();
  const format = message => context.screenshotError({message});
  assert.match(format("Error invoking remote method 'practice-capture': Error: Screen permission denied"), /^Screenshot failed.*permissions/);
  assert.match(format('Selected display is disconnected. Choose an available display in screenshot settings.'), /Quick settings → Screen/);
  assert.match(format('Failed to get sources'), /^Screenshot failed.*retry/);
  assert.equal(format('Account service unavailable. Check your connection.'), 'Account service unavailable. Check your connection.');
});

test('a debugging screenshot is sent with the original problem and remains queued on failure', async () => {
  const { $, context, requests, state } = workspace();
  $('debugScreenAnswer').onclick();
  vm.runInContext("pendingScreens.push({ preview: 'error', result: Promise.resolve('error') }); renderPendingScreenshot()", context);
  await context.submitWorkspaceQuestion();
  assert.equal(requests[0].payload.jpeg, 'error');
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0].payload.previous)), [{ images: ['original'], answer: 'Original code' }]);
  context.answerError({ reqId: state.reqId });
  context.endGenerate();
  assert.equal($('answer').textContent, 'Original code');
  assert.equal($('debugScreenAnswer').hidden, false);
  assert.equal(vm.runInContext('pendingScreens.length', context), 1);

  $('debugScreenAnswer').onclick();
  await context.submitWorkspaceQuestion();
  $('answer').textContent = 'Corrected code';
  context.answerDone({ reqId: state.reqId });
  context.endGenerate();
  assert.equal($('debugScreenAnswer').hidden, false);
  assert.equal(vm.runInContext('pendingScreens.length', context), 0);
  $('debugScreenAnswer').onclick();
  $('questionBox').value = 'Try another empty input';
  await context.submitWorkspaceQuestion();
  assert.equal(requests[2].payload.jpeg, 'original');
  assert.match(requests[2].payload.supplement, /Corrected code/);
});

test('switching questions while the report screenshot is pending discards the debug request', async () => {
  const { $, context, requests } = workspace();
  $('debugScreenAnswer').onclick();
  vm.runInContext("pendingScreens.push({ result: new Promise(resolve => { globalThis.finishCapture = resolve; }) }); renderPendingScreenshot()", context);
  const submission = context.submitWorkspaceQuestion();
  await Promise.resolve();
  context.clearScreenProblem();
  context.finishCapture('late screenshot');
  await submission;
  assert.equal(requests.length, 0);
  assert.equal($('debugScreenAnswer').hidden, true);
  assert.equal($('screenDebugControls').hidden, true);
});
