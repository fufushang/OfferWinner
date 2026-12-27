'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {visit}=require('./check-windows-upgrade.cjs');

async function exercise(complete) {
  state.settings.deepgramApiKey='';
  await $('sessionAction').onclick();
  const canvas=document.createElement('canvas');
  canvas.width=680;canvas.height=110;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,680,110);ctx.fillStyle='black';ctx.font='24px Arial';
  ctx.fillText('Routes from A to C: AB 2, BC 3, AC 9.',20,60);
  const image=canvas.toDataURL('image/jpeg').split(',')[1];
  let last;
  startCodingAnswer=(_label,request)=>{
    state.reqId++;
    last={engine:request.engine,originalImage:request.images?.[0]===image,transcript:request.transcript};
  };
  triggerGenerate=()=>{last={engine:'text',originalImage:false,transcript:buildRecentDialogue(15)};};
  const say=(text,final=true)=>handleTranscript('interviewer',{text,isFinal:final});
  const results=[];
  for(const [mode,action] of [['image','solve'],['ocr','review']]){
    clearScreenProblem();$('clearTranscript').click();$('questionBox').value='';
    $('screenTextOnly').checked=mode==='ocr';
    pendingScreens.push({result:Promise.resolve(image),preview:image});renderPendingScreenshot();
    say('Find the cheapest route from A to C.');
    await $('barSolve').onclick();
    // The interviewer speaks while the first answer is streaming.
    say('Correction: the road from B to C is closed.');
    $('answer').textContent='A to B to C costs 5.';
    complete({reqId:state.reqId,aborted:false});
    say('Unconfirmed fragment',false);
    if(action==='solve')await $('barSolve').onclick();else $('expandSolution').click();
    results.push({mode,action,...last});
    if(action==='solve'){
      showTranscript(true);
      window.saveTestFrame('voice-follow-up');
      for(let i=0;i<100 && window.testFrameDone!=='voice-follow-up';i++)await new Promise(r=>setTimeout(r,50));
      if(window.testFrameDone!=='voice-follow-up')throw Error('Screenshot missing');
    }
  }
  return results;
}

async function run() {
  const [exe,work,version]=process.argv.slice(2),current=version==='1.10.0';
  assert.ok(current||version==='1.9.0');
  const code=await fs.readFile(path.join(path.dirname(exe),'resources/app/src/renderer/coding.js'),'utf8');
  const done=code.match(/window\.api\.onAnswerDone\(([\s\S]*?)\);\s*window\.api\.onAnswerError/);
  assert.ok(done,'Packaged completion handler');
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'screen-voice-'));
  const out=path.join(work,version);await fs.mkdir(out,{recursive:true});
  const rows=await visit(exe,profile,'('+exercise.toString()+')('+done[1]+')',{evidence:out});
  const [solve,review]=rows;
  assert.equal(solve.engine,current?'deepseek-image':'text');
  assert.equal(solve.originalImage,current);
  assert.equal(review.engine,'deepseek-screen');assert.ok(review.originalImage);
  assert.equal(review.transcript.includes('Correction:'),current);
  for(const row of rows){
    assert.ok(row.transcript.startsWith('Interviewer: Find the cheapest'));
    assert.ok(!row.transcript.includes('Unconfirmed fragment'));
    if(current)assert.equal(row.transcript.split('Correction:').length,2);
  }
  await fs.writeFile(path.join(out,'requests.json'),JSON.stringify(rows,null,2));
  console.log('Verified voice-only Solve and screenshot review in '+version);
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
