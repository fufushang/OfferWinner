'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn,execFile} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {promisify} = require('node:util');
const {randomUUID,createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const {visit} = require('./check-windows-upgrade.cjs');
const exec = promisify(execFile);
const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));
const repo = path.resolve(__dirname,'..');
const [work,python,openssl,edge,previous] = process.argv.slice(2);
const ps = path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
const script = (file,...args)=>exec(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,file),...args],{windowsHide:true,timeout:220000});
async function until(read, label, ms=20000) {
  const end = Date.now()+ms;
  while(Date.now()<end) { const result=await read(); if(result)return result; await sleep(120); }
  throw Error('Timed out: '+label);
}
async function connectPage(url,work) {
  const socket=new WebSocket(url);
  await once(socket,'open');
  let counter=0;
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++counter;
    const receive=event=>{
      const msg=JSON.parse(event.data);if(msg.id!==id)return;
      socket.removeEventListener('message',receive);msg.error?reject(Error(msg.error.message)):resolve(msg.result);
    };
    socket.addEventListener('message',receive);socket.send(JSON.stringify({id,method,params}));
  });
  const js=async expression=>{
    const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description?.split('\n')[0] || 'Web UI evaluation failed');
    return r.result.value;
  };
  const wait=(expr,label)=>until(()=>js(expr).catch(()=>false),label);
  const shot=async name=>fs.writeFile(path.join(work,name+'.png'),Buffer.from((await cdp('Page.captureScreenshot')).data,'base64'));
  const clickElement=async selector=>{
    const point=await js(`(()=>{const a=document.querySelector(${JSON.stringify(selector)});a.scrollIntoView({block:'center'});const r=a.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    for (const type of ['mousePressed','mouseReleased']) await cdp('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
  };
  return {socket,cdp,js,wait,shot,clickElement};
}
async function withEdge(edge,origin,run,work,exercise) {
  const profile=path.join(run,'edge');
  const browser=spawn(edge,['--user-data-dir='+profile,'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--headless=new','--disable-gpu','--no-first-run','--window-size=1280,820',origin+'/dashboard'],{windowsHide:true,stdio:'ignore'});
  let socket;
  try {
    const target=await until(async()=>{
      try {
        const port=parseInt(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8'),10);
        return (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.url.startsWith(origin));
      }catch{return false;}
    },'Edge web portal');
    const page=await connectPage(target.webSocketDebuggerUrl,work);
    socket=page.socket;
    const {cdp}=page;
    await exercise(page);
    await cdp('Browser.close').catch(()=>{});
  }finally{socket?.close();if(browser.exitCode===null)browser.kill();}
}
async function webFlow(origin,email,password,replacement,getCode,run) {
  await withEdge(edge,origin,run,work,async({js,wait,shot})=>{
    const mode=async action=>{await js('location.hash='+JSON.stringify(action));await wait('mode==='+JSON.stringify(action),action);};
    const submit=async fields=>{
      await js('for(const [k,v] of Object.entries('+JSON.stringify(fields)+'))document.forms[0].elements[k].value=v;document.querySelector("#submit").click();true');
    };
    await wait('location.pathname==="/login" && !!document.querySelector("#submit")','unauthenticated redirect');
    await mode('register');await submit({email,password});
    await wait('document.querySelector("#name")?.textContent==='+JSON.stringify(email.split('@')[0]),'registered dashboard');
    await shot('web-dashboard');
    const routes=await js('[...document.querySelectorAll("nav a")].map(a=>a.hash)');
    assert.equal(routes.length,6);
    for(const hash of routes.slice(1)){
      await js('document.querySelector('+JSON.stringify('nav a[href="'+hash+'"]')+').click()');
      await wait('document.querySelector("#detail")?.className==='+JSON.stringify(hash.slice(1)),hash);
    }
    await js('location.hash="#profile/preferences"');
    await wait('!!document.querySelector(".preference-form select")','preferences');
    await js('const sel=document.querySelectorAll(".preference-form select")[1];sel.value="Swift";sel.dispatchEvent(new Event("change"));document.querySelector(".preference-form button[type=submit]").click()');
    await wait('document.querySelector(".preference-form").textContent.includes("Preferences saved.")','saved preferences');
    assert.equal(await js('document.cookie.includes("interview_session")'),false);
    const csrf=await fetch(origin+'/web-api/logout',{method:'POST',headers:{Origin:'https://elsewhere.invalid'}});
    assert.equal(csrf.status,403);
    await js('location.hash="#profile"');
    await wait('[...document.querySelectorAll(".fields button")].some(b=>b.textContent==="Log Out")','profile');
    await js('[...document.querySelectorAll(".fields button")].find(b=>b.textContent==="Log Out").click()');
    await wait('location.pathname==="/login"','logout');
    await mode('request-reset');await submit({email});
    await wait('location.hash==="#reset-password"','reset request');
    await submit({email,code:await getCode(),password:replacement});
    await wait('location.hash==="#login"','new password accepted');
    await submit({email,password});
    await wait('document.querySelector("#status")?.textContent.includes("Incorrect")','old password rejected');
    await submit({email,password:replacement});
    await wait('document.querySelector("#name")?.textContent==='+JSON.stringify(email.split('@')[0]),'new password login');
    console.log('PASS Edge registration, six dashboard routes, synced preferences, logout, STARTTLS mail, reset and new-password login');
  });
}
async function runAcceptance(){
  const run=await fs.mkdtemp(path.join(work,'run-'));
  const archive=path.join(repo,'dist','Interview-Assistant-Windows-x64.zip');
  const svc=spawn(python,['-B',path.join(__dirname,'beta-test-service.py'),archive,run,openssl],{windowsHide:true,stdio:['pipe','pipe','inherit']});
  const lines=[];createInterface({input:svc.stdout}).on('line',line=>lines.push(line));
  const line=prefix=>until(()=>{if(svc.exitCode!==null)throw Error('Fixture exited');return lines.find(v=>v.startsWith(prefix));},'fixture '+prefix);
  const profile=path.join(run,'desktop');await fs.mkdir(profile);
  const root=path.join(run,'install');
  try{
    const [origin,email,sha]=JSON.parse((await line('READY ')).slice(6));
    process.env.INTERVIEW_ACCOUNT_ORIGIN=origin;
    const password=randomUUID(), replacement=randomUUID();
    await webFlow(origin,email,password,replacement,async()=>(await line('MAIL ')).slice(5),run);
    // Test the desktop sign-in form before switching versions.
    const credentials=JSON.stringify([email,replacement]);
    const login=await visit(previous,profile,`(async()=>{$('welcomeEmail').click();await new Promise(r=>setTimeout(r,400));const [e,p]=${credentials};$('accountEmail').value=e;$('accountPassword').value=p;$('accountForm').querySelector('[value=login]').click();for(let i=0;i<80 && !$('accountStatus').textContent.includes(e);i++)await new Promise(r=>setTimeout(r,100));return [$('accountStatus').textContent,(await window.api.getSettings()).codeLanguage];})()`);
    assert.ok(login[0].includes(email));assert.equal(login[1],'Swift');
    const baseline=path.join(work,'update-baseline.zip');
    const baselineHash=createHash('sha256').update(await fs.readFile(baseline)).digest('hex');
    await script('Install-Windows.ps1','-Archive',baseline,'-Sha256',baselineHash,'-InstallDir',root,'-ExpectedVersion','1.4.99');
    const before=path.join(root,'versions','1.4.99-'+baselineHash.slice(0,12),'Interview Assistant.exe');
    // 1.4.0 predates origin-scoped token names. Sign in on the update-capable baseline.
    const savedSession=await visit(before,profile,`(async()=>{const [email,password]=${credentials};await window.api.account('login',{email,password});await $('recordPractice').onclick();const id=activePractice.id;practiceEvent('transcript','Beta upgrade verification','microphone','candidate');await $('recordPractice').onclick();return id;})()`);
    assert.ok(savedSession);
    svc.stdin.write('publish\n');await line('PUBLISHED');
    const proc=spawn(before,['--user-data-dir='+profile],{windowsHide:true,stdio:'ignore'});
    try{
      const result=await script('accept-update-dialogs.ps1','-AppProcess',String(proc.pid));
      assert.ok(result.stdout.includes('Selected Restart now'));
    }finally{if(proc.exitCode===null)await Promise.race([once(proc,'exit'),sleep(7000)]);if(proc.exitCode===null)proc.kill();}
    const version=require('../package.json').version;
    const current=path.join(root,'versions',version+'-'+sha.slice(0,12),'Interview Assistant.exe');
    // Verify that relaunch created the new executable before reopening it for inspection.
    const launch=await until(()=>exec(ps,['-NoProfile','-Command',
      '$p=Get-Process -Name "Interview Assistant" -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $env:BETA_TEST_EXE -and $_.MainWindowHandle -ne 0}; if (!$p){exit 1}; $p | ForEach-Object {$_.CloseMainWindow() | Out-Null}; "relaunched"'],
      {env:{...process.env,BETA_TEST_EXE:current},windowsHide:true}).catch(()=>null),'upgraded executable restart');
    assert.ok(launch?.stdout.includes('relaunched'),'new version actually relaunched');
    const reopened=await visit(current,profile,"(async()=>{const a=await window.api.account('account');const sessions=await practiceRequest('sessions','readonly',t=>t.getAll());return [a?.email,(await window.api.getSettings()).codeLanguage,a?.billing?.mode,sessions.find(s=>s.endedAt)?.id];})()");
    assert.deepEqual(reopened,[email,'Swift','simulation',savedSession]);
    const result={browser:'Microsoft Edge',webRoutes:6,recovery:'Local STARTTLS SMTP receiver; external delivery pending',previousDesktop:'1.4.0',startupBaseline:'1.4.99 (QA)',installed:version,sha256:sha,relaunched:true,accountRetained:true,codeLanguage:'Swift',billing:'simulation'};
    await fs.writeFile(path.join(work,'acceptance.json'),JSON.stringify(result,null,2));
    console.log('PASS packaged login, startup prompt, full ZIP installation, native restart, account and preference retained.');
  }finally{svc.stdin.end('stop\n');}
}
module.exports={connectPage,withEdge,until,script};
if(require.main===module)runAcceptance().catch(error=>{console.error(error.message);process.exitCode=1;});
