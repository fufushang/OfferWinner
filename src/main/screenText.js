'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

function validateScreenshot(jpeg) {
  if (typeof jpeg !== 'string' || jpeg.length > 4000000 || !jpeg.startsWith('/9j/') || !/^[A-Za-z0-9+/]+=*$/.test(jpeg)) {
    throw new Error('Invalid screenshot. Capture the screen again.');
  }
}
async function readScreenText(jpeg, signal) {
  validateScreenshot(jpeg);
  if (process.platform !== 'win32') throw new Error('Screenshot text recognition requires Windows.');
  const script = fs.readFileSync(path.join(__dirname, 'readScreenText.ps1'), 'utf8');
  const executable = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  return new Promise((resolve, reject) => {
    const child = execFile(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { timeout: 20000, signal, windowsHide: true, maxBuffer: 512 * 1024 }, (err, stdout) => {
        if (err) return reject(new Error(err.code === 2 ? 'Install an English OCR language pack in Windows Settings.' : 'Windows could not read this screenshot. Try a clearer capture.'));
        const text = stdout.trim();
        if (!text || text.length > 78000) return reject(new Error('Capture a readable screen with a single problem.'));
        resolve(text);
      });
    child.stdin.on('error', () => {}); // Process failure is reported by the completion callback.
    child.stdin.end(jpeg);
  });
}
module.exports = { readScreenText, validateScreenshot };
