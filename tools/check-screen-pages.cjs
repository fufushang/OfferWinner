'use strict';
// Show synthetic pages on the primary monitor. Require a full-frame match before uploading captures.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {visit}=require('./check-windows-upgrade.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const output=process.env.BATCH_EVIDENCE,exe=process.env.BATCH_EXE;
if(process.argv.includes('--driver')){
  delete process.env.ELECTRON_RUN_AS_NODE;
  const [profile]=process.argv.slice(-1);
  const onFixture=name=>new Promise(resolve=>{process.once('message',resolve);process.send(name);});
  const evaluation='('+captureAndSolve.toString()+')('+Boolean(process.env.BATCH_OFFLINE)+','+Boolean(process.env.CHECK_FOURTH_BATCH)+')';
  visit(exe,profile,evaluation,{timeoutMs:process.env.CHECK_FOURTH_BATCH?600000:150000,onFixture,evidence:output,keyboard:!!process.env.CHECK_FOURTH_BATCH}).then(async result=>{
    if(process.env.CHECK_FOURTH_BATCH){
      await fs.writeFile(path.join(output,'entry-results.json'),JSON.stringify({verified:true,count:result.entries?.length,answerLength:result.answer?.length},null,2));
      assert.equal(new Set(result.entries.map(r=>r.sha256)).size,1);
      for(const r of result.entries){assert.match(r.first,/\b14\b/);assert.doesNotMatch(r.first,/SABLE/i);assert.match(r.followUp,/SABLE[- ]?761/i);}
    }else if(!process.env.BATCH_OFFLINE){
      assert.match(result.answer,/\b14\b/);
      await fs.writeFile(path.join(output,'native-solve.json'),JSON.stringify({verified:true,count:result.entries?.length,answerLength:result.answer?.length},null,2));
    }
    console.log(result.entries?'PASS Solve, Submit and keyboard Enter on identical native captures and follow-ups.':'Verified two native captures. '+'Local comparison passed.');
  }).catch(e=>{console.error('QA check failed');process.exitCode=1;}).finally(()=>process.disconnect());
}else{
const {app,BrowserWindow}=require('electron');
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  if((!process.env.DEEPSEEK_API_KEY && !process.env.BATCH_OFFLINE) || !output || !exe)throw Error('Test configuration missing');
  const board=new BrowserWindow({show:false,frame:false,fullscreen:true,focusable:false,skipTaskbar:true,backgroundColor:'#eff3ec',webPreferences:{sandbox:true}});
  const base='<meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;height:100vh;background:#eff3ec;color:#101510;font:40px Arial;padding:12vh 12vw}p{margin:.8em 0}</style><main></main>';
  await board.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(base));
  const pages={
    card:['Road map: North — East 6, East — South 8, North — South 20.','Find the cheapest North to South route.','Answer only with the total cost. Omit the inspection mark.','Inspection mark: SABLE-761'],
    map:['Route map','North — East: 6','East — South: 8','North — South: 20'],
    query:['Question','Find the shortest path from North to South.','Return only its route and total cost.']
  };
  const root=await fs.realpath(os.tmpdir()),profile=await fs.mkdtemp(path.join(root,'screen-pages-'));
  try{
    const onFixture=async name=>{
      if(name==='hide'){board.hide();return {done:true};}
      if(!Object.hasOwn(pages,name))throw Error('Unknown test page');
      console.log('Preparing synthetic page '+name);
      board.setAlwaysOnTop(true,'screen-saver');board.showInactive();
      await board.webContents.executeJavaScript("document.querySelector('main').replaceChildren(..."+JSON.stringify(pages[name])+".map(t=>{const p=document.createElement('p');p.textContent=t;return p}));true");
      await pause(500);
      const png=(await board.webContents.capturePage()).toPNG();
      await fs.writeFile(path.join(output,'source-'+name+'.png'),png);
      return {reference:'data:image/png;base64,'+png.toString('base64')};
    };
    const child=require('node:child_process').fork(__filename,['--driver',profile],{execPath:process.env.BATCH_NODE || 'node.exe',windowsHide:true});
    child.on('message',async name=>{try{child.send(await onFixture(name));}catch(e){child.send({error:e.message});}});
    await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Native test failed: '+code)));});
  }finally{
    board.destroy();
    if(path.dirname(await fs.realpath(profile))===root)await fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:250});
  }
}).then(()=>app.exit(0)).catch(e=>{console.error('QA check failed');app.exit(1);});
}
async function captureAndSolve(offline,fourth){
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function fixture(name){
    window.testFixtureResult=null;window.requestTestFixture(name);
    for(let i=0;i<200 && !window.testFixtureResult;i++)await sleep(50);
    if(!window.testFixtureResult || window.testFixtureResult.error)throw Error('Fixture failed '+(window.testFixtureResult?.error || 'timeout'));
    return window.testFixtureResult.reference;
  }
  async function pixels(src,w,h){
    const image=new Image();image.src=src;await image.decode();
    const c=document.createElement('canvas');c.width=w || image.naturalWidth;c.height=h || image.naturalHeight;
    const ctx=c.getContext('2d');ctx.drawImage(image,0,0,c.width,c.height);
    return ctx.getImageData(0,0,c.width,c.height);
  }
  await showPanel('chat');
  async function capture(page){
    const reference=await fixture(page);
    await $('barCapture').onclick();
    if(!screenProblem?.preview)throw Error('Capture missing');
    // The captured bytes are immutable. Reveal the test window before decoding them.
    await fixture('hide');
    if(document.hidden)await window.api.testVisibility();
    const actual=await pixels('data:image/jpeg;base64,'+screenProblem.preview);
    const expected=await pixels(reference,actual.width,actual.height);
    // Allow JPEG ringing at the boundary of printed letters. Reject any other visible content.
    const {width,height}=actual;
    let ink=0;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=4*(y*width+x);
      if(expected.data[i]<100)ink++;
      let compatible=true;
      for(let k=0;k<3;k++)if(Math.abs(actual.data[i+k]-expected.data[i+k])>18)compatible=false;
      if(compatible)continue;
      for(let k=0;k<3;k++){
        let min=255,max=0;
        for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
          const j=4*(Math.max(0,Math.min(height-1,y+dy))*width+Math.max(0,Math.min(width-1,x+dx)))+k;
          min=Math.min(min,expected.data[j]);max=Math.max(max,expected.data[j]);
        }
        if(actual.data[i+k]<min-24 || actual.data[i+k]>max+24)throw Error('Capture differs from synthetic page at '+x+','+y+'; upload cancelled');
      }
    }
    if(ink<1000)throw Error('Empty test page');
  }
  if(fourth){
    const question='Read the inspection mark from the original image. Return only the exact mark.';
    const entries=[];
    const failures=[];
    window.api.onAnswerError(e=>failures.push(e.message));
    async function submit(entry){
      const previous=state.reqId;
      if(entry==='enter'){$('questionBox').focus();window.pressTestEnter('Enter');}
      else $(entry==='solve'?'barSolve':'generateBtn').click();
      for(let i=0;i<100 && state.reqId===previous;i++)await sleep(50);
      if(state.reqId===previous)throw Error(entry+' did not submit');
      for(let i=0;i<1250 && state.generating;i++)await sleep(100);
      if(failures.length || state.generating)throw Error(failures.pop() || 'Solve timed out');
      if(state.reqId!==previous+1)throw Error('Expected exactly one request');
      return $('answer').textContent;
    }
    for(const entry of ['solve','submit','enter']){
      await gearAction('reset');await showPanel('chat');await capture('card');await fixture('hide');
      const bytes=Uint8Array.from(atob(screenProblem.preview),ch=>ch.charCodeAt(0));
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      $('questionBox').value='';
      const first=await submit(entry);
      $('questionBox').value=question;
      const followUp=await submit(entry);
      await snapshot('entry-'+entry);
      entries.push({entry,sha256:hash,first,followUp});
    }
    return {question,entries};
  }
  for(const page of ['map','query'])await capture(page);
  await fixture('hide');
  if(pendingScreens.length!==2)throw Error('Expected two captures');
  if(offline)return {pages:2};
  async function snapshot(name){
    window.saveTestFrame(name);
    for(let i=0;i<70 && window.testFrameDone!==name;i++)await sleep(100);
    if(window.testFrameDone!==name)throw Error('Screenshot failed');
  }
  await snapshot('native-queued');
  let failure;window.api.onAnswerError(e=>{failure=e.message;});
  $('questionBox').value='';await $('barSolve').onclick();
  for(let i=0;i<1100 && state.generating;i++)await sleep(100);
  if(failure || state.generating)throw Error(failure || 'Solve timed out');
  await snapshot('native-answer');
  return {pages:2,answer:$('answer').textContent};
}
