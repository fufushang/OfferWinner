'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const {spawn,execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {connectPage,until}=require('./check-beta-windows.cjs');
const {useLoopbackProxy}=require('./check-packaged-answers.cjs');

async function run() {
  const [exe,out,keyboard,mouse]=process.argv.slice(2).map(p=>path.resolve(p));
  const work=await fs.mkdtemp(path.join(os.tmpdir(),'ia-notebook-'));
  const apps=[],pages=[];
  async function pageFor(profile,suffix) {
    const target=await until(async()=>{
      try {
        const port=parseInt(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8'));
        return (await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.url.includes(suffix));
      } catch {return false;}
    },suffix,45000);
    const page=await connectPage(target.webSocketDebuggerUrl,out);
    pages.push(page);
    return page;
  }
  function launch(file,profile,extra,inspect=false) {
    const app=spawn(file,['--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',...extra],{stdio:['ignore','ignore',inspect?'pipe':'ignore']});
    apps.push(app);return app;
  }
  const keys=s=>console.log('native input foreground',execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',keyboard,s],{windowsHide:true}).toString().trim());
  try {
    const profile=path.join(work,'assistant'), edgeProfile=path.join(work,'edge');
    await fs.mkdir(profile);
    await require('./qa-profile.cjs').provision(profile);
    const proc=launch(exe,profile,['--inspect=127.0.0.1:0'],true);
    const app=await pageFor(profile,'index.html');
    await app.wait('!!state.settings','workspace');
    const debug=await useLoopbackProxy(proc,process.env.IA_ACCEPTANCE_PROXY,out);pages.push(debug);
    await app.clickElement('#welcomeGuest');await app.clickElement('#finishSetup');
    await app.wait("document.body.dataset.view==='compact'",'compact');
    await app.shot('01-overlay');
    await app.clickElement('#sessionAction');
    await app.wait("!$('sessionAction').disabled",'session ready');
    if (await app.js('state.listening')) {
      await app.js("showPanel('audio')");await app.clickElement('#listenSwitch');await app.wait('!state.listening','silent coding exercise');
      await app.clickElement('#closeAudioPanel');
    }
    await app.js("showPanel('menu').then(openPracticeJournal)");await app.wait("$('practiceDialog').open && !$('recordPractice').disabled",'journal ready');await app.js("$('recordPractice').click()");
    await app.wait('!!activePractice','local recording');await app.clickElement('#closePractice');
    await app.clickElement('#openDashboard');
    const dash=await pageFor(profile,'dashboard.html');
    await dash.wait("document.querySelector('#name').textContent.length>0",'dashboard');
    await dash.clickElement('nav a[href="#home"]');
    await dash.shot('02-dashboard');await dash.clickElement('#featuredPractice');
    await dash.clickElement('#preview div button');
    await app.wait("$('codingDialog').open && $('codingPrompt').value.includes('sensor interval')",'featured exercise');
    const prompt=await app.js("$('codingPrompt').value");
    await app.shot('03-exercise');
    await app.js("$('gearCode').value='Python';$('screenTextOnly').checked=true;$('closeCoding').click();$('questionBox').value="+JSON.stringify(prompt+' Provide one executable Python 3 program for standard input and output. No example calls inside the program.'));
    await app.js("showPanel('')");
    const editorFile=path.join(work,'exercise.html');
    await fs.writeFile(editorFile,'<!doctype html><meta charset=utf-8><title>Original exercise</title><style>body{max-width:850px;margin:64px auto;font:18px/1.6 Segoe UI;color:#193d33}textarea{width:100%;height:150px;font:18px Consolas}</style><h1>Find the strongest sensor interval</h1><p>'+prompt.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('\n','<br>')+'</p><label>Python 3 practice editor<textarea id="editor"></textarea></label>');
    launch('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',edgeProfile,['--no-first-run','--no-default-browser-check','--disable-extensions','--disable-sync','--start-maximized','--app='+pathToFileURL(editorFile).href]);
    const editor=await pageFor(edgeProfile,'exercise.html');
    await editor.wait("!!document.querySelector('#editor')",'original exercise editor');
    await new Promise(resolve=>setTimeout(resolve,3000));
    await editor.cdp('Page.bringToFront');await editor.clickElement('#editor');
    const pt=await editor.js("(()=>{const r=document.querySelector('#editor').getBoundingClientRect();return [Math.round((screenX+(outerWidth-innerWidth)/2+r.x+r.width/2)*devicePixelRatio),Math.round((screenY+outerHeight-innerHeight+r.y+r.height/2)*devicePixelRatio)]})()");
    execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',mouse,...pt.map(String)],{windowsHide:true});
    await editor.wait("document.hasFocus() && document.activeElement.id==='editor'",'physical editor focus');
    await editor.js("window.lost=0;window.addEventListener('blur',()=>window.lost++)");
    const stages=[];
    async function stage(name,expected) {
      await until(()=>editor.js("document.querySelector('#editor').value==="+JSON.stringify(expected)),name+" native input",4000).catch(()=>{});
      const state=await editor.js("({focused:document.hasFocus()&&document.activeElement.id==='editor',text:document.querySelector('#editor').value,lost:window.lost})");
      console.log(name,state.focused,state.lost);assert.equal(state.text,expected);assert(state.focused);assert.equal(state.lost,0);stages.push({name,focused:state.focused,lost:state.lost});
    }
    keys('for (');await stage('before capture','for (');keys('#int i');await app.wait('!!pendingScreens[0]?.preview','Ctrl+H capture');
    await stage('capture','for (int i');keys('!');await app.wait("document.visibilityState==='hidden'",'Ctrl+B hide');keys('@;');
    await app.wait("state.reqId>0 && !$('livePanel').hidden && document.visibilityState==='visible'",'Ctrl+Enter solve');await stage('solve','for (int i;');
    keys(' i++');await stage('overlay','for (int i; i++');
    await until(()=>app.js('!state.generating'),'answer completion',150000);
    keys(')');await stage('completed','for (int i; i++)');
    await editor.shot('04-continuous-input');
    const reopen=spawn(exe,['--user-data-dir='+profile],{stdio:'ignore'});apps.push(reopen);
    await app.wait('document.hasFocus()','explicit assistant activation');await app.shot('05-workspace');
    const check='#answerFormatted .answer-check';
    for (let retry=0; retry<2 && !await app.js("!!document.querySelector('#answerFormatted .answer-check')"); retry++) {
      console.log('Provider diagnostics',await app.js("({characters:$('answer').textContent.length, hasNotice:!!$('toast').textContent})"),await debug.js('globalThis.qaDeepSeekRequests'));
      console.log('Retrying the original exercise through the typed worksheet');
      await app.js("openCoding();$('codingPrompt').value="+JSON.stringify(prompt+' Use a single fenced Python 3 program. Read standard input, print three integers, no demonstration code.')+";$('analyzeBtn').click();true");
      await until(()=>app.js('!state.generating'),'worksheet retry',150000);
      await app.shot('05-workspace');
    }
    await app.wait("!!document.querySelector('#answerFormatted .answer-check')",'Python answer');
    await app.js("const selector=document.querySelector('#answerFormatted .answer-check select');selector.value='buffer';selector.dispatchEvent(new Event('change'))");
    await app.clickElement(check+' button');
    await until(()=>app.js("!document.querySelector('#answerFormatted .answer-check button').disabled"),'sandbox check',70000);
    const result=await app.js("document.querySelector('#answerFormatted .answer-check [role=status]').innerText");
    const sampleCount=await app.js("practiceExamples.find(e=>e.id==='buffer').samples.length");
    assert(result.includes('样例通过 '+sampleCount+'/'+sampleCount));
    await app.js("document.querySelector('#answerFormatted .answer-check').scrollIntoView({block:'center'})");await app.shot('06-validation');
    await app.js("showPanel('menu').then(openPracticeJournal)");await app.wait("$('practiceDialog').open && !$('recordPractice').disabled",'journal ready');await app.js("$('recordPractice').click()");
    await until(()=>app.js("!activePractice && !$('recordPractice').disabled && !!$('sessionChoice').value"),'finished practice');await app.js("$('aiReview').click()");
    await until(()=>app.js("!$('aiReview').disabled"),'DeepSeek review',145000);
    if (!/Review saved/.test(await app.js("$('reviewStatus').innerText"))) {
      console.log('Review retry');await app.js("$('aiReview').click()");
      await until(()=>app.js("!$('aiReview').disabled"),'review retry',145000);
    }
    assert.match(await app.js("$('reviewStatus').innerText"),/Review saved/);
    const saved=await app.js("practiceRequest('sessions','readonly',s=>s.getAll()).then(s=>({finished:!!s[0].endedAt,hasReport:!!s[0].report}))");
    await app.js("$('practiceReview').scrollIntoView({block:'start'});$('practiceReview').scrollTop=0");
    await app.shot('07-review');
    const requests=await debug.js('globalThis.qaDeepSeekRequests');assert(requests.filter(r=>r.status===200).length>=2);
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({version:'1.14.0',stages,saved,requests:requests.map(({status})=>({status}))},null,2)+'\n');
    console.log("Review saved",saved.hasReport);
  } finally {
    for(const page of pages)page.socket.close();
    for(const app of apps)if(app.exitCode===null)app.kill();
    await fs.rm(work,{recursive:true,force:true,maxRetries:15,retryDelay:400});
  }
}
run().catch(e=>{console.error("QA check failed");process.exitCode=1;});
