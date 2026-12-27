'use strict';
// Real Electron windows with an isolated profile and a synthetic account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

let offline = false;
async function exercise(workspace, electron) {
  const run = (win, code) => win.webContents.executeJavaScript(code, true);
  async function ready(win, expression) {
    for (let i = 0; i < 150; i++) {
      if (await run(win, expression)) return;
      await pause(60);
    }
    throw Error('Not ready: ' + expression);
  }
  await ready(workspace, 'Boolean(signedInAccount && state.settings)');
  await run(workspace, 'openDashboardHome()');
  const dash = electron.BrowserWindow.getAllWindows().find(w => w !== workspace);
  await ready(dash, 'Boolean(document.querySelector("#dashboardQuit").onclick)');
  async function click(selector) {
    const point = await run(dash, `(()=>{
      const target = document.querySelector(${JSON.stringify(selector)});
      const rect = target.getBoundingClientRect();
      const x = Math.round(rect.x + rect.width/2), y = Math.round(rect.y + rect.height/2);
      if (!target.contains(document.elementFromPoint(x,y))) throw Error('Obstructed control');
      return {x,y};
    })()`);
    for (const type of ['mouseMove','mouseDown','mouseUp']) {
      dash.webContents.sendInputEvent({type, ...point, button:'left', clickCount:1});
    }
    await pause(180);
  }
  await ready(dash, 'Boolean(document.querySelector("[data-workspace=interview]").onclick)');
  dash.show();
  dash.focus();
  let pricing;
  electron.shell.openExternal = async url => { pricing = new URL(url); };
  for (const lang of ['en','zh-CN']) {
    await run(dash, 'window.dashboardAccount.setInterfaceLanguage('+JSON.stringify(lang)+')');
    await ready(dash,'document.documentElement.lang==='+JSON.stringify(lang));
    for (const width of [720, 960, 1080, 1280]) {
      await run(dash, "renderDashboardShortcutConflicts(['capture','solve'])");
      dash.setContentSize(width,740);
      await pause(180);
      const result = await run(dash, `(() => {
        const buttons = [...document.querySelectorAll('#homeUpgrade, #workspaceEntries button[data-workspace]')];
        const rects = buttons.map(b=>b.getBoundingClientRect());
        const sameRow = rects[2].left >= rects[1].right;
        return {
          labels: buttons.map(b=>b.textContent.trim()),
          colors: buttons.map(b=>getComputedStyle(b).backgroundColor),
          readable: buttons.every(b=>getComputedStyle(b).color==='rgb(255, 255, 255)' &&
            Number(getComputedStyle(b).fontWeight)>=700 && b.querySelector('svg[aria-hidden=true]') &&
            b.scrollWidth<=b.clientWidth+1 && b.getBoundingClientRect().right<=innerWidth),
          compact: buttons.slice(1).every((b,i)=>{
            const rect=rects[i+1], row=b.parentElement.getBoundingClientRect();
            const hint=b.previousElementSibling.getBoundingClientRect();
            return Math.abs(rect.width-124)<1 && Math.abs(rect.height-40)<1 &&
              Math.abs(rect.right-row.right)<1 && (hint.right<=rect.left || hint.bottom<=rect.top);
          }),
          aligned: !sameRow || Math.abs(rects[1].bottom-rects[2].bottom)<1,
        };
      })()`);
      assert.deepEqual(result.labels,lang==='en' ? ['Upgrade to Pro','Start interview','Start test'] : ['升级到 Pro','开始面试','开始笔试']);
      assert.deepEqual(result.colors,['rgb(25, 43, 68)','rgb(7, 88, 68)','rgb(7, 88, 68)']);
      assert.ok(result.readable && result.aligned && result.compact,'Layout failed at '+width+' '+lang);
      await run(dash, 'renderDashboardShortcutConflicts([])');
      assert.ok(await run(dash, `[...document.querySelectorAll('.workspace-actions')].every(row=>{
        const b=row.querySelector('button').getBoundingClientRect();
        return Math.abs(b.right-row.getBoundingClientRect().right)<1 && b.width===124 && b.height===40;
      })`),'normal layout without shortcut conflicts');
      await pause(100);
      if (width===1280 && process.env.DASHBOARD_HOME_PREVIEW) {
        const shot = await dash.webContents.capturePage();
        fs.writeFileSync(path.join(process.env.DASHBOARD_HOME_PREVIEW,'home-'+lang+'.png'),shot.toPNG());
      }
    }
    await click('#homeUpgrade');
    assert.equal(pricing.pathname+pricing.search,lang==='en'?'/en/pricing':'/pricing?lang=zh');
    console.log('PASS dashboard actions, layout and upgrade route',lang);
  }
  for (const [mode, disconnected] of [['interview',true],['written',true],['interview',false],['written',false]]) {
    await run(dash,"document.querySelector('#interviewAudioMode').value='interview-silent'");
    await click('[data-workspace='+mode+']');
    await ready(workspace, "!$('finishInterview').hidden && !$('sessionAction').disabled");
    assert.ok(workspace.isVisible() && !dash.isVisible());
    // Session completion must not depend on an account refresh or the old route.
    if (disconnected) {
      await run(dash,"location.hash='profile'");
      await ready(dash, "document.querySelector('#home').hidden");
    }
    offline = disconnected;
    await run(workspace,"$('finishInterview').click()");
    await ready(workspace,"$('endDialog').open");
    await run(workspace,"$('confirmEnd').onclick()");
    assert.ok(!dash.isDestroyed() && dash.isVisible() && !workspace.isVisible(), 'Start menu missing after '+mode);
    await ready(dash, `location.hash==='#home' && ['interview','written'].every(mode=>{
      const button=document.querySelector('[data-workspace='+mode+']');
      return button.offsetHeight>0 && !button.disabled;
    })`);
    offline = false;
    console.log('PASS return to both start buttons after '+mode, disconnected ? 'offline' : 'online');
  }
  for (const language of ['en','zh-CN']) {
    await run(dash, 'window.dashboardAccount.setInterfaceLanguage('+JSON.stringify(language)+')');
    await ready(dash, 'document.documentElement.lang==='+JSON.stringify(language));
    await click('.dashboard-account');
    assert.equal(await run(dash, 'document.querySelector("#dashboardQuit").textContent.trim()'),
      language === 'en' ? 'Quit' : '退出程序');
    assert.ok(await run(dash, 'document.querySelector("#dashboardQuit").getBoundingClientRect().bottom < document.querySelector("summary.dashboard-account").getBoundingClientRect().top'));
    await click('#accountActions a');
    await ready(dash, 'location.hash==="#profile" && !document.querySelector(".account-disclosure").open');
  }
  dash.show();
  dash.focus();
  dash.setContentSize(960,560);
  await pause(260);
  await click('.dashboard-account');
  dash.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  dash.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await ready(dash, '!document.querySelector(".account-disclosure").open');
  await click('.dashboard-account');
  if (process.env.DASHBOARD_QUIT_PREVIEW) {
    const shot = await dash.webContents.capturePage({x:0,y:260,width:216,height:300});
    fs.writeFileSync(process.env.DASHBOARD_QUIT_PREVIEW, shot.toPNG());
  }
  assert.ok(dash.isVisible());
  await click('#dashboardQuit');
  await pause(1200);
  assert.ok(workspace.isDestroyed() && dash.isDestroyed(),'Windows did not close');
}

if (process.versions.electron) {
  const electron = require('electron');
  const profile = process.argv.at(-1);
  electron.app.setPath('appData', profile);
  electron.app.setPath('userData', profile);
  let logout = false;
  const user = {email:'alex@example.test', storageId:'a'.repeat(64)};
  require('../src/main/accounts').accountClient = () => Object.assign(async action => {
    if (action === 'logout') logout = true;
    if (offline) throw Error('Offline fixture');
    return user;
  }, {
    interviewAccess:async()=>({...user,trial:false,now:1,access:{status:'active',expiresAt:3601}}),
    stopInterview:async()=>true,
  });
  require('../src/main/windowsUpdate').checkAtStartup = async () => {};
  electron.app.once('will-quit', () => {
    if (!logout && !electron.BrowserWindow.getAllWindows().length) {
      fs.writeFileSync(path.join(profile,'closed'), 'ok');
    }
  });
  electron.app.once('browser-window-created', (_,win) => win.webContents.once('did-finish-load', () => {
    exercise(win,electron).catch(error => { console.error(error.message); electron.app.exit(1); });
  }));
  require('../src/main/main');
} else {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(),'ow-quit-'));
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result = require('node:child_process').spawnSync(require('electron'),[__filename,profile],
      {env, windowsHide:true, stdio:'inherit', timeout:30000});
    if (result.error) throw result.error;
    assert.equal(result.status,0);
    assert.equal(fs.readFileSync(path.join(profile,'closed'),'utf8'),'ok');
    console.log('PASS: bilingual account menu, settings, Escape, quit and no logout');
  } finally {
    if (fs.existsSync(path.join(profile,'closed'))) fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
}
