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
  const [file,dir,mode]=process.argv.slice(2); const exe=path.resolve(file),out=path.resolve(dir);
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

  try {
    const profile=path.join(work,'assistant'), edgeProfile=path.join(work,'edge');
    await fs.mkdir(profile);
    await require('./qa-profile.cjs').provision(profile);
    const proc=launch(exe,profile,['--inspect=127.0.0.1:0'],true);
    const app=await pageFor(profile,'index.html');
    await app.wait('!!state.settings','workspace');
    const debug=await useLoopbackProxy(proc,process.env.IA_ACCEPTANCE_PROXY,out);pages.push(debug);
    await debug.js("(" + function () {
      const forward = globalThis.fetch;
      globalThis.streamMetrics=[];
      globalThis.fetch=async(input,options)=>{
        const response=await forward(input,options);
        if(input!=='https://api.deepseek.com/chat/completions') return response;
        const {model,max_tokens,thinking}=JSON.parse(options.body);
        const info={status:response.status,model,max_tokens,thinking:thinking?.type||'default',type:response.headers.get('content-type'),frames:0,reasoningChars:0,answerChars:0,finish:null,done:false};
        globalThis.streamMetrics.push(info);
        response.clone().text().then(text=>{
          for(const line of text.split('\n')){
            if(!line.startsWith('data:'))continue;
            const data=line.slice(5).trim();
            if(data==='[DONE]'){info.done=true;continue;}
            let frame;try{frame=JSON.parse(data)}catch{continue;}
            info.frames++;
            const choice=frame.choices?.[0];
            info.reasoningChars+=choice?.delta?.reasoning_content?.length||0;
            info.answerChars+=choice?.delta?.content?.length||0;
            if(choice?.finish_reason)info.finish=choice.finish_reason;
            if(frame.usage)info.completionTokens=frame.usage.completion_tokens;
            if(frame.error)info.errorCode=frame.error.code;
          }
          info.ended=true;
        }).catch(()=>{info.readError=true;info.ended=true});
        return response;
      };
    }.toString()+")()");
    await app.js("localStorage.setItem('workspace-onboarded','1');showPanel('chat')");
    await app.js("showPanel('menu').then(openPracticeJournal).then(()=>$('recordPractice').click())");await app.wait('!!activePractice','saving practice');await app.js("$('closePractice').click();showPanel('chat')");
    const prompt=await app.js("practicePrompt(practiceExamples.find(e=>e.id==='buffer'))");
    const instruction=mode==='baseline' ? 'Use a single fenced Python 3 program. Read standard input, print three integers, no demonstration code.' : 'Use Python 3. Provide a single executable program in a fenced python block. Read standard input and print only three space-separated integers. No example calls.';
    if(['screen','baseline-screen','image'].includes(mode)){
      const file=path.join(work,'sensor.html');
      await fs.writeFile(file,'<!doctype html><meta charset=utf-8><style>body{font:24px/1.4 Segoe UI;margin:90px;max-width:1100px}</style><h1>Sensor interval</h1>'+prompt.replaceAll('\n','<br>')+'<p>'+instruction+'</p>');
      launch('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',edgeProfile,['--no-first-run','--disable-extensions','--start-maximized','--app='+pathToFileURL(file).href]);
      const editor=await pageFor(edgeProfile,'sensor.html');await editor.wait("document.body.innerText.includes('standard input')",'problem visible');
      await app.js("window.api.hideAssistant()");await editor.cdp('Page.bringToFront');await editor.shot('screen-problem');
      await app.js("$('screenTextOnly').checked="+JSON.stringify(mode==='ocr')+";$('gearCode').value='Python';queueScreenProblem()");
      await app.wait('!!pendingScreens[0]?.preview','captured original problem');
      if(mode==='baseline-screen') await app.js("questionBox.value="+JSON.stringify(prompt+' Provide one executable Python 3 program for standard input and output. No example calls inside the program.'));
      execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve(__dirname,'send-practice-keys.ps1'),'@'],{windowsHide:true});
    }else{
      await app.js("openCoding();$('codingEngine').value='deepseek';$('gearCode').value='Python';$('codingPrompt').value="+JSON.stringify(prompt+' '+instruction)+";$('analyzeBtn').click()");
    }
    await until(()=>app.js("state.reqId>0 && !state.generating"),'first request complete',180000);
    await until(()=>debug.js('streamMetrics.length && streamMetrics.every(m=>m.ended)'),'stream counters',15000);
    const facts={mode,rendererChars:await app.js("$('answer').textContent.length"),requests:await debug.js('streamMetrics')};
    await fs.writeFile(path.join(out,mode+'-stream.json'),JSON.stringify(facts,null,2));
    console.log(JSON.stringify(facts));
    if(mode.startsWith('baseline'))return;
    assert.equal(facts.requests.length,1);assert.equal(facts.rendererChars,facts.requests[0].answerChars);assert(facts.rendererChars>0);
    await app.wait("!!document.querySelector('#answerFormatted .answer-check')",'code in first answer');
    await app.shot(mode+'-answer');
    await app.js("const qaCheckPanel=document.querySelector('#answerFormatted .answer-check');const select=qaCheckPanel.querySelector('select');select.value='buffer';select.dispatchEvent(new Event('change'));qaCheckPanel.querySelector('button').click()");
    await until(()=>app.js("!qaCheckPanel.querySelector('button').disabled"),'sample validation',65000);
    const validation=await app.js("qaCheckPanel.innerText");const sampleCount=await app.js("practiceExamples.find(e=>e.id==='buffer').samples.length");
    assert(validation.includes('样例通过 '+sampleCount+'/'+sampleCount));
    await app.js("qaCheckPanel.scrollIntoView({block:'center'})");await app.shot(mode+'-validation');
    await app.js("showPanel('menu').then(openPracticeJournal)");await app.wait("$('practiceDialog').open&&!$('recordPractice').disabled",'journal');
    await app.js("$('recordPractice').click()");await app.wait("!activePractice && !$('recordPractice').disabled && !!$('sessionChoice').value",'session finished');
    await app.js("$('aiReview').click()");await until(()=>app.js("!$('aiReview').disabled"),'review',150000);
    assert.match(await app.js("$('reviewStatus').textContent"),/Review saved/);
    const report=await app.js("practiceRequest('sessions','readonly',s=>s.getAll()).then(rows=>rows[0].report)");
    assert(report.includes('Next practice'));await app.js("$('practiceReview').scrollIntoView({block:'start'})");await app.shot(mode+'-review');
    await fs.writeFile(path.join(out,mode+'-result.json'),JSON.stringify({answerLength:facts.rendererChars,validated:!!validation,reviewed:!!report},null,2));
  } finally {
    for(const page of pages)page.socket.close();
    for(const app of apps)if(app.exitCode===null)app.kill();
    await fs.rm(work,{recursive:true,force:true,maxRetries:15,retryDelay:400});
  }
}
run().catch(e=>{console.error("QA check failed");process.exitCode=1});
