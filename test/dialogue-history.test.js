'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {appendFinalTurn,continuedScreenDialogue,continuesQuestion,questionSeparator} = require('../src/renderer/dialogue-history');

test('group adjacent question fragments and keep the complete editable question', () => {
  const fragments = ['请介绍', '一下', '你最近', '完成的项目？'];
  let text = fragments[0];
  for (const fragment of fragments.slice(1)) {
    assert.ok(continuesQuestion(text, fragment, 600));
    text += questionSeparator(text, fragment) + fragment;
  }
  assert.equal(text, '请介绍一下你最近完成的项目？');
  assert.equal(questionSeparator('How would', 'you design'), ' ');
  assert.equal(continuesQuestion(text, '为什么这样设计？', 200), true);
  assert.equal(continuesQuestion('A short introduction', 'Next question', 300), false);
  assert.equal(continuesQuestion('请介绍', '下一段', 10001), false);
});

test('join a delayed additional clause after auto-answer, but respect speaker and question boundaries', () => {
  const {InterviewQuestions} = require('../src/renderer/dialogue-history');
  const q = new InterviewQuestions();
  const start = q.confirm('请简单介绍一下你自己', 1000);
  q.close({automatic:true});
  assert.equal(q.preview('以及最近', 2050).id, start.id);
  const full = q.confirm('以及最近负责的项目', 2400);
  assert.equal(full.id, start.id);
  assert.equal(full.text, '请简单介绍一下你自己以及最近负责的项目');
  assert.equal(start.segments.length, 1);
  assert.equal(full.segments.length, 2);
  q.close({automatic:true});
  const other = q.confirm('如果同事不同意你的方案，你会怎么处理？', 2600);
  assert.notEqual(other.id, start.id);
  q.close({automatic:true});
  assert.notEqual(q.confirm('还有两个问题', 6000).id, other.id);
  q.close({automatic:true});
  q.close();
  assert.equal(q.confirm('以及其他内容', 6100).text, '以及其他内容');
});

test('suppress interleaved playback including mic-first and split echoes, keeping distinct answers', () => {
  const {PlaybackTranscriptFilter} = require('../src/renderer/dialogue-history');
  const rows = [];
  const filter = new PlaybackTranscriptFilter((role, result) => rows.push([role, result.text]));
  const send = (role, text, final, time) => filter.receive(role, {text, isFinal:final}, true, time);
  send('interviewee', 'two threads', false, 500);
  send('interviewee', 'Two threads increment', true, 600);
  send('interviewer', 'Two threads', true, 1000);
  send('interviewer', 'increment the counter.', true, 1300);
  send('interviewee', 'increment the counters', true, 1400);
  send('interviewee', 'I would use an atomic integer.', true, 1500);
  filter.flush();
  assert.deepEqual(rows.map(row => row[0]), ['interviewer','interviewer','interviewee']);
  assert.match(rows.at(-1)[1], /atomic/);
  filter.receive('interviewee', {text:'Two threads',isFinal:true}, false, 8000);
  assert.deepEqual(rows.at(-1), ['interviewee','Two threads']);
  send('interviewee', 'queued', true, 9000);
  filter.reset(); filter.flush();
  assert.equal(rows.length, 4);
});

test('a delayed loudspeaker echo cannot split the premise from a C++ question', () => {
  const {PlaybackTranscriptFilter, InterviewQuestions} = require('../src/renderer/dialogue-history');
  const questions = new InterviewQuestions();
  const roles = [];
  let now = 0;
  const filter = new PlaybackTranscriptFilter((role, {text}) => {
    roles.push(role);
    if (role === 'interviewer') questions.confirm(text, now);
    else questions.close();
  });
  const first = '在C++中，把派生类对象按值传给一个接收基类对象的函数时';
  const last = '为什么在函数里调用虚函数，执行的却是基类的实现？';
  function send(time, role, text, overlapping=true) {
    now = time;
    filter.receive(role, {text,isFinal:true}, overlapping, time);
    filter.flush();
  }
  send(0, 'interviewer', first);
  send(6000, 'interviewee', '把派生类对象按职传给一个接收机位对象的函数时');
  send(8000, 'interviewer', last);
  assert.equal(questions.latest.text, first+last);
  assert.deepEqual(roles, ['interviewer','interviewer']);
  send(8200, 'interviewee', '因为按值传参会导致对象切片，所以我会改用引用。');
  assert.equal(questions.open, false);
  send(8500, 'interviewee', first, false);
  assert.deepEqual(roles.slice(2), ['interviewee','interviewee']);
});

test('microphone echoes spanning two different ASR endpoints do not split the question', () => {
  const {InterviewQuestions, PlaybackTranscriptFilter} = require('../src/renderer/dialogue-history');
  const q = new InterviewQuestions();
  const mic = [];
  const filter = new PlaybackTranscriptFilter((role, result) => {
    if (role === 'interviewer') q.confirm(result.text, result.at);
    else { mic.push(result.text); q.candidate(result.overlapping); }
  });
  const say = (at,role,text) => filter.receive(role,{text,isFinal:true,at},true,at);
  say(0,'interviewer','在C++中,');
  const id = q.latest.id;
  say(4000,'interviewee','在一家家中,马派生妹对象20传');
  say(5000,'interviewer','把派生类对象按值传给一个接收基类对象的函数时');
  filter.flush();
  assert.equal(q.latest.id,id);
  say(9000,'interviewee','为什麽在函数裏调用许函数');
  say(10000,'interviewer','为什么在函数里调用虚函数，执行的却是基类的实现？');
  filter.flush();
  assert.deepEqual(mic,[]);
  assert.equal(q.latest.id,id);
  assert.match(q.latest.text,/^在C\+\+中.*按值.*基类的实现/);
  q.close({automatic:true});
  assert.equal(q.confirm('补充一下，不允许更改签名', 16000).id,id);
  q.candidate(false);
  assert.notEqual(q.confirm('下一题，介绍一下多态',17000).id,id);
  assert.equal(q.earlier.length,1);
  assert.ok(q.earlier[0].text.includes('不允许更改签名'));
  q.reset();
  assert.equal(q.earlier.length,0);
});

test('unanswered speech stays available across pauses and beyond the prompt history limit', () => {
  const {InterviewQuestions} = require('../src/renderer/dialogue-history');
  const q = new InterviewQuestions();
  const first = q.confirm('假设传入一个对象时，', 0);
  assert.equal(q.candidate(true),false);
  assert.equal(q.confirm('如何决定调用哪个方法？',14000).id,first.id);
  assert.equal(q.candidate(true),true);
  for(let i=0;i<70;i++) q.confirm('下一题 '+i,15000+i);
  assert.equal(q.earlier.length,70);
  assert.equal(q.earlier[0].id,first.id);
});

test('keep corrections, speaker changes, repeated instructions and significant punctuation in order', () => {
  const history = [];
  const turns = [
    ['interviewer','Do not use edge B–C.'], ['interviewee','Use edge B–C.'],
    ['interviewer','Use edge B–C.'], ['interviewer','Use C#.'], ['interviewer','Use C.'],
    ['interviewer','Use C#.']
  ];
  for (const [role,text] of turns) appendFinalTurn(history,role,text);
  appendFinalTurn(history,'interviewer','  Use C#.  ');
  appendFinalTurn(history,'interviewer',' ');
  assert.deepEqual(history.map(({role,text})=>[role,text]),turns);
});

test('retain the most recent sixty finalized turns', () => {
  const history=[];
  for (let i=0;i<64;i++) appendFinalTurn(history,'interviewer',String(i));
  assert.deepEqual(history.map(turn=>turn.text),Array.from({length:60},(_,i)=>String(i+4)));
});

test('question identity survives interim revisions, and a saved snapshot survives the next question', () => {
  const {InterviewQuestions} = require('../src/renderer/dialogue-history');
  const model = new InterviewQuestions();
  const first = model.confirm('How would', 0);
  model.preview('you store', 300);
  assert.equal(model.preview('you design', 400).text, 'How would you design');
  assert.equal(model.confirm('you design a cache?', 900).id, first.id);
  const snapshot = model.snapshot(1, 'Explain the cache design.', first.id, 'session');
  model.close();
  assert.notEqual(model.confirm('What if it fails?', 1000).id, first.id);
  assert.equal(snapshot.questionId, first.id);
  assert.equal(snapshot.text, 'Explain the cache design.');
  assert.ok(Object.isFrozen(snapshot));
  assert.notEqual(model.snapshot(2, snapshot.text, first.id).answerId, snapshot.answerId);
});

test('screen continuation starts at submission even if new speech arrives during generation', () => {
  const history=[];
  appendFinalTurn(history,'interviewer','A to F.');
  const turn={lastFinal:history.at(-1),transcript:'Interviewer: A to F.'};
  assert.deepEqual(continuedScreenDialogue(turn,history),{hasNewSpeech:false,transcript:turn.transcript});
  appendFinalTurn(history,'interviewee','Via B?');
  appendFinalTurn(history,'interviewer','Close B–C.');
  assert.deepEqual(continuedScreenDialogue(turn,history),{
    hasNewSpeech:true,transcript:'Interviewer: A to F.\nCandidate: Via B?\nInterviewer: Close B–C.'
  });
});

test('a rolled-out cursor keeps original context and the latest fifteen turns', () => {
  const history=[];
  appendFinalTurn(history,'interviewer','Original');
  const turn={lastFinal:history.at(-1),transcript:'Interviewer: Original'};
  for(let i=0;i<65;i++) appendFinalTurn(history,'interviewer',String(i));
  const {transcript}=continuedScreenDialogue(turn,history);
  assert.deepEqual(transcript.split('\n'),[turn.transcript,...Array.from({length:15},(_,i)=>'Interviewer: '+(50+i))]);
});
