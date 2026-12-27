// Exercise two installed executables with a disposable Chromium profile.
'use strict';
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function visit(executable,profile,expression,{timeoutMs=20000,evidence,onFixture,keyboard=false,downloadDir,afterLoad}={}){
  const portFile=path.join(profile,'DevToolsActivePort');
  await fs.rm(portFile,{force:true});
  const proc=spawn(executable,['--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling','--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0'],{windowsHide:true,stdio:'ignore'});
  const closed=once(proc,'exit');
  let socket;
  try {
    let url;
    for(let i=0;i<150 && !url;i++){
      try{
        const port=Number((await fs.readFile(portFile,'utf8')).split('\n')[0]);
        const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
        url=tabs.find(t=>t.url.startsWith('file:') && t.url.endsWith('/index.html'))?.webSocketDebuggerUrl;
      }catch{}
      if(!url)await pause(100);
    }
    assert.ok(url,'App did not load its workspace');
    socket=new WebSocket(url);
    await once(socket,'open');
    if(afterLoad)await afterLoad(proc.pid);
    await pause(1200);
    let sequence=0;
    const waiting=new Map();
    const request=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++sequence;
      const timer=setTimeout(()=>{waiting.delete(id);reject(Error('Workspace timed out: '+method));},timeoutMs);
      waiting.set(id,response=>{clearTimeout(timer);if(response.error)reject(Error(response.error.message));else resolve(response.result);});
      socket.send(JSON.stringify({id,method,params}));
    });
    socket.addEventListener('message',event=>{
      const message=JSON.parse(event.data),callback=waiting.get(message.id);
      if(callback){waiting.delete(message.id);callback(message);}
      if(keyboard && message.method==='Runtime.bindingCalled' && message.params.name==='pressTestEnter'){
        const key={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13};
        request('Input.dispatchKeyEvent',{...key,type:'rawKeyDown'}).then(()=>request('Input.dispatchKeyEvent',{...key,type:'keyUp'})).catch(e=>console.error(e.message));
      }
      if(onFixture && message.method==='Runtime.bindingCalled' && message.params.name==='requestTestFixture'){
        onFixture(message.params.payload).then(data=>request('Runtime.evaluate',{expression:'window.testFixtureResult='+JSON.stringify(data)}))
          .catch(e=>request('Runtime.evaluate',{expression:'window.testFixtureResult='+JSON.stringify({error:e.message})}));
      }
      if(evidence && message.method==='Runtime.bindingCalled' && message.params.name==='saveTestFrame'){
        const name=message.params.payload;
        if(!['queued','answer','review','native-queued','native-answer','entry-solve','entry-submit','entry-enter','practice-report','audio-degraded','audio-recovered','spoken-correction','voice-follow-up'].includes(name))return;
        request('Page.captureScreenshot',{format:'png'}).then(async frame=>{
          await fs.writeFile(path.join(evidence,name+'.png'),Buffer.from(frame.data,'base64'));
          await request('Runtime.evaluate',{expression:'window.testFrameDone='+JSON.stringify(name)});
        }).catch(e=>console.error(e.message));
      }
    });
    if(downloadDir)await request('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloadDir});
    if(evidence || onFixture || keyboard)await request('Runtime.enable');
    if(keyboard)await request('Runtime.addBinding',{name:'pressTestEnter'});
    if(evidence)await request('Runtime.addBinding',{name:'saveTestFrame'});
    if(onFixture)await request('Runtime.addBinding',{name:'requestTestFixture'});
    const reply=await request('Runtime.evaluate',{expression:`(async()=>{for(let i=0;i<180 && (document.readyState!=='complete' || typeof practiceRequest!=='function');i++)await new Promise(r=>setTimeout(r,50));return ${expression}})()`,awaitPromise:true,returnByValue:true});
    if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception?.description || 'Renderer evaluation failed');
    return reply.result.value;
  }finally{
    if(socket?.readyState===1){socket.send(JSON.stringify({id:2,method:'Page.close'}));socket.close();}
    await Promise.race([closed,pause(1800)]);
    if(proc.exitCode===null && proc.signalCode===null)proc.kill();
    await closed;
  }
}
async function run(){
  const [old,current]=process.argv.slice(2);
  assert.ok(old && current,'Pass previous and current installed executables');
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'interview-upgrade-'));
  const id=await visit(old,profile,"(async()=>{await window.api.saveSettings({codeLanguage:'Swift'});await $('recordPractice').onclick();const id=activePractice.id;practiceEvent('transcript','Upgrade verification','microphone','candidate');await $('recordPractice').onclick();return id})()");
  assert.ok(id);
  for(const exe of [current,old]){
    const result=await visit(exe,profile,"(async()=>{const list=await practiceRequest('sessions','readonly',t=>t.getAll());const events=await practiceRequest('events','readonly',t=>t.getAll());return [(await window.api.getSettings()).codeLanguage,list.find(r=>r.endedAt)?.id,events.map(e=>e.text)]})()");
    assert.deepEqual(result,['Swift',id,['Upgrade verification']]);
  }
  console.log('PASS previous release launch, upgraded release, rollback, language and saved session with transcript');
}
async function checkAccounts(executable){
  const crypto=require('node:crypto');
  const newProfile=()=>fs.mkdtemp(path.join(os.tmpdir(),'interview-account-'));
  const one=await newProfile(),two=await newProfile(),email=crypto.randomUUID()+'@example.invalid',password=crypto.randomUUID();
  const credentials=JSON.stringify({email,password});
  const probe="const s=await window.api.getSettings();return [s.codeLanguage,s.shortcuts?.capture,signedInAccount?.billing?.plan,signedInAccount?.billing?.credits];";
  const work=(p,body)=>visit(executable,p,"(async()=>{"+body+"})()");
  try{
    await work(one,"await window.api.account('register',"+credentials+");await window.api.saveSettings({codeLanguage:'Ruby',shortcuts:{capture:'Mod+K'}});const order=await window.api.account('demo-checkout',{plan:'monthly',requestId:crypto.randomUUID()});await window.api.account('demo-confirm',{order:order.order});return true;");
    const synced=await work(two,"displayAccount(await window.api.account('login',"+credentials+"));"+probe);
    assert.deepEqual(synced,['Ruby','Mod+K','monthly',1000]);
    const restarted=await work(two,"displayAccount(await window.api.account('account'));"+probe);
    assert.deepEqual(restarted,synced);
    const guest=await work(two,"displayAccount(await window.api.account('logout'));"+probe);
    assert.ok(guest[0]!=='Ruby' && guest[1]!=='Mod+K');
    console.log('PASS two Windows profiles, synchronized language and binding, simulated plan after restart, sign-out isolation');
  }finally{
    await work(one,"await window.api.account('delete-account',"+JSON.stringify({password})+");return true;");
  }
}
module.exports={visit};
if(require.main===module){
  const execution=process.argv[2]==='--accounts'?checkAccounts(process.argv[3]):run();
  execution.catch(e=>{console.error(e.message);process.exitCode=1;});
}
