'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
const codingSource = fs.readFileSync(path.join(__dirname, '../src/renderer/coding.js'), 'utf8');

test('auto-answer defaults on for new profiles and honors a saved opt-out', t => {
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'auto-answer-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=require.resolve('../src/main/settings');
  const localRequire=require('node:module').createRequire(file);
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{
    module:mod,process,require:name=>name==='electron'?{app:{getLocale:()=> 'en'}}:localRequire(name),
  });
  assert.equal(mod.exports.load(dir).autoAnswer,true);
  mod.exports.save({autoAnswer:false},dir);
  assert.equal(mod.exports.load(dir).autoAnswer,false);
});

test('answer options keep manual controls without loading a hidden response template', () => {
  const renderer = name => fs.readFileSync(path.join(__dirname,'../src/renderer',name),'utf8');
  const html=renderer('index.html');
  for (const control of ['autoAnswer','quickAnswer','smartMode','answerSource']) assert.ok(html.includes('id="'+control+'"'));
  assert.doesNotMatch(html,/modeMenu|modeDialog|Answer style/);
  assert.doesNotMatch(renderer('shell.js') + codingSource + appSource,/activePromptInstructions|practice-modes|active-practice-mode|code-first-demo/);
});

test('a spoken answer request uses the same submitted question as the chat and saved snapshot', () => {
  const {InterviewQuestions} = require('../src/renderer/dialogue-history');
  const questions = new InterviewQuestions();
  const question = questions.confirm('Why use a mutex?');
  const state = {questions, reqId:0};
  const sent = [], displayed = [];
  const elements = {questionBox:{value:''}, answer:{classList:{add(){}}}, smartMode:{getAttribute:()=>null}, gearCode:{value:'C++'}};
  const context = vm.createContext({state, $:id=>elements[id], debugTurn:null, activePractice:{id:'test'},
    buildRecentDialogue:()=> 'Interviewer: Why use a mutex?', manualWorkspaceQuestion:()=>elements.questionBox.value,
    beginChatTurn:(text,written,automatic)=>displayed.push({text,written,automatic}), renderAnswerSource(){}, recordTypedTurn(){}, updateCounter(){},
    setAnswerGenerating(){}, codeLanguages:[], Event,
    window:{dispatchEvent(){}, api:{generateAnswer:request=>sent.push(request)}}});
  vm.runInContext(appSource.slice(appSource.indexOf('function triggerGenerate('),appSource.indexOf('function recordTypedTurn(')),context);
  context.triggerGenerate();
  questions.confirm('What about atomics?');
  elements.questionBox.value = 'A changed draft';
  assert.equal(state.answerSnapshot.questionId, question.id);
  assert.equal(sent[0].question, question.text);
  assert.deepEqual(displayed[0], {text:state.answerSnapshot.text,written:false,automatic:false});
  assert.equal(sent[0].reqId, state.answerSnapshot.reqId);
  assert.equal(state.answerSnapshot.text, question.text);
});

test('workspace renderer scripts parse as loaded by Chromium', () => {
  for (const file of ['app.js', 'audio-channel.js', 'coding.js', 'deepgram.js', 'dialogue-history.js', 'gear.js', 'pcm-worklet.js', 'shell.js']) {
    const filePath = path.join(__dirname, '../src/renderer', file);
    assert.doesNotThrow(() => new vm.Script(fs.readFileSync(filePath, 'utf8'), { filename: file }));
  }
});

test('the answer view retains the latest interviewer caption independently of candidate speech', () => {
  const elements = {
    interviewerCaption: { hidden: true }, interviewerCaptionText: { textContent: '' }, editInterviewerQuestion: { disabled: true }, interviewerTranslation: {},
  };
  const state = {
    questions: { latest: {text:'First question'}, interim:null },
  };
  const context = vm.createContext({ $, state, captionTranslationEnabled:()=>false });
  function $(id) { return elements[id]; }
  vm.runInContext(appSource.slice(appSource.indexOf('function renderInterviewerCaption('), appSource.indexOf('function handleTranscript(')) + '\nrenderInterviewerCaption()', context);
  assert.equal(elements.interviewerCaptionText.textContent, 'First question');
  assert.equal(elements.interviewerCaption.hidden, false);
  assert.equal(elements.editInterviewerQuestion.disabled, false);
  state.questions.interim = { text: 'Follow-up' };
  vm.runInContext('renderInterviewerCaption()', context);
  assert.equal(elements.interviewerCaptionText.textContent, 'Follow-up');
  state.questions.interim = null;
  state.questions.latest = null;
  vm.runInContext('renderInterviewerCaption()', context);
  assert.equal(elements.interviewerCaption.hidden, true);
  assert.equal(elements.editInterviewerQuestion.disabled, true);
});

test('Ctrl+Enter honors an explicit conversation source with screenshots still queued', async () => {
  const elements = {
    answerSource: { value: 'conversation' }, questionBox: { value: 'Edited question' }, barSolveLabel: {},
    screenTextOnly: { checked: true }, quickAnswerInput: {}, submitAnswerInput: {}, answerActionLabel: {},
    codingDialog: { open: false },
  };
  const calls = [];
  const state = { history: [], generating: false };
  const context = vm.createContext({
    $: id => elements[id], state, workspaceMode: '', debugTurn: null, renderScreenDebug: () => false,
    uiText: text => text,
    screenProblem: null, screenFollowUpContext: () => null,
    showPanel: async () => {}, triggerGenerate: () => calls.push('conversation'),
    solveScreenProblem: () => calls.push('screenshots'),
  });
  vm.runInContext(appSource.slice(appSource.indexOf('function manualWorkspaceQuestion('), appSource.indexOf('function triggerGenerate(')), context);
  vm.runInContext(codingSource.slice(codingSource.indexOf('function workspaceAnswerSource('), codingSource.indexOf('function renderScreenDebug()')), context);
  context.screenProblem = {};
  await vm.runInContext('renderAnswerSource();submitWorkspaceQuestion()', context);
  assert.equal(elements.barSolveLabel.textContent, 'Answer');
  assert.equal(elements.barSolveLabel.title, 'Answer question');
  assert.equal(elements.answerActionLabel.textContent, 'Answer question');
  assert.equal(elements.quickAnswerInput.textContent, 'One or two sentences · Typed question');
  assert.equal(elements.submitAnswerInput.textContent, 'Typed question');
  assert.deepEqual(calls, ['conversation']);
  elements.answerSource.value = 'auto';
  await vm.runInContext('renderAnswerSource();submitWorkspaceQuestion()', context);
  assert.equal(elements.barSolveLabel.textContent, 'Solve screenshot');
  assert.equal(elements.barSolveLabel.title, 'Answer screenshot');
  assert.equal(elements.answerActionLabel.textContent, 'Answer screenshot');
  assert.equal(elements.quickAnswerInput.textContent, 'One or two sentences · Typed question');
  assert.equal(elements.submitAnswerInput.textContent, 'OCR text from screenshots + Typed supplement');
  assert.deepEqual(calls, ['conversation', 'screenshots']);

  context.screenProblem = null;
  state.autoQuestion = elements.questionBox.value;
  state.history = [{ role: 'interviewer', text: 'Edited question' }];
  vm.runInContext('renderAnswerSource()', context);
  assert.equal(elements.quickAnswerInput.textContent, 'One or two sentences · Identify the question from recent speech');
  assert.equal(elements.submitAnswerInput.textContent, 'Identify the question from recent speech');

  context.workspaceMode = 'written';
  vm.runInContext('renderAnswerSource()', context);
  assert.equal(elements.submitAnswerInput.textContent, 'Enter a problem or capture a screenshot.');
  context.workspaceMode = '';

  context.screenFollowUpContext = () => ({ question: 'New constraint', hasNewSpeech: true });
  vm.runInContext('renderAnswerSource()', context);
  assert.equal(elements.answerActionLabel.textContent, 'Send follow-up');
  assert.equal(elements.barSolveLabel.textContent, 'Follow up');
  assert.equal(elements.submitAnswerInput.textContent, 'Previous screenshots and answer + Typed follow-up + New transcript');

  context.screenFollowUpContext = () => null;
  elements.answerSource.value = 'screenshots';
  vm.runInContext('renderAnswerSource()', context);
  assert.equal(elements.submitAnswerInput.textContent, 'Capture a screenshot or follow up on the previous one');
});

test('the solve shortcut submits the visible worksheet and reveals queued screenshot answers', async () => {
  const actions = [];
  const dialog = {
    open: true,
    close() { this.open = false; actions.push('close'); },
  };
  const elements = {
    codingDialog: dialog, analyzeBtn: { click() { actions.push('worksheet'); } },
    codingPrompt: { value: ' Worksheet context ' },
    answerSource: { value: 'auto' }, questionBox: { value: 'Unrelated interview draft' },
  };
  const context = vm.createContext({
    $: id => elements[id], state: { history: [], generating: false }, debugTurn: null,
    screenProblem: null, screenFollowUpContext: () => null, showPanel: async () => {},
    triggerGenerate: () => actions.push('conversation'),
    solveScreenProblem: supplement => actions.push(['screenshot', supplement]),
  });
  vm.runInContext(codingSource.slice(codingSource.indexOf('function workspaceAnswerSource('), codingSource.indexOf('function renderScreenDebug()')), context);
  await context.submitWorkspaceQuestion();
  assert.deepEqual(actions, ['worksheet']);

  context.screenProblem = {};
  await context.submitWorkspaceQuestion();
  assert.deepEqual(actions, ['worksheet', 'close', ['screenshot', 'Worksheet context']]);
  assert.equal(dialog.open, false);
});

test('subtitle status reflects the active input, audio progress, and latest translation', () => {
  const elements = {
    langSelect: { options: [{ value: 'zh', textContent: '中文' }] },
    sysSelect: { value: '__loopback__' },
    captionAudioSource: {}, captionSpeechLanguage: {}, captionAudioStatus: {}, captionTranslationStatus: {},
  };
  const state = { settings: { sttLanguage: 'en-US', translateSystemCaptions: true }, interim: {} };
  const captureChannels = { sys: {} };
  const audioChannelStatus = { sys: 'idle' };
  const context = vm.createContext({ $: id => elements[id], state, captureChannels, audioChannelStatus, uiText: text => text });
  const renderers = appSource.slice(appSource.indexOf('function captionTranslationEnabled('), appSource.indexOf('function addCaptionTranslation('));
  vm.runInContext('let latestCaptionTranslation;\n' + renderers, context);
  const render = () => vm.runInContext('renderCaptionStatus(1400)', context);
  render();
  assert.equal(elements.captionAudioSource.textContent, 'System loopback (computer audio)');
  assert.equal(elements.captionAudioStatus.textContent, 'Not listening');
  assert.equal(elements.captionTranslationStatus.textContent, 'On, waiting for English speech');
  audioChannelStatus.sys = 'open';
  captureChannels.sys.attempt = { sourceLabel: '会议声卡', dg: { language: 'en-US' } };
  render();
  assert.equal(elements.captionAudioSource.textContent, '会议声卡');
  assert.equal(elements.captionAudioStatus.textContent, 'Waiting for system audio');
  captureChannels.sys.attempt.lastSignalAt = 1300;
  render();
  assert.equal(elements.captionAudioStatus.textContent, 'Audio detected. Waiting for transcription.');
  assert.equal(elements.captionSpeechLanguage.textContent, 'English');
  captureChannels.sys.attempt.hasFinal = true;
  vm.runInContext("latestCaptionTranslation = { status: 'pending' }; renderCaptionStatus(1400)", context);
  assert.equal(elements.captionAudioStatus.textContent, 'Transcript available');
  assert.equal(elements.captionTranslationStatus.textContent, 'Translating');
  vm.runInContext("latestCaptionTranslation.status = 'error'; renderCaptionStatus(1400)", context);
  assert.equal(elements.captionTranslationStatus.textContent, 'Translation failed. Original caption available.');
  audioChannelStatus.sys = 'reconnecting';
  render();
  assert.equal(elements.captionAudioStatus.textContent, 'Reconnecting system audio');
  state.settings.sttLanguage = 'zh';
  captureChannels.sys.attempt.dg.language = 'zh';
  render();
  assert.equal(elements.captionSpeechLanguage.textContent, 'Chinese');
  assert.equal(elements.captionTranslationStatus.textContent, 'Available for English transcription only');
});

test('audio recovery coalesces device events, honors working manual inputs, and stops on pause', async () => {
  let timer;
  const restarted = [];
  const selections = { micSelect: { value: 'usb' }, sysSelect: { value: '__auto__' } };
  const context = vm.createContext({
    $: id => selections[id], state: { listening: true }, listeningRun: {},
    setTimeout: callback => { timer = callback; return callback; },
    clearTimeout: callback => { if (timer === callback) timer = null; },
    audioDeviceTimer: null, audioDeviceRevision: 0, pendingAudioDeviceChange: false,
    endedAudioInputs: new Set(), listInputDevices: async () => {},
    automaticSystemInput: '__auto__', systemLoopbackInput: '__loopback__',
    captureChannels: {
      mic: { attempt: { input: 'usb' }, start: () => restarted.push('mic') },
      sys: { attempt: { input: '__auto__' }, start: () => restarted.push('sys') },
    },
    clearInterim() {}, canRetry: () => false,
  });
  const start = appSource.indexOf('function scheduleAudioRecovery(');
  vm.runInContext(appSource.slice(start, appSource.indexOf('function canRetry(', start)), context);

  context.scheduleAudioRecovery();
  const first = timer;
  context.scheduleAudioRecovery();
  assert.notEqual(timer, first);
  await timer();
  assert.deepEqual(restarted.splice(0), ['sys']);

  context.scheduleAudioRecovery('mic');
  await timer();
  assert.deepEqual(restarted.splice(0), ['mic']);

  selections.micSelect.value = 'default';
  context.scheduleAudioRecovery();
  await timer();
  assert.deepEqual(restarted.splice(0), ['mic', 'sys']);

  context.scheduleAudioRecovery();
  context.listeningRun = null;
  context.state.listening = false;
  await timer();
  assert.deepEqual(restarted, []);
});

test('a late recognized question respects an edited draft and only fills its own request', () => {
  const box = { value: 'My edit' };
  const state = { reqId: 7, questionPreview: { reqId: 7, draft: '' } };
  const context = vm.createContext({ $: () => box, state, renderAnswerSource() {} });
  const section = appSource.slice(appSource.indexOf('function applyRecognizedQuestion('), appSource.indexOf('function buildRecentDialogue('));
  vm.runInContext(section, context);
  vm.runInContext('applyRecognizedQuestion({reqId:7,question:"Late draft"})', context);
  assert.equal(box.value, 'My edit');
  box.value = '';
  vm.runInContext('applyRecognizedQuestion({reqId:6,question:"Previous request"})', context);
  assert.equal(box.value, '');
  vm.runInContext('applyRecognizedQuestion({reqId:7,question:"Current request"})', context);
  assert.equal(box.value, 'Current request');
});

test('blank credential inputs preserve saved keys unless removal is explicit', () => {
  const fields = new Map();
  const $ = id => {
    if (!fields.has(id)) fields.set(id, { value: '', checked: false });
    return fields.get(id);
  };
  const context = vm.createContext({ $ });
  vm.runInContext(appSource.slice(appSource.indexOf('const credentialInputs ='), appSource.indexOf('function openModelCredentials(')), context);
  const changes = () => JSON.parse(vm.runInContext('JSON.stringify(credentialChanges())', context));
  assert.deepEqual(changes(), {});
  $('setDeepgram').value = ' replacement ';
  $('removeDeepseek').checked = true;
  assert.deepEqual(changes(), { deepgramApiKey: 'replacement', deepseekApiKey: '' });
});

test('the desktop uses contextual controls in place of the Answer settings popup', () => {
  const html = fs.readFileSync(require.resolve('../src/renderer/index.html'), 'utf8');
  assert.doesNotMatch(html, /Answer settings|openAnswerSettings|settingsModal/);
  assert.match(html, /id="answerOptions"[^]*?id="autoAnswer"/);
  assert.doesNotMatch(html, /id="materialsDialog"|id="pasteModal"/);
  assert.match(html, /id="openModelCredentials"[^>]* hidden/);
  assert.match(html, /id="modelCredentials"[^]*?id="setDeepgram"/);
});

test('settings stays in the header while the question and screenshot actions share the footer', () => {
  const html = fs.readFileSync(require.resolve('../src/renderer/index.html'), 'utf8');
  const toolbar = html.match(/<nav id="commandBar"[^]*?<\/nav>/)[0];
  assert.match(toolbar, /class="command-actions"[^]*?id="openWorkspace"[^]*?id="barSettings"/);
  assert.doesNotMatch(toolbar, /id="(barCapture|barSolve|generateBtn)"/);
  const footer = html.match(/<footer id="actionDock"[^]*?<\/footer>/)[0];
  assert.match(footer, /id="listenSwitch"[^]*?id="barCapture"[^]*?id="barSolve"[^]*?id="generateBtn"[^]*?id="cancelBtn"/);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('live answers stay paired with the submitted question as captions change', () => {
  const shell = fs.readFileSync(path.join(__dirname,'../src/renderer/shell.js'),'utf8');
  const history = [];
  const elements = {
    retryPixels:{}, answerFormatted:{}, codingDialog:{close(){}}, answer:{textContent:'',classList:{add(){}}}, answerQuestion:{},
    jumpTurns:{dataset:{}}, chatLog:{scrollTop:0},
    chatHistory:{append(turn){history.push(turn.children.map(child=>child.textContent));}},
    interviewerCaption:{hidden:false}, interviewerCaptionText:{textContent:'First question'}, answerRegion:{scrollIntoView(){}},
  };
  const context = vm.createContext({
    $:id=>elements[id], state:{}, showPanel(){}, showTranscript(){}, setAnswerOptions(){}, updateTurnJump(){},
    formatAnswer(text,line){line.textContent=text;}, uiText:t=>t,
    document:{body:{dataset:{view:'expanded'}},createElement:()=>({append(...children){this.children=children;}})},
  });
  vm.runInContext(shell.slice(shell.indexOf('function archiveChatTurn(')),context);
  context.beginChatTurn('First question');
  assert.equal(elements.answerQuestion.hidden,true);
  elements.answer.textContent='First answer';
  elements.interviewerCaptionText.textContent='Second question';
  elements.jumpTurns.dataset.latest='true';
  elements.chatLog.scrollTop=57;
  context.beginChatTurn('Second question',false,true);
  assert.equal(elements.chatLog.scrollTop,57);
  assert.equal(elements.answerQuestion.hidden,true);
  assert.deepEqual(history,[['First question','First answer']]);
  elements.answer.textContent='Second answer';
  context.beginChatTurn('Typed follow-up');
  assert.equal(elements.answerQuestion.hidden,false);
  elements.answer.textContent='Follow-up answer';
  context.archiveChatTurn();
  context.archiveChatTurn();
  assert.deepEqual(history,[['First question','First answer'],['Second question','Second answer'],
    ['Typed follow-up','Follow-up answer']]);
  assert.equal(context.state.visibleTurn,null);
});

test('conversation and diagnostics live in quick settings, outside the main pane', () => {
  const html = fs.readFileSync(path.join(__dirname,'../src/renderer/index.html'),'utf8');
  const panel = html.slice(html.indexOf('<main id="livePanel"'),html.indexOf('</main>'));
  assert.ok(panel.includes('id="interviewerCaption"') && panel.includes('id="answerRegion"'));
  assert.doesNotMatch(panel,/viewTranscript|transcriptPage|conversationSettings/);
  const settings = html.split('<section id="toolMenu"')[1].split('</section>')[0];
  for (const id of ['conversationSettings','transcriptPage','transcript','captionAudioStatus']) {
    assert.ok(settings.includes('id="'+id+'"'));
  }
});

test('worksheet always solves in the settings language without including the previous answer', () => {
  const html = fs.readFileSync(path.join(__dirname,'../src/renderer/index.html'),'utf8');
  assert.doesNotMatch(html,/id="codingMode"|id="codingLanguage"/);
  assert.equal(html.match(/id="gearCode"/g).length,1);
  const elements = {
    analyzeBtn:{}, codingPrompt:{value:'  Two sum  '}, codingEngine:{value:'deepseek'},
    questionBox:{value:'old task'}, answer:{textContent:'old solution'}, visionModel:{value:''},
    codingDialog:{close(){}}, gearCode:{value:'Java'}, codingStatus:{},
  };
  const requests = [];
  vm.runInNewContext(codingSource.slice(codingSource.indexOf("$('analyzeBtn').onclick ="),codingSource.indexOf('function startCodingAnswer(')), {
    $:id=>elements[id], uiText:text=>text, startCodingAnswer:(label,request)=>requests.push([label,request.question]),
  });
  elements.analyzeBtn.onclick();
  elements.gearCode.value='Python';
  elements.analyzeBtn.onclick();
  elements.codingPrompt.value=' ';
  elements.analyzeBtn.onclick();
  assert.deepEqual(requests,[['Two sum','Solve in Java\nTwo sum'],['Two sum','Solve in Python\nTwo sum']]);
  assert.equal(elements.codingStatus.textContent,'Add a screenshot or enter a problem.');
});

test('advanced screenshot settings have one desktop screen picker and no worksheet controls', () => {
  const html = fs.readFileSync(path.join(__dirname,'../src/renderer/index.html'),'utf8');
  const sheet = html.split('<dialog id="codingDialog"')[1].split('</dialog>')[0];
  assert.doesNotMatch(sheet, /<select|worksheetInputOptions|codingEngine|screenModeSetting/);
  assert.ok(sheet.includes('id="worksheetCount"'));
  assert.equal(html.match(/id="gearDisplay"/g).length,1);
  assert.ok(!html.includes('id="captureDisplay"'));
  const advanced = html.split('<div id="advancedSettings"')[1].split('<select id="quickChoices"')[0];
  for (const id of ['codingEngine','visionModel','screenTextOnly','screenImage']) {
    assert.ok(advanced.includes('id="'+id+'"'));
  }
});

test('advanced service and model survive reload and pending images block a service change', () => {
  const storage = new Map();
  function load() {
    const controls = {};
    const $ = id => controls[id] ??= {classList:{toggle(){}},defaultValue:'gemma3:4b'};
    const pendingScreens = [];
    const context = vm.createContext({$, pendingScreens, codingImages:[], capturing:false,
      navigator:{platform:'Win32'}, clearScreenProblem(){}, updateWorksheetCount(){},
      uiText:t=>t, localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}});
    vm.runInContext(codingSource.slice(codingSource.indexOf('function updateEngine()'),codingSource.indexOf('function renderCodingImages()')), context);
    return {$,pendingScreens};
  }
  const {$,pendingScreens} = load();
  assert.equal($('codingEngine').value,'deepseek');
  assert.equal($('screenModeSetting').hidden,false);
  pendingScreens.push({});
  $('codingEngine').value='ollama';
  $('codingEngine').onchange();
  assert.equal($('codingEngine').value,'deepseek');
  pendingScreens.pop();
  $('codingEngine').value='ollama';
  $('codingEngine').onchange();
  $('visionModel').value='model:local';
  $('visionModel').oninput();
  const restored=load().$;
  assert.equal(restored('codingEngine').value,'ollama');
  assert.equal(restored('visionModel').value,'model:local');
  assert.equal(restored('visionModelLabel').hidden,false);
  assert.equal(restored('screenModeSetting').hidden,true);
});
