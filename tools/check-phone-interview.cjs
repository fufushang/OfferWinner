'use strict';
// Windows acceptance with an isolated account, local signal and transcript fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function exercise(workspace, electron) {
  const run = (win, script) => win.webContents.executeJavaScript(script,true);
  const wait = async (win, condition) => {
    for (let i=0; i<190; i++) {
      if (await run(win,condition)) return;
      await new Promise(resolve => setTimeout(resolve,100));
    }
    const stage = await run(win,"document.querySelector('.voice-recorder[open]')?.dataset.stage || 'closed'");
    throw Error('Timed out: ' + condition + ' (recorder: ' + stage + ')');
  };
  await wait(workspace,'Boolean(signedInAccount && state.settings)');
  const permission = await run(workspace,`(async () => {
    try {
      const stream = await getMicStream('default');
      const live = stream.getAudioTracks().some(t => t.readyState === 'live');
      stream.getTracks().forEach(t => t.stop());
      return live ? 'live track opened and released' : 'no live track';
    } catch (error) { return error.name; }
  })()`);
  console.log('Physical microphone:',permission);
  await run(workspace,"(async () => {await updatePracticeRecording(); await openDashboardHome();})()");
  const dashboard = electron.BrowserWindow.getAllWindows().find(win => win !== workspace);
  await wait(dashboard,"document.querySelector('[data-workspace=interview]').onclick !== null");
  for (const [ui,audio] of [['en','en-US'],['en','zh'],['zh-CN','en-US'],['zh-CN','zh']]) {
    await run(dashboard,`(async()=>{await window.dashboardAccount.savePreferences({sttLanguage:${JSON.stringify(audio)}});await window.dashboardAccount.setInterfaceLanguage(${JSON.stringify(ui)});})()`);
    await wait(workspace,`state.settings.sttLanguage === ${JSON.stringify(audio)} && document.documentElement.lang === ${JSON.stringify(ui)}`);
    await run(dashboard,"location.hash='phone-tools'; void 0");
    await wait(dashboard,"!!document.querySelector('.voice-recorder') && !document.querySelector('#detail .audio-input-actions button').disabled");
    await run(dashboard,"document.querySelector('#detail .audio-input-actions button').click()");
    const texts=await run(dashboard,`(() => {const dlg=document.querySelector('dialog.voice-recorder[open]');return [dlg.querySelector('header h2').textContent,dlg.querySelector('blockquote').lang,dlg.querySelector('blockquote').textContent,dlg.querySelector('.voice-controls button').textContent]})()`);
    assert.equal(texts[0],ui==='en'?'My voice profile':'我的声纹');
    assert.equal(texts[1],audio==='zh'?'zh-CN':'en');
    assert.equal(texts[2].includes('我们先明确目标'),audio==='zh');
    assert.equal(texts[3],ui==='en'?'Start recording':'开始录制');
    const devices=await run(dashboard,"[...document.querySelector('.voice-recorder select').options].map(o=>o.textContent)");
    if (ui==='en') assert.ok(devices.every(name=>!/^((默认|通讯|通信|Default|Communications)\s*-\s*)?麦克风/.test(name)));
    if (ui === 'en' && audio === 'zh') {
      await run(dashboard,`window.originalTestMic=getMicStream;
        getMicStream=async()=>{throw new DOMException('Denied','NotAllowedError')};
        document.querySelector('.voice-controls button').click();`);
      await wait(dashboard,"document.querySelector('.voice-recorder').dataset.stage === 'failure'");
      assert.equal(await run(dashboard,"document.querySelector('.voice-result h3').textContent"),'Microphone access denied');
      assert.equal(await run(dashboard,"document.querySelector('.voice-controls button:last-child').textContent"),'Record again');
      await run(dashboard,"getMicStream=window.originalTestMic; delete window.originalTestMic; void 0");
    }
    await run(dashboard,"document.querySelector('.voice-recorder header button').click(); location.hash='home'; void 0");
    await wait(dashboard,"!document.querySelector('#home').hidden");
  }
  await run(dashboard,`document.querySelector('#interviewAudioMode').value='interview-phone';
    document.querySelector('[data-workspace=interview]').click();`);
  const buttons = "Array.from(document.querySelectorAll('#detail button'))";
  const btn = label => buttons + '.find(b=>b.textContent===' + JSON.stringify(label) + ')';
  await wait(dashboard,'!!' + btn('录制我的声纹') + ' && !' + btn('录制我的声纹') + '.disabled');
  const stage = value => "document.querySelector('dialog.voice-recorder[open]')?.dataset.stage === " + JSON.stringify(value);
  await run(dashboard,btn('录制我的声纹') + '.click()');
  await wait(dashboard,stage('ready'));
  assert.ok(await run(dashboard,"document.querySelector('dialog[open] blockquote').innerText.includes('我们先明确目标')"));
  const oscillator = `window.fixtureAudio = new AudioContext();
    window.fixtureHz = 125;
    getMicStream = async () => {
      await fixtureAudio.resume();
      const out = fixtureAudio.createMediaStreamDestination();
      const osc = fixtureAudio.createOscillator(), gain = fixtureAudio.createGain();
      osc.frequency.value = fixtureHz; gain.gain.value = 0.22;
      osc.connect(gain).connect(out); osc.start(); window.fixtureOsc=osc; return out.stream;
    }; void 0;`;
  await run(dashboard,oscillator);
  await run(dashboard,`window.fixtureStream=getMicStream;
    getMicStream=async()=>{throw new DOMException('Fixture permission denied','NotAllowedError')}; void 0;`);
  await run(dashboard,btn('开始录制') + '.click()');
  await wait(dashboard,stage('failure'));
  await wait(dashboard,'!' + btn('打开系统麦克风设置') + '.hidden');
  await run(dashboard,'getMicStream=fixtureStream; void 0');
  await run(dashboard,btn('选择麦克风') + '.click()');
  await wait(dashboard,stage('ready'));
  await run(dashboard,btn('开始录制') + '.click()');
  await wait(dashboard,"document.querySelector('#detail progress').value > 0");
  await run(dashboard,btn('取消') + '.click()');
  await wait(dashboard,"!document.querySelector('.voice-recorder[open]')");
  assert.equal(await run(dashboard,"window.dashboardAccount.phoneVoice('read')"),null);
  await run(dashboard,btn('录制我的声纹') + '.click()');
  await run(dashboard,btn('开始录制') + '.click()');
  await wait(dashboard,"document.querySelector('#detail progress').value >= 6");
  assert.equal(await run(dashboard,"window.dashboardAccount.phoneVoice('read')"),null);
  await run(dashboard,btn('停止并确认') + '.click()');
  await wait(dashboard,stage('success'));
  assert.match(await run(dashboard,"document.querySelector('.voice-result h3').textContent"),/声纹已保存/);
  const original = await run(dashboard,"window.dashboardAccount.phoneVoice('read')");
  await run(dashboard,btn('重新录制') + '.click()');
  await wait(dashboard,'!' + btn('停止并确认') + '.disabled');
  await run(dashboard,btn('停止并确认') + '.click()');
  await wait(dashboard,stage('failure'));
  assert.match(await run(dashboard,"document.querySelector('.voice-result h3').textContent"),/有效朗读.*\/ 6 秒/);
  assert.deepEqual(await run(dashboard,"window.dashboardAccount.phoneVoice('read')"),original);
  await run(dashboard,btn('重新录制') + '.click()');
  await wait(dashboard,"document.querySelector('#detail progress').value >= 6");
  await run(dashboard,btn('停止并确认') + '.click()');
  await wait(dashboard,stage('success'));
  await run(dashboard,btn('完成') + '.click()');
  await wait(dashboard,"!document.querySelector('.voice-recorder[open]') && location.hash.endsWith('/prepare')");
  await run(dashboard,"fixtureHz=225;" + btn('检查对方声音') + '.click()');
  await wait(dashboard,'!' + btn('开始电话面试') + '.disabled');
  await run(workspace,oscillator + `
    getSystemStream = () => { throw Error('Unexpected system capture'); };
    state.settings.managedAI=false; state.settings.deepgramApiKey='test';
    window.WebSocket=class {
      static OPEN=1;
      constructor(){ queueMicrotask(()=>{this.readyState=1; this.onopen();}); }
      send(){} close(){this.readyState=3;}
    }; void 0;`);
  await run(dashboard,btn('开始电话面试') + '.click()');
  await wait(workspace,'state.listening && state.dgMic?.phoneTimeline?.seconds > 1.3');
  assert.equal(await run(workspace,'state.dgSys == null && !!state.phone'),true);
  await run(workspace,'window.fixtureSwitch=state.dgMic.phoneTimeline.seconds; fixtureOsc.frequency.value=225; void 0');
  await wait(workspace,'state.dgMic.phoneTimeline.seconds > fixtureSwitch + 1.5');
  const transcript = await run(workspace,`(async () => {
    const dg=state.dgMic;
    function caption(text,start,duration){
      dg.ws.onmessage({data:JSON.stringify({type:'Results',is_final:true,start,duration,
        channel:{alternatives:[{transcript:text}]}})});
    }
    caption('Candidate fixture',0,1.2);
    caption('Remote fixture?',fixtureSwitch+0.3,1);
    caption('Question fixture?',0,0.1);
    const controls=[...document.querySelectorAll('[aria-label="更正说话人"]')];
    const roles=controls.map(c=>c.value);
    if (state.questions.latest?.text !== 'Remote fixture?') throw Error('Ambiguous speech was treated as a question');
    controls[2].value='interviewer'; await controls[2].onchange();
    const question=state.questions.latest;
    const sessionId=activePractice.id;
    await savePracticeAnswer(state.questions.snapshot(1,question.text,question.id,sessionId),'Fixture answer');
    await endSession();
    const saved=await selectedPractice(sessionId);
    const result=JSON.parse(practiceExport(saved,'json').text);
    return {roles, mode:result.mode, ended:!!result.endedAt, version:result.schemaVersion,
      speakers:result.events.map(e=>e.speaker), mic:result.events.slice(0,3).every(e=>e.source==='microphone'),
      linked:result.events.slice(2).every(e=>e.questionId===question.id)};
  })()`);
  assert.deepEqual(transcript,{roles:['interviewee','interviewer','unknown'],mode:'phone',ended:true,version:1,
    speakers:['candidate','interviewer','interviewer','prompt','assistant'],mic:true,linked:true});
  await run(dashboard,"window.dashboardAccount.phoneVoice('delete')");
  assert.equal(await run(dashboard,"window.dashboardAccount.phoneVoice('read')"),null);
  await run(dashboard,btn('手动标记模式') + '.click()');
  await wait(workspace,'state.listening && state.phone && !state.phone.self');
  assert.equal(await run(workspace,'state.dgMic.phoneTimeline.role(0,2)'),'unknown');
  await run(workspace,'endSession()');
  console.log('PASS: Enrollment, cancel, remote calibration, single input, manual correction, linked Q&A and JSON review.');
}

if (process.versions.electron) {
  const electron = require('electron');
  const {app} = electron;
  const profile = process.argv.at(-1);
  app.setPath('appData',profile);
  app.setPath('userData',profile);
  require('../src/main/windowsUpdate').checkAtStartup = async () => {};
  const email='fixture@example.test';
  const account=async (action,patch) => action==='preferences' ? {email,preferences:patch} : {email};
  account.interviewAccess=async () => ({email, now:100, access:{status:'active', expiresAt:3700}});
  require('../src/main/accounts').accountClient=() => account;
  app.once('browser-window-created',(_event,window) => {
    window.webContents.once('did-finish-load',() => exercise(window,electron)
      .then(() => app.exit(0)).catch(error => {console.error(error.message); app.exit(1);}));
  });
  require('../src/main/main');
} else {
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'ia-phone-'));
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result=require('node:child_process').spawnSync(require('electron'),[__filename,profile],
      {env,stdio:'inherit',windowsHide:true,timeout:90000});
    if (result.error) console.error(result.error.message);
    process.exitCode=result.status ?? 1;
  } finally { fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100}); }
}
