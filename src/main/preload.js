'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  initialLanguage: process.argv.includes('--offerwinner-zh') ? 'zh-CN' : 'en',
  preferences: () => ipcRenderer.invoke('preference-info'),
  onPreferences: cb => sub('preferences-changed',cb),
  setInterfaceLanguage: language => ipcRenderer.invoke('dashboard-interface-language', language),
  onInterfaceLanguage: cb => sub('interface-language-changed', cb),
  onOpenTutorial: cb => sub('open-tutorial',cb),
  testVisibility: () => ipcRenderer.invoke('test-visibility'),
  practiceAccess: () => ipcRenderer.invoke('practice-access'),
  startInterview: preparationId => ipcRenderer.invoke('interview-access', true, preparationId),
  interviewStatus: () => ipcRenderer.invoke('interview-access', false),
  stopInterview: () => ipcRenderer.invoke('interview-stop'),
  onPracticeLoginRequired: cb => sub('practice-login-required', cb),
  onAccountRefresh: cb => sub('account-refresh',cb),
  onGearAction: cb => sub('gear-action', cb),
  openDashboard: section => ipcRenderer.invoke('open-dashboard',section),
  webDashboard: () => ipcRenderer.invoke('web-dashboard'),
  openPricing: () => ipcRenderer.invoke('open-pricing'),
  hideAssistant: () => ipcRenderer.invoke('hide-assistant'),
  followPointer: enabled => ipcRenderer.invoke('overlay-follow', enabled),
  setWorkspaceView: (view,responseKeys,preview,menu,written) => ipcRenderer.invoke('workspace-view', view,responseKeys,preview,menu,written),
  updateWindowReady: () => ipcRenderer.invoke('update-window-ready'),
  account: (action, credentials) => ipcRenderer.invoke('account-action', action, credentials),
  ...(process.argv.includes('--interview-google-sign-in') ? {
    googleAccount: (action, referral, market) => ipcRenderer.invoke('account-google', action, referral, market),
  } : {}),
  reviewPractice: payload => ipcRenderer.invoke('review-practice', payload),
  checkAnswer: payload => ipcRenderer.invoke('check-answer', payload),
  captureDisplays: () => ipcRenderer.invoke('capture-displays'),
  capturePractice: () => ipcRenderer.invoke('practice-capture'),
  localCoding: payload => ipcRenderer.send('local-coding', payload),
  onCapturePractice: cb => sub('practice-capture', cb),
  closeWindow: () => ipcRenderer.send('close-window'),
  minimizeWelcome: () => ipcRenderer.send('minimize-welcome'),
  onOverlayPointer: (cb) => sub('overlay-pointer', cb),
  onOverlayUnavailable: (cb) => sub('overlay-unavailable', cb),
  onShortcutConflicts: cb => sub('shortcut-conflicts', cb),
  // Keep channel names private to this isolated bridge.
  getSettings: request('get-settings'),
  saveSettings: request('save-settings'),
  ensureMicPermission: request('ensure-mic-permission'),
  managedVoice: () => ipcRenderer.invoke('managed-voice'),
  translateSystemCaption: text => ipcRenderer.invoke('translate-system-caption', text),
  getScreenPermission: request('get-screen-permission'),
  openScreenSettings: request('open-screen-settings'),
  generateAnswer: input=>ipcRenderer.send('generate-answer',input),
  cancelGenerate: ()=>ipcRenderer.send('cancel-generate'),
  onHotkeyGenerate: listener=>sub('hotkey-generate',()=>listener()),
  ...Object.fromEntries(['Start','Question','Chunk','Done','Error'].map(kind=>[
    'onAnswer'+kind, listener=>sub('answer-'+kind.toLowerCase(),listener)
  ])),
});

function request(channel){
  return (...parameters)=>ipcRenderer.invoke(channel,...parameters);
}

function sub(channel, cb) {
  function h(_event,value){cb(value);}
  ipcRenderer.on(channel,h);
  return () => ipcRenderer.removeListener(channel, h);
}
