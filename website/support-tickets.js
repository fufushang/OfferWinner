'use strict';

(() => {
  const english = location.pathname === '/en/support';
  const translate = (zh, en) => english ? en : zh;
  const login = '/login?next=' + (english ? '/en/support' : '/support');
  const form = document.getElementById('new-ticket');
  const feedback = document.getElementById('ticket-status');
  const list = document.getElementById('my-tickets');
  const listStatus = document.getElementById('tickets-status');
  const states = {
    open: translate('待处理', 'Open'),
    in_progress: translate('处理中', 'In progress'),
    resolved: translate('已解决', 'Resolved'),
  };
  const drafts = new Map();
  let busy = false;

  try { localStorage.setItem('site-language', english ? 'en' : 'zh'); }
  catch { /* Direct links still work without browser storage. */ }
  if (english) {
    document.documentElement.lang = 'en';
    document.title = 'Support tickets · OfferWinner';
    document.getElementById('support-nav').setAttribute('aria-label', 'Main navigation');
    for (const item of document.querySelectorAll('[data-en]')) item.textContent = item.dataset.en;
    for (const item of document.querySelectorAll('[data-en-href]')) item.href = item.dataset.enHref;
    Object.assign(document.getElementById('support-language'), {
      href: '/support', lang: 'zh-CN', hreflang: 'zh-CN', textContent: '中文',
    });
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  async function request(action, data) {
    const response = await fetch('/web-api/' + action, data && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (response.status === 401) location.replace(login);
    if (!response.ok) throw Error();
    return response.json();
  }

  function renderTicket(ticket, selected) {
    const entry = element('details', '', 'ticket-entry');
    const heading = element('summary', '');
    heading.append(element('span', ticket.message, 'ticket-subject'), element('span', states[ticket.status] || states.open, 'ticket-state'));
    entry.open = selected === ticket.id;
    entry.append(heading, element('p', ticket.message, 'ticket-message'));

    for (const event of ticket.events) {
      const note = element('div', '', 'ticket-event');
      const author = event.actor === 'support' ? translate('支持团队', 'Support') : translate('你', 'You');
      note.append(element('strong', author + ' · ' + (states[event.status] || states.open)));
      if (event.message) note.append(element('p', event.message, 'ticket-message'));
      entry.append(note);
    }

    const reply = element('form', '');
    reply.method = 'post';
    const label = element('label', translate('补充信息', 'Reply'));
    const message = element('textarea', '');
    message.name = 'message';
    message.required = true;
    message.maxLength = 1000;
    message.rows = 2;
    message.value = drafts.get(ticket.id)?.message || '';
    message.addEventListener('input', () => drafts.set(ticket.id, { message: message.value }));
    label.append(message);
    const button = element('button', translate('发送回复', 'Send reply'), 'secondary');
    const status = element('p', '', 'account-status');
    status.setAttribute('role', 'status');
    reply.append(label, button, status);
    reply.addEventListener('submit', event => {
      const draft = drafts.get(ticket.id) || { message: message.value };
      draft.requestId ||= crypto.randomUUID();
      drafts.set(ticket.id, draft);
      submit(event, status, async value => {
        await request('support-reply', { id: ticket.id, message: value, requestId: draft.requestId });
        drafts.delete(ticket.id);
        message.value = '';
        return ticket.id;
      });
    });
    entry.append(reply);
    return entry;
  }

  async function loadTickets(selected) {
    try {
      const { tickets } = await request('support');
      list.replaceChildren(...tickets.map(ticket => renderTicket(ticket, selected)));
      listStatus.textContent = tickets.length ? '' : translate('暂无工单。', 'No tickets yet.');
    } catch {
      listStatus.textContent = translate('工单加载失败。请刷新重试。', 'Could not load tickets. Refresh to retry.');
    }
  }

  async function submit(event, status, send) {
    event.preventDefault();
    if (busy) return;
    const field = event.currentTarget.elements.message;
    const message = field.value.trim();
    if (!message) {
      status.textContent = translate('请填写内容。', 'Enter a message.');
      return;
    }
    const button = event.currentTarget.querySelector('button');
    busy = button.disabled = field.disabled = true;
    status.textContent = '';
    try {
      const selected = await send(message);
      feedback.textContent = translate('已提交。', 'Submitted.');
      await loadTickets(selected);
    } catch {
      status.textContent = translate('提交失败。请重试。', 'Could not submit. Try again.');
    } finally {
      busy = button.disabled = field.disabled = false;
    }
  }

  form.addEventListener('submit', event => {
    submit(event, feedback, async message => {
      const { id } = await request('support-ticket', { message });
      form.reset();
      return id;
    });
  });
  loadTickets().finally(() => { form.querySelector('button').disabled = false; });
})();
