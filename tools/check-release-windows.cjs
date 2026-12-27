'use strict';
const fs=require('node:fs/promises');
const {createReadStream}=require('node:fs');
const path=require('node:path');
const {spawn,execFile}=require('node:child_process');
const {once}=require('node:events');
const {createHash,randomUUID}=require('node:crypto');
const {createInterface}=require('node:readline');
const {promisify}=require('node:util');
const assert=require('node:assert/strict');
const {visit}=require('./check-windows-upgrade.cjs');
const {withEdge,until,script}=require('./check-beta-windows.cjs');
const exec=promisify(execFile);
const [work,python,edge]=process.argv.slice(2);
const repo=path.resolve(__dirname,'..');
const oldHash='09039ec786e94da0f2eb24e710a7fb1ccb17afccb6a4cc3b50786046906425a1';
const oldZip=path.join(work,'Interview-Assistant-Windows-1.11.0.zip');
const newZip=path.join(repo,'dist','Interview-Assistant-Windows-x64.zip');
async function digest(file){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}
const expression=body=>'(async()=>{'+body+'})()';
const savedState=`const account=await window.api.account('account');
  const sessions=await practiceRequest('sessions','readonly',t=>t.getAll());
  const events=await practiceRequest('events','readonly',t=>t.getAll());
  return {email:account?.email,mode:account?.billing?.mode,sessions:sessions.map(s=>s.id).sort(),events:events.map(e=>[e.sessionId,e.text]).sort()};`;
const record=text=>`await $('recordPractice').onclick();practiceEvent('transcript',${JSON.stringify(text)},'microphone','candidate');await $('recordPractice').onclick();`;
async function run(){
  assert.equal(await digest(oldZip),oldHash);
  const run=await fs.mkdtemp(path.join(work,'run-'));
  const profile=path.join(run,'profile'),downloads=path.join(run,'downloads'),root=path.join(run,'install');
  await Promise.all([fs.mkdir(profile),fs.mkdir(downloads)]);
  const email=randomUUID()+'@example.invalid',password=randomUUID(),credentials=JSON.stringify({email,password});
  const proc=spawn(python,['-B',path.join(__dirname,'release-test-service.py'),oldZip,newZip,run],{windowsHide:true,stdio:['pipe','pipe','inherit']});
  const lines=[];createInterface({input:proc.stdout}).on('line',v=>{
    lines.push(v);
    if(v.startsWith('UPDATE ') || v.startsWith('CUT '))console.log(v);
  });
  const line=prefix=>until(()=>{if(proc.exitCode!==null)throw Error('Service exited');return lines.find(v=>v.startsWith(prefix));},prefix,60000);
  try{
    const origin=(await line('READY ')).slice(6);
    process.env.INTERVIEW_ACCOUNT_ORIGIN=origin;
    await script('Install-Windows.ps1','-Archive',oldZip,'-Sha256',oldHash,'-InstallDir',root,'-ExpectedVersion','1.11.0');
    const before=path.join(root,'versions','1.11.0-'+oldHash.slice(0,12),'Interview Assistant.exe');
    const initial=await visit(before,profile,expression("await window.api.account('register',"+credentials+");"+record('Before update')+savedState));
    assert.equal(initial.email,email);assert.equal(initial.events[0][1],'Before update');
    proc.stdin.write('publish\n');
    const sha=(await line('PUBLISHED ')).slice(10);
    assert.equal(sha,await digest(newZip));
    const failure=await visit(before,profile,expression(record('Old version still working')+savedState),{
      afterLoad:pid=>script('accept-update-dialogs.ps1','-AppProcess',String(pid),'-ExpectFailure')
    });
    const interruptedBytes=Number((await line('CUT ')).slice(4));
    assert.equal(interruptedBytes,1048576);
    assert.equal(failure.email,email);assert.equal(failure.sessions.length,2);
    assert.ok(failure.sessions.includes(initial.sessions[0]));
    assert.deepEqual(await fs.readdir(path.join(root,'versions')),['1.11.0-'+oldHash.slice(0,12)]);
    console.log('PASS real 1.11.0 retained account and recorded another session after interrupted download');
    const retry=spawn(before,['--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding',
      '--disable-background-timer-throttling','--user-data-dir='+profile],{windowsHide:true,stdio:'ignore'});
    const closed=once(retry,'exit');
    retry.once('exit',(code,signal)=>console.log('Retry process exit',code,signal));
    try{
      await script('accept-update-dialogs.ps1','-AppProcess',String(retry.pid));
      await until(()=>retry.exitCode!==null,'old process exiting');
    }finally{if(retry.exitCode===null)retry.kill();await closed;}
    const current=path.join(root,'versions','1.12.0-'+sha.slice(0,12),'Interview Assistant.exe');
    const ps=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
    await until(()=>exec(ps,['-NoProfile','-Command',
      '$p=Get-Process -Name "Interview Assistant" -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $env:TEST_NEW_EXE -and $_.MainWindowHandle -ne 0}; if (!$p){exit 1}; $p | ForEach-Object {$_.CloseMainWindow() | Out-Null}'],
      {env:{...process.env,TEST_NEW_EXE:current},windowsHide:true}).catch(()=>null),'restarted 1.12.0');
    assert.deepEqual(await visit(current,profile,expression(savedState)),failure);
    const upgradedStats = await visit(current,profile,expression("await $('practiceBtn').onclick();return practiceTotals(await practiceRequest('sessions','readonly',s=>s.getAll()));"));
    assert.equal(upgradedStats.finished,2);
    assert.equal(upgradedStats.reviews,0);
    console.log('PASS native retry installed and launched 1.12.0, same account and both sessions retained');
    await withEdge(edge,origin,run,work,async({js,cdp,wait,shot,clickElement})=>{
      await wait('typeof document.forms[0]?.onsubmit==="function"','login form');
      const blocked=await js(`new Promise(resolve=>{
        document.addEventListener('securitypolicyviolation',event=>resolve(event.effectiveDirective),{once:true});
        HTMLFormElement.prototype.submit.call(document.forms[0]);
      })`);
      assert.equal(blocked,'form-action');
      await js('Object.entries('+credentials+').forEach(([k,v])=>document.forms[0].elements[k].value=v);document.querySelector("#submit").click()');
      await wait('document.querySelector("#name")?.textContent==='+JSON.stringify(email.split('@')[0]),'dashboard');
      await js(`document.querySelector('nav a[href="#versions"]').click()`);
      const selector='a[href$="/downloads/windows-1.11.0"]';
      await wait('!!document.querySelector('+JSON.stringify(selector)+')','automatic history');
      await cdp('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
      await js('document.querySelector('+JSON.stringify(selector)+').closest("details").open=true');
      await clickElement(selector);
      const saved=path.join(downloads,path.basename(oldZip));
      await until(()=>fs.stat(saved).catch(()=>null),'Edge history ZIP',60000);
      assert.equal(await digest(saved),oldHash);
      await shot('dashboard-versions');
      await js('document.querySelector("#support").click()');
      await wait('!!document.querySelector("#preview textarea")','ticket form');
      const click=text=>'[...document.querySelectorAll("#preview button")].find(b=>b.textContent==='+JSON.stringify(text)+').click()';
      await js('document.querySelector("#preview textarea").value="Test upgrade feedback";'+click('Submit support ticket'));
      await wait('!!document.querySelector(".ticket-row")','new ticket');
      const ticket=(await js('document.querySelector(".ticket-row").textContent')).split(' · ')[0];
      const staff=(status,message)=>exec(python,['-B',path.join(repo,'backend','support.py'),'--db',path.join(run,'accounts.sqlite3'),'update',ticket,'--status',status,'--reply',message],{windowsHide:true});
      await staff('in_progress','We are reviewing your update.');
      const refresh=async status=>{
        await js('document.querySelector("#preview").close();document.querySelector("#support").click()');
        await wait('document.querySelector(".ticket-row")?.textContent.includes('+JSON.stringify(' · '+status+' · ')+')','ticket '+status);
        await js('document.querySelector(".ticket-row").click()');
      };
      await refresh('In progress');
      await js('document.querySelector("#preview textarea").value="The retry worked.";'+click('Send reply'));
      await wait('document.querySelector(".ticket-row")?.textContent.includes(" · Open · ")','customer follow-up');
      await staff('resolved','Upgrade confirmed.');
      await refresh('Resolved');
      const thread=await js('document.querySelector("#preview").textContent');
      for(const message of ['We are reviewing','The retry worked.','Upgrade confirmed.'])assert.ok(thread.includes(message));
      await shot('support-thread');
    });
    const result={upgradedStats,from:'1.11.0',to:'1.12.0',oldHash,newHash:sha,interruptedBytes,archiveBytes:(await fs.stat(newZip)).size,
      oldVersionCreatedSecondSession:true,accountRetained:true,sessionsRetained:2,transcriptsRetained:2,actualRelaunch:true,
      dashboardDownloadedHash:oldHash,ticketStates:['Open','In progress','Open','Resolved'],billingMode:failure.mode};
    await fs.writeFile(path.join(work,'acceptance.json'),JSON.stringify(result,null,2));
    console.log('PASS Dashboard history download and both sides of ticket conversation');
  }finally{proc.stdin.end('stop\n');}
}
run().catch(error=>{console.error(error.message);process.exitCode=1;});
