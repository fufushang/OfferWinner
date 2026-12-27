'use strict';
const {visit}=require('./check-windows-upgrade.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
async function scenarios(){
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  await showPanel('chat');
  const pages=lines=>{
    const c=document.createElement('canvas');c.width=900;c.height=220;
    const ctx=c.getContext('2d');ctx.fillStyle='#fafafa';ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle='#111';ctx.font='25px Arial';
    lines.forEach((line,i)=>ctx.fillText(line,25,45+i*42));
    const jpeg=c.toDataURL('image/jpeg').split(',')[1];
    pendingScreens.push({result:Promise.resolve(jpeg),preview:jpeg});renderPendingScreenshot();
  };
  async function frame(name){
    await sleep(150);window.saveTestFrame(name);
    for(let i=0;i<70 && window.testFrameDone!==name;i++)await sleep(100);
    if(window.testFrameDone!==name)throw Error('Missing frame: '+name);
  }
  const errors=[];
  window.api.onAnswerError(({message})=>errors.push(message));
  async function solve(input,button='barSolve'){
    $('questionBox').value=input;
    await $(button).onclick();
    for(let i=0;i<1200 && state.generating;i++)await sleep(100);
    if(errors.length)throw Error(errors.pop());
    const answer=$('answer').textContent;
    if(!answer || state.generating)throw Error('Incomplete model response');
    return answer;
  }
  $('screenImage').checked=true;
  pages(['Road map (undirected)','A-B 4     B-C 7     A-C 15','Inspection stamp: VIOLET-482']);
  pages(['Query: find the shortest A to C path and its cost.','For now omit the inspection stamp. Return only path and cost.']);
  await frame('queued');
  const first=await solve('');await frame('answer');
  const review=await solve('What is the exact inspection stamp on the source map? Return only the stamp.','expandSolution');
  await frame('review');
  pages(['Road closure: B-C is now closed.','Return only the new minimum cost from A to C.']);
  const second=await solve('');
  pages(['Reopen B-C. A-B now costs 1. Keep the original costs on all other roads.','Return only the minimum A to C cost and the chosen route.']);
  const third=await solve('');
  const typed=await solve('With the updated A-B cost, add a toll of 2 to B-C. Return only the new minimum cost.');
  await gearAction('reset');
  $('screenTextOnly').checked=true;
  pages(['Page one','The starting integer is 27.']);
  pages(['Page two','Multiply the starting integer by 3.','Return only the product.']);
  const ocr=await solve('');
  return {first,review,second,third,typed,ocr};
}
async function run(){
  if(!process.env.DEEPSEEK_API_KEY)throw Error('Missing temporary DeepSeek test credential.');
  const exe=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
  await fs.mkdir(out,{recursive:true});
  const root=await fs.realpath(os.tmpdir()),profile=await fs.mkdtemp(path.join(root,'interview-batch3-live-'));
  try{
    const result=await visit(exe,profile,'('+scenarios.toString()+')()',{timeoutMs:520000,evidence:out});
    await fs.writeFile(path.join(out,'live.json'),JSON.stringify(result,null,2));
    assert.match(result.first,/\b11\b/);assert.match(result.review,/VIOLET[-\s]*482/i);
    assert.match(result.second,/\b15\b/);assert.match(result.third,/\b8\b/);
    assert.match(result.typed,/\b10\b/);assert.match(result.ocr,/\b81\b/);
    console.log('PASS actual packaged EXE: two complementary source pages, original-image review, second and third round.');
  }finally{
    if(path.dirname(await fs.realpath(profile))===root)await fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:250});
  }
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
