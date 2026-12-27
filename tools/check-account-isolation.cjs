'use strict';
// Local-only end-to-end account switching. The account service uses a disposable DB.
const {app,BrowserWindow, safeStorage}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ow-isolation-'));
app.setPath('userData',dir);
app.setPath('appData',dir);
app.on('window-all-closed',()=>{});
app.on('browser-window-created',(_,win)=>{win.setOpacity(0);win.setSkipTaskbar(true)});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const run=(win,code)=>win.webContents.executeJavaScript(code,true);
let stage='init';
const check=async (win,code,label)=>{stage=label;assert.ok(await run(win,code),label);console.log('PASS',label)};
async function page(file,condition,previous){
  stage='load '+file;
  for(let i=0;i<170;i++){
    const win=BrowserWindow.getAllWindows().find(w=>w!==previous && w.webContents.getURL().split(/[?#]/)[0].endsWith('/'+file+'.html'));
    if(win && await run(win,condition).catch(()=>false))return win;
    await wait(100);
  }
  throw Error(stage);
}
const alice={email:'qa-a@example.invalid',password:crypto.randomUUID()};
const bob={email:'qa-b@example.invalid',password:crypto.randomUUID()};
const local=spawn(process.env.CHECK_ACCOUNT_PYTHON||'python3',['-B','-u','-c',[
  'import server',
  'server.initialize_database()',
  'http=server.AccountServer(("127.0.0.1",0),server.Handler)',
  'print(http.server_port,flush=True)',
  'http.serve_forever()',
].join('\n')],{cwd:path.join(root,'backend'),windowsHide:true,stdio:['ignore','pipe','inherit'],
  env:{...process.env,ACCOUNT_DB:path.join(dir,'accounts.db'),ACCOUNT_PUBLIC_ORIGIN:'',ACCOUNT_PUBLIC_ALIASES:''}});
const ready=once(createInterface({input:local.stdout}),'line');
async function exercise(){
  const [port]=await ready;
  assert(/^\d+$/.test(port));
  process.env.INTERVIEW_ACCOUNT_ORIGIN='http://127.0.0.1:'+port;
  process.env.INTERVIEW_MANAGED_AI='1';
  const client=require('../src/main/accounts').accountClient(dir,safeStorage);
  const first=await client('register',alice);
  assert.ok(first.storageId);
  fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({preferenceOwner:alice.email,interviewProfile:'unverified old prompt'}));
  fs.writeFileSync(path.join(dir,'knowledge.json'),JSON.stringify({schemaVersion:2,seq:3,
    docs:[1,2,3].map(i=>({id:'doc_'+i,name:'file'+i,text:'fixture'+i,chars:8})),
    preparations:[{id:'own',owner:alice.email,resumes:['doc_1','doc_2'],resume:'doc_1'},{id:'other',owner:bob.email,resumes:['doc_2'],resume:'doc_2'}]}));
  const seed=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  await seed.loadFile(path.join(root,'src/renderer/journal-transfer.html'));
  await run(seed,`new Promise((resolve,reject)=>{
    const request=indexedDB.open('practice-sessions',1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('sessions',{keyPath:'id'});
      request.result.createObjectStore('events',{autoIncrement:true}).createIndex('session','sessionId');
    };
    request.onsuccess=()=>{
      const t=request.result.transaction(['sessions','events'],'readwrite');
      for(const [id,recordingAccount] of [['mine','qa-a@example.invalid'],['theirs','qa-b@example.invalid'],['unowned',null]]){
        t.objectStore('sessions').put({id,recordingAccount,startedAt:'2026-12-16T00:00:00Z',endedAt:'2026-12-16T00:02:00Z',mode:'interview'});
        t.objectStore('events').add({sessionId:id,type:'transcript',speaker:'interviewer',timestamp:'2026-12-16T00:01:00Z',text:'test-'+id});
      }
      t.oncomplete=()=>{request.result.close();resolve(true)};t.onabort=reject;
    }
  })`);
  seed.destroy();
  globalThis.fetch=new Proxy(globalThis.fetch,{apply(target,self,args){
    const url=String(args[0]);
    if(!url.startsWith(process.env.INTERVIEW_ACCOUNT_ORIGIN+'/'))throw Error('No external calls in QA');
    if(url.endsWith('/managed/deepseek')){
      globalThis.answerStarted=true;
      return new Promise(resolve=>{globalThis.lateAnswer=()=>resolve(new Response('data: {"choices":[{"delta":{"content":"stale-test-only"}}]}\n\ndata: [DONE]\n\n'))});
    }
    return Reflect.apply(target,self,args);
  }});
  require('../src/main/main');
  await wait(350);
  const signed=email=>"state.settings && signedInAccount?.email==="+JSON.stringify(email);
  const signedOut="state.settings && !signedInAccount && document.body.dataset.view==='welcome'";
  let a=await page('index',signed(alice.email));
  const firstPartition=a.webContents.session;
  await check(a,"dashboardPracticeJournal('list').then(r=>r.sessions.length===1 && r.sessions[0].id==='mine')",'legacy owned session only');
  await check(a,"selectedPractice('mine').then(r=>r.events.length===1)",'owned events migrated');
  await check(a,"!state.settings.interviewProfile",'unowned legacy profile quarantined');
  await run(a,"openDashboardHome()");
  let dash=await page('dashboard','!!window.dashboardAccount');
  await check(dash,"dashboardAccount.materials('list').then(items=>items.length===1&&items[0].id==='doc_1')",'unique legacy resume only');
  await run(dash,"dashboardAccount.materials('add','a-doc','example-a')");
  await run(dash,"dashboardAccount.materials('save-context','A-role','A-profile')");
  await run(a,"window.api.saveSettings({autoAnswer:false})");
  await run(a,"localStorage.setItem('qa-private','A'); dashboardPracticeJournal('start')");
  await run(a,"practiceEvent('transcript','session-A','system','interviewer'); $('questionBox').value='pending-A';$('codingPrompt').value='draft-A';pendingScreens.push({preview:'AAAA'});true");
  await run(a,"window.api.generateAnswer({reqId:1,question:'test',transcript:''});true");
  for(let i=0;i<50&&!globalThis.answerStarted;i++)await wait(100);
  assert.ok(globalThis.answerStarted,'request started');
  const switchBy=async(win,code,condition,previous)=>{
    run(win,code).catch(()=>{});
    const next=await page('index',condition,previous);
    assert(previous.isDestroyed());
    return next;
  };
  let login=await switchBy(dash,'dashboardAccount.logout()',signedOut,a);
  let b=await switchBy(login,"accountAction('register',"+JSON.stringify(bob)+")",signed(bob.email),login);
  assert.notEqual(b.webContents.session,firstPartition);
  await run(b,"state.reqId=1;true");
  globalThis.lateAnswer();await wait(500);
  await check(b,"!$('answer').textContent&&!state.history.length&&!$('questionBox').value&&!$('codingPrompt').value&&!pendingScreens.length&&!localStorage.getItem('qa-private')",'fresh profile and stale answer discarded');
  await check(b,"dashboardPracticeJournal('list').then(r=>!r.sessions.length)",'B journal empty');
  await check(b,"dashboardPracticeJournal('export','mine','json').then(()=>false,()=>true)",'B cannot export A');
  await run(b,"openDashboardHome()");
  dash=await page('dashboard','!!window.dashboardAccount');
  await check(dash,"dashboardAccount.materials('list').then(r=>!r.length)",'B materials empty');
  await check(dash,"dashboardAccount.materials('preview','doc_1').then(()=>false,()=>true)",'B preview denied');
  await check(dash,"dashboardAccount.materials('context').then(r=>!r.jobDescription&&!r.interviewProfile)",'B context clean');
  await run(dash,"dashboardAccount.materials('add','b-doc','example-b')");
  await run(dash,"dashboardAccount.materials('clear')");
  login=await switchBy(dash,'dashboardAccount.logout()',signedOut,b);
  a=await switchBy(login,"accountAction('login',"+JSON.stringify(alice)+")",signed(alice.email),login);
  await check(a,"localStorage.getItem('qa-private')==='A' && state.settings.jobDescription==='A-role'",'A settings restored');
  await check(a,"dashboardPracticeJournal('list').then(r=>r.sessions.length===2 && r.sessions.every(s=>s.endedAt))",'recording finalized on logout');
  await run(a,'openDashboardHome()');
  dash=await page('dashboard','!!window.dashboardAccount');
  await check(dash,"dashboardAccount.materials('list').then(r=>r.length===2)",'B clear did not affect A');
  login=await switchBy(dash,"dashboardAccount.manage('delete-account',"+JSON.stringify({password:alice.password})+")",signedOut,a);
  const recreated=await switchBy(login,"accountAction('register',"+JSON.stringify(alice)+")",signed(alice.email),login);
  assert.notEqual(recreated.webContents.session,firstPartition);
  await check(recreated,"!state.settings.jobDescription && !localStorage.getItem('qa-private') && dashboardPracticeJournal('list').then(r=>!r.sessions.length)",'same email re-registration isolated');
  console.log('PASS account lifecycle');
}
const stop=code=>{local.kill();app.exit(code)};
app.whenReady().then(exercise).then(()=>stop(0)).catch(e=>{console.error('FAIL',stage,e.name,e.stack?.split('\n').find(s=>s.includes('check-account-isolation.cjs:')));stop(1)});
setTimeout(()=>{console.error('timeout',stage);stop(1)},95000);
