'use strict';
(() => {
  const input = document.querySelector('#guide-search');
  if (input) {
    const source = document.querySelector('#source-type');
    const index = document.querySelector('.company-grid');
    const groups = [...document.querySelectorAll('.company-index')].map(section => ({
      section, chapters:[...section.querySelectorAll('.chapter')].map(chapter => {
        const list = chapter.querySelector('.question-list');
        const title = (section.id + ' ' + chapter.querySelector('.chapter-heading').textContent).toLowerCase();
        return {chapter,list,items:[...list.querySelectorAll('a')].map(link => ({
          link, text:title + ' ' + link.textContent.toLowerCase()
        }))};
      })
    }));
    const filter = () => {
      const terms = input.value.trim().toLowerCase().split(/\s+/);
      let count = 0;
      for (const {section, chapters} of groups) {
        let visible = 0;
        for (const {chapter, list, items} of chapters) {
          let found = 0;
          for (const {link,text} of items) {
            link.hidden = (source.value && source.value !== link.dataset.kind) || !terms.every(term => text.includes(term));
            if (!link.hidden) found++;
          }
          chapter.hidden = !found;
          list.hidden = Boolean(index && !source.value && !input.value.trim());
          visible += found;
        }
        section.hidden = !visible;
        count += visible;
      }
      document.querySelector('#guide-count').textContent = count ? count + (count === 1 ? ' question' : ' questions') : 'No results. Try a shorter search.';
    };
    input.parentElement.hidden = false;
    input.addEventListener('input', filter);
    source.addEventListener('change', filter);
    window.addEventListener('pageshow', filter);
    filter();
  }
  const start = document.querySelector('#guide-timer');
  if (!start) return;
  const time = document.querySelector('#time-left');
  const message = document.querySelector('#timer-message');
  let timer, deadline;
  function reset() {
    clearInterval(timer);
    time.textContent = '1:00';
    message.textContent = '';
    start.disabled = false;
  }
  function tick() {
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    time.textContent = left === 60 ? '1:00' : '0:' + String(left).padStart(2, '0');
    if (!left) {
      clearInterval(timer);
      start.disabled = false;
      message.textContent = 'Time is up. Compare your answer with the sample.';
    }
  }
  start.parentElement.hidden = false;
  start.addEventListener('click', () => {
    reset();
    start.disabled = true;
    deadline = Date.now() + 60000;
    timer = setInterval(tick, 250);
  });
  document.querySelector('#timer-reset').addEventListener('click', reset);
})();
