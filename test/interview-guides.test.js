'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {hubs,chapters,tracks,guides,render} = require('../tools/interview-guides.cjs');
const read = file => fs.readFileSync(path.join(__dirname,'../website',file),'utf8').replaceAll('\r\n','\n');

test('company folders cover all 380 questions with independent sources and working deep links', () => {
  const counts = {google:50,amazon:50,meta:50,microsoft:50,apple:30,netflix:30,openai:30,nvidia:30,bytedance:30,uber:30};
  const map = read('sitemap.xml'), index=read('questions-en.html');
  const prompts = new Set(), answers = new Set(), sources = new Set();
  let reports=0;
  assert.equal(hubs.length,10);
  assert.equal(chapters.length,50);
  for (const h of hubs) {
    const hub = read('questions/'+h.slug+'-en.html');
    assert.ok(index.includes('href="'+h.route+'"'));
    let id=0;
    const sets=chapters.filter(s=>s.hub===h);
    assert.equal(sets.length,5);
    for (const g of sets) {
      const html=read('questions/'+g.slug+'-en.html');
      const meta=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'][2];
      assert.equal(meta['@type'],'Article');
      assert.ok(map.includes('{{SITE_ORIGIN}}'+g.route+'</loc>'));
      assert.equal(html.replace(/<!-- seo:start -->[\s\S]*?<!-- seo:end -->\n/,''),render(g));
      assert.equal((html.match(/<summary>Sample answer<\/summary>/g)||[]).length,g.questions.length);
      for(const q of g.questions){
        assert.equal(q.id,++id);
        assert.ok(q.question.endsWith('?') && q.answer.length>85,q.question);
        const source=h.company.sources[q.source-1];
        assert.ok(['guide','report'].includes(source.type));
        assert.equal(new URL(source.url).protocol,'https:');
        assert.ok(meta.citation.includes(source.url));
        const card=html.split('<article id="q'+id+'">')[1].split('</article>')[0];
        assert.ok(card.includes(source.url.replaceAll('&','&amp;')));
        for(const page of [hub,index]) assert.ok(page.includes('href="'+g.route+'#q'+id+'"'));
        prompts.add(q.question); answers.add(q.answer); sources.add(source.url);
        if(source.type==='report')reports++;
      }
    }
    assert.equal(id,counts[h.slug]);
  }
  assert.equal(prompts.size,380);
  assert.equal(answers.size,380);
  assert.ok(sources.size>=90);
  assert.equal(reports,176);
  assert.equal(guides.length,65);
  assert.equal(tracks.length,4);
});
