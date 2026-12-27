'use strict';
// Run with node tools/check-interview-preparation.cjs. All data and model replies are local fixtures.
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');

async function exercise(workspace,electron,requests) {
  const run=(win,script)=>win.webContents.executeJavaScript(script,true);
  const wait=async (win,condition)=>{
    for(let i=0;i<120;i++){if(await run(win,condition)) return;await new Promise(r=>setTimeout(r,70));}
    throw Error('Timed out: '+condition);
  };
  await wait(workspace,'Boolean(state.settings && signedInAccount)');
  let dash;
  async function dashboard(){
    await run(workspace,'openDashboardHome()');
    dash=electron.BrowserWindow.getAllWindows().find(w=>w!==workspace);
    await wait(dash,"!!document.querySelector('nav a[href=\"#preparations\"]')");
  }
  const page=hash=>run(dash,'location.hash='+JSON.stringify(hash)+'; void 0;');
  const btn=text=>"Array.from(document.querySelectorAll('#detail button')).find(b=>b.textContent==="+JSON.stringify(text)+")";
  const click=async text=>{await wait(dash,'!!'+btn(text));await run(dash,btn(text)+'.click()');};
  const field=async(key,value)=>run(dash,`{const x=document.querySelector('[data-prep-field=${key}]');x.value=${JSON.stringify(value)};x.oninput();}`);
  const pick=async(label,file)=>run(dash,`{const s=document.querySelector('select[aria-label="${label}"]');s.value=[...s.options].find(o=>o.text===${JSON.stringify(file)}).value;s.onchange();}`);
  const idle=()=>wait(dash,"!!document.querySelector('.prep-content') && !document.querySelector('.prep-content').disabled");
  async function newPlan(company){
    await page('preparations');await click('New interview');
    await wait(dash,"!!document.querySelector('[data-prep-field=company]')");
    await field('company',company);await field('position','Backend');
  }
  async function startAndAsk(company){
    await run(dash,"document.querySelector('#detail select[aria-label=\"Interview audio\"]').value='interview-silent'");
    await click('Start this interview');
    try {await wait(workspace,'inSession && state.preparation?.label.includes('+JSON.stringify(company)+')');}
    catch(error){throw Error(error.message+'; '+await run(dash,"document.querySelector('.resource-status')?.textContent")+'; '+await run(workspace,"[inSession,state.preparation?.label,$('sessionAction').disabled,$('finishInterview').disabled].join(',')"));}
    await run(workspace,"$('questionBox').value='What experience fits this position?'; $('generateBtn').click()");
    await wait(workspace,"$('answer').textContent.includes('Fixture reply') && !state.generating");
    await run(workspace,'endSession()');
  }
  await dashboard();
  await run(dash,"window.dashboardAccount.materials('add','Resume C.md','FIXTURE_RESUME_C')");
  await run(dash,"window.dashboardAccount.materials('add','Resume B.txt','FIXTURE_RESUME_B')");
  await newPlan('Company A');
  await click('Upload resume');await idle();
  await click('Preview');
  await wait(dash,"document.querySelector('#preview[open] pre')?.textContent==='FIXTURE_RESUME_A'");
  await run(dash,"document.querySelector('#preview').close()");
  await field('job','FIXTURE_JOB_A FIXTURE_TECH_A');
  await pick('Choose resume','Resume B.txt');await pick('Choose resume','Resume C.md');
  assert.equal(await run(dash,"document.querySelectorAll('.resume-tile').length"),3);
  assert.equal(await run(dash,"document.querySelector('.resume-upload')"),null);
  assert.equal(await run(dash,"document.querySelectorAll('[data-prep-field=round],[data-prep-field=technical]').length"),0);
  await click('Save');
  await wait(dash,"document.querySelector('#detail h1').textContent.includes('Company A')");
  const idA=await run(dash,"location.hash.split('/')[1]");
  await startAndAsk('Company A');
  assert.match(requests[0],/FIXTURE_RESUME_A/);assert.doesNotMatch(requests[0],/FIXTURE_RESUME_C/);
  assert.match(requests[0],/FIXTURE_JOB_A/);assert.match(requests[0],/FIXTURE_TECH_A/);
  assert.doesNotMatch(requests[0],/FIXTURE_RESUME_B/);
  await dashboard();await newPlan('Company B');
  await pick('Choose resume','Resume A.txt');await pick('Choose resume','Resume B.txt');
  await run(dash,"document.querySelectorAll('.resume-tile input')[1].click()");
  await field('job','FIXTURE_JOB_B FIXTURE_TECH_B');
  await startAndAsk('Company B');
  assert.match(requests[1],/FIXTURE_RESUME_B/);assert.match(requests[1],/FIXTURE_JOB_B/);
  assert.match(requests[1],/FIXTURE_TECH_B/);assert.doesNotMatch(requests[1],/FIXTURE_(RESUME|TECH|PROJECT|JOB)_A/);
  await run(workspace,`window.fixtureAudio=new AudioContext();
    getMicStream=async()=>fixtureAudio.createMediaStreamDestination().stream;
    getSystemStream=getMicStream;
    state.settings.managedAI=false;state.settings.deepgramApiKey='fixture';
    window.WebSocket=class {static OPEN=1; constructor(){queueMicrotask(()=>{this.readyState=1;this.onopen();});} send(){} close(){this.readyState=3;}};
    void 0`);
  for (const mode of ['interview-phone','interview-audio']) {
    await dashboard();await page('preparations/'+idA);await wait(dash,'!!'+btn('Start this interview'));
    await run(dash,"document.querySelector('#detail select[aria-label=\"Interview audio\"]').value="+JSON.stringify(mode));
    await click('Start this interview');
    if(mode==='interview-phone') {
      await wait(dash,'!!'+btn('Label speakers manually')+' && !'+btn('Label speakers manually')+'.disabled');
      await click('Label speakers manually');
    }
    await wait(workspace,"inSession && state.listening && !$('sessionAction').disabled");
    assert.equal(await run(workspace,'state.preparation.id'),idA);
    assert.equal(await run(workspace,'Boolean(state.phone)'),mode==='interview-phone');
    await run(workspace,'endSession()');
  }
  await dashboard();await page('preparations/'+idA);await click('Remove from interview');await click('Save');await idle();
  let plans=await run(dash,"window.dashboardAccount.materials('preparations')");
  assert.equal(plans.find(p=>p.id===idA).resumes.length,2);
  assert.equal(plans.find(p=>p.id===idA).resume,plans.find(p=>p.id===idA).resumes[0]);
  const library=await run(dash,"window.dashboardAccount.materials('list')");
  assert.ok(library.some(d=>d.name==='Resume A.txt'));
  await page('materials');
  await wait(dash,"!!document.querySelector('#dashboardDocumentList li button')");
  await run(dash,`window.confirm=message=>{window.confirmation=message;return true}; const row=[...document.querySelectorAll('#dashboardDocumentList li')].find(r=>r.textContent.includes('Resume B.txt'));row.querySelector('button:last-child').click();`);
  await wait(dash,"!!window.confirmation && !document.querySelector('#dashboardDocumentList').textContent.includes('Resume B.txt')");
  assert.match(await run(dash,'window.confirmation'),/Company B/);
  plans=await run(dash,"window.dashboardAccount.materials('preparations')");
  assert.equal(plans.find(p=>p.company==='Company B').resume,library.find(d=>d.name==='Resume A.txt').id);
  console.log('PASS: two independent preparations, three-resume limit, single selection, preview, editable requirements, scoped provider requests, silent/audio/phone entry, detach and library delete.');
}
if(process.versions.electron){
  const electron=require('electron'),profile=process.argv.at(-1);
  electron.app.setPath('appData',profile);electron.app.setPath('userData',profile);
  const requests=[];
  const account=async()=>({email:'fixture@example.test'});
  account.interviewAccess=async()=>({email:'fixture@example.test',now:100,access:{status:'active',expiresAt:3700}});
  account.answer=async body=>{
    requests.push(JSON.stringify(body.messages));
    return new Response('data: {"choices":[{"delta":{"content":"Fixture reply"}}]}\n\ndata: [DONE]\n\n');
  };
  require('../src/main/accounts').accountClient=()=>account;
  require('../src/main/windowsUpdate').checkAtStartup=async()=>{};
  const files=['Resume A.txt'];
  for(const [i,text] of ['FIXTURE_RESUME_A'].entries())fs.writeFileSync(path.join(profile,files[i]),text);
  electron.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path.join(profile,files.shift())]});
  electron.app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',()=>exercise(win,electron,requests)
    .then(()=>electron.app.exit(0)).catch(error=>{console.error(error.message);electron.app.exit(1);})));
  require('../src/main/main');
} else {
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'ia-preparation-'));
  const env={...process.env,INTERVIEW_MANAGED_AI:'1'};delete env.ELECTRON_RUN_AS_NODE;
  try {
    const r=require('node:child_process').spawnSync(require('electron'),[__filename,profile],{env,stdio:'inherit',windowsHide:true,timeout:90000});
    if(r.error)console.error(r.error.message);
    process.exitCode=r.status??1;
  } finally {fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
