'use strict';

function applySiteLanguage() {
  const englishPage = document.documentElement.lang === 'en';
  const chineseSelected = location.pathname === '/zh' || new URLSearchParams(location.search).get('lang') === 'zh';
  let preferEnglish = englishPage;
  try {
    if (englishPage || chineseSelected) localStorage.setItem('site-language', englishPage ? 'en' : 'zh');
    // Older desktop clients open /pricing directly for Chinese and /en/pricing for English.
    else if (location.pathname !== '/pricing' || document.referrer) {
      preferEnglish = localStorage.getItem('site-language') === 'en';
    }
  } catch { /* Language links still work without browser storage. */ }

  const home = document.getElementById('download');
  if (home && ['#interview', '#written'].includes(location.hash)) {
    // Use a fresh URL for browsers that cached the former redirect to this section.
    location.replace((preferEnglish ? '/en/' : '/') + location.hash.slice(1) + '?from=overview');
  } else if (preferEnglish && !englishPage) {
    const englishLink = document.querySelector('link[rel="alternate"][hreflang="en"]');
    if (englishLink) location.replace(englishLink.href + location.search + location.hash);
  }
}

applySiteLanguage();

const manualLanguage = document.querySelector('.manual-page .nav-language');
if (manualLanguage) {
  const alternate = manualLanguage.getAttribute('href');
  const helpLinks = [...document.querySelectorAll('[data-help-fragments]')];
  const update = () => {
    const fragment = location.hash.slice(1);
    const chapter = helpLinks.find(link => link.dataset.helpFragments.split(' ').includes(fragment));
    if (chapter && chapter.pathname !== location.pathname) {
      const destination = new URL(chapter.href);
      destination.search = location.search;
      destination.hash = location.hash;
      location.replace(destination.href);
      return;
    }
    manualLanguage.href = alternate + location.hash;
    const issue = document.getElementById(fragment)?.closest('.help-issues details');
    if (issue) {
      issue.open = true;
      issue.scrollIntoView({ block: 'nearest' });
    }
  };
  window.addEventListener('hashchange', update);
  update();
}

const version = document.querySelector('[data-windows-version]');
if (version) {
  fetch('/release/windows-setup').then(response => response.ok ? response.json() : null).then(release => {
    if (typeof release?.version === 'string' && /^\d+\.\d+\.\d+$/.test(release.version)) {
      version.textContent = 'v' + release.version;
    }
  }).catch(() => {});
}

const privacyMenu = document.querySelector('[data-privacy-menu]');
if (privacyMenu) {
  const buttons = [...privacyMenu.querySelectorAll('button')];
  buttons.forEach(button => button.addEventListener('click', () => {
    for (const item of buttons) item.setAttribute('aria-pressed', String(item === button));
    document.getElementById('overlay').hidden = button.hasAttribute('data-collapse');
    document.getElementById('viewer').textContent = button.dataset.viewer;
    document.getElementById('local-view').textContent = button.dataset.local;
    document.getElementById('note').textContent = button.dataset.note;
  }));
}

const demoDialog = document.getElementById('product-player');
if (demoDialog?.showModal) {
  const player = demoDialog.querySelector('video');
  const poster = document.querySelector('.demo-poster');
  for (const link of document.querySelectorAll('.product-demo a')) {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      demoDialog.showModal();
      // Keep the MP4 off the initial download path. The links also work without JS.
      if (!player.src) player.src = poster.href;
      player.currentTime = Number(link.hash.slice(3));
      player.play().catch(() => {
        // The native controls remain available if playback needs another user gesture.
        if (demoDialog.open) player.focus();
      });
    });
  }
  demoDialog.addEventListener('click', event => {
    if (event.target === demoDialog) demoDialog.close();
  });
  demoDialog.addEventListener('close', () => player.pause());
}

const homeMenu = document.querySelector('.home-menu');
if (homeMenu) {
  const nav = homeMenu.previousElementSibling;
  const links = document.createElement('div');
  links.className = 'home-links';
  links.id = 'home-links';
  nav.prepend(links);
  links.append(...nav.querySelectorAll(':scope > a:not(.site-sign-in, .nav-language)'));
  homeMenu.setAttribute('aria-controls', links.id);
  homeMenu.hidden = false;
  const compact = window.matchMedia('(max-width: 1020px)');
  function setMenu(open) {
    links.hidden = compact.matches && !open;
    homeMenu.setAttribute('aria-expanded', String(open));
    if (open) {
      nav.querySelector('.site-account')?.removeAttribute('open');
      links.querySelector('a').focus();
    }
  }
  setMenu(false);
  compact.addEventListener('change', () => setMenu(false));
  homeMenu.addEventListener('click', () => setMenu(links.hidden));
  document.addEventListener('click', event => {
    if (!homeMenu.contains(event.target)) setMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && compact.matches && !links.hidden) {
      setMenu(false);
      homeMenu.focus();
    }
  });
}

const moreQuestions = document.getElementById('more-questions');
if (moreQuestions) {
  const button = document.querySelector('[aria-controls="more-questions"]');
  const more = button.textContent;
  moreQuestions.hidden = true;
  button.hidden = false;
  button.addEventListener('click', () => {
    moreQuestions.hidden = !moreQuestions.hidden;
    button.setAttribute('aria-expanded', String(!moreQuestions.hidden));
    button.textContent = moreQuestions.hidden ? more : button.dataset.less;
  });
}
