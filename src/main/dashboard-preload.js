'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dashboardAccount', {
  quit: () => ipcRenderer.send('dashboard-quit'),
  onReturnHome: callback => {
    const listener = () => callback();
    ipcRenderer.on('dashboard-return-home', listener);
    return () => ipcRenderer.removeListener('dashboard-return-home', listener);
  },
  logout: () => ipcRenderer.invoke('dashboard-logout'),
  manage: (action,data) => ipcRenderer.invoke('dashboard-manage',action,data),
  preferences: () => ipcRenderer.invoke('preference-info'),
  onShortcutsChanged: callback => {
    const listener = (_event, values) => callback(values.shortcuts);
    ipcRenderer.on('preferences-changed', listener);
    return () => ipcRenderer.removeListener('preferences-changed', listener);
  },
  onShortcutConflicts: callback => {
    const listener = (_event, actions) => callback(actions);
    ipcRenderer.on('shortcut-conflicts', listener);
    return () => ipcRenderer.removeListener('shortcut-conflicts', listener);
  },
  savePreferences: patch => ipcRenderer.invoke('dashboard-preferences',patch),
  setInterfaceLanguage: language => ipcRenderer.invoke('dashboard-interface-language', language),
  onInterfaceLanguage: callback => {
    const listener = (_event, language) => callback(language);
    ipcRenderer.on('interface-language-changed', listener);
    return () => ipcRenderer.removeListener('interface-language-changed', listener);
  },
  displayName: name => ipcRenderer.invoke('dashboard-display-name', name),
  startTutorial: () => ipcRenderer.invoke('dashboard-start-tutorial'),
  webDashboard: () => ipcRenderer.invoke('web-dashboard'),
  openPricing: () => ipcRenderer.invoke('open-pricing'),
  release: () => ipcRenderer.invoke('windows-release'),
  practice: id => ipcRenderer.invoke('dashboard-practice', id),
  openWorkspace: (mode, setup, preparationId) => ipcRenderer.invoke('dashboard-open-workspace', mode, setup, preparationId),
  phoneVoice: (action, sample) => ipcRenderer.invoke('phone-voice', action, sample),
  microphoneSettings: () => ipcRenderer.invoke('phone-microphone-settings'),
  journal: (action, ...args) => ipcRenderer.invoke('dashboard-journal', action, ...args),
  materials: (action, ...args) => ipcRenderer.invoke('dashboard-materials', action, ...args),
  audio: (action, deviceId) => ipcRenderer.invoke('dashboard-audio', action, deviceId),
  runPracticeSamples: (id, language, code) => ipcRenderer.invoke('dashboard-practice-samples', id, language, code),
});
