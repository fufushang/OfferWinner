'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const bank = require('../tools/question-pages.cjs');
const read = slug => fs.readFileSync(path.join(__dirname, '../website', slug + '.html'), 'utf8').replaceAll('\r\n', '\n');

test('C++ answers link to the C++17 draft and escape template arguments', () => {
  const cpp = read('cpp-interview');
  assert.match(read('questions'), /href="\/cpp-interview">C\+\+ 面试题/);
  assert.match(cpp, /std::vector&lt;int&gt;/);
  assert.match(cpp, /\[&amp;\]/);
  const rows = [...cpp.matchAll(/<article [\s\S]*?<\/article>/g)];
  assert.equal(rows.length, 10);
  for (const [row] of rows) assert.ok(row.includes('href="https://timsong-cpp.github.io/cppwp/n4659/'));
});

test('every searchable question links to its answer without a follow-up prompt', () => {
  const directory = read('questions');
  const links = [...directory.matchAll(/class="entry" href="([^"]+)"/g)].map(m => m[1]);
  const destinations = [];
  for (const slug of bank.slugs) {
    const page = read(slug);
    assert.doesNotMatch(page, /继续追问|参考回答与追问|class="follow"|用追问检查|查看追问/);
    assert.equal(page.replace(/<!-- seo:start -->[\s\S]*?<!-- seo:end -->\n/, ''), bank.render(slug));
    if (slug === 'questions') continue;
    const articles = [...page.matchAll(/<article id="([a-z]+)">([\s\S]*?)<\/article>/g)];
    assert.ok(articles.length >= 10);
    for (const [, id, body] of articles) {
      destinations.push('/' + slug + '#' + id);
      assert.match(body, /<h2>[^<]+？<\/h2>/);
      assert.match(body, /<details><summary>参考答案<\/summary><p>[^<]+<\/p>(?:<p class="clauses">.*?<\/p>)?<\/details>$/);
    }
  }
  assert.equal(new Set(links).size, links.length);
  assert.deepEqual(links, destinations);
  for (const slug of ['index', 'interview', 'written']) assert.match(read(slug), /href="\/questions"/);
});

test('English subject paths preserve 40 anchors and lead to sourced questions', () => {
  const directory = read('questions-en');
  const ids = html => [...html.matchAll(/<article id="([a-z]+)">/g)].map(m=>m[1]);
  let total=0;
  for (const slug of bank.slugs.slice(1)) {
    assert.ok(directory.includes('href="/en/'+slug+'"'));
    const page=read(slug+'-en');
    assert.equal(page.replace(/<!-- seo:start -->[\s\S]*?<!-- seo:end -->\n/,''),bank.render(slug,true));
    assert.deepEqual(ids(page),ids(read(slug)));
    for(const [,chapter,id] of page.matchAll(/href="\/en\/questions\/([a-z-]+)#q(\d+)"/g)) {
      assert.ok(read('questions/'+chapter+'-en').includes('id="q'+id+'"'));
      total++;
    }
  }
  assert.equal(total,40);
});
