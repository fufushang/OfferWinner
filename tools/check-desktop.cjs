'use strict';
// Run with Electron against a fresh profile and local Python 3 account service.
// Set CHECK_ACCOUNT_PYTHON to override the Python interpreter.
const { app } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'practice-smoke-'));
app.setPath('appData', profile);
app.setPath('userData', profile);
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
  geminiApiKey: 'smoke-fixture-only', shortcuts: { transcripts: 'Alt+9' },
}));
fs.mkdirSync(path.join(profile, 'releases'));
fs.writeFileSync(path.join(profile, 'releases', 'windows-release.json'),
  JSON.stringify({ version: require('../package.json').version, sha256: '0'.repeat(64) }));
process.env.INTERVIEW_MANAGED_AI = '0';
// CHECK_RESUME_LANGUAGE=fixture uses local SSE data. Use live with a temporary DEEPSEEK_API_KEY.
const checkResume = process.env.CHECK_RESUME_LANGUAGE;
if (checkResume) {
  // Keep the real credential in the main process, outside the temporary account.
  const key = process.env.DEEPSEEK_API_KEY;
  if (!['fixture','live'].includes(checkResume)) throw Error('Choose fixture or live.');
  if (checkResume === 'live' && !key) throw Error('Set DEEPSEEK_API_KEY for the live resume check.');
  delete process.env.DEEPSEEK_API_KEY;
  const provider = require('../src/main/openaiCompat');
  const stream = provider.generateAnswerStream;
  provider.generateAnswerStream = options => {
    assert.ok(options.baseURL === 'https://api.deepseek.com/chat/completions');
    assert.ok(options.userText.includes('Atlas') && !options.userText.includes('excluded'));
    assert.ok(options.systemInstruction.includes('into English only'));
    if (checkResume === 'fixture') {
      const managedRequest = async body => {
        assert.ok(body.stream && body.messages[1].content === options.userText);
        const chunks = ['I helped develop a search service.', '\n- Atlas, 2025 to present', '\n- I maintain indexes using Python.'];
        return new Response(chunks.map(content =>
          'data: ' + JSON.stringify({choices:[{delta:{content}}]}) + '\n\n').join('') + 'data: [DONE]\n\n');
      };
      return stream({...options,managedRequest});
    }
    return stream({...options,apiKey:key}).catch(error => {
      console.error('Live provider failure', error.status || error.cause?.code || error.name);
      throw error;
    });
  };
}

const service = spawn(process.env.CHECK_ACCOUNT_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), [
  '-B', '-c', [
    'import server',
    'server.initialize_database()',
    'http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)',
    'print(http.server_port, flush=True)',
    'http.serve_forever()',
  ].join('\n'),
], {
  cwd: path.join(__dirname, '../backend'),
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(ACCOUNT_|MANAGED_)/i.test(key))),
    ACCOUNT_DB: path.join(profile, 'accounts.sqlite3') },
  stdio: ['ignore', 'pipe', 'inherit'],
  windowsHide: true,
});
const timeout = setTimeout(() => finish(2, new Error('Desktop smoke test timed out.')), 90000);
let finished = false;

function finish(code, error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  if (error) console.error(error.stack || error.message);
  service.kill();
  app.exit(code);
}

function signInFixture() {
  return (async () => {
    const email = 'smoke-' + crypto.randomUUID() + '@example.invalid';
    const password = crypto.randomUUID();
    async function until(check, label) {
      for (let i = 0; i < 200; i++) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw Error(label);
    }
    async function openAccount() {
      if (!$('accountDialog').open) $('welcomeEmail').click();
      await until(() => $('accountDialog').open && !$('closeAccount').disabled, 'Account form did not open');
    }
    async function submit(action, secret) {
      $('accountEmail').value = email;
      $('accountPassword').value = secret;
      $('accountForm').querySelector('[value="' + action + '"]').click();
      await until(() => !$('closeAccount').disabled, 'Account request did not finish');
    }
    await openAccount();
    if (!$('googleAccount').hidden || window.api.googleAccount) throw Error('Google sign-in should be disabled');
    await submit('register', password);
    if ($('roleStep').hidden || $('accountDialog').open) throw Error('Registration did not open the role picker');
    await openAccountDialog();
    await until(() => !$('logoutBtn').disabled, 'Account details did not load');
    $('logoutBtn').click();
    await until(() => !$('closeAccount').disabled && !$('welcomeStep').hidden, 'Sign out did not return to welcome');
    await openAccount();
    await submit('login', 'wrong-password');
    if (!$('accountStatus').textContent.includes('Incorrect')) throw Error('Invalid password was not rejected');
    await submit('login', password);
    if ($('roleStep').hidden || $('accountStatus').textContent !== 'Signed in as ' + email) {
      throw Error('Password sign-in did not open the role picker');
    }
    await $('finishSetup').onclick();
  })();
}

app.once('browser-window-created', (_event, win) => {
  win.webContents.on('console-message', (_event, level, message) => {
    if (level === 3 && !checkResume) console.error(message);
  });
  win.webContents.once('did-finish-load', async () => {
    try {
      if (checkResume || process.env.CHECK_INTERVIEW_START) {
        const workspace = new Promise(resolve => app.once('browser-window-created', (_, next) =>
          next.webContents.once('did-finish-load', () => resolve(next))));
        win.webContents.executeJavaScript(`window.api.account('register', {
          email:crypto.randomUUID()+'@example.invalid',password:crypto.randomUUID()
        })`).catch(() => {});
        win = await workspace;
        await win.webContents.executeJavaScript("window.api.openDashboard('home')");
        const landing = require('electron').BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('dashboard.html'));
        if (process.env.CHECK_INTERVIEW_START) {
          const send = global.fetch;
          const runs = [];
          let stopped = false;
          global.fetch = async (url, options) => {
            const response = await send(url, options);
            if (url === process.env.INTERVIEW_ACCOUNT_ORIGIN + '/interview-stop' && response.ok) stopped = true;
            if (url === process.env.INTERVIEW_ACCOUNT_ORIGIN + '/interview-start' && response.ok) {
              runs.push(options.headers['X-Interview-Run']);
              if (runs.length === 1) {
                await response.body.cancel();
                throw new TypeError('fetch failed', {cause:{code:'UND_ERR_SOCKET'}});
              }
            }
            return response;
          };
          await landing.webContents.executeJavaScript(`(async () => {
            document.querySelector('#interviewAudioMode').value = 'interview-silent';
            await document.querySelector('[data-workspace=interview]').onclick();
          })()`);
          assert.equal(runs.length, 2);
          assert.ok(runs[0] && runs[0] === runs[1]);
          assert.ok(win.isVisible() && !landing.isVisible());
          assert.equal(await win.webContents.executeJavaScript('inSession'), true);
          await win.webContents.executeJavaScript('endSession()');
          await win.webContents.executeJavaScript('window.api.interviewStatus().then(() => true)');
          assert.ok(stopped);
          console.log('PASS dashboard start after lost response, same run, silent mode');
          return finish(0);
        }
        await win.webContents.executeJavaScript("window.api.saveSettings({provider:'deepseek',deepseekApiKey:'fixture'}).then(() => true)");
        await landing.webContents.executeJavaScript(`window.dashboardAccount.materials('add','Fixture',
          '个人简介\\n我参与开发搜索服务。\\n项目经历\\nAtlas 2025 至今\\n使用 Python 维护索引。\\n教育背景\\nexcluded')`);
        for (const language of ['zh', 'en', 'auto', 'zh']) {
          const passed = await win.webContents.executeJavaScript(`(async () => {
            const value = '${language}';
            $('gearOutput').value = value;
            await $('gearOutput').onchange();
            if ((await window.api.getSettings()).answerLanguage !== value) return false;
            const question = 'Could you briefly introduce yourself?';
            const spoken = value === 'en';
            if (spoken) handleTranscript('interviewer', {text:question, isFinal:true, language:'en-US'});
            $('questionBox').value = spoken ? '' : question;
            let failure = false;
            const off = window.api.onAnswerError(() => { failure = true; });
            triggerGenerate(spoken ? 'auto' : undefined);
            while (state.generating) await new Promise(resolve => setTimeout(resolve, 30));
            off();
            const answer = $('answerFormatted').textContent;
            return !failure && !$('answerFormatted').hidden && answer.includes('Atlas') &&
              answer.includes('Python') && answer.includes('2025') &&
              (value === 'zh' ? answer.includes('维护') : !/[一-鿿]/.test(answer) && /search/i.test(answer));
          })()`);
          assert.ok(passed, 'Rendered resume answer failed for ' + language);
          console.log('PASS ' + checkResume + ' resume answer ' + language);
        }
        return finish(0);
      }
      const cardWidth = await win.webContents.executeJavaScript("document.querySelector('.setup-card').getBoundingClientRect().width");
      assert.equal(cardWidth, 477);
      const visibleClose = await win.webContents.executeJavaScript(`(() => {
        const button = $('exitWelcome');
        const card = document.querySelector('.setup-card').getBoundingClientRect();
        const bounds = button.getBoundingClientRect();
        return button.textContent.trim() === 'Close' &&
          bounds.width >= 36 && bounds.height >= 36 &&
          bounds.top >= card.top && bounds.right <= card.right &&
          bounds.top < card.top + 24 && bounds.right > card.right - 24 &&
          document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === button;
      })()`);
      assert.ok(visibleClose, 'Welcome close button must be visible and clickable inside the card');
      if (process.env.CHECK_WELCOME_PREVIEW) {
        const card = await win.webContents.executeJavaScript("(()=>{const r=document.querySelector('.setup-card').getBoundingClientRect();return {x:Math.floor(r.x)-20,y:Math.floor(r.y)-20,width:517,height:434}})()");
        fs.writeFileSync(process.env.CHECK_WELCOME_PREVIEW, (await win.webContents.capturePage(card)).toPNG());
      }
      await win.webContents.executeJavaScript('(' + signInFixture.toString() + ')()');
      const landing = require('electron').BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('dashboard.html'));
      assert.ok(landing?.isVisible(), 'Finishing setup should open the Dashboard');
      assert.equal(win.isVisible(), false, 'The workspace should stay hidden on the Dashboard');
      assert.equal(await landing.webContents.executeJavaScript('location.hash'), '#home');
      assert.deepEqual(await landing.webContents.executeJavaScript(
        "[document.documentElement.lang, document.querySelector('[data-workspace=interview]').textContent, document.querySelector('[data-workspace=written]').textContent]"
      ), ['en', 'Start interview', 'Start test']);
      assert.equal(await landing.webContents.executeJavaScript("document.querySelector('#interviewAudioMode').value"),
        'interview-audio', 'Dashboard should default to using audio');
      const resourceWindowCount = require('electron').BrowserWindow.getAllWindows().length;
      await landing.webContents.executeJavaScript(`(async () => {
        async function navigate(hash, ready) {
          document.querySelector('nav a[href="' + hash + '"]').click();
          for (let i = 0; i < 100 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 20));
          if (location.hash !== hash || !ready() || document.querySelector('nav a[aria-current]')?.hash !== hash ||
              document.querySelector('dialog[open]')) throw Error('Resource did not open inline: ' + hash);
        }
        const record = () => document.querySelector('#dashboardRecordPractice');
        const choice = () => document.querySelector('.journal-index [aria-current=true]');
        await navigate('#sessions', () => record() && !record().disabled);
        if (choice()) throw Error('The fresh journal unexpectedly contains saved records');
        await record().onclick();
        if (!choice()?.dataset.sessionId || record().textContent !== 'Finish saved session') throw Error('Inline recording did not start');
        await record().onclick();
        if (record().textContent !== 'Start saving locally') throw Error('Inline recording did not finish');
        const list = () => document.querySelector('#dashboardDocumentList');
        await navigate('#materials', () => list()?.textContent.includes('No documents yet.'));
        const paste = document.querySelector('#detail details');
        paste.open = true;
        paste.querySelector('input').value = 'Acceptance notes';
        paste.querySelector('textarea').value = 'Synthetic material for the library acceptance check.';
        await document.querySelector('#dashboardSaveMaterial').onclick();
        if (paste.open || !list().textContent.includes('Acceptance notes')) throw Error('Inline paste did not update the library');
        await list().querySelector('button').onclick();
        if (list().textContent.includes('Acceptance notes')) throw Error('Inline removal did not update the library');
        await navigate('#home', () => !document.querySelector('#home').hidden);
      })()`);
      assert.equal(require('electron').BrowserWindow.getAllWindows().length, resourceWindowCount);
      assert.equal(win.isVisible(), false, 'Dashboard resources should leave the floating window hidden');
      if (process.platform === 'win32' && process.env.CHECK_NATIVE_CAPTURE) {
        const { checkAffinity } = require('./check-window-protection.cjs');
        assert.equal(checkAffinity(landing), 0x11, 'Dashboard records and documents should be protected from screen capture');
      }
      async function openFromDashboard(workspace, audioMode) {
        landing.show();
        await landing.webContents.executeJavaScript(`(async () => {
          const audio = document.querySelector('#interviewAudioMode');
          if (${Boolean(audioMode)}) audio.value = ${JSON.stringify(audioMode ?? '')};
          await document.querySelector('[data-workspace="${workspace}"]').onclick();
        })()`);
        const written = workspace === 'written';
        await win.webContents.executeJavaScript(`(async () => {
          for (let i = 0; i < 100; i++) {
            if (!$('livePanel').hidden && $('codingDialog').open === ${written} &&
                inSession === ${!written} && !$('sessionAction').disabled) break;
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          if ($('livePanel').hidden || $('codingDialog').open !== ${written} ||
              inSession !== ${!written} || state.listening) throw Error('Unexpected workspace for ${workspace}');
          if ($('workspaceTitle').textContent !== (${written} ? 'Written workspace' : 'Interview workspace')) {
            throw Error('The workspace title does not match the Dashboard selection');
          }
          if (${written} && ($('worksheetInputOptions') || !$('codingPrompt').getClientRects().length)) {
            throw Error('The worksheet did not lead with the problem editor');
          }
          if ($('toolbarWorkspaceMode').textContent !== (${written} ? 'Written practice' : 'Interview') ||
              !$('openWorksheet').hidden !== ${written} ||
              Boolean($('listenSwitch').getClientRects().length) === ${written}) {
            throw Error('Toolbar actions did not match the selected workspace');
          }
          if (${written} && ($('codingDialog').matches(':modal') || $('livePanel').getClientRects().length ||
              !$('generateBtn').getClientRects().length || document.activeElement !== $('codingPrompt'))) {
            throw Error('Written practice should open the inline worksheet with the toolbar available');
          }
        })()`);
        assert.equal(win.isVisible(), true);
        assert.equal(landing.isVisible(), false, 'Opening practice should hide the Dashboard');
      }
      await win.webContents.executeJavaScript('window.originalPracticeAccess = canStartPractice; canStartPractice = async () => false; void 0');
      await landing.webContents.executeJavaScript("document.querySelector('[data-workspace=written]').onclick()");
      assert.equal(landing.isVisible(), true, 'A denied practice start should keep the Dashboard visible');
      assert.equal(await landing.webContents.executeJavaScript("document.querySelector('#workspaceStatus').hidden"), false);
      await win.webContents.executeJavaScript('canStartPractice = window.originalPracticeAccess; delete window.originalPracticeAccess');
      await openFromDashboard('written');
      assert.deepEqual(await win.webContents.executeJavaScript(`(() => {
        const english = $('analyzeBtn').textContent;
        applyInterfaceLanguage('zh-CN');
        renderWorkspaceLanguage();
        const chinese = $('analyzeBtn').textContent;
        const services = [...$('codingEngine').options].map(option => option.textContent);
        const screenshot = $('screenImage').closest('label').querySelector('strong').textContent;
        $('codingEngine').value = 'ollama';
        updateEngine();
        const local = $('analyzeBtn').textContent;
        $('codingEngine').value = 'deepseek';
        applyInterfaceLanguage('en');
        renderWorkspaceLanguage();
        return [english, chinese, services, screenshot, local];
      })()`), ['Solve problem', '答题', ['已配置模型', '本地视觉模型'], '原图 + 识别文字', '答题']);
      assert.deepEqual(await win.webContents.executeJavaScript(
        "[$('sessionAction').firstChild.textContent.trim(), $('listenStatus').textContent, $('interviewMicIcon').hasAttribute('hidden')]"
      ), ['Start Interview', 'Audio on at start', false]);
      await win.webContents.executeJavaScript(`(() => {
        $('listenSwitch').click();
        if ($('listenStatus').textContent !== 'Audio off' || state.listening || inSession) {
          throw Error('The idle microphone control should only change the next session choice');
        }
        $('listenSwitch').click();
        if ($('listenStatus').textContent !== 'Audio on at start' || state.listening) {
          throw Error('The idle microphone control did not restore audio');
        }
      })()`);
      await openFromDashboard('interview');
      assert.equal(await win.webContents.executeJavaScript("$('sessionAudioMode').value"), 'audio');
      await win.webContents.executeJavaScript("(async()=>{await $('finishInterview').onclick();await $('confirmEnd').onclick()})()");
      await openFromDashboard('interview', 'interview-silent');
      assert.deepEqual(await win.webContents.executeJavaScript(
        "[$('listenStatus').textContent, $('listenPlaybackIcon').textContent, $('listenSwitch').title, $('listenSwitch').hidden, $('listenStatus').hidden]"
      ), ['Audio off', '▶', 'Enable audio', false, false]);
      await win.webContents.executeJavaScript(`(async () => {
        await showPanel('menu');
        if ($('gearWorkspaceModes').hidden || $('gearInterview').getAttribute('aria-pressed') !== 'true') {
          throw Error('Settings did not show the current interview mode');
        }
        await $('gearWritten').onclick();
        if (!inSession || state.listening || !$('codingDialog').open || $('gearWritten').getAttribute('aria-pressed') !== 'true') {
          throw Error('The worksheet should keep the silent interview active');
        }
        $('codingPrompt').value = 'Keep this draft';
        $('barSettings').click();
        if ($('toolMenu').hidden || !$('codingDialog').getClientRects().length) {
          throw Error('Settings should open next to the worksheet');
        }
        await $('barSettings').onclick();
        if (!$('codingDialog').getClientRects().length || $('codingPrompt').value !== 'Keep this draft') {
          throw Error('Returning from Settings should restore the worksheet draft');
        }
        $('codingPrompt').value = '';
        $('barSettings').click();
        await $('gearInterview').onclick();
        if (!inSession || state.listening || $('codingDialog').open || $('gearInterview').getAttribute('aria-pressed') !== 'true') {
          throw Error('Settings did not switch back to the silent interview');
        }
      })()`);
      assert.equal(landing.isVisible(), false, 'Switching from Settings should not reopen the Dashboard');
      await win.webContents.executeJavaScript(`(async () => {
        const originalStart = startListening, originalStop = stopListening;
        let checkInputs = ${Boolean(process.env.CHECK_DEVICE_DIAGNOSTICS)};
        startListening = async () => {
          if (checkInputs) {
            checkInputs = false;
            for (const [open, id] of [[getMicStream, 'micSelect'], [getSystemStream, 'sysSelect']]) {
              const stream = await open($(id).value);
              const hasAudio = stream.getAudioTracks().length > 0;
              stream.getTracks().forEach(track => track.stop());
              if (!hasAudio) throw Error('Toolbar audio control did not open an audio input');
            }
          }
          state.listening = true;
        };
        stopListening = async () => { state.listening = false; };
        try {
          const button = $('listenSwitch');
          if (!$('actionDock').contains(button) || !button.getClientRects().length) throw Error('Footer audio control is missing');
          $('questionBox').value = 'Keep this interview question';
          await button.onclick();
          if (!state.listening || !inSession || button.title !== 'Pause audio' ||
              $('questionBox').value !== 'Keep this interview question') throw Error('Enabling audio interrupted the interview');
          await button.onclick();
          if (state.listening || button.title !== 'Resume audio' || !$('transcriptPage').hidden) {
            throw Error('Pausing did not preserve the conversation pane');
          }
          await button.onclick();
          if (!state.listening || button.title !== 'Pause audio') throw Error('Toolbar resume did not start listening');
        } finally {
          startListening = originalStart;
          stopListening = originalStop;
        }
      })()`, true);
      await win.webContents.executeJavaScript("(async()=>{await $('finishInterview').onclick();await $('confirmEnd').onclick()})()");
      await openFromDashboard('interview', 'interview-audio');
      assert.deepEqual(await win.webContents.executeJavaScript(
        "[$('listenStatus').textContent, $('listenSwitch').hidden, $('sessionAudioMode').value]"
      ), ['Audio issue', false, 'audio']);
      await win.webContents.executeJavaScript(`(async () => {
        const status = $('listenStatus');
        if (status.closest('button, a, [role="button"]') || status.tabIndex !== -1) {
          throw Error('The audio status is still interactive');
        }
        status.click();
        if (!$('audioPanel').hidden) throw Error('Clicking the status opened audio checks');
        const listenControl = $('listenSwitch');
        if (!$('actionDock').contains(listenControl) || $('livePanel').contains($('audioPanel')) || !listenControl.getClientRects().length) {
          throw Error('The footer audio control is missing or device settings are in the notebook');
        }
        if (!$('transcriptPage').hidden || $('chatPage').hidden || $('viewTranscript') ||
            !$('toolMenu').contains($('conversationSettings'))) {
          throw Error('Audio sessions must offer transcript navigation');
        }
        $('conversationSettings').click();
        for (let index = 0; index < 25; index++) {
          appendFinalLine(index % 2 ? 'interviewer' : 'interviewee', 'Conversation turn ' + index);
        }
        const transcript = $('transcript');
        if (!transcript.scrollTop) throw Error('New speech did not follow the latest transcript');
        transcript.scrollTop = 0;
        appendFinalLine('interviewer', 'What would you improve?');
        if (transcript.scrollTop > 2 || $('transcriptLatest').hidden) throw Error('New speech interrupted transcript review');
        $('transcriptLatest').click();
        if (!isTranscriptAtEnd(transcript) || !$('transcriptLatest').hidden) throw Error('Latest did not return to current speech');
        if ($('expandTranscript')) throw Error('Conversation still has a duplicate full-transcript button');
        if ($('transcriptPage').hidden || $('chatPage').hidden) throw Error('Full transcript did not open');
        $('backToResponse').click(); await closeGear();
        if (!$('transcriptPage').hidden || $('chatPage').hidden || !transcript.textContent.includes('Conversation turn 0')) {
          throw Error('Returning to the answer view lost conversation history');
        }
      })()`);
      if (process.env.CHECK_LIVE_WORKSPACE_PREVIEW) {
        const bounds = await win.webContents.executeJavaScript(`(() => {
          $('transcript').replaceChildren();
          handleTranscript('interviewer', {isFinal:true,text:'How did you keep the service reliable during high traffic?'});
          handleTranscript('interviewee', {isFinal:true,text:'We measured queue depth and introduced backpressure before scaling.'});
          handleTranscript('interviewer', {isFinal:true,text:'How did you validate that the change worked?'});
          beginChatTurn('How did you validate that the change worked?');
          const answer = 'I compared the same traffic profile before and after the change. **Queue depth, p95 latency, and error rate** showed whether the system stayed stable.\\n\\nI also ran a failure test to verify recovery when a downstream dependency slowed down.';
          $('answer').textContent = answer;
          formatAnswer(answer, $('answerFormatted'));
          $('answerFormatted').hidden = false;
          handleTranscript('interviewer', {isFinal:true,text:'What would you test next?'});
          const rect = $('livePanel').getBoundingClientRect();
          const x = Math.floor(rect.left), y = Math.floor(rect.top);
          return {x, y, width:Math.ceil(rect.right)-x, height:Math.ceil(rect.bottom)-y};
        })()`);
        fs.writeFileSync(process.env.CHECK_LIVE_WORKSPACE_PREVIEW, (await win.webContents.capturePage(bounds)).toPNG());
      }
      await win.webContents.executeJavaScript(`(() => {
        window.dashboardAudioFixture = {startListening, stopListening, startMic: captureChannels.mic.start, startSys: captureChannels.sys.start};
        window.fixtureInputRetries = [];
        captureChannels.mic.start = async () => { fixtureInputRetries.push('mic'); audioChannelStatus.mic = 'open'; };
        captureChannels.sys.start = async () => { fixtureInputRetries.push('sys'); };
        startListening = async () => {
          if (${Boolean(process.env.CHECK_DEVICE_DIAGNOSTICS)}) {
            const loopback = await getSystemStream($('sysSelect').value);
            const tracks = loopback.getAudioTracks();
            loopback.getTracks().forEach(track => track.stop());
            if (!tracks.length) throw Error('Dashboard resume could not open system audio');
          }
          state.listening = true;
          audioChannelStatus.mic = 'unavailable';
          audioChannelStatus.sys = 'open';
        };
        stopListening = async () => { state.listening = false; };
      })()`);
      try {
        landing.focus();
        await landing.webContents.executeJavaScript(`(async () => {
          location.hash = '#audio-devices';
          const toggle = () => document.querySelector('#dashboardListenControl');
          for (let i = 0; i < 100 && (!toggle() || toggle().disabled); i++) await new Promise(resolve => setTimeout(resolve, 20));
          if (toggle().hidden || toggle().textContent !== 'Resume audio') throw Error('Missing resume in Dashboard');
          const input = document.querySelector('#dashboardAudio-system');
          if (!input.options.length) throw Error('Dashboard did not load the system inputs');
          await input.onchange();
          await toggle().onclick();
          if (toggle().textContent !== 'Pause audio') throw Error('Dashboard did not resume audio');
          const reconnect = document.querySelector('[aria-label="Reconnect microphone"]');
          if (!reconnect || reconnect.hidden) throw Error('Dashboard did not provide input recovery');
          await reconnect.onclick();
          await toggle().onclick();
          if (toggle().textContent !== 'Resume audio') throw Error('Dashboard did not pause audio');
          const invalid = await window.dashboardAccount.audio('system', 'missing-device').then(() => false, () => true);
          if (!invalid) throw Error('An unknown audio device was accepted');
        })()`);
        assert.deepEqual(await win.webContents.executeJavaScript("fixtureInputRetries"), ['mic']);
        assert.ok(await win.webContents.executeJavaScript("inSession && !$('livePanel').hidden && $('audioPanel').hidden"));
      } finally {
        await win.webContents.executeJavaScript(`(async () => {
          ({startListening, stopListening} = window.dashboardAudioFixture);
          captureChannels.mic.start = window.dashboardAudioFixture.startMic;
          captureChannels.sys.start = window.dashboardAudioFixture.startSys;
          delete window.dashboardAudioFixture;
          delete window.fixtureInputRetries;
          await endSession();
        })()`);
      }
      landing.close();
      await win.webContents.executeJavaScript("showPanel('')");
      assert.equal(win.getBounds().height, 52);
      await win.webContents.executeJavaScript(`(async () => {
        await showPanel('menu');
        if ($('toolMenu').querySelector('#openPrompts, #tencentChecks, #openKeyPreferences, #settingsBtn, #openAnswerSettings, #gearManageAccount, #gearLogin') ||
            $('promptsManager') || $('upgradeInfo') || $('localTools') || $('settingsModal')) {
          throw Error('Removed settings controls are still present');
        }
        if ($('barSettings').onmouseenter || !$('toolMenu').querySelector('.settings-shortcut-reference summary') ||
            $('toolMenu').querySelectorAll('.quick-setting-fields select').length !== 4) {
          throw Error('Settings should show four quick controls and expandable shortcuts');
        }
        $('toolMenu').querySelector('.settings-shortcut-reference').open = true;
        for (const id of ['openDashboard','openShortcuts','openModelCredentials','exitBar']) {
          if (!$(id).getClientRects().length) throw Error('Missing direct settings action: ' + id);
        }
        await refreshGear();
        const originalLanguage = $('gearCode').value;
        $('gearCode').value = 'Python';
        await $('gearCode').onchange();
        if ($('gearCode').value !== 'Python' || (await window.api.getSettings()).codeLanguage !== 'Python') {
          throw Error('Quick code language is not shared with the worksheet');
        }
        $('gearCode').value = originalLanguage;
        await $('gearCode').onchange();
        const primary = [...$('gearDisplay').options].find(option => option.value !== 'primary');
        if (!primary) throw Error('Quick settings did not list the displays');
        $('gearDisplay').value = primary.value;
        await $('gearDisplay').onchange();
        if ($('gearDisplay').value !== primary.value || (await window.api.getSettings()).captureDisplay !== primary.value) {
          throw Error('Quick screenshot display is not shared with the worksheet');
        }
        $('gearDisplay').value = 'primary';
        await $('gearDisplay').onchange();
        $('openModelCredentials').click();
        if (!$('modelCredentials').open || !$('modelCredentials').contains($('setDeepgram'))) {
          throw Error('Unmanaged accounts could not open credential settings');
        }
        $('closeModelCredentials').click();
        if ($('openChecks') || $('helpDialog')) throw Error('Standalone audio checks are still present');
        await showPanel('chat');
        if (!$('audioPanel').hidden || $('livePanel').contains($('audioPanel'))) throw Error('Audio checks still appear in the notebook');
        await showPanel('menu');
        const info = await window.api.preferences();
        if ('transcripts' in info.schema.shortcuts || 'transcripts' in info.values.shortcuts) {
          throw Error('Retired transcript shortcut is exposed in Preferences');
        }
        const currentBindings = {...info.schema.shortcuts, ...info.values.shortcuts};
        renderShortcuts({...currentBindings, session:'Alt+9', capture:'Alt+8', reset:'Alt+7',  solve:'Alt+5'});
        renderShortcutConflicts(['capture', 'solve', 'session', 'visibility']);
        for (const [id, key] of [['barCapture','Alt+8'], ['barSolve','Alt+5'], ['generateBtn','Alt+5']]) {
          const warning = $(id).parentElement.querySelector('.shortcut-conflict');
          if (!warning || warning.hidden || !warning.getAttribute('aria-label').includes(key)) {
            throw Error('Missing inline shortcut warning for ' + id);
          }
        }
        if ($('barSettings').getBoundingClientRect().right > innerWidth) {
          throw Error('Shortcut warnings clipped the settings button');
        }
        renderShortcutConflicts([]);
        if (!$('barCapture').parentElement.querySelector('.shortcut-conflict').hidden) {
          throw Error('Resolved shortcut conflict stayed visible');
        }
        renderShortcutConflicts(info.conflicts);
        for (const [id, key] of [['sessionAction','9'], ['barCapture','8'], ['resetSessionContext','7']]) {
          const chips = [...$(id).querySelectorAll('kbd')].map(chip => chip.textContent);
          if (chips.join('+') !== 'Alt+' + key) throw Error('Wrong inline shortcut for ' + id);
        }
        for (const id of ['barSolve','generateBtn']) {
          if ([...$(id).querySelectorAll('kbd')].map(chip => chip.textContent).join('+') !== 'Alt+5') {
            throw Error('The answer shortcut did not follow the remapped binding');
          }
        }
        if ($('generateBtn').getAttribute('aria-keyshortcuts') !== 'Alt+5') throw Error('Accessible answer shortcut did not update');
        const captureRow = [...$('gearKeys').querySelectorAll(':scope > div')]
          .find(row => row.firstChild.textContent === 'Screenshot');
        if ([...captureRow.querySelectorAll('kbd')].map(chip => chip.textContent).join('+') !== 'Alt+8') {
          throw Error('Settings shortcuts did not reflect the remapped capture binding');
        }
        const quickCapture = $('gearKeys').querySelector('[data-shortcut-control="capture"]');
        if ([...quickCapture.querySelectorAll('kbd')].map(chip => chip.textContent).join('+') !== 'Alt+8' ||
            $('gearKeys').querySelectorAll('dt').length !== Object.keys(info.schema.shortcuts).filter(key=>key!=='session').length) throw Error('Quick shortcut reference did not update');
        renderShortcuts(currentBindings);
        await showPanel('');
      })()`);
      for (const [button, hash] of [['openDashboard','#home'], ['openShortcuts','#shortcuts']]) {
        await win.webContents.executeJavaScript(`(async () => { await showPanel('menu'); await $('${button}').onclick(); })()`);
        const settings = require('electron').BrowserWindow.getAllWindows()
          .find(window => window.webContents.getURL().includes('dashboard.html'));
        assert.ok(settings, 'Settings should open the Dashboard directly');
        assert.equal(await settings.webContents.executeJavaScript('location.hash'), hash);
        settings.close();
      }
      console.log('PASS quick Settings, live shortcut reference, Dashboard and answer settings');
      await win.webContents.executeJavaScript(`(async () => {
        if ($('openWorkspace').hidden) throw Error('Idle toolbar must offer expansion');
        $('sessionAudioMode').value = 'silent';
        await $('sessionAction').onclick();
        const panelBounds=$('livePanel').getBoundingClientRect();
        if ($('livePanel').hidden || panelBounds.width <= 0 || panelBounds.left < 0 || panelBounds.right > innerWidth + 1) {
          throw Error('Chat panel is missing or clipped');
        }
        const headerActions = [...$('livePanel').querySelectorAll('.workspace-header button:not(.shortcut-conflict)')].filter(b=>b.getClientRects().length);
        if (headerActions.length !== 1 || $('viewTranscript') || !headerActions.includes($('resetSessionContext')) || $('workspaceTitle').textContent !== 'Interview workspace') {
          throw Error('Unexpected workspace title or header actions');
        }
        const visible = element => element.getClientRects().length > 0;
        if ($('transcriptsTab') || $('responseTab') || visible($('transcriptPage')) || visible($('backToResponse'))) {
          throw Error('Transcript controls are visible in the default notebook');
        }
        if (visible($('barSolve')) || visible($('answerOptions')) || visible($('cancelBtn')) || !visible($('generateBtn'))) {
          throw Error('The response view did not default to one answer action');
        }
        $('toggleAnswerOptions').click();
        if (!visible($('answerSource')) || !$('toggleAnswerOptions').matches('[aria-expanded=true]')) {
          throw Error('Answer options did not open');
        }
        $('answerSource').focus();
        $('answerSource').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
        if (visible($('answerOptions')) || document.activeElement !== $('toggleAnswerOptions')) {
          throw Error('Escape did not close the options and return focus');
        }
        $('toggleAnswerOptions').click();
        $('conversationSettings').click();
        if ($('transcriptPage').hidden || $('chatPage').hidden) throw Error('Transcript navigation failed');
        if (visible($('barSolve')) || !visible($('generateBtn'))) throw Error('Transcript must retain a single footer answer action');
        if ($('copyTranscript')) throw Error('Transcript copy action is still present');
        $('backToResponse').click(); await closeGear();
        if (visible($('answerOptions')) || $('chatPage').hidden) {
          throw Error('Response navigation did not restore the default controls');
        }
        $('conversationSettings').click();
        if ($('transcriptPage').hidden) throw Error('Transcript button did not switch to transcripts');
        $('backToResponse').click(); await closeGear();
        if ($('chatPage').hidden) throw Error('Transcript button did not return to the response');
        $('generateBtn').focus();
        setAnswerGenerating(true);
        if (visible($('generateBtn')) || !visible($('cancelBtn')) || document.activeElement !== $('cancelBtn')) {
          throw Error('Stop did not replace the answer button');
        }
        setAnswerGenerating(false);
        if (document.activeElement !== $('generateBtn')) throw Error('Answer button did not regain focus');
        $('toggleAnswerOptions').click();
        $('smartMode').click();
        if ($('smartMode').getAttribute('aria-pressed') !== 'true') throw Error('Smart toggle failed');
        if ($('modeMenu') || $('modeDialog')) throw Error('Retired answer style still visible');
        await $('openWorkspace').onclick();
        if (!$('livePanel').hidden || !visible($('barSolve')) || visible($('generateBtn'))) {
          throw Error('Chat collapse did not restore the toolbar answer button');
        }
        await $('openWorkspace').onclick();
        if (visible($('barSolve')) || !visible($('generateBtn'))) throw Error('Reopening chat did not restore the notebook answer button');
        if (visible($('answerOptions'))) throw Error('Answer options reopened with the notebook');
      })()`);
      if (process.env.CHECK_WORKSPACE_PREVIEW) {
        const notebook = await win.webContents.executeJavaScript(`(() => {
          const bounds = $('livePanel').getBoundingClientRect();
          const x = Math.floor(bounds.left), y = Math.floor(bounds.top);
          return { x, y, width: Math.ceil(bounds.right) - x, height: Math.ceil(bounds.bottom) - y };
        })()`);
        fs.writeFileSync(process.env.CHECK_WORKSPACE_PREVIEW, (await win.webContents.capturePage(notebook)).toPNG());
      }
      assert.ok(win.getBounds().height > 52);
      console.log('PASS first-run registration, password rejection, sign-in, role selection and workspace bounds');
      const result = await win.webContents.executeJavaScript(`(async () => {
        const click = id => document.getElementById(id).click();
        async function until(check) {
          for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(r => setTimeout(r, 25)); }
          throw new Error('UI state did not update');
        }
        await showPanel('menu');
        await openPracticeJournal();
        if (!$('practiceDialog').open) throw Error('Sessions did not open');
        click('recordPractice');
        await until(() => activePractice && !$('recordPractice').disabled);
        const recordedId = activePractice.id;
        const otherId = 'other-smoke-session';
        const future = new Date(Date.now() + 60000).toISOString();
        await practiceRequest('sessions', 'readwrite', store => store.put({
          id: otherId, schemaVersion: 1, mode: 'interview', startedAt: future, endedAt: future
        }));
        practiceEvent('transcript', 'A local synthetic answer', 'microphone', 'candidate');
        click('closePractice');
        await endSession();
        if (activePractice || $('sessionSaved').hidden || $('livePanel').hidden) throw Error('Missing review shortcut after save');
        $('sessionChoice').value = otherId;
        await $('reviewSavedSession').onclick();
        if (!$('practiceDialog').open || $('sessionChoice').value !== recordedId) throw Error('Review shortcut selected the wrong session');
        const review = $('practiceReview').textContent;
        if (!$('practiceReview').querySelector('.journal-timeline') || $('aiReview').disabled || $('exportPractice').disabled) {
          throw Error('The completed recording did not show a usable review timeline');
        }
        click('closePractice');
        await $('sessionAction').onclick();
        if (!$('sessionSaved').hidden) throw Error('A new session left the previous review shortcut visible');
        openCoding(); click('analyzeBtn');
        return [review.includes('A local synthetic answer'), $('codingDialog').open, $('codingStatus').textContent, (await window.api.getSettings()).geminiApiKey, recordedId];
      })()`);
      assert.deepEqual(result.slice(0,4), [true, true, 'Add a screenshot or enter a problem.', 'smoke-fixture-only']);
      const disk = JSON.parse(fs.readFileSync(path.join(profile, 'settings.json'), 'utf8'));
      assert.ok(disk.encryptedKeys.geminiApiKey && !disk.geminiApiKey);
      console.log('PASS local session recording, direct review of the saved session, coding dialog and native key migration');
      await win.webContents.executeJavaScript("$('codingDialog').close()");
      // Keep this regression run independent of personal desktop contents.
      const {ipcMain,nativeImage}=require('electron');
      const id = result[4];
      const mockReport = '## Technical accuracy\nUse a clearer example when describing the approach.';
      ipcMain.removeHandler('review-practice');
      ipcMain.handle('review-practice', (_event, payload) => {
        assert.ok(payload.events.some(event => event.text === 'A local synthetic answer' && event.source === 'microphone'));
        assert.equal(payload.includeMaterials, false);
        return mockReport;
      });
      await win.webContents.executeJavaScript("window.api.openDashboard('home')");
      const reviewDashboard = require('electron').BrowserWindow.getAllWindows()
        .find(window => window.webContents.getURL().includes('dashboard.html'));
      assert.ok(reviewDashboard, 'Dashboard did not open for the journal review');
      await reviewDashboard.webContents.executeJavaScript(`(async () => {
        location.hash = '#sessions';
        let choice;
        for (let i = 0; i < 100; i++) {
          choice = [...document.querySelectorAll('[data-session-id]')].find(row=>row.dataset.sessionId === ${JSON.stringify(id)});
          if (choice) break;
          await new Promise(resolve => setTimeout(resolve, 20));
        }

        await choice.onclick();
        const review = document.querySelector('#dashboardReviewPractice');
        if (review.disabled) throw Error('The recorded session is not available for review');
        await review.onclick();
        await document.querySelector('.journal-generation button').onclick();
        if (!document.querySelector('#detail .journal-report') || !document.querySelector('.resource-status').textContent.includes('Review saved')) {
          throw Error('The generated report did not appear in the Dashboard journal');
        }
      })()`);
      {
        const exportPath = path.join(profile, 'practice-' + id + '.md');
        const downloaded = new Promise((resolve, reject) => {
          reviewDashboard.webContents.session.once('will-download', (_event, item) => {
            assert.equal(item.getFilename(), 'practice-' + id + '.md');
            item.setSavePath(exportPath);
            item.once('done', (_event, state) => state === 'completed' ? resolve() : reject(Error('Session export ' + state)));
          });
        });
        await reviewDashboard.webContents.executeJavaScript("document.querySelector('#dashboardExportPractice').onclick()");
        await downloaded;
        const exported = fs.readFileSync(exportPath, 'utf8');
        assert.ok(exported.includes(mockReport) && exported.includes('A local synthetic answer'));
      }
      reviewDashboard.close();
      console.log('PASS generated review persistence and Markdown download contents');
      ipcMain.removeAllListeners('generate-answer');
      ipcMain.on('generate-answer',(event,{reqId})=>{
        event.sender.send('answer-start',{reqId,model:'test'});
        event.sender.send('answer-chunk',{reqId,delta:'Use a set and return the first repeat.'});
        event.sender.send('answer-done',{reqId});
      });
      for (const view of ['', 'chat']) {
        const reqId = await win.webContents.executeJavaScript(`(async () => {
          await showPanel(${JSON.stringify(view)});
          $('questionBox').value = 'Keyboard shortcut fixture';
          return state.reqId;
        })()`);
        win.webContents.send('gear-action', 'solve');
        assert.equal(await win.webContents.executeJavaScript(`(async () => {
          for (let i = 0; i < 100 && (state.reqId === ${reqId} || state.generating); i++) {
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          if ($('answer').textContent !== 'Use a set and return the first repeat.') throw Error('Shortcut answer missing');
          await gearAction('reset');
          return state.reqId;
        })()`), reqId + 1);
      }
      console.log('PASS one visible answer button and the solve shortcut in both notebook states');
      if (process.env.CHECK_NATIVE_CAPTURE) {
        const {BrowserWindow, screen} = require('electron');
        const background = new BrowserWindow({show:false, frame:false, focusable:false, backgroundColor:'#386ac0'});
        try {
          background.setBounds(screen.getPrimaryDisplay().bounds);
          await background.loadURL('data:text/html,' + encodeURIComponent(
            '<body style="margin:0;background:#386ac0;color:#fff;font:52px Arial;padding:8vh 8vw">Launch check 24680</body>'
          ));
          background.setAlwaysOnTop(true);
          background.showInactive();
          await new Promise(resolve => setTimeout(resolve, 150));
          const captured = await win.webContents.executeJavaScript(`(async () => {
            clearScreenProblem();
            await window.api.saveSettings({captureDisplay:'9999999999999999'});
            await queueScreenProblem();
            if (screenProblem || $('captureLabel').textContent !== 'Retry Screenshot' ||
                !$('toast').textContent.includes('Quick settings → Screen')) {
              throw Error('Disconnected-display capture did not explain how to retry');
            }
            await window.api.saveSettings({captureDisplay:'primary'});
            await queueScreenProblem();
            if (!screenProblem?.preview || $('captureCount').textContent !== '1' ||
                $('captureLabel').textContent !== 'Screenshot') throw Error('Native capture did not recover');
            const jpeg = screenProblem.preview;
            clearScreenProblem();
            return jpeg;
          })()`);
          background.hide();
          const screenshot = nativeImage.createFromBuffer(Buffer.from(captured, 'base64'));
          assert.ok(!screenshot.isEmpty(), 'Native capture did not produce a screenshot');
          const {width,height} = screenshot.getSize();
          const [blue, green, red] = screenshot.crop({x:Math.floor(width/2),y:Math.floor(height/2),width:1,height:1}).toBitmap();
          assert.ok([red,green,blue].every((value,index)=>Math.abs(value-[56,106,192][index])<20),
            'Native screenshot did not capture the synthetic test display');
          const entry = process.env.CHECK_PACKAGED_ENTRY || path.resolve(__dirname, '../src/main/main.js');
          const {readScreenText} = require(path.join(path.dirname(entry), 'screenText'));
          assert.match(await readScreenText(captured), /Launch check\s+24680/i);
          console.log('PASS native screenshot, disconnected-display recovery, queue preview and Windows OCR');
        } finally {
          if (!background.isDestroyed()) background.destroy();
        }
      }
      let denyCapture=false;
      const practiceImage=nativeImage.createFromPath(path.join(__dirname,'../assets/screenshot.png')).resize({width:320});
      ipcMain.removeHandler('practice-capture');
      ipcMain.handle('practice-capture',()=>{if(denyCapture)throw Error('Screen permission denied (fixture)');return practiceImage.toJPEG(75).toString('base64');});
      const codingRequests = [];
      let failNext = true;
      ipcMain.removeAllListeners('local-coding');
      ipcMain.on('local-coding', (event, payload) => {
        codingRequests.push(payload);
        if (failNext) {
          failNext = false;
          event.sender.send('answer-error', {reqId:payload.reqId, message:'Fixture disconnected'});
          return;
        }
        event.sender.send('answer-chunk', {reqId:payload.reqId, delta:Array.from({length:45},(_,i)=> 'Solve fixture line '+i).join('\n\n')});
        event.sender.send('answer-done', {reqId:payload.reqId});
      });
      await win.webContents.executeJavaScript(`(async () => {
        await showPanel('');
        handleTranscript('interviewer', {isFinal:true, text:'Road B-C is closed.'});
        $('questionBox').value='List the cost.';
        const capturing = $('barCapture').onclick();
        if (!$('captureCount').hidden || $('captureLabel').textContent !== 'Capturing…') throw Error('Unfinished capture counted as ready');
        await capturing;
        if ($('captureCount').hidden || $('captureCount').textContent !== '1' ||
            $('captureQueueStatus').textContent !== '1 screenshot queued') throw Error('Missing capture count');
        const preview=$('tourCaptureImage').src;
        if ($('tourPreview').hidden || !preview.startsWith('data:image/jpeg;base64,')) throw Error('Missing pending preview');
        for(let i=0;i<50 && innerHeight===52;i++) await new Promise(r=>setTimeout(r,20));
        const toolbar=$('commandBar').getBoundingClientRect();
        if (toolbar.bottom>innerHeight) throw Error('Preview clipped compact toolbar: '+toolbar.bottom+' / '+innerHeight);
        const idle=async () => {
          for(let i=0;i<100 && state.generating;i++) await new Promise(r=>setTimeout(r,20));
          if(state.generating) throw Error('Did not finish');
        };
        await $('barSolve').onclick(); await idle();
        if ($('tourPreview').hidden || $('tourCaptureImage').src!==preview ||
            $('captureCount').textContent !== '1') throw Error('Lost retry image or count');
        await $('barSolve').onclick(); await idle();
        if (!$('tourPreview').hidden || $('tourCaptureImage').hasAttribute('src') ||
            !$('captureCount').hidden) throw Error('Consumed image or count retained');
        $('screenTextOnly').checked=true;
        await $('barCapture').onclick();await $('barSolve').onclick();await idle();
        if($('retryPixels').hidden)throw Error('Missing original-image retry');
        await $('retryPixels').onclick();await idle();
        await $('barCapture').onclick(); await gearAction('reset');
        if (!$('tourPreview').hidden || screenProblem || !$('captureCount').hidden) throw Error('Reset left a pending capture');
        await showPanel('menu'); await startTutorial();
      })()`);
      assert.equal(codingRequests[2].engine,'deepseek-screen');
      assert.equal(codingRequests[3].engine,'deepseek-image');
      assert.equal(codingRequests[2].jpeg,codingRequests[3].jpeg);
      assert.equal(codingRequests[0].jpeg,codingRequests[1].jpeg);
      assert.match(codingRequests[0].transcript,/Interviewer: Road B-C is closed/);
      assert.equal(codingRequests[0].supplement,'List the cost.');
      await win.webContents.executeJavaScript(`(async()=>{
        $('skipTour').click();
        await $('barCapture').onclick();await $('barCapture').onclick();await $('barCapture').onclick();await $('barCapture').onclick();
        if(pendingScreens.length!==3 || $('captureCount').textContent !== '3')throw Error('Expected three retained pages');
        $('tourPreview').querySelectorAll('button')[1].click();
        if ($('captureCount').textContent !== '2' || $('captureQueueStatus').textContent !== '2 screenshots queued') {
          throw Error('Removing a preview did not update the capture count');
        }
        await $('barSolve').onclick();while(state.generating)await new Promise(r=>setTimeout(r,20));
      })()`);
      assert.equal(codingRequests.at(-1).images.length,2);
      failNext=true;
      await win.webContents.executeJavaScript(`(async()=>{
        const prior=$('answer').textContent;
        $('expandSolution').click();while(state.generating)await new Promise(r=>setTimeout(r,20));
        if($('answer').textContent!==prior || !prior)throw Error('Failed review lost original answer');
        $('expandSolution').click();while(state.generating)await new Promise(r=>setTimeout(r,20));
        if(screenHistory.length!==1)throw Error('Duplicate review history');
        await gearAction('reset');await showPanel('menu');await startTutorial();
      })()`);
      assert.deepEqual(codingRequests.at(-1).images,codingRequests.at(-2).images);
      const requestStart=codingRequests.length;
      await win.webContents.executeJavaScript(`(async()=>{
        $('skipTour').click();await showPanel('chat');
        const box=$('questionBox'),submit=$('generateBtn');
        const idle=async()=>{for(let i=0;i<100 && state.generating;i++)await new Promise(r=>setTimeout(r,20));};
        $('screenTextOnly').checked=true;await $('barCapture').onclick();
        box.value='Read the fixture';await submit.onclick();await idle();
        box.value='What is the figure label?';
        const before=state.reqId;
        box.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true}));
        box.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
        if(state.reqId!==before)throw Error('Shift or composition submitted unexpectedly');
        box.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
        for(let i=0;i<100 && state.reqId===before;i++)await new Promise(r=>setTimeout(r,20));
        await idle();if(state.reqId!==before+1)throw Error('Enter did not submit exactly once');
        await gearAction('reset');box.value='A fresh text-only question';await submit.onclick();await idle();
        if(!$('answer').textContent.includes('Use a set'))throw Error('Fresh text used stale screenshot');
        await gearAction('reset');$('screenImage').checked=true;
        await endSession();
        await showPanel('menu');await startTutorial();
      })()`);
      assert.deepEqual(codingRequests.slice(requestStart).map(r=>r.engine),['deepseek-screen','deepseek-screen']);
      assert.deepEqual(codingRequests.at(-1).images,codingRequests.at(-2).images);
      await win.webContents.executeJavaScript(`(async () => {
        $('skipTour').click();
        await showPanel('chat');
        const idle = async () => {
          for (let i = 0; i < 100 && state.generating; i++) await new Promise(resolve => setTimeout(resolve, 20));
          if (state.generating) throw Error('Worksheet solve did not finish');
        };
        openCoding();
        $('codingPrompt').value = 'Find the first duplicate in a list.';
        await gearAction('solve');
        await idle();
        if ($('codingDialog').open) throw Error('Worksheet shortcut did not return to the answer');
        openCoding();
        $('codingPrompt').value = 'Screenshot-specific context';
        await $('barCapture').onclick();
        await gearAction('solve');
        await idle();
        if ($('codingDialog').open) throw Error('The worksheet obscured the screenshot answer');
        await gearAction('reset');
        await showPanel('menu');
        await startTutorial();
      })()`);
      assert.match(codingRequests.at(-2).question, /Find the first duplicate/);
      assert.equal(codingRequests.at(-1).supplement, 'Screenshot-specific context');
      assert.equal(codingRequests.at(-1).images.length, 1);
      console.log('PASS worksheet shortcuts submit typed and screenshot problems and reveal the answer');
      console.log('PASS the answer button and Enter retain OCR context, reset returns to text and modified Enter does not submit');
      console.log('PASS queue bounds, removal and failed review retry with the same source pages');
      console.log('PASS normal compact preview, failed Solve retry, transcript, clarification and reset');
      await win.webContents.executeJavaScript(`(async()=>{
        const visible=menuGuide.filter(([id])=>$(id).getClientRects().length && !$(id).disabled);
        for(const [id] of visible) {
          if($('tutorialCard').dataset.target!==id || !$(id).classList.contains('tour-focus'))throw Error('Wrong settings target: '+id);
          $('nextTour').click();
        }
        if(tourStep!==-1 || !$('tutorialCard').hidden || $('toolMenu').hidden)throw Error('Menu tour did not finish in Settings');
      })()`);
      console.log('PASS menu tutorial follows visible controls and returns to settings');

      await win.webContents.executeJavaScript(`(async () => {
        const previous = unavailableShortcuts;
        renderShortcutConflicts(['solve']);
        const warning = $('barSolve').parentElement.querySelector('.shortcut-conflict');
        await Promise.all([warning.onclick(), warning.onclick()]);
        renderShortcutConflicts(previous);
      })()`);
      const dashboards = require('electron').BrowserWindow.getAllWindows().filter(w => w.webContents.getURL().includes('dashboard.html'));
      assert.equal(dashboards.length, 1, 'Rapid Dashboard requests should leave a single window');
      const [dashboard] = dashboards;
      await dashboard.webContents.executeJavaScript(`(async () => {
        if (location.hash !== '#shortcuts/solve') throw Error('The toolbar warning did not open the Solve shortcut editor');
        for (let i = 0; i < 100 && !document.activeElement?.matches('.preference-form input'); i++) {
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        if (!document.activeElement?.matches('.preference-form input') ||
            !document.activeElement.closest('label').textContent.startsWith('Solve')) {
          throw Error('The toolbar warning did not focus Solve');
        }
        await new Promise(resolve => {
          window.addEventListener('hashchange', resolve, {once:true});
          location.hash = '#home';
        });
      })()`);
      const dashboardNav = await dashboard.webContents.executeJavaScript("Array.from(document.querySelectorAll('nav a'), a => a.hash)");
      assert.deepEqual(dashboardNav, ['#home','#preparations','#materials','#sessions','#audio-devices','#phone-tools','#language','#shortcuts','#rename']);
      const sidebar = await dashboard.webContents.executeJavaScript(
        "Array.from(document.querySelectorAll('nav a, nav button'), item => item.lastChild.textContent.trim())"
      );
      assert.deepEqual(sidebar, ['Home','Interview preparation','My materials','Sessions','Audio & devices','Tools · My voice profile','Language','Shortcuts','Rename Application','Start Tutorial']);
      const {shell: desktopShell} = require('electron');
      const openExternal = desktopShell.openExternal;
      const pricingLinks = [];
      desktopShell.openExternal = async url => { pricingLinks.push(url); };
      try {
        await dashboard.webContents.executeJavaScript("document.querySelector('#homeUpgrade').onclick()");
        await win.webContents.executeJavaScript("$('upgradePro').onclick()");
        const pricingUrl = process.env.INTERVIEW_ACCOUNT_ORIGIN + '/en/pricing';
        assert.deepEqual(pricingLinks, [pricingUrl, pricingUrl], 'Both upgrade buttons should open official web pricing');
        assert.equal(await dashboard.webContents.executeJavaScript('location.hash'), '#home');
      } finally {
        desktopShell.openExternal = openExternal;
      }
      if (process.env.CHECK_DASHBOARD_PREVIEW) {
        fs.writeFileSync(process.env.CHECK_DASHBOARD_PREVIEW, (await dashboard.webContents.capturePage()).toPNG());
      }
      const [dashboardWidth, dashboardHeight] = dashboard.getContentSize();
      try {
        for (const width of [dashboardWidth, 580, 500]) {
          dashboard.setContentSize(width, dashboardHeight);
          const layout = await dashboard.webContents.executeJavaScript(`(async () => {
            for (let i = 0; i < 60 && (Math.abs(innerWidth - ${width}) > 4 ||
                document.querySelector('#workspaceEntries').hidden); i++) {
              await new Promise(resolve => setTimeout(resolve, 20));
            }
            const rename = document.querySelector('nav a[href="#rename"]');
            const label = document.createRange();
            label.selectNodeContents(rename.querySelector('.nav-title'));
            const start = document.querySelector('[data-workspace="interview"]').getBoundingClientRect();
            const written = document.querySelector('[data-workspace="written"]').getBoundingClientRect();
            const upgrade = document.querySelector('#homeUpgrade').getBoundingClientRect();
            const table = document.querySelector('.home-shortcuts table');
            const columns = [...table.tHead.rows[0].cells].map(cell => cell.getBoundingClientRect().left);
            const rows = [...table.tBodies[0].rows];
            const aligned = rows.length === 3 && rows.every(row => row.cells.length === 3 &&
              [...row.cells].every((cell, i) => cell.getBoundingClientRect().left === columns[i]));
            return {
              width: innerWidth,
              lines: label.getClientRects().length,
              fits: rename.scrollWidth <= rename.clientWidth,
              distinctActions: start.height > 0 && written.height > 0 && upgrade.height > 0 &&
                upgrade.bottom < start.top && start.right <= innerWidth && written.right <= innerWidth,
              shortcutColumnsFit: aligned && table.parentElement.scrollWidth <= table.parentElement.clientWidth,
            };
          })()`);
          assert.ok(Math.abs(layout.width - width) <= 4, 'Dashboard did not resize to the requested width');
          assert.equal(layout.lines, 1, 'Rename Application should stay on one line');
          assert.ok(layout.fits, 'Rename Application should fit within its navigation item');
          assert.ok(layout.distinctActions, 'The two practice actions should fit separately from the upgrade link');
          assert.ok(layout.shortcutColumnsFit, 'The three shortcut columns should align without overflow');
        }
      } finally {
        dashboard.setContentSize(dashboardWidth, dashboardHeight);
      }
      for (const hash of dashboardNav.slice(1)) {
        const current = await dashboard.webContents.executeJavaScript(
          "new Promise(resolve => { const link=document.querySelector('nav a[href=\""+hash+"\"]'); if (location.hash===link.hash) return resolve(link.hash); window.addEventListener('hashchange', () => resolve(document.querySelector('nav a[aria-current]').hash), {once:true}); link.click(); })"
        );
        assert.equal(current,hash);
        if (process.env.CHECK_TOUR_DIR) {
          dashboard.setContentSize(1280,820);
          await new Promise(resolve=>setTimeout(resolve,350));
          const frame=await dashboard.webContents.capturePage(undefined,{stayAwake:true,stayHidden:false});
          assert.ok(!frame.isEmpty());
          fs.writeFileSync(path.join(process.env.CHECK_TOUR_DIR,'local-'+hash.slice(1)+'.png'),frame.toPNG());
        }
      }
      if (process.env.CHECK_TOUR_DIR) {
        dashboard.show();
        dashboard.setContentSize(1908,880);
        await dashboard.webContents.executeJavaScript("location.hash='home'");
        await new Promise(resolve=>setTimeout(resolve,400));
        let frame;
        for (let attempt=0; attempt<8; attempt++) {
          frame = await dashboard.webContents.capturePage(undefined,{stayAwake:true,stayHidden:false});
          if (!frame.isEmpty()) break;
          await new Promise(resolve=>setTimeout(resolve,200));
        }
        assert.ok(!frame.isEmpty(),'Dashboard did not paint');
        fs.writeFileSync(path.join(process.env.CHECK_TOUR_DIR,'dashboard-home.png'),frame.toPNG());
      }
      await dashboard.webContents.executeJavaScript(`(async()=>{
        async function navigate(hash) {
          if (location.hash === hash) return;
          await new Promise(resolve => {
            window.addEventListener('hashchange', resolve, {once:true});
            location.hash=hash;
          });
        }
        async function waitFor(selector, expectedText) {
          for (let i = 0; i < 100; i++) {
            const item = document.querySelector(selector);
            if (item && item.textContent.includes(expectedText)) return item;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          throw Error('Missing billing state: ' + expectedText);
        }
        await navigate('#profile/billing');
        await waitFor('.billing-heading', 'Billing');
        if (document.querySelector('nav a[href="#pricing"]')) throw Error('The desktop sidebar still shows Billing');
        await navigate('#home');
        await waitFor('[data-home-shortcut="capture"] kbd:last-child', 'H');
        const homeKeys = [...document.querySelectorAll('[data-home-shortcut]')].map(entry =>
          [...entry.querySelectorAll('kbd')].map(key => key.textContent).join('+')
        );
        if (homeKeys.join(',') !== 'Ctrl+B,Ctrl+H,Ctrl+Enter' ||
            document.querySelector('.home-shortcuts header a').hash !== '#shortcuts') {
          throw Error('Home should show the three common shortcuts and link to the shortcut editor');
        }
        const writtenKeys = () => [...document.querySelectorAll('[data-written-shortcut]')].map(entry =>
          [...entry.querySelectorAll('kbd')].map(key => key.textContent).join('+')
        );
        if (document.querySelector('#writtenShortcutFlow').hidden || writtenKeys().join() !== 'Ctrl+H,Ctrl+Enter') {
          throw Error('Home did not show the written screenshot flow');
        }
        renderDashboardShortcutConflicts(['solve']);
        const writtenWarning = document.querySelector('#writtenShortcutWarning');
        if (writtenWarning.hidden || writtenWarning.hash !== '#shortcuts/solve') throw Error('Missing written shortcut conflict link');
        writtenWarning.click();
        const focusedShortcut = await waitFor('.preference-form label', 'Solve');
        if (document.activeElement !== focusedShortcut.querySelector('input')) throw Error('The conflict link did not focus Solve');
        renderDashboardShortcutConflicts([]);
        if (!writtenWarning.hidden) throw Error('Resolved Home shortcut warning stayed visible');
        await navigate('#home');
        const upgrade = await waitFor('#homeUpgrade', 'Upgrade to Pro');
        if (!upgrade.getClientRects().length) throw Error('Missing Home upgrade link');
        await navigate('#pricing');
        await waitFor('.billing-plan-name', 'Free');
        await waitFor('.billing-section', 'Demo plans');
        if (document.querySelectorAll('.billing-offer').length !== 2 || !document.querySelector('.billing-heading').textContent.includes('No payment is collected')) {
          throw Error('Billing should show two clearly simulated offers');
        }
        (await waitFor('.billing-offer button', 'Try demo plan')).click();
        const confirm = await waitFor('#preview div button', 'Activate demo plan');
        if ((await window.dashboardAccount.manage('billing')).history.length) throw Error('Unconfirmed order leaked into the history');
        await confirm.onclick();
        await waitFor('.billing-plan-name', 'Monthly Pro');
        await waitFor('.billing-history tbody', 'No charge');
        (await waitFor('.billing-summary button', 'Simulate one use')).click();
        await waitFor('.billing-summary', '999 demo credits remaining');
        await navigate('#home');
        const featured=document.querySelector('#featuredPractice');
        if (featured?.getClientRects().length || document.querySelector('.home-links').getClientRects().length) {
          throw Error('Desktop Home still shows exercise or download links');
        }
        if (!document.querySelector('#dashboardEmail').textContent.endsWith('@example.invalid')) throw Error('Account missing in sidebar');
        document.querySelector('.dashboard-account').click();
        document.querySelector('#accountActions a').click();
        await waitFor('#detail h1', 'Account settings');
        if (document.querySelector('.tabs')) throw Error('Desktop account settings should not duplicate sidebar pages');
        await navigate('#interviews');
        const cards=[...document.querySelectorAll('.practice-gallery .practice-card')];
        if (!cards.length || cards.length!==practiceExamples.length) throw Error('Missing practice library exercises');
        for (const card of cards) {
          card.click();
          if (!document.querySelector('#practicePreviewTitle')?.textContent || !document.querySelector('#preview .practice-sample')) {
            throw Error('Missing practice exercise or samples');
          }
          document.querySelector('#preview').close();
        }
        await navigate('#shortcuts');
        const shortcut = await waitFor('.preference-form label', 'Solve');
        if (!shortcut.querySelector('input')?.readOnly || document.querySelector('.preference-form select')) {
          throw Error('Shortcuts should have their own editor');
        }
        const navigationKeys = document.querySelector('.shortcut-options');
        if (!navigationKeys || navigationKeys.open || !navigationKeys.textContent.includes('Move up')) {
          throw Error('The shortcut page should group advanced navigation keys');
        }
        const shortcutForm = shortcut.closest('form');
        const captureShortcut = shortcutForm.querySelector('[data-shortcut-action="capture"]');
        captureShortcut.dispatchEvent(new KeyboardEvent('keydown', {key: 'F', code: 'KeyF', altKey: true, shiftKey: true}));
        shortcutForm.requestSubmit();
        await waitFor('.preference-form [role=status]', 'Preferences saved.');
        if ((await window.dashboardAccount.preferences()).values.shortcuts.capture !== 'Alt+Shift+F') {
          throw Error('New shortcut did not save');
        }
        await waitFor('[data-home-shortcut="capture"] kbd:last-child', 'F');
        if (writtenKeys()[0] !== 'Alt+Shift+F') throw Error('The written screenshot flow did not update after rebinding');
        (await waitFor('.preference-form button[type=button]', 'Restore default shortcuts')).click();
        if (captureShortcut.value !== 'Ctrl+H') throw Error('Reset did not restore the default key in the editor');
        await shortcutForm.onsubmit({preventDefault() {}});
        const shortcutStatus = shortcutForm.querySelector('[role=status]').textContent;
        const expectedCapture = shortcutStatus.includes('Shortcut unavailable') ? 'Alt+Shift+F' : 'Mod+H';
        if ((await window.dashboardAccount.preferences()).values.shortcuts.capture !== expectedCapture) {
          throw Error('Restoring the shortcut did not preserve the expected binding');
        }
        await navigate('#rename');
        const name = document.querySelector('.rename-form input');
        name.value = 'Practice Desk';
        name.form.requestSubmit();
        await waitFor('.rename-form [role=status]', 'Application name saved.');
        await navigate('#home');
        await waitFor('#dashboardHeading', 'Practice Desk');
        try {
          await window.dashboardAccount.displayName('x'.repeat(49));
          throw Error('Accepted oversized application name');
        } catch (error) {
          if (!error.message.includes('48 characters')) throw error;
        }
        await navigate('#language');
        for(let i=0;i<60 && !document.querySelector('[data-preference-field=answerLanguage]');i++)await new Promise(r=>setTimeout(r,50));
        const select=document.querySelector('[data-preference-field=answerLanguage]');
        if (document.querySelector('.preference-form input')) throw Error('Language still duplicates keyboard shortcuts');
        select.value='en';select.onchange();
        const f=select.form;f.requestSubmit();
        for(let i=0;i<100 && !f.textContent.includes('Preferences saved.');i++)await new Promise(r=>setTimeout(r,30));
        if(!f.textContent.includes('Preferences saved.'))throw Error('Preference save: '+f.lastChild.textContent);
      })()`);
      assert.equal(await win.webContents.executeJavaScript("(window.api.getSettings()).then(s=>s.answerLanguage)"),'en');
      await dashboard.webContents.executeJavaScript(`(async () => {
        const unsupported = await window.dashboardAccount.setInterfaceLanguage('unsupported').then(() => true, () => false);
        if (unsupported) throw Error('The interface language handler accepted an unsupported locale');
        const language = document.querySelector('#interfaceLanguageSelect');
        language.value = 'zh-CN';
        language.form.requestSubmit();
        for (let i = 0; i < 100 && document.documentElement.lang !== 'zh-CN'; i++) await new Promise(r => setTimeout(r, 20));
        if (document.querySelector('[data-workspace=interview]').textContent !== '开始面试' ||
            !document.querySelector('nav a[href="#language"]').textContent.includes('语言')) {
          throw Error('Dashboard did not switch to Chinese');
        }
      })()`);
      assert.deepEqual(await win.webContents.executeJavaScript(`(async () => {
        for (let i = 0; i < 100 && document.documentElement.lang !== 'zh-CN'; i++) await new Promise(r => setTimeout(r,20));
        const settings = await window.api.getSettings();
        return [$('answerActionLabel').textContent, settings.interfaceLanguage, settings.answerLanguage, settings.sttLanguage];
      })()`), ['回答问题', 'zh-CN', 'en', 'en-US']);
      await dashboard.webContents.executeJavaScript(`(async () => {
        for (let i = 0; i < 100 && !document.querySelector('#interfaceLanguageSelect'); i++) await new Promise(r => setTimeout(r,20));
        const language = document.querySelector('#interfaceLanguageSelect');
        language.value = 'en';
        language.form.requestSubmit();
        for (let i = 0; i < 100 && document.documentElement.lang !== 'en'; i++) await new Promise(r => setTimeout(r,20));
        if (document.querySelector('[data-workspace=written]').textContent !== 'Start test') {
          throw Error('Dashboard did not switch back to English');
        }
      })()`);
      assert.equal(dashboard.getTitle(), 'Dashboard · Practice Desk');
      assert.equal(win.getTitle(), 'Practice Desk · Practice notebook');
      assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'settings.json'), 'utf8')).displayName, 'Practice Desk');
      assert.equal(await dashboard.webContents.executeJavaScript("!!document.querySelector('#dashboardTutorial') && !document.querySelector('#dashboardGuideLauncher')"),true);
      if(process.env.CHECK_P1_EVIDENCE)fs.writeFileSync(path.join(process.env.CHECK_P1_EVIDENCE,'preferences.png'),(await dashboard.webContents.capturePage()).toPNG());
      await dashboard.webContents.executeJavaScript(`(async () => {
        await new Promise(resolve => {
          window.addEventListener('hashchange', resolve, {once:true});
          location.hash = '#home';
        });
        if (document.querySelector('#homeAudioChecks') || 'help' in window.dashboardAccount) {
          throw Error('Home still has standalone audio checks');
        }
        location.hash = '#audio-devices';
        const input = () => document.querySelector('#dashboardAudio-system');
        for (let i = 0; i < 100 && (!input() || input().disabled); i++) await new Promise(resolve => setTimeout(resolve, 20));
        const labels = [...document.querySelectorAll('.audio-settings section button:not([hidden])')].map(button => button.textContent);
        if (labels.join() !== 'Test microphone,Test system audio' ||
            !document.querySelector('#dashboardListenControl').hidden || !input().options.length ||
            !document.querySelector('nav a[href="#audio-devices"]').matches('[aria-current=page]')) {
          throw Error('Dashboard did not render its audio settings page');
        }
      })()`);
      assert.ok(await win.webContents.executeJavaScript("!inSession && $('audioPanel').hidden"));
      if (process.env.CHECK_DEVICE_DIAGNOSTICS && process.env.CHECK_P1_EVIDENCE) {
        dashboard.focus();
        const diagnostics = await dashboard.webContents.executeJavaScript(`(async () => {
          const results = {};
          for (const group of document.querySelectorAll('.audio-settings section')) {
            const test = group.querySelector('button');
            if (!test.disabled && ${Boolean(process.env.CHECK_SYSTEM_AUDIO_SIGNAL)} && test.textContent === 'Test system audio') {
              const tone = new AudioContext();
              const oscillator = tone.createOscillator();
              const gain = tone.createGain();
              gain.gain.value = 0.025;
              oscillator.frequency.value = 440;
              oscillator.connect(gain).connect(tone.destination);
              try {
                const checking = test.onclick();
                await tone.resume();
                oscillator.start(tone.currentTime + 0.25);
                oscillator.stop(tone.currentTime + 1.5);
                await checking;
              } finally {
                await tone.close();
              }
            } else if (!test.disabled) await test.onclick();
            results[test.textContent] = group.querySelector('[role=status]').textContent;
          }
          return results;
        })()`, true);
        if (process.env.CHECK_SYSTEM_AUDIO_SIGNAL) {
          assert.equal(diagnostics['Test system audio'], 'Audio signal detected.', 'Synthetic system audio was not captured');
        }
        fs.writeFileSync(path.join(process.env.CHECK_P1_EVIDENCE, 'devices.json'), JSON.stringify(diagnostics, null, 2));
        fs.writeFileSync(path.join(process.env.CHECK_P1_EVIDENCE, 'device-check.png'), (await dashboard.webContents.capturePage()).toPNG());
      }
      console.log('PASS Dashboard audio settings, input selection and session controls');
      dashboard.close();
      console.log('PASS Windows OCR image retry, denied capture, scrolling, practice samples and dashboard preference propagation');
      console.log('PASS Dashboard navigation and direct practice resources');
      if (process.env.CHECK_GEAR_DIR) {
        const menu = await win.webContents.executeJavaScript(`(async()=>{
          await showPanel('menu'); await refreshGear();
          if ($('toolMenu').hidden || $('openDashboard').hidden) throw Error('Signed-in gear menu unavailable');
          await new Promise(r=>setTimeout(r,200));
          const bounds = $('toolMenu').getBoundingClientRect();
          const x = Math.floor(bounds.left), y = Math.floor(bounds.top);
          return {x,y,width:Math.ceil(bounds.right)-x,height:Math.ceil(bounds.bottom)-y};
        })()`);
        fs.writeFileSync(path.join(process.env.CHECK_GEAR_DIR,'gear-ui.png'),(await win.webContents.capturePage(menu)).toPNG());
        console.log('PASS signed-in settings menu preview');
      }
      await win.webContents.executeJavaScript(`(async () => {
        for (const name of ['C#','R','Ruby','Kotlin','Swift']) {
          $('gearCode').value=name;
          await $('gearCode').onchange();
          if ((await window.api.getSettings()).codeLanguage !== name) throw Error('Worksheet code language did not save: '+name);
        }
      })()`);
      const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
      win.reload();
      await loaded;
      await win.webContents.executeJavaScript(`(async () => {
        for (let i=0; i<100 && (!state.settings || $('openDashboard').hidden); i++) await new Promise(r=>setTimeout(r,20));
        if ($('gearCode').value!=='Swift') throw Error('Language lost on restart');
        if ($('openDashboard').hidden || !await window.api.practiceAccess()) throw Error('Account not restored');
      })()`);
      console.log('PASS account restoration and persisted language selection on reload');
      if(process.env.CHECK_NATIVE_KEYS)await require('./check-native-keys.cjs')(win);
      let accountDashboard;
      for (let i=0; i<100 && !accountDashboard; i++) {
        accountDashboard = require('electron').BrowserWindow.getAllWindows()
          .find(window => window.isVisible() && window.webContents.getURL().includes('dashboard.html'));
        if (!accountDashboard) await new Promise(r=>setTimeout(r,20));
      }
      assert.ok(accountDashboard, 'Dashboard did not reopen after restoring the signed-in account');
      await accountDashboard.webContents.executeJavaScript(`(() => {
        location.hash = '#profile';
        route();
        const logout = [...document.querySelectorAll('main button')].find(button => button.textContent === uiText('Log Out'));
        if (!logout) throw Error('Dashboard account page did not offer sign out');
        logout.click();
      })()`);
      await win.webContents.executeJavaScript(`(async () => {
        for (let i=0; i<100 && document.body.dataset.view !== 'welcome'; i++) await new Promise(r=>setTimeout(r,20));
        if (signedInAccount || document.body.dataset.view !== 'welcome') throw Error('Dashboard sign out failed');
      })()`);
      assert.ok(!fs.readdirSync(profile).some(name => /^account(?:\..+)?\.token$/.test(name)));
      console.log('PASS sign out removes the local account session');
      win.once('closed', () => {
        console.log('PASS welcome Close button closes the desktop window');
        finish(0);
      });
      await win.webContents.executeJavaScript("$('exitWelcome').click();");
    } catch (error) { finish(1, error); }
  });
});

service.once('error', error => finish(1, error));
service.once('exit', code => finish(1, new Error('Local smoke account service exited: ' + code)));
require('node:readline').createInterface({ input: service.stdout }).once('line', line => {
  const port = Number(line);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return finish(1, new Error('Local smoke account service did not report a port.'));
  process.env.INTERVIEW_ACCOUNT_ORIGIN = 'http://127.0.0.1:' + port;
  require(process.env.CHECK_PACKAGED_ENTRY ||
    (process.env.CHECK_PACKAGED ? '../dist/Interview-Assistant-win-x64/resources/app/src/main/main' : '../src/main/main'));
});
