'use strict';

const path = require('node:path');
const {app, BrowserWindow, ipcMain, dialog, globalShortcut,
  screen, desktopCapturer, systemPreferences, shell}=require('electron');

app.setName('OfferWinner');
// Preserve the existing profile when upgrading. Explicit test profiles always win.
if (app.getName()==='OfferWinner' && !app.commandLine.hasSwitch('user-data-dir')) {
  const legacy = path.join(app.getPath('appData'), 'interview-copilot');
  if (require('node:fs').existsSync(legacy) && require('node:fs').readdirSync(legacy).some(name => name !== 'instance-lock')) {
    app.setPath('userData', legacy);
    app.setPath('sessionData', legacy);
  }
}
const { acquireInstance, revealWindow } = require('./singleInstance');
if (!acquireInstance(app)) {
  app.exit(0);
  return;
}

const settingsStore = require('./settings');
const {voiceStore, validPhoneSetup} = require('./phone-voice');
const { bindOverlay, welcomeBounds } = require('./overlay');
const {openSpace,profileDirectory,canImportLegacy,migrateHistory} = require('./accountSpace');
let space, store;
const docs = require('./documents');
const llm = require('./llm');
const { translateCaption, validCaption } = require('./captionTranslation');
const {accountOrigin}=require('./accounts');
const {publicSettings,directVoiceHeaders}=require('./credentialBoundary');
if(process.platform==='win32' && process.env.LOCALAPPDATA && !process.env.INTERVIEW_ACCOUNT_ORIGIN &&
   app.getName()==='OfferWinner' && !app.commandLine.hasSwitch('user-data-dir')){
  const location=app.isPackaged?path.dirname(process.execPath):path.resolve(__dirname,'../..');
  const file=path.join(process.env.LOCALAPPDATA,'OfferWinner','private','desktop.json');
  const override=require('./localService').localService(file,location,require('../shared/beta.json').accountOrigin);
  if(override)process.env.INTERVIEW_ACCOUNT_ORIGIN=override;
}
const prompt=require('./prompt');
const {PROVIDERS}=require('./config');
const windowsUpdate = require('./windowsUpdate');
const googleSignIn = require('../shared/beta.json').googleSignIn === true;
const managedAI = process.env.INTERVIEW_MANAGED_AI !== '0' && require('../shared/beta.json').managedAI === true;

function resolveProvider(settings) {
  const candidate=Object.hasOwn(PROVIDERS,settings.provider)?settings.provider:'gemini';
  const id=managedAI?'deepseek':candidate;
  const entry=PROVIDERS[id];
  const {label,type,baseURLField,keyField,modelField,defaultModel,fallbacks}=entry;
  const selected=String(settings[modelField]||'').trim()||defaultModel;
  const needsKey=Boolean(!managedAI&&keyField);
  return {id,label,type,needsKey,
    models:managedAI?[defaultModel]:Array.from(new Set([selected,...fallbacks])),
    baseURL:(baseURLField&&settings[baseURLField])||entry.baseURL,
    apiKey:needsKey?settings[keyField]||'':'',
    streamFn:(type==='gemini'?require('./gemini'):require('./openaiCompat')).generateAnswerStream,
  };
}

let mainWindow = null;
app.on('second-instance', () => {
  if (!mainWindow && currentSettings) createWindow();
  const win = mainWindow?.workspaceView === 'dashboard' ? dashboardWindow : mainWindow;
  if (win) revealWindow(win);
});
let accounts;
let currentSettings;
function interfaceMessage(english, chinese) {
  return currentSettings?.interfaceLanguage === 'zh-CN' ? chinese : english;
}
let googleAttempt;
const preferences = require('./preferences');
let overlayController;
let accountWork = Promise.resolve();
function serialAccount(work) {
  const requested = space;
  const result = accountWork.then(() => {
    if (space !== requested) throw Error('Account changed.');
    return work();
  });
  accountWork = result.catch(()=>{});
  return result;
}
function assertCurrent(requested) {
  if (!requested?.user || requested !== space || requested.controller.signal.aborted) throw Error('Account changed.');
}
function scopedProvider(requested, send) {
  return (body, signal) => {
    assertCurrent(requested);
    const ownerSignal = requested.controller.signal;
    return send(body, signal ? AbortSignal.any([ownerSignal,signal]) : ownerSignal);
  };
}
async function requirePracticeAccount() {
  const requested = space;
  const user = await serialAccount(() => accounts('account'));
  if (!user?.email || !requested.user || user.storageId !== requested.user.storageId) {
    if (space === requested && requested.user) selectAccount(null);
    else if (space === requested) mainWindow?.webContents.send('practice-login-required');
    throw new Error(interfaceMessage('Please sign in or create an account before practising.', '请先注册或登录，再使用笔试或面试练习。'));
  }
  assertCurrent(requested);
  return user.email;
}
function rendererSettings() {
  return publicSettings(currentSettings,managedAI);
}

ipcMain.handle('managed-voice', async event => {
  if (!managedAI || !event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame) {
    throw Error('Invalid transcription request.');
  }
  const requested = space;
  assertCurrent(requested);
  const ticket = await accounts.voice();
  assertCurrent(requested);
  return ticket;
});

ipcMain.handle('translate-system-caption', async (event, text) => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame ||
      !currentSettings?.translateSystemCaptions || currentSettings.sttLanguage !== 'en-US' ||
      !validCaption(text)) throw Error('Invalid caption translation request.');
  const requested = space;
  assertCurrent(requested);
  if (requested.translations >= 2) throw Error('Caption translation is busy.');
  requested.translations++;
  try {
    const provider = resolveProvider(currentSettings);
    if (!managedAI) await requirePracticeAccount();
    if (provider.needsKey && !provider.apiKey) throw Error('Missing model credentials.');
    return await translateCaption(provider, text, {
      signal: AbortSignal.any([requested.controller.signal,AbortSignal.timeout(12000)]),
      managedRequest: managedAI ? scopedProvider(requested,accounts.translateCaption) : undefined,
    });
  } catch {
    throw Error('Caption translation is unavailable.');
  } finally {
    requested.translations--;
  }
});
ipcMain.handle('practice-access', async event => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw Error('Invalid window');
  await requirePracticeAccount();
  return true;
});
ipcMain.handle('interview-access', async (event, start, preparationId, ...args) => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame || typeof start !== 'boolean' || args.length ||
      (preparationId !== undefined && (!start || typeof preparationId !== 'string' || !/^[a-f\d-]{36}$/.test(preparationId)))) {
    throw Error('Invalid interview request.');
  }
  const requested = space;
  assertCurrent(requested);
  if (start) {
    await requested.materials?.refresh();
    assertCurrent(requested);
  }
  const resume = start && store.resumeFor(requested.user.email, preparationId);
  const grant = await accounts.interviewAccess(start);
  assertCurrent(requested);
  if (grant.email !== requested.user.email) throw Error('Account changed.');
  // A hidden interview toolbar must keep its trial heartbeat on schedule.
  if (!event.sender.isDestroyed()) event.sender.setBackgroundThrottling(!accounts.hasTrial?.());
  return start ? {...grant,resumeName:resume?.name || '',syncState:requested.materials?.status()} : grant;
});
ipcMain.handle('interview-stop', (event, ...args) => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame || args.length) {
    throw Error('Invalid interview request.');
  }
  event.sender.setBackgroundThrottling(true);
  return accounts.stopInterview();
});
function announcePreferences() {
  const values=preferences.selectPreferences(currentSettings);
  mainWindow?.webContents.send('preferences-changed',values);
  dashboardWindow?.webContents.send('preferences-changed',values);
}
function selectAccount(user, legacy = false) {
  if (user && !user.storageId) throw Error(interfaceMessage('The account service needs an update. Please try again later.', '账号服务版本过旧，请升级服务后登录。'));
  const changed = !space || space.user?.storageId !== user?.storageId;
  const next = changed ? openSpace(user,legacy) : space;
  const values = {...preferences.defaults,...preferences.validate(preferences.migratePreferences(user?.preferences || {}))};
  if (changed) {
    const previous = mainWindow;
    space?.controller.abort();
    activeGen?.controller.abort();
    activeGen = null;
    space = next;
    store = space.store;
    currentSettings = {...space.settings,...values,preferenceOwner:user?.email || ''};
    if (user && managedAI && accounts.materials) {
      next.materials = require('./materialsSync').syncLibrary(next, accounts, () => currentSettings,
        context => { assertCurrent(next); currentSettings = saveSettings(context); });
      next.materials.refresh().catch(() => {});
    }
    if (previous) {
      const dashboard = dashboardWindow;
      dashboardWindow = undefined;
      dashboard?.destroy();
      createWindow(previous);
      registerHotkey();
    }
    return;
  }
  if (!user || JSON.stringify(preferences.selectPreferences(currentSettings)) === JSON.stringify(values)) return;
  Object.assign(currentSettings,values);
  overlayController?.configure(values.shortcuts,false);
  announcePreferences();
}
function forgetDeletedVoice() {
  if (space.user) voiceStore(space.directory,space.user.email,'delete');
}
function saveSettings(patch) {
  if (!space.user) throw Error('Sign in before saving settings.');
  return settingsStore.save({...preferences.selectPreferences(currentSettings),...patch,preferenceOwner:space.user.email},space.directory);
}
async function finishBeforeSignOut() {
  const win = mainWindow;
  if (!space.user || !win || win.isDestroyed()) return;
  activeGen?.controller.abort();
  // The old renderer owns the IndexedDB transaction. Finalize it before
  // destroying the partition's views and disconnecting the phone timeline.
  await win.webContents.executeJavaScript(`(async () => {
    if (state.listening || listeningRun) await stopListening();
    if (activePractice && !practiceRecordingUpdate) await finishPracticeRecording();
  })()`).catch(()=>{});
}
async function savePreferences(partial) {
  const patch=preferences.validate(preferences.selectPreferences(partial));
  const changed=Object.keys(patch).some(k=>JSON.stringify(patch[k])!==JSON.stringify(currentSettings[k]));
  const old=currentSettings.shortcuts || preferences.defaults.shortcuts;
  if(changed && patch.shortcuts) overlayController.configure(patch.shortcuts);
  try {
    if(changed && currentSettings.preferenceOwner) {
      const saved=await accounts('preferences',patch);
      Object.assign(partial,preferences.validate(preferences.migratePreferences(saved.preferences)));
    }
    currentSettings=saveSettings(partial);
  } catch(error) {
    if(changed && patch.shortcuts) overlayController.configure(old,false);
    throw error;
  }
  if(changed) {
    if(partial.shortcuts) overlayController.configure(partial.shortcuts,false);
    announcePreferences();
  }
  if(Object.hasOwn(partial,'hotkey')) registerHotkey();
}
let activeGen = null; // { id, controller }

function protectWindow(win) {
  win.setContentProtection(true);
  if (process.platform === 'win32') {
    // Windows may clear display affinity when a hidden Electron window is shown.
    win.on('show', () => win.setContentProtection(true));
  }
}

function createWindow(previous) {
  const smoke = !!process.env.INTERVIEW_SMOKE;
  mainWindow = new BrowserWindow({
    ...welcomeBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea),
    show: false,
    frame: false,
    transparent: true,
    alwaysOnTop: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#00000000',
    title: currentSettings.displayName + ' · Practice notebook',
    webPreferences: {
      partition: space.partition,
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [
        ...(googleSignIn ? ['--interview-google-sign-in'] : []),
        ...(currentSettings.interfaceLanguage === 'zh-CN' ? ['--offerwinner-zh'] : []),
      ],
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const created = mainWindow;
  // A signed-out window has no automatic dashboard transition to wait for.
  // It should still offer updates if the saved credentials cannot be restored.
  created.updateWindowReady = !space.user;
  previous?.destroy();
  setupWorkspaceSession(created.webContents.session);
  mainWindow.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.on('page-title-updated', event => event.preventDefault());

  protectWindow(mainWindow);
  // Native close (including Alt+F4) must follow the same path as Quit.
  created.on('close', event => {
    if (created !== mainWindow || created.exitApproved || created.webContents.isCrashed() ||
        !['compact','expanded'].includes(created.workspaceView)) return;
    event.preventDefault();
    revealWindow(created);
    created.webContents.send('gear-action', 'quit');
  });
  mainWindow.webContents.on('render-process-gone', () => {
    if (created === mainWindow) accounts.stopInterview().catch(() => {});
  });
  overlayController = bindOverlay(mainWindow, globalShortcut, screen,currentSettings.shortcuts);
  mainWindow.on('shortcut-conflicts', actions => {
    mainWindow?.webContents.send('shortcut-conflicts', actions);
    dashboardWindow?.webContents.send('shortcut-conflicts', actions);
  });
  const unavailable = overlayController.unavailable;
  mainWindow.webContents.once('did-finish-load', () => {
    if (created !== mainWindow) return;
    if (unavailable.length) mainWindow.webContents.send('overlay-unavailable', unavailable);
    if (!smoke) mainWindow.show();
  });
  const loadWorkspace = () => {
    if (created === mainWindow) created.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  };
  if (space.migrate) {
    migrateHistory(space).catch(() => {
      dialog.showErrorBox(interfaceMessage('Session migration incomplete', '历史记录迁移未完成'), interfaceMessage('Your previous records remain on this device. Migration will retry on the next startup.', '旧记录仍保存在本机，下次启动时将重试。'));
    }).finally(loadWorkspace);
  } else loadWorkspace();

  if(smoke || process.env.INTERVIEW_SCREENSHOT || process.env.INTERVIEW_GIF){
    const contents=created.webContents;
    contents.once('did-fail-load',()=>app.exit(1));
    contents.once('did-finish-load',async()=>{
      try {
        if(!smoke)await require('./demoCapture').render(process.env.INTERVIEW_GIF?'gif':'screenshot');
        app.quit();
      } catch { app.exit(1); }
    });
  }

  mainWindow.on('closed', () => {
    if (created !== mainWindow) return;
    if (accounts.hasTrial?.()) accounts.stopInterview().catch(() => {});
    googleAttempt?.abort();
    mainWindow = null;
    dashboardWindow?.close();
  });
}

// Limit capture requests and voice sockets to the active account partition.
function setupWorkspaceSession(targetSession) {
  const origin = new URL(managedAI ? accountOrigin() : 'https://api.deepgram.com');
  origin.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  const voicePath = managedAI ? '/managed/voice' : '/v1/listen';
  targetSession.webRequest.onBeforeRequest({ urls: ['ws://*/*','wss://*/*'] }, (request, callback) => {
    const url = new URL(request.url);
    callback({ cancel: url.origin !== origin.origin || url.pathname !== voicePath });
  });
  if(!managedAI){
    targetSession.webRequest.onBeforeSendHeaders({urls:['wss://api.deepgram.com/v1/listen*']},(request,callback)=>{
      const client=mainWindow?.webContents;
      const id=client && !client.isDestroyed() && client.session===targetSession ? client.id : null;
      callback(directVoiceHeaders(request,id,currentSettings?.deepgramApiKey));
    });
  }
  targetSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      if (!request.frame || !request.audioRequested ||
          ![mainWindow?.webContents.mainFrame, dashboardWindow?.webContents.mainFrame].includes(request.frame)) {
        callback({});
        return;
      }
      const available=await desktopCapturer.getSources({types:['screen']}).catch(()=>[]);
      const [source]=available;
      callback(source?{audio:'loopback',video:source}:{});
    },
    { useSystemPicker: false },
  );
}

let answerShortcut;
function registerHotkey() {
  if(answerShortcut)globalShortcut.unregister(answerShortcut);
  answerShortcut=null;
  const accelerator=currentSettings.hotkey||'Control+A';
  const generate=()=>{
    if(!mainWindow||mainWindow.workspaceView==='dashboard')return;
    mainWindow.webContents.send('hotkey-generate');
  };
  try {
    if(!globalShortcut.register(accelerator,generate))return false;
    answerShortcut=accelerator;
    return true;
  }catch{return false;}
}

// ---------- IPC ----------
ipcMain.handle('test-visibility',async event=>{
  const win=mainWindow;
  if(event.senderFrame!==win?.webContents.mainFrame)throw Error('Invalid window');
  win.hide();
  await new Promise(resolve=>setTimeout(resolve,900));
  if(!win.isDestroyed())win.showInactive();
});

ipcMain.handle('hide-assistant', event => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw new Error('Invalid window');
  if (!overlayController.canShow()) throw new Error('Show/hide shortcut is unavailable.');
  mainWindow.hide();
});

let dashboardWindow;
ipcMain.handle('update-window-ready', (event, ...args) => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame || args.length) throw Error('Invalid window');
  mainWindow.updateWindowReady = true;
});
ipcMain.handle('dashboard-display-name', (event, name) => {
  if (!event.senderFrame || event.senderFrame !== dashboardWindow?.webContents.mainFrame) throw Error('Invalid window');
  if (name === undefined) return currentSettings.displayName;
  if (typeof name !== 'string' || name.length > 48 || /[\p{Cc}\p{Bidi_Control}]/u.test(name)) {
    throw Error('Enter an application name of up to 48 characters.');
  }
  return serialAccount(() => {
    const displayName = name.trim() || settingsStore.DEFAULTS.displayName;
    currentSettings = saveSettings({ displayName });
    mainWindow?.setTitle(displayName + ' · Practice notebook');
    dashboardWindow?.setTitle('Dashboard · ' + displayName);
    return displayName;
  });
});
ipcMain.handle('dashboard-start-tutorial', async event => {
  const workspace = mainWindow;
  if (!event.senderFrame || event.senderFrame !== dashboardWindow?.webContents.mainFrame || !workspace) {
    throw Error('Invalid window');
  }
  if (await workspace.webContents.executeJavaScript('inSession')) return false;
  if (workspace!==mainWindow || event.senderFrame!==dashboardWindow?.webContents.mainFrame) throw Error('Invalid window');
  workspace.tutorialDashboard=dashboardWindow;
  if (workspace.workspaceView !== 'dashboard') revealWindow(workspace);
  workspace.webContents.send('open-tutorial');
  return true;
});
ipcMain.handle('preference-info',(event)=>{
  if (![mainWindow?.webContents.mainFrame,dashboardWindow?.webContents.mainFrame].includes(event.senderFrame) || !event.senderFrame) throw Error('Invalid window');
  return {schema:preferences.schema,values:{...preferences.defaults,...preferences.selectPreferences(currentSettings)},platform:process.platform,
    unavailable:overlayController.unavailable,conflicts:overlayController.unavailableActions};
});
ipcMain.handle('dashboard-preferences',(event,patch)=>{
  if(event.senderFrame!==dashboardWindow?.webContents.mainFrame) throw Error('Invalid window');
  return serialAccount(async()=>{await savePreferences(preferences.validate(patch));return preferences.selectPreferences(currentSettings);});
});
ipcMain.handle('dashboard-interface-language', (event, language) => {
  if (!event.senderFrame || ![mainWindow?.webContents.mainFrame, dashboardWindow?.webContents.mainFrame].includes(event.senderFrame) ||
      !['en', 'zh-CN'].includes(language)) throw new Error('Invalid interface language.');
  return serialAccount(() => {
    const patch = {interfaceLanguage: language};
    const guestSettings = settingsStore.save(patch, profileDirectory(app.getPath('userData'), null));
    currentSettings = space.user ? saveSettings(patch) : guestSettings;
    mainWindow?.emit('interface-language-changed', language);
    mainWindow?.webContents.send('interface-language-changed', language);
    dashboardWindow?.webContents.send('interface-language-changed', language);
  });
});
ipcMain.handle('windows-release', async event=>{
  if(event.senderFrame!==dashboardWindow?.webContents.mainFrame) throw Error('Invalid window');
  return windowsUpdate.releaseInfo(app.getVersion());
});
ipcMain.handle('web-dashboard', (event, ...args) => {
  if (!event.senderFrame || args.length ||
      ![mainWindow?.webContents.mainFrame, dashboardWindow?.webContents.mainFrame].includes(event.senderFrame)) {
    throw Error('Invalid account page request');
  }
  const route = currentSettings.interfaceLanguage === 'en' ? '/en/my-account' : '/my-account';
  return shell.openExternal(new URL(route, accountOrigin()).href);
});
ipcMain.handle('open-pricing', (event, ...args) => {
  if (!event.senderFrame || args.length ||
      ![mainWindow?.webContents.mainFrame, dashboardWindow?.webContents.mainFrame].includes(event.senderFrame)) {
    throw Error('Invalid pricing page request.');
  }
  const market = typeof space !== 'undefined' && space?.user?.market;
  const route = (market ? market === 'intl' : currentSettings.interfaceLanguage === 'en') ? '/en/pricing' : '/pricing?lang=zh';
  return shell.openExternal(new URL(route, accountOrigin()).href);
});
ipcMain.handle('dashboard-manage', async (event, action, data) => {
  if (event.senderFrame !== dashboardWindow?.webContents.mainFrame ||
      !['change-password','delete-account','billing','demo-checkout','demo-confirm','demo-usage','support','support-ticket','support-reply','affiliate','affiliate-usd','affiliate-withdraw'].includes(action)) throw new Error('Invalid dashboard request');
  if (action === 'affiliate-withdraw') {
    const valid = typeof data?.contact === 'string' && (data.currency === 'USD'
      ? Object.keys(data).length === 3 && ['wise','paypal'].includes(data.method) &&
        /^[^@\s]{1,64}@[^@\s]{1,180}\.[a-z]{2,20}$/i.test(data.contact)
      : Object.keys(data).length === 1 && /^[a-zA-Z0-9_-]{5,32}$/.test(data.contact));
    if (!valid) throw new Error('Invalid payout contact');
  }
  if (action === 'affiliate-usd' && data !== undefined) throw new Error('Unexpected wallet payload');
  const result = await serialAccount(async()=>{
    const value = await accounts(action,data);
    if (action === 'delete-account') { await finishBeforeSignOut(); forgetDeletedVoice(); selectAccount(null); }
    return value;
  });
  if (['demo-confirm','demo-usage'].includes(action)) mainWindow?.webContents.send('account-refresh');
  return result;
});
ipcMain.on('dashboard-quit', (event, ...args) => {
  if (!event.senderFrame || event.senderFrame !== dashboardWindow?.webContents.mainFrame ||
      args.length || !dashboardWindow.isVisible()) return;
  // The workspace close handler keeps the confirmation guard for active sessions.
  mainWindow?.close();
});
ipcMain.handle('dashboard-logout', async event => {
  if (event.senderFrame !== dashboardWindow?.webContents.mainFrame) throw new Error('Invalid window');
  await serialAccount(async()=>{await accounts('logout');await finishBeforeSignOut();selectAccount(null);});
});
ipcMain.handle('open-dashboard', async (event,section) => {
  const workspace = mainWindow;
  const shortcutSection = typeof section === 'string' && section.startsWith('shortcuts/') &&
    Object.hasOwn(preferences.schema.shortcuts, section.slice('shortcuts/'.length));
  if (!event.senderFrame || event.senderFrame !== workspace?.webContents.mainFrame ||
      (section !== undefined && !shortcutSection && !['home','pricing','profile/preferences','versions','interviews','shortcuts','language'].includes(section))) {
    throw new Error('Invalid dashboard request');
  }
  // Returning from a session is local navigation. Account changes destroy the
  // old dashboard, and starting another session still checks access separately.
  const home = dashboardWindow;
  if (section === 'home' && workspace.workspaceView === 'dashboard' &&
      home && !home.isDestroyed() && home.workspaceOwner === workspace &&
      !home.webContents.isCrashed() && !home.webContents.isLoadingMainFrame()) {
    home.webContents.send('dashboard-return-home');
    revealWindow(home);
    workspace.hide();
    return;
  }
  const user = await serialAccount(async()=>{const u=await accounts('account'); selectAccount(u);return u;}).catch(()=>null);
  if (workspace !== mainWindow) return;
  const landing = workspace.workspaceView === 'dashboard';
  if (!user?.email) throw new Error('Could not verify your sign-in.');
  const previous = dashboardWindow;
  const win = new BrowserWindow({
    width: 1280, height: 820, show: false, autoHideMenuBar: true, backgroundColor: '#faf8f1',
    skipTaskbar: process.platform === 'win32',
    title: 'Dashboard · ' + currentSettings.displayName,
    webPreferences: {session:workspace.webContents.session, preload: path.join(__dirname,'dashboard-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false},
  });
  protectWindow(win);
  win.on('page-title-updated', event => event.preventDefault());
  dashboardWindow = win;
  previous?.close();
  const releaseOrigin=accountOrigin();
  let loaded = false;
  win.on('closed', () => {
    if (dashboardWindow !== win) return;
    dashboardWindow = undefined;
    if (loaded && mainWindow?.workspaceView === 'dashboard') mainWindow.close();
  });
  win.webContents.setWindowOpenHandler(({url}) => {
    const target = new URL(url);
    if(target.origin===releaseOrigin && /^\/downloads\/(windows|windows-setup\.exe|offerwinner\.zip|windows-legacy|windows-\d{1,6}\.\d{1,6}\.\d{1,6}|windows-installer)$/.test(target.pathname) && !target.username && !target.password && !target.search && !target.hash){
      shell.openExternal(target.href).catch(()=>{});
      return {action:'deny'};
    }
    return {action:'deny'};
  });
  win.webContents.on('will-navigate', event => event.preventDefault());
  try {
    await win.loadFile(path.join(__dirname, '..', 'renderer', 'dashboard.html'), {
      hash: section || 'home',
      query: {name: user?.email?.split('@')[0] || '', email: user?.email || '',releaseOrigin,version:app.getVersion(),
        interfaceLanguage: currentSettings.interfaceLanguage},
    });
    if (dashboardWindow !== win) return;
    loaded = true;
    win.workspaceOwner = workspace;
    revealWindow(win);
    if (landing && workspace.workspaceView === 'dashboard') workspace.hide();
  } catch (error) {
    if (dashboardWindow !== win || workspace !== mainWindow || win.isDestroyed()) return;
    win.close();
    throw error;
  }
});
async function openDashboardPractice(dashboard, workspace, mode, exampleId, preparation) {
  const scope = preparation ? ', ' + JSON.stringify(preparation) : '';
  const opened = await workspace.webContents.executeJavaScript(
    `openPracticeWorkspace(${JSON.stringify(mode)}, ${JSON.stringify(exampleId ?? null)}${scope})`, true);
  if (opened !== true || dashboard !== dashboardWindow || workspace !== mainWindow) return false;
  dashboard.hide();
  revealWindow(workspace);
  return true;
}

ipcMain.handle('phone-voice', (event, action, sample) => {
  if (!event.senderFrame || event.senderFrame !== dashboardWindow?.webContents.mainFrame) throw Error('Invalid window');
  return serialAccount(async () => {
    const user = await accounts('account');
    if (!user?.email || event.senderFrame !== dashboardWindow?.webContents.mainFrame) throw Error('Invalid account');
    if (space.user?.storageId !== user.storageId) throw Error('Account changed.');
    return voiceStore(space.directory, user.email, action, sample);
  });
});
ipcMain.handle('phone-microphone-settings', (event,...args) => {
  if (!event.senderFrame || event.senderFrame !== dashboardWindow?.webContents.mainFrame || args.length) throw Error('Invalid window');
  if (process.platform === 'win32') return shell.openExternal('ms-settings:privacy-microphone');
  if (process.platform === 'darwin') return shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  throw Error('Allow microphone access in your system privacy settings.');
});
ipcMain.handle('dashboard-open-workspace', async (event, mode, setup, preparationId) => {
  const dashboard = dashboardWindow;
  const workspace = mainWindow;
  if (!event.senderFrame || event.senderFrame !== dashboard?.webContents.mainFrame ||
      !workspace || !['written', 'interview-audio', 'interview-silent','interview-phone'].includes(mode) ||
      (preparationId !== undefined && (mode === 'written' || typeof preparationId !== 'string' || !/^[a-f\d-]{36}$/.test(preparationId))) ||
      (mode === 'interview-phone' ? !validPhoneSetup(setup) : setup !== undefined)) {
    throw new Error('Invalid workspace request');
  }
  const owner = await requirePracticeAccount();
  if (dashboard !== dashboardWindow || workspace !== mainWindow) return false;
  await space.materials?.ready();
  if (dashboard !== dashboardWindow || workspace !== mainWindow) return false;
  const p = preparationId && store.preparation(owner,preparationId);
  const scope = p && {id:p.id,email:owner,label:p.company+' · '+p.position};
  if (mode === 'interview-phone') {
    const user = await serialAccount(() => accounts('account'));
    if (!user?.email || dashboard !== dashboardWindow || workspace !== mainWindow) return false;
    const self = setup.other && voiceStore(space.directory, user.email, 'read')?.vector;
    return openDashboardPractice(dashboard, workspace, mode, {device:setup.device, self, other:setup.other, email:user.email},scope);
  }
  return openDashboardPractice(dashboard, workspace, mode, null,scope);
});

ipcMain.handle('dashboard-journal', async (event, action, ...args) => {
  const dashboard = dashboardWindow;
  const workspace = mainWindow;
  const id = args[0];
  const validId = typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[\p{Cc}]/u.test(id);
  const valid = ['list', 'start', 'finish'].includes(action) ? !args.length :
    ['session','delete'].includes(action) ? validId && args.length === 1 :
    action === 'export' ? validId && args.length === 2 && ['md', 'json'].includes(args[1]) :
    action === 'review' && validId && args.length === 2 && typeof args[1] === 'boolean';
  if (!event.senderFrame || event.senderFrame !== dashboard?.webContents.mainFrame || !workspace || !valid) {
    throw Error('Invalid session journal request');
  }
  const owner=await requirePracticeAccount();
  if (dashboard !== dashboardWindow || workspace !== mainWindow) throw Error('The session journal is no longer available.');
  const parameters = JSON.stringify([action, ...args]);
  const result=await workspace.webContents.executeJavaScript(`dashboardPracticeJournal(...${parameters})`);
  if (action==='list' && result.sessions.some(s=>!s.title && s.preparationId)) {
    const plans=new Map(store.preparations(owner).map(p=>[p.id,p.company+' · '+p.position]));
    for (const s of result.sessions) if (!s.title) s.title=plans.get(s.preparationId);
  }
  return result;
});
ipcMain.handle('dashboard-audio', (event, action, deviceId) => {
  const workspace = mainWindow;
  const choosingInput = action === 'microphone' || action === 'system';
  if (!event.senderFrame || event.senderFrame !== dashboardWindow?.webContents.mainFrame || !workspace ||
      !['load', 'microphone', 'system', 'pause', 'resume', 'retry-microphone', 'retry-system'].includes(action) ||
      (choosingInput ? (typeof deviceId !== 'string' || deviceId.length > 256 || /[\p{Cc}]/u.test(deviceId)) :
        deviceId !== undefined)) throw new Error('Invalid audio settings request');
  // Resume can open the system loopback, which Chromium requires to be user-initiated.
  const args = JSON.stringify([action, deviceId]);
  return workspace.webContents.executeJavaScript(`dashboardAudio(...${args})`, action === 'resume' || action.startsWith('retry-'));
});
ipcMain.handle('overlay-follow', (event, enabled, ...rest) => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame ||
      (typeof enabled !== 'boolean' && enabled !== 'drag') || rest.length) throw new Error('Invalid overlay follow request');
  return overlayController.followPointer(enabled);
});
ipcMain.handle('workspace-view', (event, view, responseKeys, preview, menu = false, written = false) => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame ||
      typeof menu !== 'boolean' || typeof written !== 'boolean' ||
      !['welcome','dashboard','compact','expanded'].includes(view)) throw new Error('Invalid workspace view');
  const win = mainWindow;
  const previousView = win.workspaceView;
  // A session refresh must not move a dragged login window or re-round its
  // coordinates at fractional display scaling.
  if (view === 'welcome' && previousView === 'welcome') {
    const before = win.getBounds();
    const area = screen.getDisplayMatching(before).workArea;
    const next = welcomeBounds(area, before);
    if (before.x !== next.x || before.y !== next.y) win.setPosition(next.x, next.y);
    return;
  }
  if (view === 'compact' || view === 'expanded') dashboardWindow?.hide();
  win.workspaceView = view;
  win.emit('response-keys', view === 'expanded' && responseKeys === true);
  win.setSkipTaskbar(view !== 'welcome');
  const overlay = view === 'compact' || view === 'expanded';
  if (view === 'dashboard') {
    win.setAlwaysOnTop(false);
    if (win.tutorialDashboard && win.tutorialDashboard===dashboardWindow && !dashboardWindow.isDestroyed()) {
      win.hide();
      revealWindow(dashboardWindow);
    }
    win.tutorialDashboard=null;
    return;
  }
  if (win.isResizable() !== overlay) win.setResizable(overlay);
  if (win.isMaximizable() !== overlay) win.setMaximizable(overlay);
  if (win.isFullScreenable() !== overlay) win.setFullScreenable(overlay);
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  const previous = overlayController.geometry.getBounds();
  const positioned = ['compact', 'expanded'].includes(previousView);
  // The menu shares one native window. Keep the assistant anchored when the
  // menu opens, including after dragging the pair to another display.
  const dockWidth = 336; // 328px settings panel + 8px gap in overlay.css
  const lastDock = positioned ? win.menuDock : null;
  const oldWidth = previous.width - (lastDock ? dockWidth : 0);
  const anchor = previous.x + (lastDock === 'left' ? dockWidth : 0);
  const expanded = view === 'expanded';
  const keepSize = previousView === 'expanded' && Boolean(win.writtenWorkspace) === written;
  win.writtenWorkspace = written;
  const defaultWidth = Math.min(written ? 680 : 560, Math.floor(area.width * 0.5));
  const defaultHeight = Math.min(written ? 820 : 620, Math.floor(area.height * 0.9));
  const bodyWidth = Math.min(area.width, expanded
    ? Math.max(400, keepSize ? oldWidth : defaultWidth) : 448);
  const height = expanded
    ? Math.min(area.height, Math.max(368, keepSize ? previous.height : defaultHeight))
    : (preview === true ? 116 : 52);
  const center = positioned ? anchor + oldWidth / 2 : area.x + area.width / 2;
  const left = Math.round(center - bodyWidth / 2);
  win.menuDock = expanded && menu && area.width >= bodyWidth + dockWidth
    ? (left + bodyWidth + dockWidth > area.x + area.width && center > area.x + area.width / 2 ? 'left' : 'right')
    : null;
  const extra = win.menuDock ? dockWidth : 0;
  const width = bodyWidth + extra;
  const bounds = view === 'welcome' ? welcomeBounds(area) : {
    x: Math.max(area.x, Math.min(area.x + area.width - width, left - (win.menuDock === 'left' ? extra : 0))),
    y: Math.max(area.y, Math.min(area.y + area.height - height, positioned ? previous.y : area.y + 16)),
    width, height,
  };
  win.setMinimumSize(overlay ? Math.min(area.width, (expanded ? 400 : 360) + extra) : 1,
    overlay ? Math.min(area.height, expanded ? 368 : height) : 1);
  if (overlay) overlayController.geometry.setBounds(bounds);
  else win.setBounds(bounds);
  if (previousView === 'dashboard') revealWindow(win);
  // Restore the toolbar level after resizing the native frame. The login
  // window stays at the normal desktop level, including after sign-out.
  if (overlay && process.platform === 'win32') win.setAlwaysOnTop(true, 'pop-up-menu');
  else win.setAlwaysOnTop(overlay);
  if (view === 'welcome') dashboardWindow?.close();
  return win.menuDock;
});

ipcMain.handle('account-action', (event, action, credentials) => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw new Error('Invalid window');
  if (['register','login'].includes(action) && space.user) throw Error('Sign out before switching accounts.');
  if (['register','login','logout','delete-account'].includes(action)) googleAttempt?.abort();
  return serialAccount(async()=>{
    if (action === 'register') {
      const market = credentials?.market || (currentSettings.interfaceLanguage === 'en' ? 'intl' : 'cn');
      if (!['cn','intl'].includes(market)) throw Error('Invalid purchase market');
      credentials = {...credentials, market};
    }
    const result=await accounts(action,credentials);
    if (['logout','delete-account'].includes(action)) await finishBeforeSignOut();
    if (action === 'delete-account') forgetDeletedVoice();
    if(['register','login','account','logout','delete-account'].includes(action)) {
      selectAccount(result);
      if (dashboardWindow && ['register','login','logout','delete-account'].includes(action)) dashboardWindow.close();
    }
    return result;
  });
});

ipcMain.handle('account-google', async (event, action, referral = '', market = '') => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame) throw new Error('Invalid window');
  if (!googleSignIn) throw new Error('Google sign-in is disabled.');
  if (action === 'cancel') {
    googleAttempt?.abort();
    return;
  }
  if (action !== 'login' && action !== 'link') throw new Error('Invalid Google sign-in request.');
  if (googleAttempt) throw new Error('Google sign-in is already in progress.');
  const attempt = new AbortController();
  googleAttempt = attempt;
  try {
    if (typeof referral !== 'string' || (referral && !/^[a-f0-9]{16}$/.test(referral))) throw new Error('Invalid referral code.');
    if (!['','cn','intl'].includes(market)) throw Error('Invalid purchase market');
    const user = await accounts.google(action, url => shell.openExternal(url), attempt.signal, referral,
      market || (currentSettings.interfaceLanguage === 'en' ? 'intl' : 'cn'));
    return await serialAccount(() => {
      if (attempt.signal.aborted) throw new Error('Google sign-in was cancelled.');
      selectAccount(user);
      if (action === 'login') dashboardWindow?.close();
      return user;
    });
  } finally {
    googleAttempt = undefined;
  }
});

ipcMain.handle('check-answer', async (event, payload) => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame) throw Error('Invalid window');
  await requirePracticeAccount();
  return require('./checkAnswer').checkAnswer(payload, currentSettings.interfaceLanguage);
});
ipcMain.handle('review-practice', async (event, payload) => {
  if(event.senderFrame!==mainWindow?.webContents.mainFrame)throw Error('Invalid window');
  const requested = space;
  const owner=await requirePracticeAccount();
  assertCurrent(requested);
  if(!payload || typeof payload.includeMaterials!=='boolean')throw Error('Invalid review request.');
  const source=payload.includeMaterials && payload.preparationId && store.interviewMaterials(currentSettings,owner,payload.preparationId,8000);
  const materials=source ? {documents:source.context,job:source.job} : undefined;
  return require('./practiceReview').reviewPractice(payload.events,currentSettings,materials,managedAI ? scopedProvider(requested,accounts.answer) : undefined,payload.withReferences===true,requested.controller.signal);
});

ipcMain.handle('capture-displays',event=>{
  if(event.senderFrame!==mainWindow?.webContents.mainFrame)throw Error('Invalid window');
  return screen.getAllDisplays().map((d,i)=>({id:String(d.id),name:d.label || 'Display '+(i+1),primary:d.id===screen.getPrimaryDisplay().id}));
});
ipcMain.handle('practice-capture', async event => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw new Error('Invalid window');
  const requested = space;
  await requirePracticeAccount();
  const id=currentSettings.captureDisplay;
  const primary=!id || id==='primary';
  const display=primary?screen.getPrimaryDisplay():screen.getAllDisplays().find(d=>String(d.id)===id);
  if(!display)throw Error('Selected display is disconnected. Choose an available display in screenshot settings.');
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1920, height: 1200 } });
  const source = sources.find(item => item.display_id === String(display.id)) || (primary && screen.getAllDisplays().length===1 && sources.length===1 && sources[0]);
  if (!source || source.thumbnail.isEmpty()) throw new Error('Selected display unavailable. Check screen capture permissions.');
  assertCurrent(requested);
  return source.thumbnail.toJPEG(82).toString('base64');
});
ipcMain.on('local-coding', async (event, payload) => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) return;
  const requested = space;
  activeGen?.controller.abort();
  const controller = new AbortController();
  const reqId = payload.reqId;
  activeGen = { id: reqId, controller };
  const send = (channel, data) => {
    if (requested === space && !event.sender.isDestroyed()) event.sender.send(channel, { reqId, ...data });
  };
  try {
    await requirePracticeAccount();
    assertCurrent(requested);
    const commentRule = require('./codingLanguage').codingCommentRule(requested.user?.market, currentSettings.interfaceLanguage);
    const settings = { ...currentSettings, commentRule };
    const streaming = { signal: controller.signal, onChunk: delta => send('answer-chunk', { delta }) };
    const deepSeek = managedAI ? { ...streaming, managedRequest: scopedProvider(requested,accounts.answer) } : streaming;
    if (payload.engine === 'deepseek-image') {
      if (process.platform === 'win32') deepSeek.readScreenText = require('./screenText').readScreenText;
      await require('./deepseekCoding').solveScreenshot(payload.images ?? payload.jpeg, settings, deepSeek, payload.language, payload.previous, payload);
    } else if (payload.engine === 'deepseek-screen') {
      const coding=require('./deepseekCoding');
      const sections=[coding.screenInstructions(payload.language,payload.previous,payload)];
      const previous=payload.previous?(Array.isArray(payload.previous)?payload.previous:[payload.previous]):[];
      const groups=[...previous.map((turn,i)=>['Context turn '+(i+1),turn.images ?? turn.jpeg]),['Current turn',payload.images ?? payload.jpeg]];
      for(const [label,group] of groups){
        for(const [i,image] of coding.screenImages(group).entries()){
          const text=await require('./screenText').readScreenText(image,controller.signal);
          sections.push(label+', page '+(i+1)+' OCR:\n'+text);
        }
      }
      await coding.solve({question:sections.join('\n\n'),guidance:payload.guidance},settings,deepSeek);
    } else if (payload.engine === 'deepseek') {
      await require('./deepseekCoding').solve(payload, settings, deepSeek);
    } else {
      await require('./localVision').localVision({ ...payload, ...streaming }, commentRule);
    }
    send('answer-done', {});
  } catch (e) {
    if (controller.signal.aborted) send('answer-done', { aborted: true });
    else send('answer-error', { message: e.message });
  } finally {
    if (activeGen?.controller === controller) activeGen = null;
  }
});

ipcMain.on('minimize-welcome', (event, ...args) => {
  if (mainWindow?.workspaceView === 'welcome' && event.senderFrame &&
      event.senderFrame === mainWindow.webContents.mainFrame && args.length === 0) mainWindow.minimize();
});

ipcMain.on('close-window', (event, ...args) => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame || args.length) return;
  mainWindow.exitApproved = true;
  mainWindow.close();
});

ipcMain.handle('get-settings', event => {
  if (!event.senderFrame || event.senderFrame !== mainWindow?.webContents.mainFrame) throw Error('Invalid window');
  return rendererSettings();
});

ipcMain.handle('save-settings', (event, partial) => {
  if(!event.senderFrame || event.senderFrame!==mainWindow?.webContents.mainFrame || !partial || typeof partial!=='object' ||
      'preferenceOwner' in partial || 'guestPreferences' in partial || 'displayName' in partial ||
      'interfaceLanguage' in partial) throw Error('Invalid settings request');
  if(Object.hasOwn(partial,'captureDisplay') && (typeof partial.captureDisplay!=='string' || !/^(primary|-?\d{1,16})$/.test(partial.captureDisplay)))throw Error('Invalid display selection.');
  if (Object.hasOwn(partial, 'translateSystemCaptions') &&
      typeof partial.translateSystemCaptions !== 'boolean') throw Error('Invalid caption translation setting.');
  if (Object.hasOwn(partial, 'autoAnswer') && typeof partial.autoAnswer !== 'boolean') {
    throw Error('Invalid auto-answer setting.');
  }
  return serialAccount(async()=>{await savePreferences(partial);return rendererSettings();});
});

async function pickDocuments(parent,single=false) {
  const requested = space;
  const result = await dialog.showOpenDialog(parent, {
    title: interfaceMessage('Select interview materials (resume / job description / notes)', '选择面试资料（简历 / JD / 笔记等）'),
    properties: single ? ['openFile'] : ['openFile', 'multiSelections'],
    filters: [
      { name: interfaceMessage('Documents', '文档'), extensions: ['txt', 'md', 'markdown', 'pdf', 'docx', 'json', 'csv', 'log'] },
      { name: interfaceMessage('All files', '全部文件'), extensions: ['*'] },
    ],
  });
  assertCurrent(requested);
  if(result.canceled)return {docs:store.summary(),canceled:true};
  const added=[],errors=[];
  for(const file of result.filePaths){
    const name=path.basename(file);
    try{
      const body=await docs.parseFile(file,currentSettings.interfaceLanguage);
      assertCurrent(requested);
      const latest=store.add(name,body).at(-1);
      added.push(latest.id);
    }catch(error){errors.push(name+': '+error.message);}
  }
  assertCurrent(requested);
  return { canceled: false, docs: store.summary(), added, errors };
}

// 选择并解析一个 JD 文件，返回纯文本（持久化由设置完成）
async function pickJobDescription(parent) {
  const result = await dialog.showOpenDialog(parent, {
    title: interfaceMessage('Select a job description file', '选择岗位 JD 文件'),
    properties: ['openFile'],
    filters: [
      { name: interfaceMessage('Documents', '文档'), extensions: ['txt', 'md', 'markdown', 'pdf', 'docx', 'json'] },
      { name: interfaceMessage('All files', '全部文件'), extensions: ['*'] },
    ],
  });
  const [file]=result.filePaths;
  if(!file||result.canceled)return null;
  return docs.parseFile(file,currentSettings.interfaceLanguage)
    .then(text=>({text,name:path.basename(file)}))
    .catch(error=>({error:error.message,name:'',text:''}));
}

ipcMain.handle('dashboard-materials', async (event, action, ...args) => {
  const dashboard = dashboardWindow;
  const isText = value => typeof value === 'string' && value.length <= 1000000;
  const docId = typeof args[0] === 'string' && /^doc_\d{1,16}$/.test(args[0]);
  const valid = ['list', 'clear', 'upload','upload-one','preparations', 'context', 'upload-jd',
    'sync-status','sync-enable','sync-refresh','sync-restore'].includes(action) ? !args.length :
    action === 'save-preparation' ? args.length === 1 && args[0] && typeof args[0] === 'object' :
    ['usage','preview'].includes(action) ? args.length === 1 && docId :
    action === 'remove' ? docId && (args.length === 1 || (args.length === 2 && Array.isArray(args[1]) && args[1].every(pair=>Array.isArray(pair) && pair.length===2 && typeof pair[0]==='string' && Number.isSafeInteger(pair[1])))) :
    action === 'add' ? args.length === 2 && isText(args[0]) && isText(args[1]) && Boolean(args[1].trim()) :
    action === 'save-context' && args.length === 2 && args.every(isText);
  if (!event.senderFrame || event.senderFrame !== dashboard?.webContents.mainFrame || !valid) {
    throw Error('Invalid knowledge base request');
  }
  const owner = await requirePracticeAccount();
  if (dashboard !== dashboardWindow) throw Error('The knowledge base is no longer available.');
  const sync = space.materials;
  if (action.startsWith('sync-')) {
    if (!sync) return 'unavailable';
    return action === 'sync-status' ? sync.run(action, sync.status) : sync.refresh(action.slice(5));
  }
  const perform = () => materialAction(action, args, owner, dashboard);
  return sync ? sync.run(action, perform) : perform();
});

function materialAction(action, args, owner, dashboard) {
  switch (action) {
    case 'list': return store.summary();
    case 'remove': return store.remove(args[0],owner,args[1]);
    case 'usage': return store.usage(owner,args[0]);
    case 'preview': return store.preview(args[0]);
    case 'preparations': return store.preparations(owner);
    case 'save-preparation': return store.savePreparation(owner,args[0]);
    case 'upload-one': return pickDocuments(dashboard,true);
    case 'clear': return store.clear();
    case 'upload': return pickDocuments(dashboard);
    case 'add': return store.add(args[0].trim() || 'Pasted text', args[1]);
    case 'context': return {
      jobDescription: currentSettings.jobDescription || '',
      interviewProfile: currentSettings.interviewProfile || '',
    };
    case 'upload-jd': return pickJobDescription(dashboard);
    case 'save-context': return serialAccount(() => savePreferences({
      jobDescription: args[0], interviewProfile: args[1],
    }));
  }
}

function cancelAnswer(){
  const running=activeGen;
  activeGen=null;
  running?.controller.abort();
}
ipcMain.on('cancel-generate',event=>{
  if(event.senderFrame && event.senderFrame===mainWindow?.webContents.mainFrame)cancelAnswer();
});

ipcMain.on('generate-answer',async(event,input)=>{
  const target=mainWindow?.webContents;
  if(!target||event.sender!==target||!event.senderFrame||event.senderFrame!==target.mainFrame||!input)return;
  const {reqId,question,transcript,guidance,preparationId,spoken}=input;
  if([question,transcript].some(v=>v!=null&&typeof v!=='string'))return;
  const requested=space;
  function send(channel,payload){
    if(requested!==space || mainWindow?.webContents!==target || target.isDestroyed())return;
    target.send(channel,{...payload,reqId});
  }
  const live = spoken === true && typeof question === 'string' && question.trim().length > 0 &&
    typeof transcript === 'string' && transcript.length > 0;
  let source;
  try {
    assertCurrent(requested);
    const owner = managedAI && live ? requested.user.email : await requirePracticeAccount();
    await requested.materials?.ready();
    assertCurrent(requested);
    source=store.interviewMaterials(currentSettings,owner,preparationId);
    source.resume = store.resumeFor(owner,preparationId);
  }
  catch (error) { send('answer-error', {message:error.message}); return; }
  const q=question?.trim()??'',tr=transcript?.trim()??'';
  if(!(q||tr))return send('answer-error',{message:interfaceMessage('No conversation recognized. Start listening or type a question.', '没有识别到对话内容，请先开始监听，或在问题框手动输入。')});
  cancelAnswer();
  const personal = require('./resumeAnswer').planResumeAnswer(q || tr.split('\n').filter(line =>
    line.startsWith('Interviewer: ')).at(-1) || '', source.resume?.text,
    currentSettings.answerLanguage || 'auto', currentSettings.maxChars || 500);
  if (personal?.text) {
    activeGen = null;
    send('answer-start', {question:q});
    send('answer-chunk', {delta:personal.text});
    send('answer-done', {});
    return;
  }
  const prov = resolveProvider(currentSettings);
  if (prov.needsKey && !prov.apiKey) {
    send('answer-error', { message: interfaceMessage(`Configure the ${prov.label} API key in Settings.`, `未配置 ${prov.label} API Key，请在「设置」中填写。`) });
    return;
  }
  const controller=new AbortController();
  activeGen={controller,id:reqId};
  const context = source.resume
    ? ('【本场选定简历】\n' + source.resume.text).slice(0, currentSettings.maxContextChars || 60000)
    : source.context;
  const { systemInstruction, userText } = personal ?? prompt.buildPrompt({
    live,
    hasResume: Boolean(source.resume?.text),
    question:q,context,transcript:tr,
    maxChars:currentSettings.maxChars||500,answerLanguage:currentSettings.answerLanguage||'auto',
    profile: [source.profile, typeof guidance === 'string' && guidance.slice(0, 6000)].filter(Boolean).join('\n'),
    jobDescription: source.job,
  });

  const {models,apiKey,streamFn,baseURL,type}=prov;
  const fast=live&&prompt.useFastSpeech(q,systemInstruction,userText);
  const common={streamFn,models,apiKey,baseURL,signal:controller.signal,thinkingBudget:0};
  if(managedAI){
    const transport=live?(body,signal)=>accounts.spokenAnswer(requested.user.storageId,body,signal,fast):accounts.answer;
    common.managedRequest=scopedProvider(requested,transport);
  }
  const chat=type==='openai';
  if(!q){
    const recent=tr.split('\n').slice(-6);
    const extraction={...common,maxOutputTokens:chat?1024:80,onChunk:()=>{},
      userText:prompt.buildExtractionUser(recent.join('\n')),systemInstruction:prompt.EXTRACTION_SYSTEM};
    void llm.generateWithFallback(extraction).then(({text})=>{
      if(!controller.signal.aborted)send('answer-question',{question:text?.trim()||''});
    }).catch(()=>{});
  }
  const ratio=currentSettings.answerLanguage==='en'?0.5:1.1;
  const budget=Math.ceil((currentSettings.maxChars||500)*ratio*1.15);
  const request={...common,userText,systemInstruction,
    maxOutputTokens:chat?4096:Math.max(160,Math.min(budget,4096)),
    onChunk:delta=>send('answer-chunk',{delta}),
    onStart:model=>send('answer-start',{model,primary:models[0],question:q})};
  try{
    await llm.generateWithFallback(request);
    send('answer-done',{});
  }catch(error){
    if(error.name!=='AbortError')send('answer-error',{message:error.message});
    else send('answer-done',{aborted:true});
  }finally{
    if(controller===activeGen?.controller)activeGen=null;
  }
});

function permissionRequest(name,action){
  ipcMain.handle(name,event=>{
    if(!event.senderFrame || ![mainWindow?.webContents.mainFrame,dashboardWindow?.webContents.mainFrame].includes(event.senderFrame))throw Error('Invalid window');
    return action(process.platform==='darwin');
  });
}
permissionRequest('get-screen-permission',mac=>mac?systemPreferences.getMediaAccessStatus('screen'):'granted');
permissionRequest('open-screen-settings',mac=>{
  if(mac)void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  return true;
});
permissionRequest('ensure-mic-permission',async mac=>{
  if(!mac||systemPreferences.getMediaAccessStatus('microphone')==='granted')return true;
  return systemPreferences.askForMediaAccess('microphone').catch(()=>false);
});

// ---------- app lifecycle ----------

app.whenReady().then(async () => {
  accounts = require('./accounts').accountClient(app.getPath('userData'), require('electron').safeStorage);
  try {
    const user = await accounts('account').catch(()=>null);
    const root = app.getPath('userData');
    const profiles = [root, profileDirectory(root, null)];
    if (user?.storageId) profiles.push(profileDirectory(root, user));
    if (!profiles.some(dir => require('node:fs').existsSync(settingsStore.settingsPath(dir)))) {
      await require('./interfaceLanguage').detectLanguage(accountOrigin());
    }
    selectAccount(user?.storageId ? user : null,canImportLegacy(user));
  } catch {
    dialog.showErrorBox('Settings unavailable', 'Unlock your system key store and check settings.json before reopening the app. Your saved configuration has been preserved.');
    app.quit();
    return;
  }
  if(app.dock && process.platform==='darwin'){
    const icon=path.resolve(__dirname,'../../build/icon.png');
    if(require('node:fs').existsSync(icon))app.dock.setIcon(icon);
  }
  createWindow();
  windowsUpdate.checkAtStartup(app, dialog, () => windowsUpdate.visibleUpdateWindow(mainWindow, dashboardWindow),
    () => currentSettings.interfaceLanguage).catch(()=>{});
  registerHotkey();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else if (mainWindow && !mainWindow.isDestroyed() && !BrowserWindow.getFocusedWindow()) {
      const win = mainWindow.workspaceView === 'dashboard' ? dashboardWindow : mainWindow;
      if (win) revealWindow(win);
    }
  });
});

let finishingTrial = false;
app.on('before-quit', event => {
  if (!accounts?.hasTrial?.()) return;
  event.preventDefault();
  if (finishingTrial) return;
  finishingTrial = true;
  // A dead network must not trap the user in the app. The server also caps idle time.
  const timeout = setTimeout(() => app.exit(0), 4500);
  accounts.stopInterview().catch(() => {}).finally(() => {
    clearTimeout(timeout);
    app.quit();
  });
});

app.once('will-quit',()=>globalShortcut.unregisterAll());
app.on('window-all-closed',()=>{
  if(process.platform==='darwin')return;
  app.quit();
});
const { practiceExamples } = require('../renderer/practice-examples');
ipcMain.handle('dashboard-practice', async (event, id) => {
  const dashboard = dashboardWindow;
  const workspace = mainWindow;
  if (!dashboard || !workspace || event.senderFrame !== dashboard.webContents.mainFrame ||
      !practiceExamples.some(example => example.id === id)) throw Error('Invalid practice example');
  await requirePracticeAccount();
  if (dashboard !== dashboardWindow || workspace !== mainWindow) return false;
  return openDashboardPractice(dashboard, workspace, 'written', id);
});
ipcMain.handle('dashboard-practice-samples', (event, id, language, code) => {
  if (!event.senderFrame || event.senderFrame !== dashboardWindow?.webContents.mainFrame) {
    throw Error('Invalid practice window');
  }
  const example = practiceExamples.find(item => item.id === id);
  if (!example) throw Error('Invalid practice example');
  return require('./checkAnswer').checkAnswer({ language, code, preset: 'stdio', samples: example.samples }, currentSettings.interfaceLanguage);
});
