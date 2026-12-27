'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {practiceExamples, practicePrompt, findPracticeExamples, localizedPracticeExample} = require('../src/renderer/practice-examples');
const {practiceTotals} = require('../src/renderer/practice');

test('published samples agree with independent calculations', () => {
  const [route, gap, buffer] = practiceExamples;
  const edges = [...route.example.matchAll(/([A-F])–([A-F]) (\d+)/g)];
  assert.equal(edges.length, 9);
  function shortest(closed, node = 'A', visited = '') {
    if (node === 'F') return 0;
    visited += node;
    return Math.min(...edges.flatMap(([, a, b, cost]) => {
      const next = node === a ? b : node === b ? a : '';
      if (!next || visited.includes(next) || (closed && a+b === 'BC')) return [];
      return [Number(cost) + shortest(closed, next, visited)];
    }));
  }
  for (const closed of [false,true]) assert.ok(route.answer.includes('costs '+shortest(closed)));
  assert.equal(route.samples[0].expected, [shortest(false), shortest(true)].join(' '));
  for (const sample of gap.samples) {
    const [a,b] = sample.input.split(' ').map(BigInt);
    assert.equal(sample.expected, String(a > b ? a-b : b-a));
  }
  assert.ok(gap.answer.includes(String(2147483647n - (-2147483648n))));
  const samples = [...buffer.example.matchAll(/\[([^\]]+)\], return \(([^)]+)\)/g)];
  assert.equal(samples.length, 2);
  for (const [,input,output] of samples) {
    const values = input.split(',').map(Number);
    let best = [-Infinity];
    for (let start = 0; start < values.length; start++) {
      let sum = 0;
      for (let end = start; end < values.length; end++) {
        sum += values[end];
        if (sum > best[0]) best = [sum,start,end];
      }
    }
    assert.deepEqual(best, output.split(',').map(Number));
  }
  for (const item of practiceExamples) {
    const english = localizedPracticeExample(item);
    assert.ok(practicePrompt(item).includes(english.constraints));
    assert.ok(!practicePrompt(item).includes(english.answer));
    assert.doesNotMatch(practicePrompt(item), /\p{Script=Han}/u);
    assert.match(practicePrompt(item, 'zh-CN'), /\p{Script=Han}/u);
  }
});

test('practice library filters by both topic and difficulty and all exercises have runnable cases', () => {
  assert.equal(new Set(practiceExamples.map(item => item.id)).size, practiceExamples.length);
  assert.deepEqual(findPracticeExamples('图论', '中等').map(item => item.id), ['route']);
  assert.deepEqual(findPracticeExamples('图论', '简单'), []);
  assert.ok(findPracticeExamples('', '简单').length >= 2);
  assert.equal(findPracticeExamples('', '').length, practiceExamples.length);
  for (const item of practiceExamples) {
    assert.ok(item.topic && item.difficulty && item.io && item.samples.length >= 3 && item.samples.length <= 6, item.id);
    assert.ok(item.samples.every(sample => sample.input && sample.expected));
    const copy = item.zh || item;
    assert.match(copy.title, /\p{Script=Han}/u);
    assert.match(copy.answer, /\p{Script=Han}/u);
  }
});

test('local totals count only valid completed intervals and at most one review per record', () => {
  const start = '2024-01-01T12:00:00Z';
  const end = '2024-01-01T12:01:10Z';
  const old = {startedAt:start, endedAt:end};
  const reviewed = {...old, report:'original'};
  const sessions = [old, reviewed, {startedAt:start}, {startedAt:end, endedAt:start}];
  assert.deepEqual(practiceTotals([]), {finished:0, milliseconds:0, reviews:0});
  reviewed.report = 'regenerated';
  assert.deepEqual(practiceTotals(sessions), {finished:2, milliseconds:140000, reviews:1});
});

test('original interval checker uses the documented tie rules and standard I/O', () => {
  const exercise = practiceExamples.find(item => item.id === 'buffer');
  // Each fixture isolates a different comparison in the interval algorithm.
  const inputs = exercise.samples.map(sample => sample.input);
  for (const boundary of ['-8 -3 -6', '-5 -2 -2', '0 5', '5 0']) {
    assert.ok(inputs.includes(boundary), 'Missing interval boundary: ' + boundary);
  }
  for (const sample of exercise.samples) {
    const readings = sample.input.split(' ').map(Number);
    let best = [-Infinity, 0, 0];
    for (let first = 0; first < readings.length; first++) {
      let sum = 0;
      for (let last = first; last < readings.length; last++) {
        sum += readings[last];
        if (sum > best[0]) best = [sum, first, last];
      }
    }
    assert.equal(best.join(' '), sample.expected);
  }
});
