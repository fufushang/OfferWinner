'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {checkAnswer} = require('../src/main/checkAnswer');
const runner = path.resolve(__dirname, '../src/main/check_answer.py');

test('rejects invalid answer-check payloads before starting a worker', async () => {
  for (const samples of [null, Array(7).fill({input:'',expected:''}), [{input:1,expected:''}]])
    await assert.rejects(checkAnswer({language:'python', code:'pass', preset:'stdio', samples}), /参数/);
});

const linuxTools = process.platform === 'linux' && ['bwrap','g++','python3'].every(tool =>
  spawnSync('which', [tool]).status === 0);
test('isolated compiler, judge and error reporting', {skip:!linuxTools}, () => {
  function check(language, code, preset, samples = []) {
    const proc = spawnSync('python3', ['-I', runner], {input:JSON.stringify({language, code, preset, samples}), encoding:'utf8'});
    assert.equal(proc.status, 0, proc.stderr);
    return JSON.parse(proc.stdout);
  }
  const cpp = check('cpp','class Solution {string convert(string s,int){return s;}};', 'zigzag');
  assert.equal(cpp.compiled,false);
  assert.match(cpp.diagnostic,/private/);
  assert.deepEqual(cpp.cases,[]);
  const wrong = check('cpp','class Solution {public:string convert(string s,int){return s;}};', 'zigzag');
  assert.deepEqual(wrong.cases.map(s=>s.passed), [false,false,true]);
  assert.equal(check('python','def f(:','stdio').compiled,false);
  const python = check('python','print(int(input())+1)','stdio',[{input:'4',expected:'5'},{input:'?',expected:'0'}]);
  assert.equal(python.cases[0].passed,true);
  assert.match(python.cases[1].error,/ValueError/);
});
