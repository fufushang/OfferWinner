'use strict';

const companies = ['google','amazon','meta','microsoft','apple','netflix','openai','nvidia','bytedance','uber']
  .map(id => require('./company-questions/' + id + '.json'));
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const num = n => String(n).padStart(2, '0');
const base = '/en/questions';
const total = c => c.chapters.reduce((n,ch) => n+ch.questions.length,0);
const root = {route:base, slug:'questions', title:'380 Interview Questions by Company',
  summary:'Explore 380 interview questions from public reports and guides for 10 tech companies. Read the sources and compare your reasoning with sample answers.'};
const hubs = companies.map(company => ({
  company, slug:company.slug, route:base+'/'+company.slug,
  title:company.name+' Interview Questions',
  summary:`Practice ${total(company)} ${company.name} interview questions with source links and English sample answers. ${company.chapters.slice(0,3).map(c=>c.title).join(', ')}.`
}));
const chapters = hubs.flatMap(hub => hub.company.chapters.map((ch,i) => ({
  ...ch, company:hub.company, hub, index:i, heading:ch.title,
  slug:hub.slug+'-'+ch.slug, route:hub.route+'-'+ch.slug,
  title:hub.company.name+' Interview Questions · '+ch.title,
  summary:`${ch.questions.length} ${hub.company.name} questions on ${ch.title.toLowerCase()} with sources and sample answers. ${ch.questions[0].question}`
})));
const paths = require('./interview-questions-en.json');
const tracks = Object.entries(paths).map(([slug,track]) => ({...track,slug,route:'/en/'+slug}));
const guides = [root,...hubs,...chapters,...tracks];
const topics = hub => chapters.filter(ch=>ch.hub===hub);
const lookup = ref => {
  const [company,id] = ref.split('/');
  const ch = chapters.find(c=>c.company.slug===company && c.questions.some(q=>q.id===Number(id)));
  if (!ch) throw Error('Unknown company question '+ref);
  return [ch, ch.questions.find(q=>q.id===Number(id))];
};
const sourceLabel = s => s.type==='report' ? 'Candidate report' : 'Interview guide';
const sourceLink = s => `<a class="source" href="${escape(s.url)}" target="_blank" rel="noopener noreferrer">${escape(s.publisher)}${s.year?' · '+s.year:''} ↗</a>`;
const method = `<details class="method"><summary>How we source these questions</summary>
<p>Candidate reports are personal accounts posted on LeetCode Discuss, Reddit or Nowcoder. Interview guides are secondary collections by IGotAnOffer or Hello Interview. Some reports were located through <a href="https://jugaldb.github.io/faang-interview-prep/" rel="noopener">FAANG Interview Prep</a>. A date beside a source refers to its publication year. Some sources require sign-in.</p>
<p>OfferWinner paraphrases or translates each prompt and sometimes separates a follow-up from the original task. Company names identify the interview context. Employers have not verified this collection. Our English answers are illustrative, including any first-person stories. Use your own experience in interviews.</p></details>`;
const timer = `<div class="practice-tools" hidden><button id="guide-timer" type="button">Start 60-second practice</button><span id="time-left" role="timer">1:00</span><button id="timer-reset" type="button">Reset</button><span id="timer-message" role="status"></span></div>`;
const callout = `<aside class="guide-cta"><div><h2>Practice with your own resume</h2><p>Enter a practice question in OfferWinner for Windows. Compare the suggested outline with your own answer and check every detail against your experience.</p></div><a href="/en#download">Download for Windows ↓</a></aside>`;
function searchBox() {
  return `<div class="guide-search" hidden><label for="guide-search">Find a question</label><input id="guide-search" type="search" placeholder="Try Redis or teamwork"><select id="source-type" aria-label="Source type"><option value="">All sources</option><option value="report">Candidate reports</option><option value="guide">Interview guides</option></select><output id="guide-count" for="guide-search source-type" aria-live="polite"></output></div>`;
}
function questionLink(ch,q) {
  return `<a data-kind="${ch.company.sources[q.source-1].type}" href="${ch.route}#q${q.id}"><span>${num(q.id)}</span>${escape(q.question)}</a>`;
}
function directory() {
  return `<nav class="company-grid" aria-label="Choose a company">${hubs.map(h=>`<a href="${h.route}"><strong>${h.company.name} ↗</strong><span>${total(h.company)} questions</span></a>`).join('\n')}</nav>
${method}
<h2 id="topics">Browse all 50 topics</h2>
${searchBox()}
${hubs.map(h=>`<section class="company-index" id="${h.slug}"><h2><a href="${h.route}">${h.company.name} →</a></h2>
<div class="chapter-list">${topics(h).map(ch=>`<div class="chapter"><a class="chapter-heading" href="${ch.route}">${escape(ch.heading)}<span>${ch.questions.length} →</span></a>
<div class="question-list" hidden>${ch.questions.map(q=>questionLink(ch,q)).join('\n')}</div></div>`).join('\n')}</div></section>`).join('\n')}
<h2>Practice by subject</h2><nav class="guide-tabs">${tracks.map(t=>`<a href="${t.route}">${escape(t.label)}</a>`).join('')}</nav>`;
}
function hubContents(h) {
  return `<p class="practice-note">${total(h.company)} questions · 5 topics · ${h.company.sources.length} public sources</p>
${method}
${searchBox()}
<section class="company-index"><div class="chapter-list">${topics(h).map(ch=>`<section class="chapter"><h2><a class="chapter-heading" href="${ch.route}">${escape(ch.heading)}<span>Practice →</span></a></h2>
<div class="question-list">${ch.questions.map(q=>questionLink(ch,q)).join('\n')}</div></section>`).join('\n')}</div></section>`;
}
function answers(ch) {
  const peers = topics(ch.hub);
  return `<p class="practice-note">Try an answer aloud before opening the example. The prompts are adapted from the linked sources. First-person examples are fictional.</p>
${timer}
${ch.questions.map(q=>{
    const s = ch.company.sources[q.source-1];
    return `<article id="q${q.id}">
<div class="ordinal"><a href="#q${q.id}" aria-label="Link to question ${q.id}">${ch.company.name} · ${num(q.id)} #</a><span class="kind ${s.type}">${sourceLabel(s)}</span></div>
<h2>${escape(q.question)}</h2>
<details><summary>Sample answer</summary><p>${escape(q.answer)}</p></details>
<div class="attribution">Source · ${sourceLink(s)}</div></article>`;
  }).join('\n')}
${method}
<h2>More from ${ch.company.name}</h2>
<nav class="guide-grid">${[peers[(ch.index+4)%5],peers[(ch.index+1)%5]].map(p=>`<a class="guide-link" href="${p.route}">${escape(p.heading)} ↗</a>`).join('')}</nav>`;
}
function trackContents(g) {
  return `<p class="practice-note">These are cross-company practice selections. The subject is a suggested way to practice, even when the source did not require a particular language.</p>
${g.refs.map(([anchor,ref])=>{
    const [ch,q]=lookup(ref);
    return `<article id="${anchor}"><div class="ordinal">${ch.company.name} · ${escape(ch.heading)}</div><h2>${escape(q.question)}</h2><p class="attribution"><a href="${ch.route}#q${q.id}">Sample answer and source →</a></p></article>`;
  }).join('\n')}`;
}
function render(g) {
  const isRoot=g===root;
  const body=isRoot ? directory() : g.refs ? trackContents(g) : g.hub ? answers(g) : hubContents(g);
  const heading=g.hub?g.heading:g.title;
  const intro=g.hub?g.questions.length+' questions · '+g.company.name+' · Set '+(g.index+1)+' of 5':g.company?g.company.intro:g.summary;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(g.title)} | OfferWinner</title>
<meta name="description" content="${escape(g.summary)}">
<meta property="og:type" content="${g.hub?'article':'website'}">
<meta property="og:title" content="${escape(g.title)}">
<meta property="og:description" content="${escape(g.summary)}">
<link rel="stylesheet" href="/site/product.css">
<link rel="stylesheet" href="/site/questions.css">
<link rel="stylesheet" href="/site/guides.css">
<script defer src="/site/guides.js"></script>
</head>
<body>
<header class="bank-bar"><nav aria-label="Main navigation">
<a class="brand" href="/en"><img src="/site/art/assistant.webp" alt="" width="30" height="30">OfferWinner</a>
<a href="/en/questions">Questions</a><a href="/en/interview">Interviews</a><a href="/en/written">Coding</a>
</nav></header>
<main class="bank company-bank${g.hub?' guide-page':''}">
<nav class="kicker" aria-label="Breadcrumb">${isRoot?'OFFERWINNER　/　INTERVIEW LIBRARY':'<a href="/en/questions">All companies</a>'}${g.hub?' / <a href="'+g.hub.route+'">'+g.company.name+' interviews</a>':''}</nav>
<h1>${escape(heading)}</h1>
<p class="intro">${escape(intro)}</p>
${body}
${callout}
<footer><a href="${g.hub?g.hub.route:base}">← ${g.hub?g.company.name+' questions':'All companies'}</a><a href="/en/pricing">Plans and pricing</a></footer>
</main>
<footer class="footer"><div class="wrap policy-links"><a href="/en/terms">Terms of Service</a><a href="/en/privacy-policy">Privacy Policy</a><a href="/en/refund-policy">Refund Policy</a><a href="https://discord.com/" target="_blank" rel="noopener noreferrer">Join our Discord</a><a href="mailto:support-en@example.invalid">support-en@example.invalid</a></div></footer>
</body>
</html>\n`;
}
module.exports = { guides, companies, root, hubs, chapters, tracks, render };
