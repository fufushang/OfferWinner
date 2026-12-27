'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {reviewPractice}=require('../src/main/practiceReview');
const events=[{timestamp:'2026-12-04T01:02:03.000Z',type:'answer',speaker:'assistant',text:'Try a set.',unused:'not included'}];
test('DeepSeek review sends only allowed session fields and explicitly included materials',async t=>{
  const requests=[];
  t.mock.method(global,'fetch',async(url,opts)=>{
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    requests.push(JSON.parse(opts.body));
    const content=JSON.stringify({'Technical accuracy':'Accuracy.','Communication':'Clarity.','Evidence':'Evidence.','Next practice':'Exercise.'});
    return new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
  });
  const settings={deepseekApiKey:'test',jobDescription:'unsent-job'};
  assert.match(await reviewPractice(events,settings),/### Next practice\n\nExercise\./);
  await reviewPractice(events,settings,{documents:'approved fixture'});
  const input=requests.map(r=>JSON.parse(r.messages[1].content));
  assert.deepEqual(input[0].entries,[{timestamp:events[0].timestamp,type:'answer',speaker:'assistant',text:'Try a set.'}]);
  assert.equal(input[0].materials,undefined);
  assert.equal(input[1].materials.documents,'approved fixture');
  assert.ok(!JSON.stringify(requests).includes('unsent-job'));
  await assert.rejects(reviewPractice(events,{}),/DeepSeek API key/);
  await assert.rejects(reviewPractice([{}],settings),/Invalid/);
  await assert.rejects(reviewPractice([{...events[0],text:'x'.repeat(100001)}],settings),/limit/);
});

test('a partial response cannot replace a full saved coaching report',async t=>{
  t.mock.method(global,'fetch',async()=>{
    const delta={content:JSON.stringify({Evidence:'Only one section.'})};
    return new Response('data: '+JSON.stringify({choices:[{delta}]})+'\n\n');
  });
  await assert.rejects(reviewPractice(events,{deepseekApiKey:'fixture'}),/incomplete review/);
});

test('Chinese interface requests Chinese review prose and formats all four Chinese headings',async()=>{
  const sections={'Technical accuracy':'明确说明边界条件。',Communication:'先说明结论。',Evidence:'举例说明选择依据。','Next practice':'用两句话重述方案。'};
  const report=await reviewPractice(events,{interfaceLanguage:'zh-CN'},undefined,async body=>{
    assert.match(body.messages[0].content,/Simplified Chinese/);
    assert.doesNotMatch(body.messages[0].content,/paragraph.*in English|concise English paragraph/);
    return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(sections)}}]})+'\n\ndata: [DONE]\n\n');
  });
  assert.deepEqual(report.match(/^### .+$/gm),['### 技术准确性','### 沟通表达','### 回答依据','### 下一步练习']);
  assert.match(report,/举例说明选择依据/);
});

test('structured reviews keep only real transcript references, with clean Markdown',async()=>{
  const eventId='00000000-0000-4000-8000-000000000001';
  const other='00000000-0000-4000-8000-000000000002';
  const {report,citations}=await reviewPractice([{...events[0],eventId,type:'transcript',speaker:'candidate'},
    {...events[0],eventId:other}],{interfaceLanguage:'zh-CN'},undefined,async body=>{
    assert.equal(JSON.parse(body.messages[1].content).entries[0].eventId,eventId);
    const content=JSON.stringify({'Technical accuracy':'依据。 [event:'+eventId+'] [event:'+other+'] [event:missing]',
      Communication:'简洁。',Evidence:'清晰。','Next practice':'练习。'});
    return new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\ndata: [DONE]\n\n');
  },true);
  assert.deepEqual(citations,[{section:'技术准确性',eventId}]);assert.doesNotMatch(report,/\[event:/);
});
test('legacy review links require a unique exact timestamp and a transcript',()=>{
  const {journalSources}=require('../src/renderer/practice-journal');
  const s={events:[{timestamp:'2026-01-01T10:00:00Z',type:'transcript'}]};
  assert.deepEqual(journalSources(s,'Evidence','2026-01-01T10:00:00Z'),[0]);
  s.events.push({...s.events[0],type:'answer'});
  assert.deepEqual(journalSources(s,'Evidence','2026-01-01T10:00:00Z'),[]);
});
