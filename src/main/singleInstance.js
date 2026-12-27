'use strict';

const path = require('node:path');
const fs = require('node:fs');

function acquireInstance(app) {
  // Electron keys its lock by userData. All installations for this OS user
  // share the lock, including launches with an explicit Chromium profile.
  const profile = app.getPath('userData');
  const lockDir = path.join(app.getPath('appData'), 'interview-copilot', 'instance-lock');
  fs.mkdirSync(lockDir, {recursive: true});
  app.setPath('userData', lockDir);
  try {
    return app.requestSingleInstanceLock();
  } finally {
    app.setPath('userData', profile);
  }
}

function revealWindow(win) {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

module.exports = { acquireInstance, revealWindow };
