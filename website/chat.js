'use strict';

if (document.documentElement.lang === 'en') {
  setupAssistant(document.getElementById('support'), document.getElementById('ask-support'));
}

function setupAssistant(dialog, launcher) {
  const questions = ['How do I install the app?', 'How does the free trial work?', 'Which plan is right for me?'];
  const paths = {
    chat: 'M4 4h16v13H9l-5 4z M8 10h.1 M12 10h.1 M16 10h.1',
    home: 'M3 11 12 3l9 8v10h-6v-7H9v7H3z',
    help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 5 2l-2 2v1 M12 17h.1',
    send: 'm3 3 18 9-18 9 3-9z M6 12h14',
    spark: 'm10 4 2 6 6 2-6 2-2 6-2-6-6-2 6-2z M19 2v6 M16 5h6',
    ticket: 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M15 8v1 M15 12v1 M15 16v1',
  };
  const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
  const brand = '<span class="ai-brand" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
  const ticket = `<a class="ai-ticket" href="/en/support">${icon('ticket')} Create a support ticket ↗</a>`;
  const close = '<button class="ai-close" aria-label="Close support">×</button>';
  const disclosure = 'Questions go to DeepSeek. AI can make mistakes. Never share passwords or payment details.';
  if (!launcher.classList.contains('home-support')) {
    launcher.className = 'ai-launch';
    launcher.title = 'AI support';
    launcher.setAttribute('aria-label', 'AI support');
    launcher.innerHTML = icon('chat');
    document.body.append(launcher);
  }
  dialog.className = 'ai-panel';
  dialog.setAttribute('aria-label', 'AI support');
  dialog.removeAttribute('aria-labelledby');
  // This template is constant. All conversation text is inserted with textContent.
  dialog.innerHTML = `
    <div class="ai-overview">
      <div class="ai-scroll">
        <div class="ai-banner">
          <div class="ai-bar">${brand} OfferWinner ${close}</div>
          <h2>Hi there 👋<br>How can we help?</h2>
        </div>
        <div class="ai-body">
          <button class="ai-start">${icon('spark')}<span>Chat with AI<small>Get instant help with the app</small></span><b>→</b></button>
          <div class="ai-recents"></div>
          <div class="ai-questions"><h3>Popular questions</h3></div>
          <div class="ai-help">
            <a href="/en/manual">Windows guide ↗</a>
            <a href="/en/manual/troubleshooting">Troubleshooting ↗</a>
            <a href="/en/pricing">Pricing ↗</a>
            ${ticket}
          </div>
          <small>${disclosure}</small>
        </div>
      </div>
      <div class="ai-tabs">
        <button>${icon('home')}Home</button><button>${icon('chat')}Messages</button><button>${icon('help')}Help</button>
      </div>
    </div>
    <div class="ai-conversation" hidden>
      <div class="ai-bar"><button class="ai-back" aria-label="Back">‹</button>${brand}
        <span>AI Support<small>OfferWinner</small></span>${close}</div>
      <div class="ai-log" role="log" aria-label="Conversation"></div>
      <div class="ai-actions"><a href="/en/pricing">Pricing ↗</a>${ticket}</div>
      <form class="ai-form">
        <textarea rows="1" maxlength="700" required placeholder="Ask a question…" aria-label="Ask a question"></textarea>
        <button aria-label="Send message">${icon('send')}</button>
      </form>
      <small>${disclosure}</small>
    </div>`;
  const get = selector => dialog.querySelector(selector);
  const tabs = [...dialog.querySelectorAll('.ai-tabs button')];
  const log = get('.ai-log');
  const input = get('textarea');
  const storageKey = 'ia-support-v2';
  let epoch;
  let history = [];
  let current;
  let tab = 0;
  let busy = false;
  try {
    epoch = localStorage.getItem('ia-account-epoch');
    const entry = JSON.parse(sessionStorage.getItem(storageKey));
    const saved = entry?.epoch === epoch ? entry?.history : null;
    if (Array.isArray(saved)) history = saved.filter(turns => Array.isArray(turns) && turns.length && turns.length <= 40 &&
      turns.length % 2 === 0 && turns.every((t, i) => t?.role === (i % 2 ? 'assistant' : 'user') &&
        typeof t.content === 'string')).slice(0, 5);
  } catch { /* Private browsing can disable storage. */ }

  function save() {
    try {
      if (epoch === localStorage.getItem('ia-account-epoch')) {
        sessionStorage.setItem(storageKey, JSON.stringify({epoch,history}));
      }
    } catch { /* Memory only. */ }
  }
  window.addEventListener('storage',event=>{
    if(event.key === 'ia-account-epoch') location.reload();
  });
  window.addEventListener('pageshow',event=>{ if(event.persisted) location.reload(); });

  function add(parent, tag, text, action) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (action) node.onclick = action;
    parent.append(node);
    return node;
  }

  function overview(index) {
    tab = index;
    get('.ai-overview').hidden = false;
    get('.ai-conversation').hidden = true;
    get('h2').textContent = ['Hi there 👋\nHow can we help?', 'Messages', 'Help center'][index];
    get('.ai-start').hidden = index === 2;
    get('.ai-help').hidden = index !== 2;
    get('.ai-questions').hidden = index === 1;
    const recent = get('.ai-recents');
    recent.replaceChildren();
    if (index !== 2 && (history.length || index === 1)) {
      add(recent, 'h3', index ? 'Recent conversations' : 'Recent conversation');
      for (const turns of history.slice(0, index ? 5 : 1)) {
        add(recent, 'button', turns[0].content, () => chat(turns));
      }
      if (index) {
        add(recent, 'small', 'Up to five conversations are kept in this tab.');
        if (history.length) add(recent, 'button', 'Clear history', () => {
          history = [];
          current = null;
          save();
          overview(1);
        });
      }
    }
    tabs.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
    get('.ai-scroll').scrollTop = 0;
  }

  function bubble(turn) {
    if (turn.role === 'assistant') add(log, 'strong', '✦ AI Support');
    const node = add(log, 'div', turn.content);
    node.className = 'ai-' + turn.role;
    return node;
  }

  function suggestions(items) {
    const row = add(log, 'div', '');
    row.className = 'ai-chips';
    for (const text of items) add(row, 'button', text, () => send(text));
  }

  function chat(turns = []) {
    current = turns;
    get('.ai-overview').hidden = true;
    get('.ai-conversation').hidden = false;
    input.value = '';
    log.replaceChildren();
    if (!turns.length) {
      bubble({ role: 'assistant', content: 'What can I help you with?' });
      suggestions(questions);
    } else {
      turns.forEach(bubble);
    }
    log.scrollTop = log.scrollHeight;
    input.focus();
  }

  async function send(text) {
    if (busy || !text.trim()) return;
    busy = true;
    input.value = '';
    get('.ai-back').disabled = get('.ai-form button').disabled = true;
    log.querySelector('.ai-chips')?.remove();
    const question = { role: 'user', content: text.trim() };
    const sent = bubble(question);
    const reply = bubble({ role: 'assistant', content: 'Thinking…' });
    log.scrollTop = log.scrollHeight;
    let answer = '';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      await requestSupport([...current.slice(-6), question], controller.signal, part => {
        answer += part;
        reply.textContent = answer;
        log.scrollTop = log.scrollHeight;
      });
      current.push(question, { role: 'assistant', content: answer });
      if (current.length > 40) current.splice(0, 2);
      history = [current, ...history.filter(turns => turns !== current)].slice(0, 5);
      save();
      if (/audio|microphone|sound/i.test(answer)) suggestions(['It works now', 'Still no sound']);
      else if (!/pricing|refund|trial/i.test(answer)) suggestions(['Show me the steps', 'I still need help']);
    } catch (error) {
      reply.textContent = error.message === 'busy' ? 'Support is busy. Try again in a minute.' :
        'AI support is unavailable. Try again or create a support ticket.';
      const retry = add(log, 'div', '');
      retry.className = 'ai-chips';
      add(retry, 'button', 'Retry', () => {
        sent.remove();
        reply.previousElementSibling.remove();
        reply.remove();
        send(text);
      });
    } finally {
      clearTimeout(timeout);
      busy = false;
      get('.ai-back').disabled = get('.ai-form button').disabled = false;
      log.scrollTop = log.scrollHeight;
    }
  }

  for (const q of questions) add(get('.ai-questions'), 'button', q, () => { chat(); send(q); });
  get('.ai-start').onclick = () => chat();
  get('.ai-back').onclick = () => overview(tab);
  tabs.forEach((button, index) => { button.onclick = () => overview(index); });
  get('form').onsubmit = event => { event.preventDefault(); send(input.value); };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send(input.value);
    }
  };
  dialog.querySelectorAll('.ai-close').forEach(button => { button.onclick = () => dialog.close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') dialog.close();
  });
  launcher.onclick = () => {
    if (dialog.open) return dialog.close();
    dialog.show();
    if (!get('.ai-conversation').hidden) log.scrollTop = log.scrollHeight;
  };
  overview(0);
  launcher.hidden = false;
}

async function requestSupport(messages, signal, append) {
  const response = await fetch('/site/support-chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ language: 'en', stream: true, messages }),
  });
  if (!response.ok) throw new Error(response.status === 429 ? 'busy' : 'unavailable');
  if (response.headers.get('content-type')?.includes('application/json')) {
    const { answer } = await response.json();
    if (!answer) throw new Error('empty');
    append(answer);
    return;
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) throw new Error('incomplete');
    pending += value;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.done) return;
      if (event.text) append(event.text);
    }
  }
}
