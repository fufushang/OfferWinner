'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const {visit} = require('./check-windows-upgrade.cjs');
const {connectPage, until} = require('./check-beta-windows.cjs');
const {practiceExamples, practicePrompt} = require('../src/renderer/practice-examples');

async function run() {
  const [exe, evidence] = process.argv.slice(2);
  const profile = await fs.mkdtemp(path.join(evidence,'practice-'));
  async function page(file) {
    const port = parseInt(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8'),10);
    const target = await until(async () => {
      const tabs = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
      return tabs.find(tab => tab.url.includes('/'+file));
    },file);
    return connectPage(target.webSocketDebuggerUrl,evidence);
  }
  const result = {};
  async function exercise() {
    const main = await page('index.html');
    try {
      await main.wait('typeof showPanel === "function"','workspace ready');
      await main.js("window.api.openDashboard()");
      const dashboard = await page('dashboard.html');
      try {
        await dashboard.js("location.hash='#interviews'");
        await dashboard.wait("document.querySelectorAll('.gallery button').length === "+practiceExamples.length,'exercise library');
        for (const [i,example] of practiceExamples.entries()) {
          await dashboard.js("document.querySelectorAll('.gallery button')["+i+"].click()");
          await dashboard.js("document.querySelector('#preview .practice-solution').open=true");
          const detail = await dashboard.js("document.querySelector('#preview').innerText");
          for (const key of ['prompt','constraints','answer','complexity']) assert.ok(detail.includes((example.zh || example)[key]),key);
          for (const value of [example.topic,example.difficulty,example.io]) assert.ok(detail.includes(value),value);
          await dashboard.shot('example-'+example.id);
          await dashboard.js("document.querySelector('#preview .practice-detail > button').click()");
          await main.wait("document.querySelector('#codingDialog').open",'coding workspace');
          assert.equal(await main.js("$('codingPrompt').value"),practicePrompt(example));
          assert.equal(await main.js("$('codingEngine').value"),'deepseek');
          await main.js("$('closeCoding').click()");
        }
      } finally { dashboard.socket.close(); }
      async function totals(expected) {
        await main.js("if($('practiceDialog').open)$('practiceDialog').close();openPracticeJournal()");
        await main.wait("$('practiceStats').textContent==="+JSON.stringify(expected),expected);
        return expected;
      }
      result.empty = await totals('0 finished · 0h 0m 0s · 0 reviews');
      const put = row => main.js("practiceRequest('sessions','readwrite',s=>s.put("+JSON.stringify(row)+"))");
      const first = {id:'legacy',startedAt:'2025-01-01T12:00:00Z',endedAt:'2025-01-01T12:01:10Z'};
      await put(first);
      result.legacy = await totals('1 finished · 0h 1m 10s · 0 reviews');
      await put({id:'open',schemaVersion:1,startedAt:first.startedAt,endedAt:null});
      result.unfinished = await totals(result.legacy);
      const second = {...first,id:'second',schemaVersion:1,endedAt:'2025-01-01T12:02:30Z'};
      await put(second);
      result.two = await totals('2 finished · 0h 3m 40s · 0 reviews');
      // Replay the packaged Sessions script in an isolated renderer world. Only the
      // provider reply is a fixture. The button, event lookup and IndexedDB writes are real.
      const event = {sessionId:second.id,timestamp:second.startedAt,type:'question',speaker:'interviewer',text:'Explain the interval.'};
      await main.js("practiceRequest('events','readwrite',s=>s.add("+JSON.stringify(event)+"))");
      const frame = (await main.cdp('Page.getFrameTree')).frameTree.frame.id;
      const {executionContextId} = await main.cdp('Page.createIsolatedWorld',{frameId:frame,worldName:'review-fixture'});
      const source = await fs.readFile(path.join(path.dirname(exe),'resources/app/src/renderer/practice.js'),'utf8');
      const replay = await main.cdp('Runtime.evaluate',{contextId:executionContextId,expression:
        "let call=0;window.api={reviewPractice:async ({events})=>{if(events[0].text!=='Explain the interval.')throw Error('Missing event');return ++call===1?'First fixture review':'Replacement fixture review'}};\n"+source});
      assert.ok(!replay.exceptionDetails);
      for (const report of ['First fixture review','Replacement fixture review']) {
        await main.js("$('sessionChoice').value='second';$('aiReview').click()");
        await main.wait("$('practiceReview').textContent.includes("+JSON.stringify(report)+")",'saved review');
        result.reviewed = await totals('2 finished · 0h 3m 40s · 1 reviews');
      }
      await main.shot('sessions');
    } finally { main.socket.close(); }
  }
  await visit(exe,profile,'true',{afterLoad:exercise});
  result.restarted = await visit(exe,profile,`(async()=>{
    await openPracticeJournal();
    while (!$('practiceStats').textContent) await new Promise(r=>setTimeout(r,50));
    return [$('practiceStats').textContent,(await practiceRequest('sessions','readonly',s=>s.get('second'))).report];
  })()`);
  assert.deepEqual(result.restarted,[result.reviewed,'Replacement fixture review']);
  await fs.writeFile(path.join(evidence,'practice.json'),JSON.stringify(result,null,2));
  console.log('Passed packaged examples, workspace handoff and persistent practice totals.');
}
run().catch(error => { console.error(error); process.exitCode=1; });
