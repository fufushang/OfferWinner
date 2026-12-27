'use strict';
// Real dashboard windows and routes, with an isolated local profile and synthetic account.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');

async function exercise(win,electron) {
  const run=(w,js)=>w.webContents.executeJavaScript(js,true);
  async function wait(w,test) {
    for(let i=0;i<150;i++){if(await run(w,test))return;await new Promise(r=>setTimeout(r,60));}
    throw Error('Timed out waiting for '+test);
  }
  await wait(win,'Boolean(signedInAccount && state.settings)');
  await run(win,'openDashboardHome()');
  const dash=electron.BrowserWindow.getAllWindows().find(w=>w!==win);
  await wait(dash,"!!document.querySelector('[data-workspace=interview]').onclick");
  const click=id=>run(dash,"document.querySelector("+JSON.stringify(id)+").click(); void 0");
  for(const lang of ['en','zh-CN']){
    await run(dash,'window.dashboardAccount.setInterfaceLanguage('+JSON.stringify(lang)+')');
    await wait(dash,'document.documentElement.lang==='+JSON.stringify(lang));
    assert.equal(await run(dash,"document.querySelector('#dashboardTutorial').textContent"),lang==='en'?'Start Tutorial':'开始教程');
    assert.ok(await run(dash,"!document.querySelector('#dashboardGuideLauncher,#dashboardGuide')"));
  }
  await run(win,'inSession=true;void 0');
  await click('#dashboardTutorial');
  await wait(dash,"document.querySelector('#preview').textContent.includes('结束当前面试')");
  assert.equal(await run(win,'tourStep'),-1);
  await run(dash,"document.querySelector('#preview').close()");
  await run(win,'inSession=false;void 0');
  await click('#dashboardTutorial');
  await wait(win,"tourStep===0 && !$('tutorialCard').hidden");
  if(process.env.MENU_TOUR_FIXTURE_SCREENSHOT){
    await run(win,"while(tourStep>=0 && $('tutorialCard').dataset.target!=='barCapture')$('nextTour').click();void 0");
    fs.writeFileSync(process.env.MENU_TOUR_FIXTURE_SCREENSHOT,(await win.webContents.capturePage()).toPNG());
    await run(win,"while(tourStep>0)$('previousTour').click();void 0");
  }
  const visited=await run(win,`(async()=>{
    const seen=[];
    if($('toolMenu').hidden)throw Error('Settings menu hidden');
    const original=$('gearOutput').value;
    while(tourStep>=0 && seen.length<=menuGuide.length){
      const id=$('tutorialCard').dataset.target;
      const control=$(id);
      if(!control || !control.getClientRects().length || document.querySelectorAll('.tour-focus').length!==1 ||
          !control.classList.contains('tour-focus') || $('toolMenu').contains($('tutorialCard')))throw Error('Missing button tooltip: '+id);
      const r=control.getBoundingClientRect(),tip=$('tutorialCard').getBoundingClientRect();
      if(tip.left<0 || tip.top<0 || tip.bottom>innerHeight+1 || tip.right>innerWidth+1 ||
          (tip.left<r.right && tip.right>r.left && tip.top<r.bottom && tip.bottom>r.top))throw Error('Tooltip overlaps button or viewport: '+id);
      if(id==='gearOutput'){
        $('gearOutput').value='zh';await $('gearOutput').onchange();
        if((await window.api.getSettings()).answerLanguage!=='zh')throw Error('Menu change did not save');
        $('gearOutput').value=original;await $('gearOutput').onchange();
        $('previousTour').click();$('nextTour').click();
        if($('tutorialCard').dataset.target!==id)throw Error('Back/next changed target');
      }
      seen.push(id); $('nextTour').click();
    }
    return seen;
  })()`);
  const expected=await run(win,"menuGuide.filter(([id])=>!['openWorksheet','openWorkspace'].includes(id) && (id!=='openModelCredentials' || !state.settings.managedAI)).map(([id])=>id)");
  assert.deepEqual(visited,expected);

  await wait(win,"tourStep===-1 && document.body.dataset.view==='dashboard'");
  assert.ok(dash.isVisible());
  await click('[data-workspace=written]');
  await wait(win,"workspaceMode==='written' && $('codingDialog').open");
  assert.equal(await run(win,'inSession'),false);
  await run(win,"(async()=>{$('codingDialog').close();await showPanel('menu');$('gearMenuTutorial').click();})()");
  await wait(win,"tourStep===0 && !$('tutorialCard').hidden");
  const writtenTargets=await run(win,"visibleSteps.map(([id])=>id)");
  assert.ok(!writtenTargets.includes('gearAudio'),'Written mode must omit the hidden meeting audio language');
  assert.ok(writtenTargets.includes('gearCode'));
  await run(win,"$('skipTour').click();void 0");
  await wait(win,"tourStep===-1 && !$('toolMenu').hidden");
  console.log('PASS: sidebar guide removed in both languages, active-session guard, current menu targets, saved setting, mode-aware steps and return, and written worksheet launch.');
}
if(process.versions.electron){
  const electron=require('electron'),profile=process.argv.at(-1);
  electron.app.setPath('appData',profile);electron.app.setPath('userData',profile);
  const account=async(action,patch)=>action==='preferences' ? {email:'fixture@example.test',preferences:patch} : {email:'fixture@example.test'};
  require('../src/main/accounts').accountClient=()=>account;
  require('../src/main/windowsUpdate').checkAtStartup=async()=>{};
  electron.app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',()=>exercise(win,electron)
    .then(()=>electron.app.exit(0)).catch(error=>{console.error(error.message);electron.app.exit(1);})));
  require('../src/main/main');
}else{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'ia-dashboard-guide-'));
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  try{
    const result=require('node:child_process').spawnSync(require('electron'),[__filename,profile],{env,windowsHide:true,stdio:'inherit',timeout:90000});
    if(result.error)console.error(result.error.message);process.exitCode=result.status??1;
  }finally{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
