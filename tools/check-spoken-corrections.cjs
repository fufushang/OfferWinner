'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {visit} = require('./check-windows-upgrade.cjs');

async function exercise() {
  await $('sessionAction').onclick();
  showTranscript(true);
  const finalized = (role,text) => handleTranscript(role,{text,isFinal:true});
  finalized('interviewer','Do not use edge B–C.');
  finalized('interviewee','Use edge B–C.');
  handleTranscript('interviewer',{text:'Actually, wait',isFinal:false});
  finalized('interviewer','Use edge B–C.');
  const canvas = document.createElement('canvas');
  canvas.width=720; canvas.height=160;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,720,160);
  ctx.fillStyle='black';ctx.font='22px Arial';
  ctx.fillText('Find the shortest route from A to F.',20,40);
  ctx.fillText('AB 7, AC 4, BC 2, BD 4, CD 9, CE 11, DE 3, DF 12, EF 5',20,90);
  const image=canvas.toDataURL('image/jpeg').split(',')[1];
  pendingScreens.push({result:Promise.resolve(image),preview:image});
  renderPendingScreenshot();
  const requests=[];
  // Observe the request assembled by the packaged Solve action without sending it externally.
  startCodingAnswer=(_label,request) => requests.push({
    engine:request.engine,transcript:request.transcript,supplement:request.supplement,
    sameImage:request.images.length===1 && request.images[0]===image
  });
  $('questionBox').value='Give the path and total cost.';
  for (const mode of ['image','ocr']) {
    $('screenTextOnly').checked=mode==='ocr';
    await $('barSolve').onclick();
  }
  showTranscript(true);
  window.saveTestFrame('spoken-correction');
  for (let i=0;i<100 && window.testFrameDone!=='spoken-correction';i++) await new Promise(r=>setTimeout(r,50));
  if (window.testFrameDone!=='spoken-correction') throw Error('Missing screenshot');
  return {image,visible:[...$('transcript').querySelectorAll('.msg:not(.typed-turn) .bubble')].map(el=>el.textContent),requests};
}

async function run() {
  const [exe,out,version]=process.argv.slice(2);
  assert.ok(['1.8.0','1.9.0'].includes(version));
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'spoken-corrections-'));
  const dir=path.join(out,version);
  await fs.mkdir(dir,{recursive:true});
  const result=await visit(exe,profile,'('+exercise.toString()+')()',{evidence:dir});
  const first='Do not use edge B–C.', second='Use edge B–C.';
  assert.deepEqual(result.visible,[first,second,second]);
  assert.deepEqual(result.requests.map(r=>r.engine),['deepseek-image','deepseek-screen']);
  const expected=['Interviewer: '+first];
  if (version==='1.9.0') expected.push('Candidate: '+second,'Interviewer: '+second);
  for (const request of result.requests) {
    assert.equal(request.transcript,expected.join('\n'));
    assert.ok(request.sameImage);
    assert.equal(request.supplement,'Give the path and total cost.');
  }
  const packed = path.join(path.dirname(exe),'resources','app','src','main');
  const coding = require(path.join(packed,'deepseekCoding'));
  const {readScreenText} = require(path.join(packed,'screenText'));
  const ocr = await readScreenText(result.image);
  assert.match(ocr,/shortest route/i);
  const bodies=[];
  const fetch = global.fetch;
  global.fetch = async (_url,options) => {
    bodies.push(JSON.parse(options.body).messages.at(-1).content);
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
  };
  const settings={deepseekApiKey:'test-only'};
  try {
    await coding.solveScreenshot(result.image,settings,{},'Python',undefined,result.requests[0]);
    const question=coding.screenInstructions('Python',undefined,result.requests[1])+'\nCurrent turn OCR:\n'+ocr;
    await coding.solve({question},settings,{});
  } finally { global.fetch=fetch; }
  const [imageBody,ocrBody]=bodies;
  assert.ok(imageBody.some(part=>part.image_url?.url.endsWith(result.image)));
  for (const body of [imageBody[0].text,ocrBody]) assert.ok(body.includes(expected.join('\n')));
  assert.ok(ocrBody.includes(ocr));
  delete result.image;
  result.localOcr=ocr;
  result.serializedProviderRequestsChecked=true;
  await fs.writeFile(path.join(dir,'requests.json'),JSON.stringify(result,null,2));
  console.log('Verified screenshot Solve context for '+version);
}
run().catch(error=>{console.error(error);process.exitCode=1;});
