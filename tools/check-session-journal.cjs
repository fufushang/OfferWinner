'use strict';
// Isolated Windows UI acceptance. Synthetic records and a local model transport.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), os=require('node:os');

async function exercise(win,electron,provider) {
  const run=async(w,js)=>{
    try{return await w.webContents.executeJavaScript(js,true);}
    catch(error){throw Error('Fixture operation '+js.slice(0,80)+' failed: '+error.message);}
  };
  const wait=async(w,condition)=>{
    for(let i=0;i<150;i++){if(await run(w,condition))return;await new Promise(r=>setTimeout(r,50));}
    throw Error('Timed out: '+condition);
  };
  await wait(win,'Boolean(signedInAccount && state.settings)');
  await run(win,'openDashboardHome()');
  const dash=electron.BrowserWindow.getAllWindows().find(w=>w!==win);
  await wait(dash,"typeof route==='function' && document.querySelector('[data-workspace=interview]').onclick!==null");
  await run(dash,"window.dashboardAccount.setInterfaceLanguage('zh-CN')");
  await wait(dash,"document.documentElement.lang==='zh-CN'");
  await run(dash,"location.hash='sessions'; void 0");
  await wait(dash,"document.querySelector('.journal-index')?.textContent.includes('暂无会话记录')");
  await run(dash,"document.querySelector('#journalSettings').click();document.querySelector('#dashboardRecordPractice').onclick()");
  await wait(dash,"document.querySelector('.journal-index')?.textContent.includes('记录中')");
  assert.ok(await run(dash,"document.querySelector('#dashboardDeleteSession').disabled"));
  await run(dash,"document.querySelector('#dashboardRecordPractice').onclick()");
  await run(dash,"document.querySelector('#detail dialog').close()");
  const eid='88888888-0000-4000-9000-000000000001';
  await run(win,`(async()=>{
    const owner=signedInAccount.email;
    for(const [id,title,day] of [['fixture-a','云杉科技 · 后端工程师','12'],['fixture-b','青禾科技 · 平台工程师','10']]){
      const time='2026-12-'+day+'T06:';
      await practiceRequest('sessions','readwrite',s=>s.put({id,title,recordingAccount:owner,startedAt:time+'00:00Z',endedAt:time+'32:00Z',mode:'interview',schemaVersion:1}));
      const common={sessionId:id,questionId:'q'+id,timestamp:time+'08:00Z'};
      await practiceRequest('events','readwrite',s=>{
        s.add({...common,type:'transcript',speaker:'interviewer',text:'请介绍一个项目。',source:'system'});
        s.add({...common,timestamp:time+'09:00Z',type:'transcript',eventId:${JSON.stringify(eid)},speaker:'candidate',text:'测试发言 '+id,source:'microphone'});
        s.add({...common,type:'question',speaker:'prompt',text:'请介绍一个项目。',answerId:'reply',source:'app'});
        return s.add({...common,type:'answer',speaker:'assistant',text:'示例建议',answerId:'reply',source:'app'});
      });
    }
  })()`);
  await run(dash,'route();void 0');
  const row=id=>"document.querySelector('[data-session-id=\""+id+"\"]')";
  const choose=async id=>{await wait(dash,'!!'+row(id));await run(dash,row(id)+'.onclick()');};
  const current=title=>"document.querySelector('.journal-detail header h2')?.textContent==="+JSON.stringify(title);
  await wait(dash,'!!'+row('fixture-a'));
  // Delay A's detail response until after B becomes visible.
  await run(win,`window.originalJournal=dashboardPracticeJournal; dashboardPracticeJournal=async(a,id,s)=>{
    if(a==='session' && id==='fixture-a' && !window.delayedOnce){window.delayedOnce=true;await new Promise(r=>{window.releaseDetail=r;});}
    return originalJournal(a,id,s);
  }; void 0`);
  await run(dash,row('fixture-a')+'.click();void 0');await wait(win,'!!window.releaseDetail');
  await choose('fixture-b');await run(win,'releaseDetail();void 0');
  await wait(dash,current('青禾科技 · 平台工程师'));
  await choose('fixture-a');
  assert.ok(await run(dash,"document.querySelector('[data-tab=events]').getAttribute('aria-pressed')==='true'"));
  await run(dash,"document.querySelector('#dashboardReviewPractice').click(); document.querySelector('.journal-generation button').click();");
  await wait(dash,"document.querySelector('#dashboardReviewPractice').disabled");
  await choose('fixture-b');
  for(let i=0;i<100 && !provider.release;i++)await new Promise(r=>setTimeout(r,30));
  assert.ok(provider.release,'Provider received the request');provider.release();
  await wait(win,"(async()=>!!(await selectedPractice('fixture-a')).report)()");
  assert.ok(await run(dash,current('青禾科技 · 平台工程师')));
  assert.equal(await run(win,"(async()=>!!(await selectedPractice('fixture-b')).report)()"),false);
  assert.ok(await run(dash,"!document.querySelector('.journal-report')"));
  await choose('fixture-a');
  assert.ok(await run(dash,"document.querySelector('.journal-report')?.textContent.includes('下一步练习')"));
  if(process.env.JOURNAL_FIXTURE_SCREENSHOT){
    const image=await dash.webContents.capturePage();
    fs.writeFileSync(process.env.JOURNAL_FIXTURE_SCREENSHOT,image.toPNG());
  }
  provider.failNext=true;
  await run(dash,"document.querySelector('#dashboardReviewPractice').click(); document.querySelector('.journal-generation button').onclick()");
  assert.ok(await run(dash,"!!document.querySelector('.resource-status').textContent && document.querySelector('.journal-report').textContent.includes('下一步练习')"));
  await run(dash,"document.querySelector('.journal-report section button').click()");
  assert.ok(await run(dash,"document.querySelector('.journal-highlight')?.textContent.includes('测试发言 fixture-a')"));
  await run(dash,"[...document.querySelectorAll('.journal-events button')].find(b=>b.textContent==='查看 AI 建议').click()");
  assert.ok(await run(dash,"document.querySelector('.journal-highlight')?.textContent.includes('示例建议')"));
  for(const id of ['fixture-a','fixture-b']){
    await choose(id);
    const file=path.join(electron.app.getPath('userData'),id+'.md');
    const downloaded=new Promise((resolve,reject)=>dash.webContents.session.once('will-download',(_,item)=>{
      assert.equal(item.getFilename(),'practice-'+id+'.md');item.setSavePath(file);
      item.once('done',(_,state)=>state==='completed'?resolve():reject(Error(state)));
    }));
    await run(dash,"document.querySelector('#dashboardExportPractice').onclick()");await downloaded;
    const text=fs.readFileSync(file,'utf8');assert.ok(text.includes('测试发言 '+id));
    assert.equal(text.includes('## AI 复盘'),id==='fixture-a');
    assert.ok(!text.includes(id==='fixture-a'?'fixture-b':'fixture-a'));
  }
  dash.setMinimumSize(400,400);dash.setSize(720,680);
  await choose('fixture-b');
  await wait(dash,"getComputedStyle(document.querySelector('.journal-index')).display==='none'");
  await run(dash,"document.querySelector('.journal-back').click()");
  assert.ok(await run(dash,"getComputedStyle(document.querySelector('.journal-detail')).display==='none' && document.querySelector('[aria-current=true][data-session-id]').dataset.sessionId==='fixture-b'"));
  await run(dash,"window.dashboardAccount.setInterfaceLanguage('en')");
  await wait(dash,"document.querySelector('#journalSettings').textContent==='Local recording settings'");
  await choose('fixture-a');
  assert.equal(await run(dash,"document.querySelector('#dashboardReviewPractice').textContent"),'Regenerate review in English');
  await run(dash,"window.confirm=()=>false;document.querySelector('#dashboardDeleteSession').onclick()");
  assert.ok(await run(win,"(async()=>!!(await selectedPractice('fixture-a')))()"));
  // Delete while a review response is still pending.
  provider.release=null;
  await run(dash,"document.querySelector('#dashboardReviewPractice').click();document.querySelector('.journal-generation button').click()");
  for(let i=0;i<100&&!provider.release;i++)await new Promise(r=>setTimeout(r,30));
  assert.ok(provider.release);
  await run(dash,"window.confirm=()=>true;document.querySelector('#dashboardDeleteSession').onclick()");
  provider.release();
  await wait(win,"!reviewPending");
  assert.equal(await run(win,"selectedPractice('fixture-a')"),null);
  assert.equal(await run(win,"practiceRequest('events','readonly',s=>s.index('session').count('fixture-a'))"),0);
  await run(win,`(async()=>{
    const record=await selectedPractice('fixture-b');
    delete record.events;record.mode='phone';
    await updatePhoneDocument(record,null,true);
  })()`);
  await run(dash,'route();void 0');await choose('fixture-b');
  assert.ok(await run(win,"(async()=>!!(await practiceRequest('events','readonly',s=>s.get('phone:fixture-b'))))()"));
  await run(dash,"document.querySelector('#dashboardDeleteSession').onclick()");
  assert.equal(await run(win,"practiceRequest('events','readonly',s=>s.count('phone:fixture-b'))"),0);
  assert.equal(await run(win,"practiceRequest('events','readonly',s=>s.index('session').count('fixture-b'))"),0);
  await run(dash,'route();void 0');
  await wait(dash,"document.querySelector('.journal-index [data-session-id]') && !document.querySelector('[data-session-id=\"fixture-a\"],[data-session-id=\"fixture-b\"]')");
  console.log('PASS: cancellation, active recording guard, reviewed session deletion, delayed result, phone events and persistence.');
  console.log('PASS: empty, recording, date list, stale details, delayed review isolation, citation and Q&A navigation, both Markdown downloads, narrow layout and language switch.');
}
if(process.versions.electron) {
  const electron=require('electron'),profile=process.argv.at(-1);
  electron.app.setPath('appData',profile);electron.app.setPath('userData',profile);
  const provider={};
  const account=async()=>({email:'fixture@example.test'});
  account.answer=async body=>{
    if(provider.failNext){provider.failNext=false;return new Response('fixture',{status:400});}
    const entries=JSON.parse(body.messages[1].content).entries;
    const ref=entries.find(e=>e.speaker==='candidate').eventId;
    assert.ok(ref);await new Promise(r=>{provider.release=r;});
    const sections={'Technical accuracy':'解释了排查思路。 [event:'+ref+']',Communication:'先说结论，再说明过程。',Evidence:'补充一组对比数据。','Next practice':'用一分钟重答项目问题。'};
    return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(sections)}}]})+'\n\ndata: [DONE]\n\n');
  };
  require('../src/main/accounts').accountClient=()=>account;
  require('../src/main/windowsUpdate').checkAtStartup=async()=>{};
  electron.app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',()=>exercise(win,electron,provider)
    .then(()=>electron.app.exit(0)).catch(error=>{console.error(error.message);electron.app.exit(1);})));
  require('../src/main/main');
} else {
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'ia-journal-'));
  const env={...process.env,INTERVIEW_MANAGED_AI:'1'};delete env.ELECTRON_RUN_AS_NODE;
  try{
    const result=require('node:child_process').spawnSync(require('electron'),[__filename,profile],{env,windowsHide:true,stdio:'inherit',timeout:65000});
    if(result.error)console.error(result.error.message);
    process.exitCode=result.status??1;
  }finally{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
