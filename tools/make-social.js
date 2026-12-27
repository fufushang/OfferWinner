'use strict';
const {app, BrowserWindow} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const kind = process.argv.includes('--gif') ? 'gif' : process.argv.includes('--screenshot') ? 'screenshot' : 'social';

async function socialPreview() {
  const win = new BrowserWindow({
    width: 1280, height: 640, frame: false, show: false, useContentSize: true,
    webPreferences: {sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false},
  });
  try {
    await win.loadFile(path.join(__dirname, 'social-preview.html'));
    await win.webContents.executeJavaScript('Promise.all([...document.images].map(img=>img.decode())).then(()=>document.fonts.ready).then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))');
    const image = await win.webContents.capturePage();
    const png = image.toPNG();
    if (png.readUInt32BE(16) !== 1280 || png.readUInt32BE(20) !== 640 || png.length >= 1000000) {
      throw Error('Unexpected social preview dimensions or file size');
    }
    fs.writeFileSync(path.join(__dirname, '../assets/social-preview.png'), png);
  } finally {
    win.destroy();
  }
}

if (kind === 'social') app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(() => kind === 'social' ? socialPreview() : require('../src/main/demoCapture').render(kind))
  .then(() => app.quit(), error => { console.error(error.message); app.exit(1); });
