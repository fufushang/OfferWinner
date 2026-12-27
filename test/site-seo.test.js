'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../website', name), 'utf8');

test('both localized homepages retain Toutiao ownership verification when SEO markup regenerates', () => {
  for (const file of ['index.html', 'en.html']) {
    const head = read(file).match(/<head>([\s\S]*?)<\/head>/)[1];
    assert.ok(head.split('<!-- seo:start -->')[0].includes('<!-- OW_TOUTIAO_EXAMPLE -->'));
    assert.equal(head.match(/OW_TOUTIAO_EXAMPLE/g).length, 1);
  }
});

test('homepage retains Baidu ownership verification outside regenerated SEO markup', () => {
  const head = read('index.html').match(/<head>([\s\S]*?)<\/head>/)[1];
  assert.ok(head.split('<!-- seo:start -->')[0].includes('<!-- OW_BAIDU_EXAMPLE -->'));
});

test('Chinese search results identify the brand and the purpose of each landing page', () => {
  const topics = { index: 'AI面试助手', interview: '语音面试', written: '编程笔试',
    manual: '安装', pricing: '价格', privacy: '屏幕共享' };
  for (const [file, topic] of Object.entries(topics)) {
    const html = read(file + '.html');
    const title = html.match(/<title>([^<]+)<\/title>/)[1];
    assert.ok(title.includes('OfferWinner') && title.includes(topic), file);
    assert.match(html, /<meta name="description" content="[^"]*OfferWinner/);
  }
  const intro = read('index.html').match(/<p class="lead">(.+?)<\/p>/)[1];
  assert.match(intro, /href="\/interview">语音面试/);
  assert.match(intro, /href="\/written">编程笔试/);
});

test('homepage exposes the Chinese search phrase and Windows download without JavaScript', () => {
  const html = read('index.html');
  assert.match(html, /<title>OfferWinner AI面试助手官网/);
  for (const page of [html,read('interview.html')]) {
    assert.match(page, /<meta name="description" content="[^"]*OfferWinner[^"]*AI面试助手/);
    assert.match(page, /<p class="lead">[^<]*OfferWinner AI面试助手/);
    const graph = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1])['@graph'];
    assert.deepEqual(graph.slice(0,2).map(item=>item.name), ['OfferWinner','OfferWinner']);
    assert.equal(graph[1].downloadUrl, '/downloads/windows-setup.exe');
  }
  assert.match(html, /href="\/interview#project-practice"/);
  assert.match(read('interview.html'), /id="project-practice"/);
  const heading = html.match(/<h1\b[^>]*>(.*?)<\/h1>/)[1];
  assert.equal(heading.replace(/<[^>]+>/g, ''), 'AI面试助手');
  assert.match(html, /<p class="lead">[^<]*Windows/);
  assert.match(html, /<a [^>]*href="\/downloads\/windows-setup\.exe"/);
});

test('sitemap lists unique canonical pages with distinct titles, descriptions and matching structured data', () => {
  const routes = [...read('sitemap.xml').matchAll(/<loc>\{\{SITE_ORIGIN\}\}([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.equal(routes.length, 96);
  assert.ok(routes.includes('/') && !routes.includes('/overview') && !routes.includes('/zh'));
  assert.ok(read('en.html').includes('hreflang="zh-CN" href="/"'));
  assert.ok(routes.includes('/cpp-interview'));
  assert.ok(routes.includes('/interview') && routes.includes('/written'));
  for (const retired of ['/download', '/coding-interview', '/financial-analyst-interview']) {
    assert.ok(!routes.includes(retired));
  }
  assert.equal(new Set(routes).size, routes.length);
  const titles = new Set(), descriptions = new Set();
  for (const route of routes) {
    const file = route === '/' ? 'index' : route.startsWith('/en/') ? route.slice(4) + '-en' : route.slice(1);
    const html = read(file + '.html');
    assert.equal((html.match(/<h1\b/g) || []).length, 1);
    assert.ok(html.includes('rel="canonical" href="' + route + '"'));
    const title = html.match(/<title>([^<]+)<\/title>/)[1];
    const description = html.match(/name="description" content="([^"]+)"/)[1];
    titles.add(title); descriptions.add(description);
    const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1])['@graph'];
    assert.deepEqual(graph.slice(0, 2).map(n => n['@type']), ['Organization', 'SoftwareApplication']);
    const page = graph[2];
    assert.equal(page.name, title);
    assert.equal(page.description, description);
    assert.equal(page.url, route);
    if (page['@type'] === 'FAQPage') {
      const entries = [...html.matchAll(/<details(?: open)?><summary>([^<]+)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)];
      const summaries = entries.map(m => m[1]);
      assert.deepEqual(page.mainEntity.map(q => q.name), summaries);
      const answers = entries.map(m => m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim());
      assert.deepEqual(page.mainEntity.map(q => q.acceptedAnswer.text), answers);
      if (!route.endsWith('/pricing')) assert.ok(summaries.length >= 10);
    }
    assert.ok(html.includes('defer src="/site/events.js"'));
  }
  assert.equal(titles.size, routes.length);
  assert.equal(descriptions.size, routes.length);
});

test('practice guides have crawlable navigation, distinct examples and working download', () => {
  const {pages} = require('../tools/practice-pages.cjs');
  assert.equal(new Set(pages.map(p=>p.prompt)).size,8);
  assert.ok(read('index.html').includes('href="/ai-interview-assistant"'));
  for (const lesson of pages) {
    const html = read(lesson.slug+'.html');
    assert.ok(read('sitemap.xml').includes('{{SITE_ORIGIN}}/'+lesson.slug+'</loc>'));
    assert.ok(html.includes(lesson.prompt) && html.includes(lesson.example));
    for (const page of pages) assert.ok(html.includes('href="/'+page.slug+'"'));
    for (const [heading,body] of lesson.steps) assert.ok(html.includes(heading) && html.includes(body));
    assert.ok(html.includes('href="'+lesson.link+'"'));
  }
  assert.ok(read('ai-interview-download.html').includes('href="/downloads/windows-setup.exe"'));
});

test('tracking hooks distinguish download intent, package clicks and first playback', () => {
  const events = [];
  let click, playing;
  const player = { addEventListener(type, fn, options) { assert.equal(type, 'playing'); assert.equal(options.once, true); playing = fn; } };
  const document = { documentElement:{lang:'en'}, querySelector:()=>({getAttribute:()=>'/en'}),
    addEventListener(type, fn) { if (type === 'click') click = fn; }, querySelectorAll:()=>[player] };
  const origin = 'http://localhost';
  vm.runInNewContext(read('events.js'), { document, URL, location:{origin},
    CustomEvent:class { constructor(type, {detail}) { this.detail = detail; } },
    window:{dispatchEvent:e=>events.push(e.detail)} });
  for (const url of ['/download', '/overview#download', '/en#download', '/downloads/windows-setup.exe', '/pricing', 'https://example.org/overview#download']) {
    click({target:{closest:()=>new URL(url, origin)}});
  }
  playing();
  assert.deepEqual(events.map(e => e.event), ['download_cta_click', 'download_cta_click', 'download_cta_click', 'windows_download_click', 'demo_play']);
  for (const e of events) assert.deepEqual(Object.keys(e).sort(), ['event','language','page']);
});
