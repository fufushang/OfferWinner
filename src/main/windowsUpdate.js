'use strict';
/* global AbortSignal */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {setTimeout: delay} = require('node:timers/promises');
const {supported,deltaDownload} = require('./updateDelta');
const {maxBytes,fullDownload} = require('./updateTransfer');
const {accountOrigin} = require('./accounts');
const {interfaceLanguage} = require('./interfaceLanguage');
const updateSettings = require('../shared/beta.json');

const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
function newer(version, installed) {
  if (!versionPattern.test(version) || !versionPattern.test(installed)) return false;
  const current = installed.split('.').map(Number);
  for (const [i, part] of version.split('.').entries()) {
    const difference = Number(part) - current[i];
    if (difference) return difference > 0;
  }
  return false;
}
async function releaseInfo(installed, origin = accountOrigin()) {
  const response = await fetch(accountOrigin(origin)+'/release/windows-current', {redirect:'error', signal:AbortSignal.timeout(7000)});
  if (!response.ok) throw Error('Update service unavailable.');
  const {version, sha256, bytes, delta, history = []} = await response.json();
  if (typeof version !== 'string' || !versionPattern.test(version) || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw Error('Invalid release manifest.');
  if (!Array.isArray(history) || history.some(row=>!row || !versionPattern.test(row.version) || !/^[a-f0-9]{64}$/.test(row.sha256))) throw Error('Invalid release history.');
  if (bytes !== undefined && (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > maxBytes)) throw Error('Invalid archive size.');
  return {installed, version, sha256, history, bytes, ...(bytes && supported(delta) ? {delta} : {})};
}
async function download(release, dest, origin = accountOrigin(), progress = () => {}, cacheRoot = path.join(path.dirname(dest),'windows-updates'), installDir) {
  if (!versionPattern.test(release.version) || !/^[a-f0-9]{64}$/.test(release.sha256) ||
      (release.bytes !== undefined && (!Number.isSafeInteger(release.bytes) || release.bytes <= 0 || release.bytes > maxBytes))) {
    throw Error('Invalid release manifest.');
  }
  origin=accountOrigin(origin);
  const cache=path.join(cacheRoot,release.sha256);
  // Keep the caller's path absent until verification. An interrupted run
  // retains only reusable ranges, not a partial installable ZIP.
  const stage=await fs.promises.mkdtemp(path.join(path.dirname(dest),'.update-'));
  const candidate=path.join(stage,'candidate.zip');
  try {
    let verifiedHash;
    if (installDir && release.bytes && supported(release.delta)) {
      try {
        await deltaDownload(release,candidate,origin,progress,path.join(cache,'delta'),installDir);
        verifiedHash=release.delta.installSha256;
      } catch (error) {
        if (error.code==='ENOSPC') throw error;
        await fs.promises.rm(candidate,{force:true});
        progress({phase:'fallback'});
      }
    }
    if (!verifiedHash) {
      await fullDownload(release,candidate,origin,progress,path.join(cache,'full'));
      verifiedHash=release.sha256;
    }
    await fs.promises.rename(candidate,dest);
    await fs.promises.rm(cache,{recursive:true,force:true}).catch(()=>{});
    return verifiedHash;
  } finally {
    await fs.promises.rm(stage,{recursive:true,force:true});
  }
}
function installDirectory(executable, localApps) {
  const dir = path.dirname(executable), versions = path.dirname(dir);
  if (path.basename(versions).toLowerCase() === 'versions' && /^\d+\.\d+\.\d+-[a-f0-9]{12}$/i.test(path.basename(dir))) return path.dirname(versions);
  return path.join(localApps, 'Programs', 'OfferWinner');
}
function runInstaller(args) {
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  return promisify(execFile)(powershell, ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
    path.join(__dirname,'../../tools/Install-Windows.ps1'), ...args], {windowsHide:true, timeout:180000});
}
async function install(release, executable, progress, cacheRoot) {
  const root = installDirectory(executable, process.env.LOCALAPPDATA);
  const temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'interview-update-'));
  try {
    const archive = path.join(temp, 'update.zip');
    const verifiedHash = await download(release, archive, accountOrigin(), progress, cacheRoot, path.dirname(executable));
    progress({phase:'install'});
    await runInstaller(['-Archive',archive,'-InstallDir',root,'-Sha256',verifiedHash,'-ExpectedVersion',release.version]);
    return path.join(root,'versions',release.version+'-'+verifiedHash.slice(0,12),'OfferWinner.exe');
  } finally { await fs.promises.rm(temp,{recursive:true,force:true}); }
}

function updateDialogs(release, installed, language) {
  const zh = language === 'zh-CN';
  const size = release.bytes && (release.bytes / 1e6).toFixed(1);
  const version = 'OfferWinner ' + release.version;
  const incremental = supported(release.delta);
  return {
    available: {
      type:'info', defaultId:1, cancelId:1,
      title:zh ? '发现新版本' : 'Update available',
      message:zh ? '是否更新到 '+version+'？' : 'Update to '+version+'?',
      detail:zh
        ? '当前版本为 '+installed+'。'+(incremental ? '优先下载差异文件，完整包约 '+size+' MB。' : size ? '更新包约 '+size+' MB。' : '')+'下载期间可以继续使用，安装完成后再选择重启。'
        : 'Current version: '+installed+'. '+(incremental ? 'Changed files will be downloaded first. Full package: '+size+' MB. ' : size ? 'Download size: '+size+' MB. ' : '')+
          'You can keep working during the download and choose when to restart after installation.',
      buttons:zh ? ['立即更新','稍后提醒'] : ['Update now','Remind me later'],
    },
    complete: {
      type:'info', defaultId:1, cancelId:1,
      title:zh ? '更新完成' : 'Update complete',
      message:zh ? version+' 已安装' : version+' is installed',
      detail:zh ? '重启后即可使用新版。若正在面试，可以稍后退出并从桌面快捷方式重新打开。'
        : 'Restart to use the new version. If you are in an interview, you can quit later and reopen OfferWinner from the desktop shortcut.',
      buttons:zh ? ['立即重启','稍后重启'] : ['Restart now','Restart later'],
    },
    failed: {
      type:'warning', title:zh ? '更新未完成' : 'Update failed',
      message:zh ? '未能完成更新，请检查网络和磁盘空间。当前版本可以继续使用，下次启动时会再次检查。'
        : 'Check your internet connection and available disk space. You can keep using this version. OfferWinner will check again next time you start it.',
      buttons:zh ? ['知道了'] : ['OK'],
    },
  };
}

function showProgress(owner, version, getLanguage) {
  const {app, BrowserWindow} = require('electron');
  const title = () => getLanguage() === 'zh-CN' ? 'OfferWinner 更新' : 'OfferWinner Update';
  const panel = new BrowserWindow({
    show:false, useContentSize:true, width:416, height:164, title:title(),
    resizable:false, maximizable:false, fullscreenable:false, autoHideMenuBar:true,
    backgroundColor:'#ffffff',
    webPreferences:{
      preload:path.join(__dirname,'updateProgress.js'),
      sandbox:true, contextIsolation:true, nodeIntegration:false,
    },
  });
  panel.setMenu(null);
  panel.on('page-title-updated', event => event.preventDefault());
  panel.setContentProtection(true);
  panel.on('show', () => panel.setContentProtection(true));
  panel.setAlwaysOnTop(true, 'screen-saver');
  function raiseAboveWorkspace(_event, activated) {
    if (activated === panel) return;
    // Windows can reorder two topmost windows when the practice overlay is
    // activated. Raise only within this app and leave keyboard focus alone.
    setImmediate(() => {
      if (!panel.isDestroyed() && panel.isVisible() && !panel.isMinimized()) panel.moveTop();
    });
  }
  app.on('browser-window-focus', raiseAboveWorkspace);
  let ready = false, latest = {phase:'connect'};
  function update(data) {
    latest = data;
    if (!ready || panel.isDestroyed()) return;
    panel.setProgressBar(data.phase === 'download' && data.total ? data.size / data.total : 2);
    panel.webContents.send('update-progress', {version,...data,language:getLanguage()});
  }
  function refreshLanguage() {
    if (panel.isDestroyed()) return;
    panel.setTitle(title());
    update(latest);
  }
  function close() {
    if (!panel.isDestroyed()) panel.destroy();
  }
  owner.once('closed',close);
  owner.on('interface-language-changed',refreshLanguage);
  panel.once('closed',()=>{
    app.removeListener('browser-window-focus',raiseAboveWorkspace);
    owner.removeListener('closed',close);
    owner.removeListener('interface-language-changed',refreshLanguage);
  });
  panel.loadFile(path.join(__dirname,'../renderer/update-progress.html')).then(()=>{
    if (panel.isDestroyed()) return;
    ready = true;
    update(latest);
    panel.show();
  }).catch(close);
  return {update,close};
}

function visibleUpdateWindow(workspace, dashboard) {
  const visible = win => win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
  if (visible(dashboard)) return dashboard;
  if (visible(workspace) && workspace.workspaceView !== 'dashboard' && workspace.updateWindowReady) return workspace;
  return null;
}

async function waitForWindow(getWindow) {
  // The saved account may open the dashboard after the workspace loads. Never
  // attach a Windows modal dialog to the hidden workspace during that handoff.
  for (let attempt = 0; attempt < 300; attempt++) {
    const win = getWindow();
    if (win && !win.isDestroyed()) return win;
    await delay(100);
  }
  return null;
}

async function checkAtStartup(app, dialog, getWindow, getLanguage = () => interfaceLanguage(null, app)) {
  if (process.platform !== 'win32' || !app.isPackaged || updateSettings.windowsStartupUpdates !== true) return;
  const dir = path.dirname(process.execPath);
  // An older updater may already have written .launchers-updated without
  // checking shortcuts to manually extracted copies.
  if (path.basename(process.execPath).toLowerCase() === 'offerwinner.exe' &&
      !fs.existsSync(path.join(dir,'.offerwinner-launchers'))) {
    await runInstaller(['-InstallDir',installDirectory(process.execPath,process.env.LOCALAPPDATA),
      '-RepairFor',process.execPath]).catch(() => {});
  }
  let release;
  try { release = await releaseInfo(app.getVersion()); } catch { return; }
  if (!newer(release.version, app.getVersion())) return;
  const win = await waitForWindow(getWindow);
  if (!win) return;
  const dialogs = () => updateDialogs(release, app.getVersion(), getLanguage());
  win.focus();
  const choice = await dialog.showMessageBox(win, dialogs().available);
  if (choice.response !== 0 || win.isDestroyed()) return;
  let progress;
  try {
    progress = showProgress(win,release.version,getLanguage);
    const exe = await install(release, process.execPath, progress.update, path.join(app.getPath('userData'),'windows-updates'));
    progress.close();
    const owner = await waitForWindow(getWindow);
    if (!owner) return;
    owner.focus();
    const restart = await dialog.showMessageBox(owner, dialogs().complete);
    if (restart.response === 0) {
      app.relaunch({execPath:exe,args:['--user-data-dir='+app.getPath('userData')]});
      app.quit();
    }
  } catch {
    progress?.close();
    const owner = await waitForWindow(getWindow);
    if (owner) {
      owner.focus();
      await dialog.showMessageBox(owner, dialogs().failed);
    }
  }
}
module.exports = {releaseInfo, newer, download, installDirectory, checkAtStartup, updateDialogs, visibleUpdateWindow};
