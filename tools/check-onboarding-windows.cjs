'use strict';
// Packaged Windows onboarding against a disposable loopback account service.
// CHECK_ONBOARDING_PUBLIC=1 uses the packaged OfferWinner origin and removes only its generated test accounts.
// CHECK_ONBOARDING_VOICE=1 plays a synthetic question through Windows audio and requires live transcription.
// Args: executable, Python 3, evidence directory, optional English OS simulation executable.
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const [exe, python, output, englishExe] = process.argv.slice(2);
const publicTest = process.env.CHECK_ONBOARDING_PUBLIC === '1';
const publicOrigin = 'https://offerwinner.com';
const voiceTest = process.env.CHECK_ONBOARDING_VOICE === '1';
const auditTest = process.env.CHECK_ONBOARDING_AUDIT === '1';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = path.resolve(output);
async function until(read, label, timeout = 25000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const value = await read(); if (value) return value; } catch {}
    await pause(100);
  }
  throw Error('Timed out: ' + label);
}
async function connect(url) {
  const socket = new WebSocket(url);
  await once(socket, 'open');
  let sequence = 0;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { socket.removeEventListener('message', receive); reject(Error(method + ' timed out')); }, 20000);
    function receive(event) {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      clearTimeout(timer); socket.removeEventListener('message', receive);
      message.error ? reject(Error(message.error.message)) : resolve(message.result);
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({id, method, params}));
  });
  const js = async expression => {
    const result = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || 'Evaluation failed');
    return result.result.value;
  };
  return {socket, js, send};
}
async function playSpokenQuestion(language, prompt) {
  const shell = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const voiceName = language === 'en' ? 'English (United States)' : 'Chinese (Simplified)';
  await promisify(execFile)(shell, ['-NoProfile','-NonInteractive','-Command', [
    '$voice = New-Object -ComObject SAPI.SpVoice',
    '$selected = $voice.GetVoices() | Where-Object { $_.GetDescription().Contains($env:QA_VOICE_NAME) } | Select-Object -First 1',
    'if (!$selected) { throw "Required test voice unavailable" }',
    '$voice.Voice = $selected',
    '[void]$voice.Speak($env:QA_SPOKEN_QUESTION)',
  ].join('; ')], {env:{...process.env,QA_VOICE_NAME:voiceName,QA_SPOKEN_QUESTION:prompt},windowsHide:true,timeout:30000});
}
async function cleanPublicAccount(email, password, registered) {
  const headers = {'Content-Type':'application/json'};
  const login = await fetch(publicOrigin+'/login', {
    method:'POST', headers, signal:AbortSignal.timeout(15000),
    body:JSON.stringify({email,password}),
  });
  if (login.status === 401 && !registered) return;
  assert.equal(login.status,200,'Public test account sign-in');
  const {token} = await login.json();
  assert.equal(typeof token,'string');
  const removed = await fetch(publicOrigin+'/delete-account', {
    method:'POST', headers:{...headers,Authorization:'Bearer '+token},
    signal:AbortSignal.timeout(15000), body:JSON.stringify({password}),
  });
  assert.equal(removed.status,200,'Public test account cleanup');
  console.log('Public password sign-in and temporary account cleanup passed');
}
async function flow(executable, origin, name, expectedDefault, language) {
  const profile = path.join(root, name, 'profile');
  await fs.mkdir(profile, {recursive:true});
  const email = randomUUID()+'@example.invalid', password = randomUUID();
  let registrationAttempted = false, registered = false;
  const env = {...process.env};
  delete env.INTERVIEW_ACCOUNT_ORIGIN;
  delete env.INTERVIEW_MANAGED_AI;
  if (!publicTest) Object.assign(env,{INTERVIEW_ACCOUNT_ORIGIN:origin, INTERVIEW_MANAGED_AI:'0'});
  let proc, closed;
  function launch() {
    proc = spawn(path.resolve(executable), [
    '--user-data-dir='+profile, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ], { env, windowsHide:true, stdio:'ignore' });
    closed = once(proc,'exit');
  }
  launch();
  let page;
  async function getPage(file, excludeId) {
    const target = await until(async () => {
      const port = parseInt(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8'), 10);
      const tabs = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
      return tabs.find(t => new URL(t.url).pathname.endsWith('/'+file) && t.id !== excludeId);
    }, file);
    page?.socket.close();
    page = await connect(target.webSocketDebuggerUrl);
    await until(() => page.js('document.readyState === "complete"'), 'page ready');
    return target.id;
  }
  const wait = (expression, label) => until(() => page.js(expression), label);
  const shot = async name => fs.writeFile(path.join(root, namePrefix + name + '.png'), Buffer.from((await page.send('Page.captureScreenshot')).data, 'base64'));
  const namePrefix = name + '-';
  const otherLanguage = language === 'en' ? 'zh-CN' : 'en';
  async function switchLanguage(selector, choice) {
    await page.js(`(()=>{const s=document.querySelector(${JSON.stringify(selector)});s.value=${JSON.stringify(choice)};s.dispatchEvent(new Event('change'));})()`);
    await wait('document.documentElement.lang === '+JSON.stringify(choice), 'language switch to '+choice);
  }
  try {
    const start = await getPage('index.html');
    await wait('state.settings && signedInAccount === null', 'initial signed-out state');
    const initial = await page.js('document.documentElement.lang');
    console.log(name + ' initial language ' + initial);
    assert.equal(initial,expectedDefault);
    await shot('welcome-default');
    await switchLanguage('#firstRun .setup-interface-language', language);
    await page.js('$("welcomeEmail").click()');
    await wait('$("accountDialog").open && !$("closeAccount").disabled', 'registration form');
    await switchLanguage('#accountDialog .setup-interface-language', otherLanguage);
    await switchLanguage('#accountDialog .setup-interface-language', language);
    const labels = await page.js('Array.from($("accountForm").querySelectorAll("label,button")).map(e=>e.textContent.trim())');
    assert(labels.includes(language==='en'?'Create account':'注册'));
    assert(labels.includes(language==='en'?'Email':'邮箱'));
    assert.equal(await page.js('document.querySelector("#accountDialog .setup-interface-language").value'),language);
    await shot('registration');
    registrationAttempted = true;
    await page.js(`$("accountEmail").value=${JSON.stringify(email)};$("accountPassword").value=${JSON.stringify(password)};$("accountForm").querySelector('[value=register]').click();true`).catch(()=>{});
    const registeredWindow = await getPage('index.html',start);
    await wait('signedInAccount?.email === '+JSON.stringify(email)+' && !$("roleStep").hidden', 'registered role selection');
    registered = true;
    assert.equal(await page.js('document.documentElement.lang'),language);
    assert.equal(await page.js('$("roleStep").querySelector("h1").textContent'),language==='en'?'Which one fits you best?':'哪一项更符合你的情况？');
    assert.equal(await page.js('$("finishSetup").textContent'),language==='en'?'Continue':'继续');
    assert.equal(await page.js('$("setupLang").selectedOptions[0].textContent'),language==='en'?'English':'英语');
    await shot('role');
    const transcriptLanguage = voiceTest && language === 'zh-CN' ? 'zh' : 'en-US';
    await page.js(`$("roleChoices").querySelectorAll("button")[1].click();$("setupLang").value=${JSON.stringify(transcriptLanguage)};true`);
    await switchLanguage('#firstRun .setup-interface-language', otherLanguage);
    await switchLanguage('#firstRun .setup-interface-language', language);
    assert.equal(await page.js('$("setupLang").value'), transcriptLanguage);
    assert.equal(await page.js('$("roleChoices").querySelectorAll("button")[1].getAttribute("aria-pressed")'), 'true');
    await page.js('$("finishSetup").click();true').catch(()=>{});
    await getPage('dashboard.html');
    await wait('document.documentElement.lang === '+JSON.stringify(language), 'localized dashboard');
    await shot('dashboard');
    if (auditTest) {
      for (const [route,heading] of [
        ['language','Language'], ['shortcuts','Shortcuts'], ['audio-devices','Audio & devices'],
        ['phone-tools','Tools'], ['rename','Rename Application'], ['materials','My materials'],
        ['preparations','Interview preparation'], ['sessions','Sessions'], ['pricing','Billing'],
      ]) {
        await page.js('location.hash='+JSON.stringify(route));
        await wait('document.querySelector("#detail").className === '+JSON.stringify(route)+' && document.querySelector("#detail").innerText.includes('+JSON.stringify(heading)+')','English '+route);
        if (route==='language') await wait('!!document.querySelector("#interfaceLanguageSelect")','language selector');
        await pause(400);
        const unexpected = await page.js('document.querySelector("#detail").innerText.split("\\n").filter(line=>/[\\u3400-\\u9fff]/.test(line) && line.trim()!=="简体中文")');
        if (unexpected.length) console.log('Review localized controls:',route,JSON.stringify(unexpected));
        await shot('settings-'+route);
      }
      await page.js('location.hash="language"');
      await wait('!!document.querySelector("#interfaceLanguageSelect")','language preferences');
      async function saveLanguage(value){
        await page.js(`(()=>{const select=document.querySelector("#interfaceLanguageSelect");select.value=${JSON.stringify(value)};select.form.requestSubmit();})()`);
        await wait('document.documentElement.lang === '+JSON.stringify(value),'saved interface language');
        await wait('document.querySelector("#interfaceLanguageSelect")?.value === '+JSON.stringify(value),'updated language settings');
      }
      await saveLanguage('zh-CN');
      await saveLanguage('en');
      await page.js('window.dashboardAccount.logout()').catch(()=>{});
      const guestWindow = await getPage('index.html',registeredWindow);
      await wait('signedInAccount === null && document.documentElement.lang === "en"','English after logout');
      await page.js('$("welcomeEmail").click()');
      await wait('$("accountDialog").open && !$("closeAccount").disabled','English login form');
      assert.equal(await page.js('document.querySelector("#accountForm [value=login]").textContent'),'Sign in');
      await shot('login-after-logout');
      await page.js(`$("accountEmail").value=${JSON.stringify(email)};$("accountPassword").value=${JSON.stringify(password)};$("accountForm").querySelector('[value=login]').click();true`).catch(()=>{});
      await getPage('index.html',guestWindow);
      await getPage('dashboard.html');
      await wait('document.documentElement.lang === "en"','English after password login');
      page.socket.close();
      proc.kill();
      await closed;
      await fs.rm(path.join(profile,'DevToolsActivePort'),{force:true});
      launch();
      await getPage('dashboard.html');
      await wait('document.documentElement.lang === "en"','English after app restart');
      await shot('dashboard-after-restart');
      console.log(name + ': English settings, logout, password login and restart verified');
    }
    if (publicTest) {
      assert.equal(await page.js('window.dashboardAccount.openWorkspace("written")'),true,'Public written workspace opens');
      await getPage('index.html');
      await wait('workspaceMode === "written" && $("codingDialog").open', 'written practice workspace');
      assert.equal(await page.js('state.settings.managedAI'),true);
      await shot('written-practice');
      const mode = voiceTest ? 'interview-audio' : 'interview-silent';
      assert.equal(await page.js(`openPracticeWorkspace(${JSON.stringify(mode)})`),true,'Public interview opens');
      await wait('inSession && workspaceMode === "interview"', 'active interview trial');
      const prompt = language === 'en'
        ? 'In English, briefly explain the difference between a stack and a queue.'
        : '请用中文简要说明栈和队列的区别。';
      if (voiceTest) {
        assert.equal(await page.js('state.settings.sttLanguage'),transcriptLanguage);
        await wait('state.listening && audioChannelStatus.sys === "open"', 'live system audio channel');
        await wait('audioChannelStatus.mic === "open"', 'live microphone channel');
        await playSpokenQuestion(language,prompt);
        const recognized = language === 'en' ? '/stack/i.test(text) && /queue/i.test(text)' : '/队列/.test(text)';
        await until(() => page.js(`(()=>{const text=state.history.filter(turn=>turn.role==="interviewer").map(turn=>turn.text).join(" ");return text.length > 10 && (${recognized});})()`), 'final spoken interviewer transcript', 45000);
        await shot('live-transcript');
        if (!await page.js('state.generating || !$("answerFormatted").hidden')) await page.js('$("generateBtn").click();true');
        console.log(name + ': real microphone and system channels connected; spoken question recognized');
      } else {
        await wait('!state.listening', 'silent mode');
        await page.js(`$("questionBox").value=${JSON.stringify(prompt)};$("generateBtn").click();true`);
      }
      await until(() => page.js('!state.generating && !$("answerFormatted").hidden && $("answer").textContent.length > 20'), 'live managed AI answer', 90000);
      assert.equal(await page.js(language === 'en'
        ? '/stack|queue/i.test($("answer").textContent)'
        : '/栈|队列/.test($("answer").textContent)'),true,'Localized managed answer');
      await shot('live-answer');
      await page.js('endSession()');
      console.log(name + ': public written workspace, trial interview and managed answer passed');
    }
    console.log(name + ': registration, role selection and Dashboard passed');
  } finally {
    page?.socket.close();
    if (proc.exitCode === null) proc.kill();
    await closed;
    if (publicTest && registrationAttempted) await cleanPublicAccount(email,password,registered);
  }
}
async function main() {
  await fs.mkdir(root,{recursive:true});
  if (publicTest) {
    if (auditTest) { await flow(exe,publicOrigin,'en-audit','zh-CN','en'); return; }
    await flow(exe,publicOrigin,'zh-native','zh-CN','zh-CN');
    await flow(exe,publicOrigin,'en-switch','zh-CN','en');
    if (englishExe && !voiceTest) await flow(englishExe,publicOrigin,'en-os-simulated','en','en');
    return;
  }
  const service = spawn(python, ['-B','-c','import server; server.initialize_database(); http=server.ThreadingHTTPServer(("127.0.0.1",0),server.Handler); print(http.server_port,flush=True); http.serve_forever()'], {cwd:path.resolve(__dirname,'../backend'),env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>! /^(ACCOUNT_|MANAGED_)/i.test(key))),ACCOUNT_DB:path.join(root,'test-accounts.sqlite3')},stdio:['ignore','pipe','ignore'],windowsHide:true});
  try {
    const [data] = await once(service.stdout,'data');
    const origin = 'http://127.0.0.1:'+Number(String(data).trim());
    await flow(exe,origin,'zh-native','zh-CN','zh-CN');
    await flow(exe,origin,'en-switch','zh-CN','en');
    if (englishExe) await flow(englishExe,origin,'en-os-simulated','en','en');
  } finally { if (service.exitCode === null) service.kill(); }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

