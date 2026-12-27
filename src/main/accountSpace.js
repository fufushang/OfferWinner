'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {app, BrowserWindow} = require('electron');
const settings = require('./settings');
const library = require('./store');
const {voiceStore} = require('./phone-voice');

// Only the main process can derive a partition from the authenticated service and
// the immutable account ID. No user-provided filenames or e-mail paths.
function profileDirectory(root, user) {
  if (user && !/^[0-9a-f]{64}$/.test(user.storageId)) {
    throw Error('账号服务未提供有效身份，请更新账号服务后重试。');
  }
  return path.join(root,'profiles',user ? user.storageId : 'signed-out');
}

function openSpace(user, legacy = false) {
  const root = app.getPath('userData');
  const directory = profileDirectory(root,user);
  const space = {
    user, directory, controller: new AbortController(), translations: 0,
    partition: user ? 'persist:offerwinner-'+user.storageId : 'offerwinner-guest',
  };
  const marker = path.join(directory,'legacy-complete');
  const identified = legacy && user && !fs.existsSync(marker);
  space.migrate = Boolean(identified);
  const scoped = settings.load(directory);
  if (!user || (identified && !fs.existsSync(settings.settingsPath(directory)))) {
    // UI language is the only property inherited from the old device-wide file.
    try {
      const prior = JSON.parse(fs.readFileSync(settings.settingsPath(),'utf8'));
      if (['zh-CN','en'].includes(prior.interfaceLanguage)) scoped.interfaceLanguage = prior.interfaceLanguage;
    } catch { /* no previous UI language */ }
  }
  const guestDirectory = profileDirectory(root,null);
  const savedLanguage = scoped.interfaceLanguage;
  if (fs.existsSync(settings.settingsPath(guestDirectory))) {
    scoped.interfaceLanguage = settings.load(guestDirectory).interfaceLanguage;
  }
  if (user && (savedLanguage !== scoped.interfaceLanguage || !fs.existsSync(settings.settingsPath(directory)))) {
    settings.save({interfaceLanguage:scoped.interfaceLanguage},directory);
  }
  space.settings = scoped;
  if (user) {
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    space.store = library.forAccount(directory, identified ? user.email : null);
    if (identified) {
      const voice = voiceStore(root,user.email,'read');
      if (voice && !voiceStore(directory,user.email,'read')) voiceStore(directory,user.email,'save',voice);
    } else if (!fs.existsSync(marker)) {
      // A fresh login must not become eligible for a legacy import on restart.
      fs.writeFileSync(marker,'no-import',{mode:0o600});
    }
  }
  return space;
}

// A single surviving authenticated session is required for the old device
// profile. Never grant ownership to the next person who signs in.
function canImportLegacy(user) {
  if (!user?.storageId) return false;
  try {
    const file = settings.settingsPath();
    const old = JSON.parse(fs.readFileSync(file,'utf8'));
    if (old.preferenceOwner !== user.email ||
        (user.accountCreatedAt && user.accountCreatedAt * 1000 > fs.statSync(file).mtimeMs)) return false;
    const claim=path.join(app.getPath('userData'),'legacy-account');
    if (!fs.existsSync(claim)) fs.writeFileSync(claim,user.storageId,{flag:'wx',mode:0o600});
    return fs.readFileSync(claim,'utf8')===user.storageId;
  } catch { return false; }
}

// Runs only in the local, script-free migration page, once in each partition.
async function journalTransfer(email, incoming) {
  const db = await new Promise((resolve,reject)=>{
    const request = indexedDB.open('practice-sessions',1);
    request.onupgradeneeded = ()=>{
      request.result.createObjectStore('sessions',{keyPath:'id'});
      request.result.createObjectStore('events',{autoIncrement:true}).createIndex('session','sessionId');
    };
    request.onsuccess = ()=>resolve(request.result);
    request.onerror = ()=>reject(Error('Cannot open local journal'));
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['sessions','events'],incoming?'readwrite':'readonly');
      const sessions=tx.objectStore('sessions'), events=tx.objectStore('events');
      const rows=[];
      tx.onabort=()=>reject(Error('Local journal transfer failed'));
      tx.oncomplete=()=>resolve(incoming ? true : rows);
      if (incoming) {
        for (const {record,items,phone} of incoming) {
          if (record.recordingAccount!==email) continue;
          const existing=sessions.getKey(record.id);
          existing.onsuccess=()=>{
            if (existing.result!==undefined) return;
            sessions.add(record);
            for (const item of items) events.add(item);
            if (phone) events.put(phone,'phone:'+record.id);
          };
        }
        return;
      }
      const all=sessions.getAll();
      all.onsuccess=()=>{
        for (const record of all.result) {
          if(record.recordingAccount!==email) continue;
          const row={record,items:[]}; rows.push(row);
          const items=events.index('session').getAll(record.id);
          items.onsuccess=()=>{row.items=items.result;};
          if(record.mode==='phone'){
            const phone=events.get('phone:'+record.id);
            phone.onsuccess=()=>{row.phone=phone.result;};
          }
        }
      };
    });
  } finally {db.close();}
}

async function migrateHistory(space) {
  const marker=path.join(space.directory,'legacy-complete');
  if (fs.existsSync(marker)) return;
  const transfer=async (partition,rows)=>{
    const win=new BrowserWindow({show:false,webPreferences:{...(partition && {partition}),nodeIntegration:false,contextIsolation:true,sandbox:true}});
    try {
      await win.loadFile(path.join(__dirname,'../renderer/journal-transfer.html'));
      const args=JSON.stringify([space.user.email,rows]);
      return await win.webContents.executeJavaScript('('+journalTransfer.toString()+')(...'+args+')');
    } finally {win.destroy();}
  };
  const rows=await transfer(undefined,null);
  if(rows.length) await transfer(space.partition,rows);
  fs.writeFileSync(marker,'1',{mode:0o600});
}
module.exports={openSpace,profileDirectory,canImportLegacy,migrateHistory};
