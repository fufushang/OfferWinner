'use strict';

const query = document.querySelector('#query');
if (query) {
  const filter = () => {
    const terms = query.value.trim().toLowerCase().split(/\s+/);
    let total = 0;
    for (const group of document.querySelectorAll('.group')) {
      const topic = group.querySelector('h2').textContent;
      let matches = 0;
      for (const link of group.querySelectorAll('.entry')) {
        const text = (topic + link.textContent).toLowerCase();
        link.hidden = !terms.every(term => text.includes(term));
        if (!link.hidden) matches++;
      }
      group.hidden = matches === 0;
      total += matches;
    }
    const english = document.documentElement.lang === 'en';
    const count = english ? total + (total === 1 ? ' question' : ' questions') : '共 ' + total + ' 题';
    const empty = english ? 'No matches. Try another keyword.' : '无匹配，请换个词';
    document.querySelector('output').textContent = total ? count : empty;
  };
  document.querySelector('.filter').hidden = false;
  query.addEventListener('input', filter);
  window.addEventListener('pageshow', filter);
  filter();
}

const shuffle = document.querySelector('#shuffle');
if (shuffle) {
  shuffle.hidden = false;
  shuffle.addEventListener('click', () => {
    const items = [...document.querySelectorAll('.bank article')].filter(item => '#' + item.id !== location.hash);
    const item = items[Math.floor(Math.random() * items.length)];
    item.querySelector('details').open = false;
    location.hash = item.id;
    item.querySelector('summary').focus({ preventScroll: true });
  });
}
