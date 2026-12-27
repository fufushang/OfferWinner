'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const shell = fs.readFileSync(path.join(__dirname, '../src/renderer/shell.js'), 'utf8');
const gear = fs.readFileSync(path.join(__dirname, '../src/renderer/gear.js'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
const modes = shell.slice(shell.indexOf('let switchingWorkspace'), shell.indexOf("$('sessionAction').onclick ="));

test('sign-in and setup land on Dashboard before a workspace is opened', async () => {
  const calls = [];
  const listeners = {};
  const languageSelect = {value: "en"};
  const elements = new Map();
  const role = { textContent: 'Student', setAttribute() {}, getAttribute: () => 'true' };
  const user = { email: 'student@example.invalid' };
  let onboarded = null;
  function $(id) {
    if (!elements.has(id)) elements.set(id, {
      options: [], querySelectorAll: () => [role], replaceChildren() {}, setAttribute() {},
      close() { this.open = false; }, focus() {}, open: false,
    });
    return elements.get(id);
  }
  const body = { dataset: { view: 'welcome' } };
  const context = vm.createContext({
    $, document: { body, querySelectorAll: () => [languageSelect] }, state: {}, signedInAccount: user, openAccountDialog() {}, uiText: text => text,
    localStorage: {
      getItem: () => onboarded,
      setItem: (_key, value) => { onboarded = value; },
    },
    window: {
      addEventListener: (name, callback) => { listeners[name] = callback; },
      api: {
        startInterview: async () => ({email:user.email, access:{status:'active'}}),
        setWorkspaceView: async view => { calls.push(view); },
        openDashboard: async section => { calls.push(section); },
        getSettings: async () => ({}),
        setInterfaceLanguage: async language => calls.push(language),
        saveSettings: async settings => settings,
      },
    },
    toast(message) { throw Error(message); },
    openCoding() { $('codingDialog').open = true; },
    setAnswerOptions() {},
    async startSession(withAudio) {
      $('codingDialog').close();
      calls.push(['start session', withAudio]);
      return true;
    },
    async canStartPractice() { return true; },
    scheduleInterviewDeadline() {},
    resetPracticeContext() {}, clearChatTurns() {},
    showTranscript() {},
  });
  vm.runInContext(shell.slice(0, shell.indexOf('function showTranscript(')), context);
  vm.runInContext(modes, context);
  await languageSelect.onchange();
  assert.deepEqual(calls.splice(0), ['en']);
  assert.equal(languageSelect.disabled, false);
  listeners['account-state']({ detail: user });
  assert.equal($('roleStep').hidden, false);
  assert.deepEqual(calls, []);
  await $('finishSetup').onclick();
  assert.deepEqual(calls, ['dashboard', 'home']);
  assert.equal($('codingDialog').open, false);
  assert.equal(vm.runInContext('inSession', context), false);

  body.dataset.view = 'welcome';
  calls.length = 0;
  await listeners['account-state']({ detail: user });
  await new Promise(setImmediate);
  assert.deepEqual(calls, ['dashboard', 'home']);
  assert.equal(body.dataset.view, 'dashboard');

  assert.equal(await context.openPracticeWorkspace('written'), true);
  assert.equal($('livePanel').hidden, false);
  assert.equal($('workspaceTitle').textContent, 'Written workspace');
  assert.equal(body.dataset.workspaceMode, 'written');
  assert.equal($('toolbarWorkspaceMode').textContent, 'Written practice');
  assert.equal($('openWorksheet').hidden, false);
  assert.equal($('answerFromQuestion').textContent, 'Question');
  assert.equal($('openWorkspace').hidden, false);
  assert.equal($('codingDialog').open, true);
  await context.openPracticeWorkspace('interview-silent');
  assert.equal($('codingDialog').open, false);
  assert.deepEqual(calls.at(-1), ['start session', false]);
  await context.openPracticeWorkspace('interview-audio');
  assert.deepEqual(calls.at(-1), ['start session', true]);
  vm.runInContext('inSession = true', context);
  await context.openPracticeWorkspace('interview-silent');
  assert.equal(calls.at(-1), 'expanded');
  assert.equal($('livePanel').hidden, false);
});

function workspace(mode, allowed = true) {
  const elements = new Map();
  const calls = [];
  const state = { settings: { managedAI: true }, listening: false };
  const screenshots = [];
  function $(id) {
    if (!elements.has(id)) elements.set(id, {
      querySelector: () => null, replaceChildren() { this.textContent = ''; }, setAttribute() {}, dataset: {},
      toggleAttribute(name, enabled) { this[name] = enabled; },
      value: '', focus() {}, showModal() { this.open = true; }, close() { this.open = false; },
      click: () => { if (id === 'cancelBtn') state.generating = false; calls.push(id); },
    });
    return elements.get(id);
  }
  $('sessionAudioMode').value = mode;
  const context = vm.createContext({
    capturing: false, pendingScreens: screenshots, codingImages: [], interfaceLanguage:'en',
    renderCodingImages() {}, openDashboardHome() { calls.push('dashboard'); },
    $, state, tourStep: -1, inSession: false, writtenAccessActive: false, listeningRun: null, activePractice: null, practiceRecordingUpdate: null,
    workspaceMode: '', signedInAccount: { email: 'member@example.invalid' }, uiText: text => text,
    window: { addEventListener() {}, removeEventListener() {}, api: { startInterview: async () => ({
      email: 'member@example.invalid', trial: true, now: 100, access: { status: 'active', expiresAt: 1900 },
    }) } },
    setTimeout(callback, delay) { context.deadline = {callback, delay}; return 1; }, clearTimeout() {},
    document: { body: { dataset: { view: 'expanded' } } },
    canStartPractice: async () => allowed,
    setWorkspaceMode(mode) { context.workspaceMode = mode; },
    clearScreenProblem() { screenshots.length = 0; }, renderAnswerSource() {},
    setAnswerOptions(value) { context.answerOptionsOpen = value; },
    showTranscript(value) {
      context.transcriptVisible = value;
      $('transcriptPage').hidden = !value;
      $('transcriptPage').dataset.view = value ? 'full' : 'hidden';
    },
    renderConversation() {},
    tourAction() {}, renderToolbarAudio() {}, toast(message) { calls.push(message); },
    async showPanel(panel) { calls.push(panel); context.panel = panel; },
    async startListening() { calls.push('audio started'); state.listening = true; },
    async stopListening() { calls.push('audio stopped'); state.listening = false; },
    async finishPracticeRecording() { return null; },
    async openPracticeJournal(id) { calls.push(['review', id]); },
    openCoding() { $('codingDialog').open = true; },
  });
  vm.runInContext(shell.slice(shell.indexOf('function updateEndButton()'),shell.indexOf('function setWorkspaceMode(')),context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/renderer/session-exit.js'),'utf8'),context);
  vm.runInContext(shell.slice(shell.indexOf('function syncAudio()'), shell.indexOf("new MutationObserver(syncAudio)")), context);
  vm.runInContext(gear.slice(gear.indexOf("$('gearInterview').onclick"), gear.indexOf("$('upgradePro').onclick")), context);
  vm.runInContext(gear.slice(gear.indexOf('async function gearAction('), gear.indexOf("$('barCapture').onclick")), context);
  vm.runInContext(shell.slice(shell.indexOf('function archiveChatTurn(')), context);
  return { $, state, context, calls, screenshots };
}

test('interview expires below the toolbar, checkout closes the panel, and each restart checks access', async () => {
  const { $, context, calls, state } = workspace('audio');
  await $('sessionAction').onclick();
  assert.equal(context.deadline.delay, 1800000);
  assert.equal(context.inSession, true);
  const expired = { email: context.signedInAccount.email, trial: true, now: 1900, access: {status: 'expired', expiresAt: 1900} };
  context.window.api.interviewStatus = async () => expired;
  await context.deadline.callback();
  assert.equal(context.inSession, false);
  assert.equal(state.listening, false);
  assert.equal(context.panel, 'paywall');
  assert.match($('paywallMessage').textContent, /continue/);
  context.window.api.openPricing = async () => calls.push('pricing');
  await $('paywallRecharge').onclick();
  assert.deepEqual(calls.slice(-2), ['', 'pricing']);
  context.window.api.startInterview = async () => expired;
  await $('sessionAction').onclick();
  assert.equal(context.panel, 'paywall');
  assert.match($('paywallMessage').textContent, /start/);
  context.window.api.startInterview = async () => ({ ...expired, trial: false, access: {status: 'active', expiresAt: 9000} });
  await $('sessionAction').onclick();
  assert.equal(context.inSession, true);
  assert.equal(context.panel, 'chat');
});

test('the in-session worksheet preserves audio and context until a standalone written session starts', async () => {
  const { $, state, calls, context, screenshots } = workspace('audio');
  await $('gearInterview').onclick();
  $('questionBox').value = 'Interview question';
  $('answer').textContent = 'Interview answer';
  screenshots.push('interview screenshot');
  state.generating = true;
  state.reqId = 4;
  context.activePractice = { id: 'interview' };
  context.finishPracticeRecording = async () => {
    assert.equal(state.listening, false);
    assert.equal($('answer').textContent, 'Interview answer');
    context.activePractice = null;
    calls.push('saved interview');
    return 'interview';
  };
  await $('gearWritten').onclick();
  assert.equal(context.inSession, true);
  assert.equal(state.listening, true);
  assert.equal(context.workspaceMode, 'interview');
  assert.equal($('codingDialog').open, true);
  assert.equal($('answer').textContent, 'Interview answer');
  assert.equal($('questionBox').value, 'Interview question');
  assert.deepEqual(screenshots, ['interview screenshot']);
  await $('gearInterview').onclick();
  assert.equal($('codingDialog').open, false);
  await context.openPracticeWorkspace('written');
  assert.equal(context.inSession, false);
  assert.equal(context.workspaceMode, 'written');
  assert.equal($('codingDialog').open, true);
  assert.equal($('answer').textContent, '');
  assert.equal($('questionBox').value, '');
  assert.deepEqual(screenshots, []);
  assert.equal($('sessionSaved').hidden, false);
  assert.equal(state.reqId, 5);
  assert.deepEqual(calls.filter(call => ['audio stopped', 'saved interview'].includes(call)), ['audio stopped', 'saved interview']);

  $('sessionAudioMode').value = 'silent';
  await $('gearInterview').onclick();
  assert.equal(context.workspaceMode, 'interview');
  assert.equal(context.inSession, true);
  assert.equal(state.listening, false);
  assert.equal($('codingDialog').open, false);
});

test('a denied written switch leaves an active interview and its audio running', async () => {
  const { $, state, context } = workspace('audio');
  await $('gearInterview').onclick();
  context.canStartPractice = async () => false;
  assert.equal(await $('gearWritten').onclick(), false);
  assert.equal(context.inSession, true);
  assert.equal(state.listening, true);
  assert.equal(context.workspaceMode, 'interview');
});

test('the Windows Dashboard opens without its own taskbar button', async () => {
  const handlers = {};
  const senderFrame = {};
  const created = [];
  const context = vm.createContext({
    mainWindow: { webContents: { mainFrame: senderFrame } },
    dashboardWindow: undefined,
    process: { platform: 'win32' },
    ipcMain: { handle: (name, callback) => { handlers[name] = callback; } },
    BrowserWindow: class {
      constructor(options) { created.push(options); }
      webContents = { setWindowOpenHandler() {}, on() {} };
      on() {}
      async loadFile() {}
    },
    serialAccount: async call => call(),
    accounts: async () => ({ email: 'student@example.invalid' }),
    selectAccount() {},
    currentSettings: { displayName: 'Interview Assistant' },
    app: { getVersion: () => '1.0.0' },
    accountOrigin: () => 'http://127.0.0.1:18745',
    protectWindow() {},
    revealWindow() {},
    path,
    __dirname,
  });
  vm.runInContext(main.slice(main.indexOf("ipcMain.handle('open-dashboard'"), main.indexOf('async function openDashboardPractice(')), context);
  await handlers['open-dashboard']({ senderFrame }, 'home');
  assert.equal(created.length, 1);
  assert.equal(created[0].skipTaskbar, true);
  assert.equal(created[0].show, false);
});

test('the Dashboard hides only after a practice workspace opens successfully', async () => {
  const handlers = {};
  const calls = [];
  const dashboard = { webContents: { mainFrame: {} }, hide: () => calls.push('hide') };
  let finishOpening;
  const workspace = {
    workspaceView: 'dashboard',
    webContents: {
      executeJavaScript: (script, gesture) => {
        calls.push([script, gesture]);
        return new Promise(resolve => { finishOpening = resolve; });
      },
      send: (...args) => calls.push(args),
    },
  };
  const context = vm.createContext({
    dashboardWindow: dashboard, mainWindow: workspace, space: {},
    ipcMain: { handle: (name, callback) => { handlers[name] = callback; } },
    requirePracticeAccount: async () => {}, revealWindow: win => calls.push(win),
  });
  vm.runInContext(main.slice(main.indexOf('async function openDashboardPractice('), main.indexOf("ipcMain.handle('dashboard-audio'")), context);
  const open = handlers['dashboard-open-workspace'];
  const event = { senderFrame: dashboard.webContents.mainFrame };
  await assert.rejects(open({ senderFrame: {} }, 'written'), /Invalid workspace request/);
  await assert.rejects(open(event, 'other'), /Invalid workspace request/);
  for (const [mode, success] of [['written', true], ['interview-silent', false], ['interview-audio', true]]) {
    calls.length = 0;
    const opening = open(event, mode);
    await new Promise(setImmediate);
    assert.deepEqual(calls, [[`openPracticeWorkspace("${mode}", null)`, true]]);
    finishOpening(success);
    assert.equal(await opening, success);
    assert.deepEqual(calls.slice(1), success ? ['hide', workspace] : []);
  }
  calls.length = 0;
  await assert.rejects(open(event, 'materials'), /Invalid workspace request/);
  const journal = handlers['dashboard-journal'];
  await assert.rejects(journal({ senderFrame: {} }, 'list'), /Invalid session journal request/);
  await assert.rejects(journal(event, 'export', 'own', 'csv'), /Invalid session journal request/);
  await assert.rejects(journal(event, 'review', 'own', 'include'), /Invalid session journal request/);
  await assert.rejects(journal(event, 'review', 'own\nother', false), /Invalid session journal request/);
  assert.deepEqual(calls, []);
});

test('starting without audio opens the workspace without starting audio', async () => {
  const { $, state, calls, context } = workspace('silent');
  await $('sessionAction').onclick();
  assert.deepEqual(calls, ['clearTranscript', 'chat']);
  assert.equal(state.listening, false);
  assert.equal(context.workspaceMode, 'interview');
  assert.equal($('sessionAction').hidden, true);
  assert.equal($('interviewMicIcon').hidden, true);
  assert.equal($('listenSwitch').title, 'Enable audio');
  assert.equal($('listenPlaybackIcon').textContent, '▶');
  await $('finishInterview').onclick();
  await $('confirmEnd').onclick();
  assert.equal($('interviewMicIcon').hidden, false);
  assert.equal($('listenPlaybackIcon').hidden, true);
  assert.equal($('sessionAction').hidden, false);
  assert.equal($('sessionSaved').hidden, true);
});

test('the idle microphone icon changes the next interview choice without capturing audio', async () => {
  const { $, state, calls } = workspace('audio');
  await $('listenSwitch').onclick();
  assert.equal($('sessionAudioMode').value, 'silent');
  assert.equal($('listenSwitch').title, 'Turn on audio for the next interview');
  assert.equal($('listenSwitch')['data-audio-off'], true);
  await $('listenSwitch').onclick();
  assert.equal($('sessionAudioMode').value, 'audio');
  assert.equal($('listenSwitch').title, 'Turn off audio for the next interview');
  assert.equal(state.listening, false);
  assert.deepEqual(calls, []);
});

test('the toolbar can enable audio in an ongoing silent interview without resetting the question', async () => {
  const { $, state, calls } = workspace('silent');
  await $('sessionAction').onclick();
  $('questionBox').value = 'Keep this question';
  await Promise.all([$('listenSwitch').onclick(), $('listenSwitch').onclick()]);
  assert.equal(state.listening, true);
  assert.equal($('sessionAudioMode').value, 'audio');
  assert.equal($('questionBox').value, 'Keep this question');
  assert.equal($('listenSwitch').title, 'Pause audio');
  assert.equal($('listenPlaybackIcon').textContent, 'Ⅱ');
  assert.deepEqual(calls, ['clearTranscript', 'chat', 'audio started']);
});

test('starting with audio starts one listener and the control can pause and resume it', async () => {
  const { $, state, calls } = workspace('audio');
  await Promise.all([$('sessionAction').onclick(), $('sessionAction').onclick()]);
  assert.equal(state.listening, true);
  assert.equal($('listenPlaybackIcon').hidden, false);
  assert.equal($('listenSwitch').title, 'Pause audio');
  assert.deepEqual(calls, ['clearTranscript', 'chat', 'audio started']);
  await $('listenSwitch').onclick();
  assert.equal(state.listening, false);
  assert.equal($('listenSwitch').title, 'Resume audio');
  await $('listenSwitch').onclick();
  assert.equal(state.listening, true);
  assert.equal($('listenSwitch').title, 'Pause audio');
  assert.deepEqual(calls.slice(-2), ['audio stopped', 'audio started']);
});

test('a denied start leaves the audio choice available and opens no audio', async () => {
  const { $, state, calls } = workspace('audio', false);
  await $('sessionAction').onclick();
  assert.equal(state.listening, false);
  assert.equal($('sessionAudioMode').disabled, false);
  assert.deepEqual(calls, []);
});

test('ending a dashboard interview restores the dashboard after saving', async () => {
  const { $, context, calls } = workspace('silent');
  context.document.body.dataset.view = 'dashboard';
  context.openDashboardHome = () => calls.push('dashboard');
  await $('sessionAction').onclick();
  assert.equal($('finishInterview').hidden, false);
  await $('finishInterview').onclick();
  assert.equal(context.inSession,true);
  await $('confirmEnd').onclick();
  assert.equal($('finishInterview').hidden, true);
  assert.equal(calls.at(-1), 'dashboard');
});

test('retired shortcuts no longer switch the workspace', async () => {
  const { $, context } = workspace('silent');
  const transcript = $('transcriptPage');
  transcript.hidden = true;

  await context.gearAction('responses');
  assert.equal(transcript.hidden, true);
  await context.gearAction('responses');
  assert.equal(transcript.hidden, true);
  await context.gearAction('transcripts');
  assert.equal(transcript.hidden, true);
});

test('clearing typed input and starting a new question have distinct effects', async () => {
  const { $, state, context, calls, screenshots } = workspace('audio');
  await $('sessionAction').onclick();
  $('questionBox').value = 'New constraint';
  state.autoQuestion = 'Recognized question';
  state.questionPreview = { reqId: 4 };
  $('chatHistory').textContent = 'Earlier answer';
  $('answer').textContent = 'Current answer';
  $('answerFormatted').hidden = false;
  screenshots.push('queued image');
  $('answerSource').value = 'screenshots';
  context.answerOptionsOpen = true;
  $('clearQuestion').onclick();
  assert.equal($('questionBox').value, '');
  assert.equal(state.autoQuestion, '');
  assert.equal(state.questionPreview, null);
  assert.equal($('answer').textContent, 'Current answer');
  assert.equal($('answerFormatted').hidden, false);
  assert.deepEqual(screenshots, ['queued image']);
  assert.equal($('answerSource').value, 'screenshots');
  assert.equal(context.answerOptionsOpen, false);

  context.answerOptionsOpen = true;
  context.transcriptVisible = true;
  await context.gearAction('reset');
  assert.equal($('chatHistory').textContent, 'Earlier answer');
  assert.equal($('answer').textContent, '');
  assert.equal($('answerFormatted').hidden, true);
  assert.deepEqual(screenshots, []);
  assert.equal($('answerSource').value, 'auto');
  assert.equal(context.answerOptionsOpen, false);
  assert.equal(context.transcriptVisible, false);
  assert.equal(state.listening, true);
  assert.equal(calls.filter(call => call === 'clearTranscript').length, 1);
});

test('ending a session stops audio, cancels generation and awaits local saving', async () => {
  const { $, state, context, calls } = workspace('audio');
  await $('sessionAction').onclick();
  await $('sessionAction').onclick();
  assert.equal(state.listening, true);
  $('transcript').querySelector = () => ({});
  context.activePractice = { id: 'session' };
  state.generating = true;
  state.reqId = 4;
  context.finishPracticeRecording = async () => {
    assert.equal(state.listening, false);
    assert.equal(context.inSession, false);
    context.activePractice = null;
    return 'session';
  };
  await $('finishInterview').onclick();
  await $('confirmEnd').onclick();
  assert.equal(context.transcriptVisible, false);
  assert.equal($('sessionAction').hidden, false);
  assert.equal(state.reqId, 5);
  assert.equal($('sessionSavedStatus').textContent, 'Session saved locally.');
  assert.equal($('sessionSaved').hidden, false);
  assert.ok(calls.includes('audio stopped') && calls.includes('cancelBtn'));
  assert.equal(calls.at(-1),'dashboard');
  await $('reviewSavedSession').onclick();
  assert.deepEqual(calls.at(-1), ['review', 'session']);
});

test('ending with a failed save keeps the review shortcut hidden', async () => {
  const { $, context, calls } = workspace('silent');
  await $('sessionAction').onclick();
  context.activePractice = { id: 'session' };
  context.finishPracticeRecording = async () => null;
  await $('finishInterview').onclick();
  await $('confirmEnd').onclick();
  assert.equal(context.activePractice.id, 'session');
  assert.equal($('sessionSaved').hidden, true);
  assert.equal($('endDialog').open,true);
  assert.equal($('endError').hidden,false);
  assert.ok(!calls.includes('dashboard'));
  context.finishPracticeRecording = async () => { context.activePractice=null; return 'session'; };
  await $('confirmEnd').onclick();
  assert.equal(calls.at(-1),'dashboard');
});

test('only the welcome window can request its own minimization without arguments', () => {
  const start = main.indexOf("ipcMain.on('minimize-welcome'");
  const end = main.indexOf("ipcMain.on('close-window'", start);
  const frame = {};
  let minimized = 0;
  const mainWindow = {workspaceView:'welcome', webContents:{mainFrame:frame}, minimize(){minimized++;}};
  let invoke;
  vm.runInNewContext(main.slice(start,end), {mainWindow, ipcMain:{on:(_name,fn)=>{invoke=fn;}}});
  invoke({senderFrame:{}});
  invoke({senderFrame:frame}, true);
  invoke({});
  assert.equal(minimized,0);
  invoke({senderFrame:frame});
  mainWindow.workspaceView='compact';
  invoke({senderFrame:frame});
  assert.equal(minimized,1);
});

test('account refresh leaves the moved login alone and overlay transitions restore the correct window level', () => {
  const start = main.indexOf("ipcMain.handle('workspace-view'");
  const end = main.indexOf("ipcMain.handle('account-action'", start);
  const frame = {};
  const area = {x:0,y:0,width:1920,height:1080};
  let bounds = {...area}, top, resizable = true, invoke;
  const mainWindow = {
    webContents: { mainFrame: frame },
    emit() {}, setSkipTaskbar() {}, setMinimumSize() {},
    getBounds: () => bounds, setBounds: next => {bounds = {...next};},
    isResizable: () => resizable, setResizable: value => {resizable = value;},
    isMaximizable: () => false, setMaximizable() {},
    isFullScreenable: () => false, setFullScreenable() {},
    setAlwaysOnTop: value => {top = value;},
  };
  vm.runInNewContext(main.slice(start,end), {
    mainWindow, overlayController:{geometry:mainWindow}, dashboardWindow:null, process:{platform:'win32'},
    ipcMain:{handle:(_name,fn)=>{invoke=fn;}},
    screen:{getDisplayMatching:()=>({workArea:area})},
    welcomeBounds:require('../src/main/overlay').welcomeBounds,
  });
  const view = (name, written) => invoke({senderFrame:frame},name,false,false,false,written);
  view('welcome');
  assert.deepEqual(bounds,{x:740,y:324,width:440,height:432});
  assert.equal(top,false);
  assert.equal(resizable,false);
  bounds.x=77;
  view('welcome');
  assert.equal(bounds.x,77);
  view('compact');
  assert.equal(top,true);
  assert.equal(bounds.height,52);
  view('expanded');
  assert.equal(top,true);
  assert.deepEqual([bounds.width,bounds.height],[560,620]);
  assert.throws(() => view('expanded','written'), /Invalid workspace/);
  view('expanded',true);
  assert.deepEqual([bounds.width,bounds.height],[680,820]);
  bounds.width = 730;
  bounds.height = 850;
  view('expanded',true);
  assert.deepEqual([bounds.width,bounds.height],[730,850]);
  view('expanded',false);
  assert.deepEqual([bounds.width,bounds.height],[560,620]);
  area.width = 1280;
  area.height = 720;
  view('expanded',true);
  assert.deepEqual([bounds.width,bounds.height],[640,648]);
  view('welcome');
  assert.equal(top,false);
  assert.equal(bounds.width,440);
});

test('settings docks beside the assistant without changing its position, or overlays a small display', () => {
  const frame = {};
  const area = {x:-1280,y:20,width:1280,height:760};
  let bounds = {x:-1200,y:60,width:512,height:554}, request;
  const mainWindow = {
    workspaceView:'expanded', webContents:{mainFrame:frame}, emit(){}, setSkipTaskbar(){},
    isResizable:()=>true, isMaximizable:()=>true, isFullScreenable:()=>true,
    setMinimumSize(){}, setAlwaysOnTop(){}, getBounds:()=>bounds, setBounds(next){bounds = {...next};},
  };
  vm.runInNewContext(main.slice(main.indexOf("ipcMain.handle('workspace-view'"), main.indexOf("ipcMain.handle('account-action'")), {
    mainWindow, overlayController:{geometry:mainWindow}, dashboardWindow:{hide(){mainWindow.dashboardHidden=true;}}, screen:{getDisplayMatching:()=>({workArea:area})}, process:{platform:'win32'},
    ipcMain:{handle(_channel,fn){request=fn;}},
  });
  const menu = value => request({senderFrame:frame}, 'expanded', true, false, value);
  assert.throws(()=>menu('left'), /Invalid workspace/);
  assert.throws(()=>request({}, 'expanded', true, false, true), /Invalid workspace/);
  for (const [side,x] of [['right', -1200],['left', -525]]) {
    bounds.x = x;
    const original = {...bounds};
    assert.equal(menu(true), side);
    assert.ok(mainWindow.dashboardHidden);
    assert.equal(bounds.width, 848);
    assert.equal(bounds.x, side === 'left' ? x - 336 : x);
    menu(false);
    assert.deepEqual(bounds, original);
  }
  area.width = 847;
  bounds.x = -1240;
  assert.equal(menu(true), null);
  assert.equal(bounds.width, 512);
  assert.equal(bounds.x, -1240);
});

test('domestic hour packs count down across the hour boundary', async () => {
  const { $, context } = workspace('silent');
  context.setInterval = () => 2;
  context.clearInterval = () => {};
  context.document.documentElement = { lang:'zh-CN' };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/shared/access-time.js'), 'utf8'), context);
  const grant = seconds => ({email:context.signedInAccount.email, now:100, trial:true,
    access:{status:'active', expiresAt:100+seconds, trialRemaining:seconds, hourPack:true}});
  context.window.api.startInterview = async () => grant(3601);
  context.window.api.interviewStatus = async () => grant(3596);
  await $('sessionAction').onclick();
  assert.equal($('trialClock').textContent,'时长剩余 1:00:01');
  await context.deadline.callback();
  assert.equal($('trialClock').textContent,'时长剩余 0:59:56');
});

test('metered trial refreshes in interview and written modes and resumes with the server balance', async () => {
  const { $, context } = workspace('silent');
  let stops = 0, checks = 0, seconds = 1800;
  context.setInterval = () => 2;
  context.clearInterval = () => {};
  context.document.documentElement = { lang:'zh-CN' };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/shared/access-time.js'), 'utf8'), context);
  const grant = () => ({email:context.signedInAccount.email, now:100, trial:true,
    access:{status:'active', expiresAt:100+seconds, trialRemaining:seconds}});
  context.window.api.startInterview = async () => grant();
  context.window.api.interviewStatus = async () => { checks++; seconds-=5; return grant(); };
  context.window.api.stopInterview = async () => { stops++; };
  await $('sessionAction').onclick();
  assert.equal(context.deadline.delay,5000);
  assert.equal($('trialClock').textContent,'试用剩余 30:00');
  await context.deadline.callback();
  assert.equal(checks,1);
  assert.equal($('trialClock').textContent,'试用剩余 29:55');
  const late = context.deadline.callback;
  await $('finishInterview').onclick();
  await $('confirmEnd').onclick();
  assert.equal(stops,1);
  assert.ok($('trialClock').hidden);
  await late();
  assert.equal(checks,1);
  await $('sessionAction').onclick();
  assert.equal($('trialClock').textContent,'试用剩余 29:55');
  await context.openPracticeWorkspace('written');
  assert.equal(stops,2);
  assert.equal(context.inSession,false);
  assert.equal(context.writtenAccessActive,true);
  assert.equal($('trialClock').textContent,'试用剩余 29:55');
  await context.deadline.callback();
  assert.equal(checks,2);
  assert.equal($('trialClock').textContent,'试用剩余 29:50');
  await context.openPracticeWorkspace('written');
  assert.equal(stops,2);
  await $('finishInterview').onclick();
  await $('confirmEnd').onclick();
  assert.equal(stops,3);
  assert.equal(context.writtenAccessActive,false);
  assert.ok($('trialClock').hidden);
  await context.openPracticeWorkspace('written');
  assert.equal($('trialClock').textContent,'试用剩余 29:50');
});

test('written mode activates access on entry and displays the paywall on expiry', async () => {
  const { $, context } = workspace('silent');
  let starts = 0, stops = 0;
  const grant = {email:context.signedInAccount.email, now:100, trial:true,
    access:{status:'active', expiresAt:110}};
  context.window.api.startInterview = async () => { starts++; return grant; };
  context.window.api.stopInterview = async () => { stops++; };
  await context.openPracticeWorkspace('written');
  assert.equal(starts,1);
  assert.equal(context.writtenAccessActive,true);
  assert.equal($('codingDialog').open,true);
  await context.openPracticeWorkspace('written');
  assert.equal(starts,1);
  context.window.api.interviewStatus = async () => ({...grant,now:110,access:{status:'expired'}});
  await context.deadline.callback();
  assert.equal(stops,1);
  assert.equal(context.writtenAccessActive,false);
  assert.equal(context.panel,'paywall');
  assert.equal(context.workspaceMode,'written');
  assert.equal($('codingDialog').open,false);
  context.window.api.startInterview = context.window.api.interviewStatus;
  assert.equal(await context.openPracticeWorkspace('written'),true);
  assert.equal(context.panel,'paywall');
});

test('quit waits for explicit confirmation, preserves drafts on Escape and saves once', async () => {
  const { $, context, calls, state } = workspace('audio');
  context.window.api.closeWindow = () => calls.push('quit');
  await $('sessionAction').onclick();
  $('codingPrompt').value = 'Draft';
  context.activePractice = {id:'pending'};
  await context.gearAction('quit');
  assert.equal($('endDraft').hidden, false);
  assert.equal(state.listening, true);
  $('endDialog').oncancel({ preventDefault() {} });
  assert.equal($('codingPrompt').value, 'Draft');
  assert.equal(state.listening, true);
  assert.ok(!calls.includes('quit'));
  context.finishPracticeRecording = async () => {
    calls.push('save');
    context.activePractice = null;
    return 'pending';
  };
  await context.gearAction('quit');
  await Promise.all([$('confirmEnd').onclick(), $('confirmEnd').onclick()]);
  assert.deepEqual(calls.filter(call=>['save','quit','dashboard'].includes(call)), ['save','quit']);
});

test('standalone written shortcut confirms ending and does not start an interview', async () => {
  const { $, context, calls } = workspace('silent');
  await context.openPracticeWorkspace('written');
  await context.gearAction('session');
  assert.equal($('endTitle').textContent,'End this test?');
  await $('confirmEnd').onclick();
  assert.equal(calls.at(-1),'dashboard');
  assert.equal(context.inSession,false);
});

test('only the visible dashboard main frame can request program exit without arguments', () => {
  let quit, closed = 0, visible = true;
  const frame = {};
  const start = main.indexOf("ipcMain.on('dashboard-quit'");
  vm.runInNewContext(main.slice(start, main.indexOf("ipcMain.handle('dashboard-logout'", start)), {
    ipcMain: {on(name, listener) { assert.equal(name,'dashboard-quit'); quit=listener; }},
    mainWindow: {close() { closed++; }},
    dashboardWindow: {webContents:{mainFrame:frame}, isVisible:()=>visible},
  });
  quit({});
  quit({senderFrame:{}});
  quit({senderFrame:frame},true);
  visible = false;
  quit({senderFrame:frame});
  assert.equal(closed,0);
  visible = true;
  quit({senderFrame:frame});
  assert.equal(closed,1);
});

test('only the current workspace main frame can acknowledge startup window readiness', () => {
  const frame={};
  const mainWindow={webContents:{mainFrame:frame}};
  let ready;
  const start=main.indexOf("ipcMain.handle('update-window-ready'");
  vm.runInNewContext(main.slice(start,main.indexOf("ipcMain.handle('dashboard-display-name'",start)),{
    mainWindow,ipcMain:{handle(name,handler){assert.equal(name,'update-window-ready');ready=handler;}},
  });
  assert.throws(()=>ready({senderFrame:{}}),/Invalid window/);
  assert.throws(()=>ready({senderFrame:frame},true),/Invalid window/);
  assert.equal(mainWindow.updateWindowReady,undefined);
  ready({senderFrame:frame});
  assert.equal(mainWindow.updateWindowReady,true);
});

test('in-session menu tutorial is available with live or paused audio, without a dashboard launch', () => {
  for (const listening of [true, false]) {
    const calls = [];
    const context = vm.createContext({
      inSession:true, state:{listening}, tourStep:-1, tourStarting:false, tutorialFromDashboard:false,
      startTutorial:()=>calls.push('started'), toast:()=>calls.push('blocked'), uiText:text=>text,
    });
    vm.runInContext(gear.slice(gear.indexOf('function openMenuTutorial('), gear.indexOf('window.api.onOpenTutorial(')), context);
    context.openMenuTutorial(false);
    assert.deepEqual(calls,['started']);
    assert.equal(context.tutorialFromDashboard,false);
    context.openMenuTutorial(true);
    assert.deepEqual(calls,['started','blocked']);
    assert.equal(context.state.listening,listening);
  }
});
