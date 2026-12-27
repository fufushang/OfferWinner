'use strict';

// Run with Electron. An optional output path saves the wide-layout preview.
const {app} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'interview-layout-'));
app.setPath('appData', profile);
app.setPath('userData', profile);
const workspace = new Promise(resolve => app.once('browser-window-created', (_,win) => {
  win.webContents.once('did-finish-load', () => resolve(win));
}));
require('../src/main/accounts').accountClient = () => async () => ({email:'qa@example.invalid',storageId:'a'.repeat(64)});
require('../src/main/main.js');

async function populate() {
  applyInterfaceLanguage('zh-CN');
  inSession = true;
  setWorkspaceMode('interview');
  $('sessionAudioMode').value = 'audio';
  showSessionControls();
  showTranscript(false);
  await showPanel('chat');
  const parts = [
    'Two threads increment the same integer counter one thousand times each.',
    'The main thread joins both threads before reading the result.',
    'Is the final value guaranteed to be two thousand?',
    'Explain what join guarantees and how you would fix the counter.',
  ];
  for (const text of parts) {
    playbackTranscripts.receive('interviewee', {text, isFinal:false, language:'en-US'}, true);
    playbackTranscripts.receive('interviewee', {text, isFinal:true, language:'en-US'}, true);
    playbackTranscripts.receive('interviewer', {text, isFinal:false, language:'en-US'}, true);
    playbackTranscripts.receive('interviewer', {text, isFinal:true, language:'en-US'}, true);
  }
  playbackTranscripts.flush();
  if ($('transcript').querySelectorAll('.msg.interviewer').length !== 1 ||
      $('transcript').querySelector('.msg.you')) throw Error('Playback split the question or created a candidate turn');
  handleTranscript('interviewee', {text:'两个线程都在修改同一个计数器。我会先检查自增操作是否受到同步保护。', isFinal:true, language:'zh'});
  const answer = [
    '不能保证结果是 2000。', '两个线程并发修改同一个普通整数，会产生数据竞争。C++11 将这种行为定义为未定义行为。',
    '### join() 保证什么？', '主线程会等到工作线程结束，但两个工作线程的自增操作仍可能并发执行。',
    '### 一种修复方法', '```cpp', 'std::atomic<int> counter{0};', '++counter;', '```',
  ].join('\n');
  $('answer').textContent = answer;
  formatAnswer(answer, $('answerFormatted'));
  $('answerFormatted').hidden = false;
  return parts.join(' ');
}

function measure() {
  const rect = id => $(id).getBoundingClientRect();
  const caption = $('interviewerCaptionText');
  return {
    text:caption.textContent, clipped:caption.scrollHeight > caption.clientHeight + 1,
    ratio:rect('chatPage').width / rect('workspaceBody').width,
    stacked:rect('chatPage').top >= rect('transcriptPage').bottom - 1,
    overflow:$('workspaceBody').scrollWidth > $('workspaceBody').clientWidth + 1,
    code:$('answerFormatted').querySelector('pre').textContent,
  };
}

app.whenReady().then(async () => {
  try {
    const win = await workspace;
    await win.webContents.executeJavaScript("new Promise(resolve=>{const timer=setInterval(()=>{if(state.settings && signedInAccount){clearInterval(timer);resolve(true)}},50)})");
    const run = fn => win.webContents.executeJavaScript('(' + fn.toString() + ')()');
    const question = await run(populate);
    win.setSize(960,700);
    await new Promise(resolve=>setTimeout(resolve,150));
    const wide = await run(measure);
    assert.equal(wide.text, question);
    assert.equal(wide.clipped, false);
    assert.ok(wide.ratio > 0.98 && wide.ratio <= 1);
    assert.ok(!wide.overflow && wide.code.includes('++counter;'));
    if (process.argv[2]) fs.writeFileSync(process.argv[2], (await win.webContents.capturePage()).toPNG());
    win.setSize(580, 700);
    await win.webContents.executeJavaScript(`new Promise((resolve,reject) => {
      const deadline = performance.now() + 3000;
      function ready() {
        if (innerWidth <= 600) requestAnimationFrame(() => resolve(true));
        else if (performance.now() > deadline) reject(Error('Window did not resize'));
        else requestAnimationFrame(ready);
      }
      ready();
    })`);
    const narrow = await run(measure);
    assert.ok(narrow.stacked && !narrow.overflow && !narrow.clipped);
    await win.webContents.executeJavaScript("$('editInterviewerQuestion').click()");
    assert.equal(await win.webContents.executeJavaScript("$('questionBox').value"), question);
    await win.webContents.executeJavaScript(`(async () => {
      const original = state.questions.latest;
      if (state.draftQuestionId !== original.id) throw Error('Draft lost its source question');
      activePractice = {id:crypto.randomUUID()};
      const snapshot = state.questions.snapshot(42, $('questionBox').value, state.draftQuestionId, activePractice.id);
      state.questions.close();
      $('questionBox').value = 'A new draft';
      handleTranscript('interviewer', {text:'Next question: what about deadlocks?',isFinal:true});
      await savePracticeAnswer(snapshot, 'Recorded test answer');
      const events = await practiceRequest('events','readonly', table=>table.index('session').getAll(activePractice.id));
      const pair = events.filter(event=>event.answerId === snapshot.answerId);
      if (pair.length !== 2 || pair[0].text !== original.text || pair[1].text !== 'Recorded test answer' ||
          pair.some(event=>event.questionId !== original.id) || state.questions.latest.id === original.id ||
          $('questionBox').value !== 'A new draft') throw Error('Answer was linked to the wrong question');
      activePractice = null;
    })()`);
    console.log('PASS layout, complete caption, editable question, follow-up identity and persisted answer snapshot');
    await win.webContents.executeJavaScript(`(async()=>{
      const deferred = [];
      const flush = () => new Promise(resolve => setTimeout(resolve, 0));
      const verify = (condition,message) => { if (!condition) throw Error(message); };
      captionQueue.translate = () => new Promise(resolve => deferred.push(resolve));
      $('clearTranscript').click();
      state.settings.sttLanguage = 'en-US';
      state.settings.translateSystemCaptions = false;
      const send = text => handleTranscript('interviewer',{text,language:'en-US',isFinal:true});
      send('Two threads share one counter.');
      send('How would you fix it?');
      state.settings.translateSystemCaptions = true;
      renderCaptionTranslationSetting();
      verify(deferred.length===2,'Existing question was not translated when enabled');
      deferred[1]('你会如何修复？');await flush();
      deferred[0]('两个线程共用一个计数器。');await flush();
      verify($('interviewerTranslation').textContent==='两个线程共用一个计数器。 你会如何修复？','Translation order changed');
      verify($('interviewerCaptionText').textContent==='Two threads share one counter. How would you fix it?','Source text was truncated');
      const card=$('interviewerTranslation');
      verify(!card.hidden && card.scrollHeight<=card.clientHeight+1,'Translation clipped in narrow window');
      send('Explain the trade-offs.');
      send('Next question: describe a queue.');
      deferred[2]('解释取舍。');await flush();
      verify(!card.textContent.includes('取舍'),'Late translation leaked into the next question');
      deferred[3]('下一题：描述队列。');await flush();
      verify(card.textContent==='下一题：描述队列。','New translation missing');
      state.settings.translateSystemCaptions=false;renderCaptionTranslationSetting();
      verify(card.hidden,'Translation switch did not hide the translated text');
    })()`);
    console.log('PASS bilingual question, backfill, out-of-order completion and late translation isolation');
    app.exit(0);
  } catch (error) {
    console.error(error.message);
    app.exit(1);
  }
});
