'use strict';

const {execFile} = require('node:child_process');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const runner = readFileSync(path.join(__dirname, 'check_answer.py'), 'utf8');
let running = false;

async function checkAnswer(request, locale = "zh-CN") {
  const message = (english, chinese) => locale === "en" ? english : chinese;
  const {language, code, preset, samples} = request || {};
  if (!['cpp', 'python'].includes(language) || typeof code !== 'string' || !code.trim() ||
      code.length > 60000 || !['zigzag', 'twoSum', 'stdio'].includes(preset) ||
      !Array.isArray(samples) || samples.length > 6 || samples.some(s =>
        !s || typeof s.input !== 'string' || typeof s.expected !== 'string' ||
        s.input.length > 2000 || s.expected.length > 2000)) throw Error(message('Invalid code check parameters', '校验参数无效'));
  if (running) throw Error(message('Another code check is running. Try again shortly.', '另一段代码正在校验，请稍后重试'));
  if (process.platform !== 'win32') throw Error(message('The code checker requires Windows and WSL.', '当前校验器需要 Windows 和 WSL'));
  running = true;
  try {
    return await new Promise((resolve, reject) => {
      const child = execFile(path.win32.join(process.env.SystemRoot, 'System32', 'wsl.exe'),
        ['-d', 'AlmaLinux-10', '--exec', '/usr/bin/python3', '-I', '-c', runner],
        {windowsHide:true, timeout:65000, maxBuffer:128 * 1024}, (err, stdout) => {
          if (err) return reject(Error(message('Could not start the checker or it timed out. Check WSL AlmaLinux-10, bubblewrap, g++ and Python 3.', '无法启动校验器或校验超时，请检查 WSL AlmaLinux-10、bubblewrap、g++ 和 Python 3')));
          try { resolve(JSON.parse(stdout)); }
          catch { reject(Error(message('The code checker returned an invalid result.', '校验器未返回有效结果'))); }
        });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({language, code, preset, samples}));
    });
  } finally { running = false; }
}
module.exports = {checkAnswer};
