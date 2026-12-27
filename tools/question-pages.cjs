'use strict';
const guides = require('./interview-guides.cjs');
const topics = require('./interview-questions.json');
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const number = i => String(i + 1).padStart(2, '0');

function render(slug, en = false) {
  if (en) return guides.render(guides.guides.find(g=>g.route==='/en/'+slug));
  const catalog = topics;
  const entries = Object.entries(catalog);
  const count = entries.reduce((sum, [, t]) => sum + t.questions.length, 0);
  const prefix = en ? '/en' : '';
  const home = en ? '/en' : '/overview';
  const label = (zh, english) => en ? english : zh;

  function cards(current) {
    return entries.filter(([slug]) => slug !== current).map(([slug, t]) =>
      `<a class="topic" href="${prefix}/${slug}"><span aria-hidden="true">${t.mark}</span>
    <strong>${t.title}</strong><small>${t.topic} · ${t.questions.length} ${label("题","questions")} ↗</small></a>`).join('\n');
  }

  function directory() {
    const groups = entries.map(([slug, t]) => {
      const links = t.questions.map(([id, q], i) =>
        `<a class="entry" href="${prefix}/${slug}#${id}"><span>${number(i)}</span>${escape(q)}</a>`).join('\n');
      return `<section class="group"><h2><a href="${prefix}/${slug}">${t.title} ↗</a></h2>\n${links}</section>`;
    });
    return `<div class="topics">${cards()}</div>
    <div class="filter" hidden><label for="query">${label('查找题目', 'Find a question')}</label>
      <input id="query" type="search" placeholder="${label('输入关键词，如线程池、生成器、RAG', 'Search by keyword')}">
      <output for="query" aria-live="polite">${en ? count + " questions" : "共 " + count + " 题"}</output>
    </div>\n${groups.join('\n')}`;
  }

  function references(clauses) {
    if (!clauses) return '';
    const links = clauses.map(name => {
      if (!/^[a-z.]+$/.test(name)) throw Error('Invalid C++ clause: ' + name);
      return `<a href="https://timsong-cpp.github.io/cppwp/n4659/${name}">[${name}]</a>`;
    });
    return `<p class="clauses">C++17 ${label("草案","draft")} N4659　${links.join(' ')}</p>`;
  }

  function exercises(slug, t) {
    const rows = t.questions.map(([id, q, answer, clauses], i) =>
      `<article id="${id}"><div class="ordinal">${en ? "Question " + number(i) : "第 " + number(i) + " 题"}</div><h2>${escape(q)}</h2>
    <details><summary>${label('参考答案', 'Sample answer')}</summary><p>${escape(answer)}</p>${references(clauses)}</details></article>`);
    return `<button type="button" id="shuffle" hidden>${label('随机练一题 ↗', 'Random question ↗')}</button>
    ${rows.join('\n')}
    <h2>${label('继续练习', 'More practice')}</h2><div class="topics">${cards(slug)}</div>`;
  }

  const t = catalog[slug];
  const title = t ? t.title : label('技术面试题库', 'Technical interview questions');
  const subtitle = t ? t.topic : 'Java、Python、AI 应用开发与 C++';
  const description = t ? t.intro : '按方向浏览原创面试题，先试着口述解决方案，再展开参考答案。';
  const total = t ? t.questions.length : count;
  return `<!doctype html>
<html lang="${label('zh-CN','en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}${label("｜"," | ")}${subtitle} - OfferWinner</title>
<meta name="description" content="${en ? (t ? title + ". Practice " + total + " questions. " : "") : title + "，共 " + total + " 道原创场景题。了解" + subtitle + "。 "}${description}">
<link rel="stylesheet" href="/site/product.css">
<link rel="stylesheet" href="/site/questions.css">
<script defer src="/site/questions.js"></script>
</head>
<body>
<header class="bank-bar"><nav aria-label="${label('题库导航', 'Question bank')}">
  <a class="brand" href="${home}"><img src="/site/art/assistant.webp" alt="" width="30" height="30">OfferWinner</a>
  <a href="${prefix}/questions">${label('面试题库', 'Questions')}</a><a href="${prefix}/interview">${label('面试助手', 'Interviews')}</a><a href="${prefix}/written">${label('笔试助手', 'Coding')}</a>
</nav></header>
<main class="bank">
  <div class="kicker">${t ? `<a href="${prefix}/questions">${label('← 全部题库', '← All topics')}</a>　/　${t.questions.length} ${label("题","questions")}` : `${label("原创练习","Original practice")}　/　${count} ${label("题","questions")}`}</div>
  <h1>${title}</h1><p class="intro">${description}</p>
  ${t ? exercises(slug, t) : directory()}
  <footer><a href="${prefix}/questions">${label('全部面试题', 'All questions')}</a><a href="${home}#download">${label('下载 Windows 面试助手 ↓', 'Download for Windows ↓')}</a></footer>
</main>
<footer class="footer"><div class="wrap policy-links"><nav aria-label="${label('条款与政策', 'Policies')}"><a href="${prefix}/terms">${label('服务条款', 'Terms of Service')}</a><a href="${prefix}/privacy-policy">${label('隐私政策', 'Privacy Policy')}</a><a href="${prefix}/refund-policy">${label('退款政策', 'Refund Policy')}</a></nav><a href="https://discord.com/" target="_blank" rel="noopener noreferrer">${label('加入 Discord 社群', 'Join our Discord')}</a><a href="mailto:${label('support-cn@example.invalid', 'support-en@example.invalid')}">${label('support-cn@example.invalid', 'support-en@example.invalid')}</a></div></footer>
</body>
</html>\n`;
}

module.exports = { slugs: ['questions', ...Object.keys(topics)], render };
