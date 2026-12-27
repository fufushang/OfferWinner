'use strict';

function normalizeGuideText(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[+、，,/\s]+/g, ' ').trim();
}

function findGuideTopics(entries, query) {
  const phrase = normalizeGuideText(query);
  if (!phrase) return [];
  const terms = phrase.split(' ');
  return entries.map(entry => {
    const title = normalizeGuideText(entry.title);
    const keywords = normalizeGuideText(entry.keywords);
    const content = [title, keywords, normalizeGuideText(entry.text)].join(' ');
    if (!terms.every(term => content.includes(term))) return null;
    const score = (title.includes(phrase) ? 10 : 0) + terms.reduce((total, term) => (
      total + (title.includes(term) ? 4 : keywords.includes(term) ? 2 : 0)
    ), 0);
    return { entry, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 8).map(result => result.entry);
}

function initGuide() {
  const directory = document.querySelector('[data-guide-index]');
  const search = document.querySelector('[data-guide-search]');
  const input = document.getElementById('guide-search-input');
  const results = document.getElementById('guide-search-results');
  const status = document.getElementById('guide-search-status');
  const language = document.querySelector('[data-guide-language]');
  const catalog = document.querySelector('[data-guide-toc]');
  const content = document.querySelector('[data-guide-content]');
  const reading = document.querySelector('[data-guide-reading]');
  const heading = document.querySelector('[data-guide-heading]');
  const title = heading.querySelector('[data-guide-title]');
  const category = heading.querySelector('[data-guide-category]');
  const mobile = window.matchMedia('(max-width: 800px)');
  const languagePath = language.pathname;
  const english = document.documentElement.lang === 'en';
  try {
    localStorage.setItem('site-language', english ? 'en' : 'zh');
  } catch { /* Guide links still work without browser storage. */ }
  const links = [...directory.querySelectorAll('a[href^="#"]')];
  const entries = links.filter(link => !link.hidden).map(link => ({
    href: link.hash,
    title: link.textContent.trim(),
    keywords: link.dataset.guideKeywords || '',
    text: document.getElementById(link.hash.slice(1))?.textContent || '',
  }));
  const articles = new Map(links.map(link => {
    const article = document.getElementById(link.hash.slice(1));
    article.dataset.guideArticle = '';
    return [article, link];
  }));
  const firstArticle = document.getElementById('start');
  let currentArticle;
  let placeholder;
  search.hidden = false;
  catalog.open = !mobile.matches;
  mobile.addEventListener('change', event => { catalog.open = !event.matches; });
  directory.addEventListener('click', event => {
    if (mobile.matches && event.target.closest('a')) catalog.open = false;
  });

  function renderResults() {
    const phrase = normalizeGuideText(input.value);
    const matches = findGuideTopics(entries, phrase);
    results.hidden = !matches.length;
    results.replaceChildren(...matches.map(({ href, title }) => {
      const row = document.createElement('li');
      const link = document.createElement('a');
      link.href = href;
      link.textContent = title;
      row.append(link);
      return row;
    }));
    status.textContent = !phrase ? '' : english
      ? matches.length ? 'Matching topics' : 'No matching topics. Try a shorter search.'
      : matches.length ? '相关主题' : '没有找到相关主题，试试更短的关键词。';
  }

  function syncLocation(navigated = false) {
    let id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* Ignore malformed fragments. */ }
    const target = document.getElementById(id);
    language.href = target ? languagePath + location.hash : languagePath;
    const article = target?.closest('[data-guide-article]') || firstArticle;
    const link = articles.get(article);
    if (currentArticle !== article) {
      if (placeholder) placeholder.replaceWith(currentArticle);
      placeholder = document.createComment('guide article');
      article.before(placeholder);
      reading.append(article);
      currentArticle = article;
      content.hidden = true;
      heading.hidden = false;
      title.textContent = article.querySelector('h2, h3, summary').textContent;
      category.textContent = link.closest('.guide-category').querySelector('h2').textContent;
    }
    const detail = target?.closest('details');
    if (detail) detail.open = true;
    for (const item of links) {
      if (item === link) item.setAttribute('aria-current', 'location');
      else item.removeAttribute('aria-current');
    }
    if (target && target !== article && article.contains(target)) {
      target.scrollIntoView({ behavior: 'instant' });
    } else if (navigated || target === article) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    if (navigated) title.focus({ preventScroll: true });
  }

  input.addEventListener('input', renderResults);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !results.hidden) {
      event.preventDefault();
      results.querySelector('a')?.click();
    }
  });
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape' && input.value) {
      input.value = '';
      renderResults();
      input.focus();
    }
  });
  results.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link) return;
    event.preventDefault();
    const hash = link.hash;
    input.value = '';
    renderResults();
    if (location.hash === hash) syncLocation(true);
    else location.hash = hash;
  });
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      input.focus();
    }
  });
  window.addEventListener('hashchange', () => syncLocation(true));
  syncLocation();
}

function initHome() {
  const english = document.documentElement.lang === 'en';
  try {
    const lang = new URLSearchParams(location.search).get('lang');
    if (location.pathname === '/en' || location.pathname === '/zh' || lang === 'zh' || lang === 'en') {
      localStorage.setItem('site-language', english ? 'en' : 'zh');
    } else {
      const saved = localStorage.getItem('site-language');
      if ((saved === 'en' && !english) || (saved === 'zh' && english)) {
        location.replace('/' + saved + location.search + location.hash);
      }
    }
  } catch { /* Language links also work without browser storage. */ }

  const bars = [...document.querySelectorAll('.plot [data-value]')];
  const values = bars.map(bar => Number(bar.dataset.value));
  const next = document.getElementById('next');
  let index = 1;

  function presentPair() {
    const rises = values.slice(1, index + 1).filter((value, i) => value > values[i]).length;
    bars.forEach((bar, i) => {
      bar.classList.toggle('previous', i === index - 1);
      bar.classList.toggle('current', i === index);
    });
    const left = values[index - 1];
    const right = values[index];
    const change = right > left ? ['上升', 'up'] : right === left ? ['相等', 'equal'] : ['下降', 'down'];
    document.getElementById('comparison').textContent = english
      ? left + ' → ' + right + ' · ' + change[1] + ' · ' + rises + (rises === 1 ? ' rise' : ' rises')
      : left + ' → ' + right + '，' + change[0] + '，累计 ' + rises + ' 次';
    const last = index === values.length - 1;
    next.textContent = english ? (last ? 'Replay ↺' : 'Next →') : (last ? '再看一次 ↺' : '下一步 →');
  }

  next.hidden = false;
  next.addEventListener('click', () => {
    index = index === values.length - 1 ? 1 : index + 1;
    presentPair();
  });
  presentPair();

  fetch('/release/windows-setup').then(response => response.ok ? response.json() : null).then(release => {
    if (release && /^\d+\.\d+\.\d+$/.test(release.version)) {
      document.getElementById('release').textContent = 'v' + release.version;
    }
  }).catch(() => {});
}

if (typeof module === 'object') module.exports = { findGuideTopics };
if (typeof document !== 'undefined') {
  if (document.querySelector('[data-guide-index]')) initGuide();
  else initHome();
}
