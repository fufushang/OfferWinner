'use strict';
// Generate, persist and export a real report through the packaged client using synthetic interview events.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {visit}=require('./check-windows-upgrade.cjs');
async function generate(){
  await showPanel('menu');await openPracticeJournal();
  await $('recordPractice').onclick();
  handleTranscript('interviewer',{text:'How would you find the first repeated identifier?',isFinal:true});
  await new Promise(r=>setTimeout(r,150));
  handleTranscript('interviewee',{text:'I would compare every pair using nested loops. My solution takes quadratic time.',isFinal:true});
  await new Promise(r=>setTimeout(r,150));
  practiceEvent('answer','Use a hash set to find a duplicate in expected linear time.','app','assistant',1);
  await $('recordPractice').onclick();
  $('reviewMaterials').checked=false;
  await $('aiReview').onclick();
  const id=$('sessionChoice').value,stored=await practiceRequest('sessions','readonly',s=>s.get(id));
  if(!stored?.report)throw Error($('reviewStatus').textContent || 'No report saved');
  const events=await practiceRequest('events','readonly',s=>s.index('session').getAll(id));
  window.saveTestFrame('practice-report');
  for(let i=0;i<50 && window.testFrameDone!=='practice-report';i++)await new Promise(r=>setTimeout(r,100));
  return {id,report:stored.report,timestamps:events.map(e=>e.timestamp)};
}
async function run(){
  const exe=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
  if(!process.env.DEEPSEEK_API_KEY)throw Error('Temporary DeepSeek test credential required');
  const root=await fs.realpath(os.tmpdir()),profile=await fs.mkdtemp(path.join(root,'fourth-review-'));
  await fs.mkdir(out,{recursive:true});
  try{
    const first=await visit(exe,profile,'('+generate.toString()+')()',{timeoutMs:160000,evidence:out});
    for(const word of ['Technical accuracy','Communication','Evidence','Next practice'])assert.ok(first.report.toLowerCase().includes(word.toLowerCase()),word);
    assert.ok(first.timestamps.some(t=>first.report.includes(t)),'Missing original timestamp');
    assert.match(first.report,/quadratic|O\(n.{0,3}2\)|nested/i);
    const id=JSON.stringify(first.id);
    const restored=await visit(exe,profile,`(async()=>{
      await showPanel('menu');await openPracticeJournal();
      for(let i=0;i<100 && !$('practiceReview').textContent.includes('Coach review');i++)await new Promise(r=>setTimeout(r,50));
      const record=await practiceRequest('sessions','readonly',s=>s.get(${id}));
      if(!$('practiceReview').textContent.includes(record.report))throw Error('Saved review not shown after relaunch');
      await $('exportPractice').onclick();
      await new Promise(r=>setTimeout(r,1000));return record.report;
    })()`,{downloadDir:out});
    assert.equal(restored,first.report);
    const exported=await fs.readFile(path.join(out,'practice-'+first.id+'.md'),'utf8');
    assert.ok(exported.includes(first.report) && exported.includes('## Transcript and suggestions'));
    console.log('PASS real DeepSeek report with citations, persisted after relaunch, verified exported Markdown');
  }finally{
    if(path.dirname(await fs.realpath(profile))===root)await fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:250});
  }
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
