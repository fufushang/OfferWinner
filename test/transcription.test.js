'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('C++ caption repairs preserve unrelated Chinese words', () => {
  const env = {window:{}, setTimeout, clearTimeout};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/renderer/deepgram.js'),'utf8'),env);
  const lines = [];
  const channel = new env.window.DeepgramLive({language:'zh',onTranscript:({text})=>lines.push(text)});
  channel.transcript('把派生类对象按职传给接收鸡类对象的函数',true);
  channel.transcript('调用虚函数，执行的是积累的实现',true);
  channel.transcript('派生类和鸡类的吸垢函数',true);
  channel.transcript('积累的实现经验与鸡类养殖',true);
  channel.transcript('在c家家中,',true);
  channel.transcript('为什么在函数里调用虚函数,执行的却是鸡肋的实现。',true);
  assert.deepEqual(lines,['把派生类对象按值传给接收基类对象的函数','调用虚函数，执行的是基类的实现',
    '派生类和基类的析构函数','积累的实现经验与鸡类养殖','在C++中,','为什么在函数里调用虚函数,执行的却是基类的实现。']);
});

test('a final homophone split across endpoints uses the earlier C++ context', () => {
  const env = {window:{}, setTimeout, clearTimeout};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/renderer/deepgram.js'),'utf8'),env);
  const {InterviewQuestions} = require('../src/renderer/dialogue-history');
  const questions = new InterviewQuestions(env.window.DeepgramLive.correctTerms);
  questions.confirm('在C++中，为什么调用虚函数，', 0);
  questions.confirm('执行的却是鸡肋', 1200);
  assert.equal(questions.confirm('的实现。', 1700).text, '在C++中，为什么调用虚函数，执行的却是基类的实现。');
  questions.reset();
  assert.equal(questions.confirm('这是很鸡肋的实现。', 1800).text,'这是很鸡肋的实现。');
});

test('Chinese captions repair technical collocations and complete split words per channel', () => {
  const timers = new Map();
  let next = 0;
  const env = {window:{}, setTimeout(fn){ timers.set(++next,fn);return next; },
    clearTimeout(id){timers.delete(id);}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/renderer/deepgram.js'),'utf8'),env);
  const lines = [];
  const channel = role => new env.window.DeepgramLive({language:'zh',
    onTranscript:({text,isFinal})=>{if(isFinal)lines.push([role,text]);}});
  const mic = channel('mic'), sys = channel('sys');
  mic.transcript('我会便利数组',true);
  mic.transcript('这里有便利店，生活很便利。',true);
  sys.transcript('第二大的不',true);
  mic.transcript('便利',true);
  sys.transcript('同元',false);
  sys.transcript('同元素',true);
  mic.transcript('数组',true);
  sys.transcript('说不',true);
  [...timers.values()][0]();
  mic.transcript('不',true);
  mic.resetPrefix();
  mic.transcript('同学',true);
  sys.transcript('现在要求找出第2大的不同原',true);
  mic.transcript('保留原素材',true);
  sys.transcript('素',false);
  sys.transcript('素',true);
  mic.transcript('数组中的原 素',true);
  sys.transcript('数组元',true);
  sys.transcript('素的下标',true);
  sys.transcript('不同原',true);
  sys.transcript('因',true);
  mic.transcript('不同原素材',true);
  sys.transcript('哈西 表和哈西冲突有什么关系',true);
  assert.deepEqual(lines,[['mic','我会遍历数组'],['mic','这里有便利店，生活很便利。'],
    ['sys','第二大的不同元素'],['mic','遍历数组'],['sys','说不'],['mic','同学'],
    ['mic','保留原素材'],['sys','现在要求找出第2大的不同元素'],['mic','数组中的元素'],['sys','数组元素的下标'],
    ['sys','不同原'],['sys','因'],['mic','不同原素材'],['sys','哈希表和哈希冲突有什么关系']]);
  assert.equal(timers.size,0);
});

test('two transcription channels retain their speaker across a dropped connection and stop cleanly', () => {
  const sockets=[], timers=new Map(), utterances=[];
  class Socket {
    static OPEN=1;
    constructor(){this.readyState=0;this.sent=[];sockets.push(this);}
    open(){this.readyState=1;this.onopen();}
    send(data){this.sent.push(data);}
    close(){this.readyState=3;this.onclose({code:1000});}
    transcript(text){this.onmessage({data:JSON.stringify({type:'Results',is_final:true,channel:{alternatives:[{transcript:text}]}})});}
  }
  const env={window:{},WebSocket:Socket,URLSearchParams,setInterval:()=>1,clearInterval:()=>{},
    setTimeout:cb=>{const id=timers.size+1;timers.set(id,cb);return id;},clearTimeout:id=>timers.delete(id)};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/renderer/deepgram.js'),'utf8'),env);
  const channel=role=>new env.window.DeepgramLive({language:'en-US',onTranscript:r=>utterances.push([role,r.text])});
  const mic=channel('candidate'),sys=channel('interviewer');
  mic.connect();sys.connect();sockets[0].open();sockets[1].open();
  sockets[1].transcript('What is the complexity?');sockets[0].transcript('Linear time.');
  sockets[1].onclose({code:1006});
  const buffered=new Uint8Array([7,9]);
  sys.send(buffered);[...timers.values()][0]();sockets[2].open();
  assert.deepEqual(sockets[2].sent,[buffered]);
  sockets[1].transcript('Late duplicate');sockets[2].transcript('What about space?');
  sys.close();mic.close();sockets[2].transcript('After close');
  assert.deepEqual(utterances,[['interviewer','What is the complexity?'],['candidate','Linear time.'],['interviewer','What about space?']]);
});
