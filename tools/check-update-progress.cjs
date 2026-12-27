'use strict';

// Run with Electron on Windows. A deliberately wrong hash must never reach the installer.
const {app, BrowserWindow, dialog} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const http = require('node:http');
const {createHash} = require('node:crypto');
const childProcess = require('node:child_process');
// Exercise install and restart notices without touching real shortcuts or restarting Windows apps.
let installerCalls = 0;
const originalExec = childProcess.execFile;
childProcess.execFile = (_exe,args,_options,callback) => {
  assert.ok(args.includes('-ExpectedVersion'));
  installerCalls++;
  setTimeout(()=>callback(null,'',''),600);
};
const {checkAtStartup} = require('../src/main/windowsUpdate');
childProcess.execFile = originalExec;
const output = path.resolve(__dirname, '../out');
fs.mkdirSync(output,{recursive:true});
const profile = fs.mkdtempSync(path.join(output,'progress-test-'));
app.setPath('userData', profile);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function run() {
  const owner = new BrowserWindow({show:false});
  const nextOwner = new BrowserWindow({show:false});
  const settings = require('../src/main/settings');
  const preferred = app.getPreferredSystemLanguages?.()?.[0] || app.getSystemLocale();
  const first = settings.load(profile).interfaceLanguage;
  assert.equal(first,/^zh/i.test(preferred) ? 'zh-CN' : 'en');
  console.log('PASS system language',preferred, first);
  const bytes = 8 * 1024 * 1024;
  const hash = createHash('sha256').update(Buffer.alloc(bytes,21)).digest('hex');
  let valid;
  const server = http.createServer(async (req,res) => {
    if(req.url==='/release/windows-current') return res.end(JSON.stringify({version:'1.16.24',bytes,sha256:valid ? hash : 'a'.repeat(64)}));
    if (req.url==='/downloads/windows-1.16.24' && req.headers.range) {
      const [,start,end]=req.headers.range.match(/^bytes=(\d+)-(\d+)$/).map(Number);
      res.writeHead(206,{'content-length':end-start+1,'content-range':'bytes '+start+'-'+end+'/'+bytes});
      for(let i=start;i<=end;i+=65536){res.write(Buffer.alloc(Math.min(65536,end-i+1),21));await sleep(65);}
      return res.end();
    }
    assert.equal(req.url, '/downloads/windows-1.16.24');
    res.writeHead(200,{'content-length':bytes});
    for(let i=0;i<16;i++){res.write(Buffer.alloc(bytes/16,21));await sleep(105);}
    res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  process.env.INTERVIEW_ACCOUNT_ORIGIN='http://127.0.0.1:'+server.address().port;
  require('../src/shared/beta.json').windowsStartupUpdates=true;
  try {
    for (const [language, success, dismiss] of [
      ['zh-CN',true,false],['en',true,false],['zh-CN',false,true],['en',false,false],
    ]) {
      valid=success;
      let currentOwner=owner;
      nextOwner.hide();
      owner.show();
      const before = installerCalls;
      settings.save({interfaceLanguage:language},profile);
      let selected = settings.load(profile).interfaceLanguage;
      assert.equal(selected, language);
      const zh=language==='zh-CN';
      let progress;
      app.once('browser-window-created',(_e,window)=>{
        progress=window;
        if (!process.argv.includes('--native-dialogs')) window.setOpacity(0);
      });
      const notices=[];
      const done=checkAtStartup({isPackaged:true,getPath:()=>profile,getVersion:()=> '1.16.23'},{
        showMessageBox: async (parent,options)=>{
          assert.equal(parent,currentOwner,'update prompt is attached to the currently visible window');
          notices.push(options);
          // Render each native prompt, then dismiss it without relying on keyboard focus.
          if (process.argv.includes('--native-dialogs')) {
            const controller = new AbortController();
            const timer = setTimeout(()=>controller.abort(),550);
            try {
              await dialog.showMessageBox(parent,{...options,signal:controller.signal});
            } finally { clearTimeout(timer); }
          }
          return {response:notices.length===1 ? 0 : 1};
        },
      },()=>currentOwner,()=>selected);
      const values=[];
      let captured=false,installed=false,eta=false;
      let switched=false;
      const until=Date.now()+9000;
      while(Date.now()<until){
        await sleep(100);
        if (!progress) continue;
        if (progress.isDestroyed()) break;
        if (!progress.isVisible()) continue;
        assert.ok(progress.isAlwaysOnTop(), 'update progress must stay above the practice overlay');
        if (!switched) {
          switched=true;
          owner.hide();
          nextOwner.setBounds(progress.getBounds());
          nextOwner.setAlwaysOnTop(true,'pop-up-menu');
          nextOwner.show();
          currentOwner=nextOwner;
          if (process.argv.includes('--native-dialogs')) {
            await sleep(100);
            assert.equal(require('./check-window-protection.cjs').checkAffinity(progress,true),0x11);
          }
        }
        const data=await progress.webContents.executeJavaScript("['phase','stats','percent','hint'].map(k=>document.getElementById(k).textContent).concat([document.documentElement.lang,document.documentElement.scrollHeight<=innerHeight,document.documentElement.scrollWidth<=innerWidth,document.getElementById('remaining').textContent])");
        if (!data[0]) continue;
        assert.equal(progress.getTitle(),zh?'OfferWinner 更新':'OfferWinner Update');
        assert.equal(data[4],language);
        assert.ok(data[5] && data[6], 'progress overflow '+language+' '+data[0]);
        assert.ok(data[3].includes(zh?'后台继续':'background'));
        if (data[0].startsWith(zh?'正在安装':'Installing')) {
          installed=true;
          assert.ok(data[1].includes(zh?'校验通过':'verified'));
        }
        if(data[0]!== (zh?'正在下载更新':'Downloading update'))continue;
        const p=parseInt(data[2],10);
        assert.match(data[1],/MB \/ 8.4 MB/);
        assert(p>=0 && p<=100 && (!values.length || p>=values.at(-1)));
        values.push(p);
        if(dismiss && p>10){progress.close();break;}
        if (data[7].includes(zh?'预计剩余':' left')) eta=true;
        if(!captured && eta && p>=30 && p<90 && valid){
          captured=true;
          const image=await progress.webContents.capturePage();
          fs.writeFileSync(path.join(output,'progress-'+language+'.png'),image.toPNG());
          selected=zh?'en':'zh-CN';
          owner.emit('interface-language-changed');
          await sleep(60);
          assert.equal(await progress.webContents.executeJavaScript('document.documentElement.lang'),selected);
          selected=language;
          owner.emit('interface-language-changed');
        }
      }
      await done;
      assert(progress?.isDestroyed());
      assert(switched,'The update must survive switching to a new visible window');
      assert(values.some(n=>n>0 && n<100),'no intermediate progress: '+values);
      assert.equal(installerCalls-before,success?1:0);
      if(success) assert.ok(installed && captured && eta);
      assert.equal(owner.listenerCount('interface-language-changed'),0);
      assert.deepEqual(notices.map(o=>o.title),[zh?'发现新版本':'Update available',
        success ? (zh?'更新完成':'Update complete') : (zh?'更新未完成':'Update failed')]);
      console.log('PASS',language,dismiss?'background download':'visible download',success?'verified and simulated install':'checksum rejection');
    }
    console.log('PASS bilingual progress evidence saved');
  } finally { server.close();nextOwner.destroy();owner.destroy(); }
}
app.whenReady().then(run).then(()=>app.quit()).catch(e=>{console.error(e.stack);app.exit(1)});
setTimeout(()=>app.exit(2),40000);
