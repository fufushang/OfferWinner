'use strict';

const byId = id => document.getElementById(id);
const time = globalThis.formatAccessTime;
const displayTime = seconds => time(seconds).replace(' (UTC+08:00)', '');
const day = 86400;
const accessLabels = { inactive: '未开通', active: '有效', expired: '已到期' };
const serviceLabels = { answer: 'AI 回答', caption: '字幕翻译', voice: '语音转写' };
const resultLabels = { running: '进行中', succeeded: '成功', failed: '失败', interrupted: '结果未回传' };
const actionLabels = { extend: '增加天数', set: '设定到期时间', end: '结束授权', trial: '免费试用', hours: '小时包充值' };
const messages = new Map();
const adjustForm = byId('adjust');
const confirmDialog = byId('confirm');
const receiptDialog = byId('receipt-dialog');
let clockOffset = 0;
let selecting = 0;
let selected;
let pending;
let requestRetry;
let panel = location.hash === '#channels' ? 'channels' : 'users';
let initialSelection = true;

function status(id, message, error = false) {
  const output = byId(id);
  output.textContent = message;
  output.classList.toggle('error', error);
}

async function api(route, params, body) {
  const response = await fetch('/web-api/admin/' + route + (params ? '?' + new URLSearchParams(params) : ''),
    body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const result = await response.json();
  if (!response.ok) {
    if (result.code === 'sign_in') location.replace('/login?next=/admin');
    if (result.code === 'verify' || result.code === 'forbidden') {
      byId('workspace').hidden = true;
      byId('admin-nav').hidden = true;
      byId('verify').hidden = result.code === 'forbidden';
      if (confirmDialog.open) confirmDialog.close();
      if (receiptDialog.open) receiptDialog.close();
      status('session-status', result.error, true);
      if (result.code === 'verify') byId('verify').elements.code.focus();
    }
    throw Object.assign(new Error(result.error || '请求失败。'), { status: response.status });
  }
  return result;
}

function textButton(text, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = text;
  button.addEventListener('click', action);
  return button;
}

function span(text, className) {
  const element = document.createElement('span');
  element.textContent = text;
  element.className = className;
  return element;
}

function accessLabel(access) {
  return access.status === 'inactive' && access.trialRemaining > 0 ? (access.hourPack ? '时长暂停' : '试用暂停') : accessLabels[access.status];
}

function accessTime(access) {
  return Number.isInteger(access.trialRemaining) ? globalThis.formatTrialTime(access.trialRemaining, 'zh-CN', access.hourPack) : displayTime(access.expiresAt);
}

function badge(access) {
  const state = access.status;
  const element = span(accessLabel(access), 'badge');
  element.dataset.state = state;
  return element;
}

function renderRows(name, items, cells, identify) {
  const rows = byId(name + '-rows');
  rows.replaceChildren();
  for (const item of items) {
    const row = rows.insertRow();
    if (identify) identify(row, item);
    for (const content of cells(item)) {
      const cell = row.insertCell();
      if (typeof content === 'string') cell.textContent = content;
      else cell.append(content);
    }
  }
}

function renderTable(name, items, cells, page, hasMore, load, identify) {
  renderRows(name, items, cells, identify);
  const previous = textButton('上一页', () => load(page - 1));
  const next = textButton('下一页', () => load(page + 1));
  previous.disabled = page <= 1;
  next.disabled = !hasMore;
  const pagination = byId(name + '-pages');
  pagination.replaceChildren(previous, '第 ' + page + ' 页', next);
  pagination.hidden = page === 1 && !hasMore;
}

async function loadTable(name, page, load, render) {
  const active = Symbol();
  messages.set(name, active);
  byId(name + '-rows').replaceChildren();
  byId(name + '-pages').hidden = true;
  status(name + '-status', '加载中…');
  try {
    const result = await load();
    if (messages.get(name) !== active) return;
    render(result, page);
    status(name + '-status', result.items.length ? '' : '没有符合条件的记录。');
  } catch (error) {
    if (messages.get(name) === active) status(name + '-status', error.message, true);
  }
}

function serverTime() {
  return Math.floor(Date.now() / 1000) + clockOffset;
}

function setClock(now) {
  clockOffset = now - Math.floor(Date.now() / 1000);
}

function loadUsers(page = 1) {
  const { q, status: filter } = byId('user-search').elements;
  return loadTable('users', page, () => api('users', { q: q.value, status: filter.value, page }),
    ({ items, hasMore, now }) => {
      setClock(now);
      renderTable('users', items, user => [
        textButton(user.email, () => openUser(user.id)),
        badge(user.access), accessTime(user.access), displayTime(user.lastUsedAt),
      ], page, hasMore, loadUsers, (row, user) => {
        row.dataset.userId = user.id;
        row.dataset.selected = String(user.id === selected?.id);
      });
      if (initialSelection) {
        initialSelection = false;
        if (items.length && !selected) openUser(items[0].id, false);
      }
    });
}

function searchUsers() {
  selecting++;
  selected = undefined;
  messages.delete('usage');
  messages.delete('recent');
  initialSelection = true;
  updatePanel();
  return loadUsers();
}

function displayUser(user) {
  selected = user;
  channelFlag(user);
  byId('partner-sale').hidden = user.market === 'intl';
  byId('partner-code').textContent = user.referral || '直接购买，无佣金';
  byId('partner-sale').reset();
  byId('detail-title').textContent = user.email;
  byId('detail-expiry').textContent = accessTime(user.access);
  byId('detail-status').textContent = accessLabel(user.access);
  byId('detail-status').dataset.state = user.access.status;
  byId('detail-access').textContent = '用户 ID ' + user.id + ' · 注册于 ' + displayTime(user.createdAt) + (user.market === 'intl' ? ' · 海外 USD' : ' · 国内 CNY');
  byId('usage-user').textContent = user.email;
  byId('end-access').hidden = user.access.status !== 'active';
  for (const row of byId('users-rows').rows) {
    row.dataset.selected = String(row.dataset.userId === user.id);
  }
  syncAdjustment();
}

async function openUser(id, focus = true) {
  const active = ++selecting;
  messages.delete('usage');
  messages.delete('recent');
  byId('detail').hidden = true;
  byId('usage-view').hidden = true;
  status('users-status', '正在加载用户…');
  try {
    const { user, now } = await api('user', { id });
    if (selecting !== active) return;
    setClock(now);
    adjustForm.reset();
    byId('usage-filter').reset();
    syncDates(byId('usage-filter'));
    displayUser(user);
    updatePanel();
    if (focus && panel === 'users') byId('detail-title').focus();
    status('users-status', '');
    status('adjust-status', '');
    requestRetry = undefined;
    loadUsage();
    loadRecent();
  } catch (error) {
    if (selecting === active) {
      updatePanel();
      status('users-status', error.message, true);
    }
  }
}

function syncDates(form) {
  const custom = form.elements.range.value === 'custom';
  for (const label of form.querySelectorAll('[data-custom-date]')) {
    label.hidden = !custom;
    const field = label.querySelector('input');
    field.disabled = !custom;
    field.required = custom;
  }
}

function period(form) {
  const { range, start, end } = form.elements;
  const now = serverTime();
  if (range.value !== 'custom') return { from: now - Number(range.value) * day, to: now + 2 };
  const from = Date.parse(start.value + 'T00:00:00+08:00') / 1000;
  const to = Date.parse(end.value + 'T00:00:00+08:00') / 1000 + day;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || from >= to) {
    throw new Error('请选择有效的起止日期。');
  }
  return { from, to };
}

function loadUsage(page = 1) {
  byId('usage-since').textContent = '';
  byId('usage-summary').replaceChildren();
  byId('usage-breakdown').textContent = '';
  return loadTable('usage', page, () => api('usage', { id: selected.id, page, ...period(byId('usage-filter')) }),
    ({ items, hasMore, collectedSince, summary }) => {
      const range = byId('usage-filter').elements.range.value;
      byId('usage-title').textContent = range === 'custom' ? '所选日期使用' : '近 ' + range + ' 天使用';
      byId('usage-since').textContent = '记录自 ' + time(collectedSince) + ' 开始采集。';
      const answers = summary.filter(row => row.service === 'answer').reduce((total, row) => total + row.count, 0);
      const seconds = summary.filter(row => row.service === 'voice').reduce((total, row) => total + row.seconds, 0);
      for (const [label, value] of [['AI 回答', answers + ' 次'], ['语音转写', duration(seconds)]]) {
        const metric = document.createElement('div');
        metric.className = 'metric';
        const amount = document.createElement('strong');
        amount.textContent = value;
        metric.append(span(label, ''), amount);
        byId('usage-summary').append(metric);
      }
      byId('usage-breakdown').textContent = summary.map(({ service, result, count, seconds }) =>
        serviceLabels[service] + ' ' + resultLabels[result] + ' ' + count + ' 次' +
        (service === 'voice' ? '，共 ' + seconds + ' 秒' : '')).join(' · ');
      renderTable('usage', items, item => [
        displayTime(item.startedAt), serviceLabels[item.service],
        span(resultLabels[item.result] + (item.reason ? ' · ' + item.reason : ''), 'result-' + item.result),
        item.seconds === null ? '—' : item.seconds + ' 秒',
      ], page, hasMore, loadUsage);
    });
}

function duration(seconds) {
  if (seconds < 60) return seconds + ' 秒';
  const minutes = Math.floor(seconds / 60);
  return minutes + ' 分钟' + (seconds % 60 ? ' ' + seconds % 60 + ' 秒' : '');
}

function describeChange(item) {
  if (item.action !== 'extend') return actionLabels[item.action];
  const start = Math.max(item.oldEnd || 0, item.at);
  const days = (item.newEnd - start) / day;
  if (!Number.isInteger(days) || days < 1) return actionLabels.extend;
  return (item.oldEnd > item.at ? '续期 ' : '开通 ') + days + ' 天';
}

async function loadRecent() {
  const request = Symbol();
  messages.set('recent', request);
  byId('recent-rows').replaceChildren();
  status('recent-status', '加载中…');
  try {
    const { items } = await api('audit', { target: selected.id, from: 0, to: serverTime() + 2 });
    if (messages.get('recent') !== request) return;
    renderRows('recent', items.slice(0, 4), item => [describeChange(item), displayTime(item.at)]);
    status('recent-status', items.length ? '' : '暂无期限变更。');
  } catch (error) {
    if (messages.get('recent') === request) status('recent-status', error.message, true);
  }
}

function loadAudit(page = 1) {
  const form = byId('audit-filter');
  const { actor, target } = form.elements;
  return loadTable('audit', page,
    () => api('audit', { target: target.value, actor: actor.value, page, ...period(form) }),
    ({ items, hasMore }) => renderTable('audit', items, item => [
      time(item.at), item.actor || '已删除的账号', item.target || '已删除的账号',
      actionLabels[item.action], time(item.oldEnd), time(item.newEnd), item.reason,
    ], page, hasMore, loadAudit));
}

function updatePanel(next = panel) {
  panel = next;
  const labels = { users: '用户管理', usage: '使用记录', tickets: '工单管理', audit: '操作审计', model: '模型设置', partners: '佣金结算', channels: '渠道统计' };
  byId('page-title').textContent = labels[panel];
  for (const name of Object.keys(labels)) {
    byId('show-' + name).setAttribute('aria-pressed', String(panel === name));
  }
  byId('channels').hidden = panel !== 'channels';
  byId('partners').hidden = panel !== 'partners';
  byId('audit').hidden = panel !== 'audit';
  byId('model').hidden = panel !== 'model';
  byId('tickets').hidden = panel !== 'tickets';
  byId('users').hidden = panel !== 'users' && panel !== 'usage';
  byId('detail').hidden = panel !== 'users' || !selected;
  byId('usage-view').hidden = panel !== 'usage' || !selected;
  byId('usage-user').hidden = panel !== 'usage';
  const destination = panel === 'usage' ? byId('usage-view') : byId('detail-grid');
  if (byId('usage').parentElement !== destination) destination.prepend(byId('usage'));
}

function syncAdjustment() {
  const { choice, days, expiry } = adjustForm.elements;
  const custom = choice.value === 'custom';
  const fixed = choice.value === 'set';
  byId('days-label').hidden = days.disabled = !custom;
  byId('expiry-label').hidden = expiry.disabled = !fixed;
  days.required = custom;
  expiry.required = fixed;
  updateExpiryPreview();
}

function adjustment(choice) {
  const { days, expiry } = adjustForm.elements;
  const action = ['set', 'end'].includes(choice) ? choice : 'extend';
  const value = action === 'end' ? null : action === 'set' ? Date.parse(expiry.value + '+08:00') / 1000 :
    Number(choice === 'custom' ? days.value : choice);
  const now = serverTime();
  const oldEnd = selected.access.expiresAt;
  const end = action === 'end' ? now : action === 'set' ? value : Math.max(oldEnd || 0, now) + value * day;
  const valid = Number.isSafeInteger(end) && (action !== 'extend' || (Number.isInteger(value) && value > 0)) &&
    (action === 'end' || (end > now && end <= now + 3650 * day));
  return { action, value, oldEnd, end, now, valid };
}

function updateExpiryPreview() {
  if (!selected) return;
  const { action, end, valid } = adjustment(adjustForm.elements.choice.value);
  byId('expiry-preview').textContent = valid ? (action === 'set' ? '调整后 ' : '续期后 ') + displayTime(end) : '';
}

function preview(choice) {
  if (!selected) return;
  const reason = adjustForm.elements.reason.value.trim();
  const { action, value, oldEnd, end, now, valid } = adjustment(choice);
  if (!reason || !valid) {
    status('adjust-status', '请填写原因，并选择未来十年内的有效到期时间。', true);
    return;
  }
  const data = { id: selected.id, revision: selected.revision, action, value, reason };
  const signature = JSON.stringify(data);
  if (requestRetry?.signature !== signature) requestRetry = { signature, id: crypto.randomUUID() };
  pending = { ...data, requestId: requestRetry.id };
  byId('confirmation-target').textContent = selected.email;
  byId('confirmation-before').textContent = time(oldEnd);
  byId('confirmation-after').textContent = action === 'end' ? '提交后立即到期' :
    time(end) + (action === 'extend' && (!oldEnd || oldEnd <= now) ? '（以提交时间为准）' : '');
  byId('confirmation-reason').textContent = '操作原因：' + data.reason;
  confirmDialog.showModal();
}

async function saveAdjustment() {
  if (!pending) return;
  const data = pending;
  pending = undefined;
  confirmDialog.close();
  const submit = adjustForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  status('adjust-status', '正在提交…');
  try {
    const { user } = await api('access', null, data);
    if (selected?.id === user.id) {
      displayUser(user);
      status('adjust-status', '期限已更新。');
      loadRecent();
    }
    requestRetry = undefined;
    loadUsers();
  } catch (error) {
    if (selected?.id === data.id) {
      if (error.status === 409) {
        try {
          const { user, now } = await api('user', { id: data.id });
          if (selected?.id === data.id) {
            setClock(now);
            displayUser(user);
          }
        } catch { /* Keep the original conflict visible. */ }
      }
      status('adjust-status', error.message, true);
    }
  } finally {
    submit.disabled = false;
  }
}

function openWorkspace() {
  byId('verify').hidden = true;
  byId('workspace').hidden = false;
  byId('admin-nav').hidden = false;
  status('session-status', '');
  updatePanel();
  if (panel === 'channels') return loadChannels();
  if (panel === 'partners') return loadPartners();
  if (panel === 'tickets') return loadTickets();
  refreshTicketCount();
  if (panel === 'model') return modelSettings();
  return panel === 'audit' ? loadAudit() : loadUsers();
}

const verifyForm = byId('verify');
verifyForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = verifyForm.querySelector('button');
  submit.disabled = true;
  try {
    await api('session', null, { code: verifyForm.elements.code.value });
    openWorkspace();
  } catch (error) {
    status('session-status', error.message, true);
  } finally {
    verifyForm.reset();
    submit.disabled = false;
    if (!verifyForm.hidden) verifyForm.elements.code.focus();
  }
});

for (const [id, load] of [['user-search', searchUsers], ['usage-filter', loadUsage], ['audit-filter', loadAudit]]) {
  const form = byId(id);
  form.addEventListener('submit', event => { event.preventDefault(); load(); });
  form.elements.range?.addEventListener('change', () => syncDates(form));
}
adjustForm.addEventListener('change', event => {
  if (event.target.name === 'choice') syncAdjustment();
});
for (const field of [adjustForm.elements.days, adjustForm.elements.expiry]) {
  field.addEventListener('input', updateExpiryPreview);
}
adjustForm.addEventListener('submit', event => {
  event.preventDefault();
  preview(adjustForm.elements.choice.value);
});
byId('end-access').addEventListener('click', () => {
  if (adjustForm.elements.reason.reportValidity()) preview('end');
});
byId('cancel-adjust').addEventListener('click', () => confirmDialog.close());
byId('save-adjust').addEventListener('click', saveAdjustment);
byId('show-users').addEventListener('click', () => { updatePanel('users'); loadUsers(); });
byId('show-usage').addEventListener('click', () => {
  updatePanel('usage');
  if (selected) loadUsage();
  else byId('user-search').elements.q.focus();
});
byId('show-audit').addEventListener('click', () => { updatePanel('audit'); loadAudit(); });
let modelBusy = false;
async function modelSettings(save = false) {
  if (modelBusy) return;
  modelBusy = true;
  const choice = byId('model-choice');
  choice.disabled = byId('save-model').disabled = true;
  status('model-status', save ? '正在验证所选模型…' : '正在读取当前模型…');
  if (!save) byId('model-current').textContent = '';
  try {
    const { model } = await api('model', null, save ? { model: choice.value } : undefined);
    byId('model-current').textContent = '当前生效模型：' + model;
    choice.value = model;
    if (choice.selectedIndex < 0) choice.value = '';
    status('model-status', save ? '已保存，新请求将使用此模型。' : '');
    choice.disabled = false;
  } catch (error) {
    status('model-status', error.message, true);
    choice.disabled = !save;
  } finally {
    modelBusy = false;
    byId('save-model').disabled = choice.disabled || !choice.value;
  }
}
byId('show-model').addEventListener('click', () => { updatePanel('model'); modelSettings(); });
byId('model-choice').addEventListener('change', event => { byId('save-model').disabled = !event.target.value; });
byId('model-form').addEventListener('submit', event => { event.preventDefault(); modelSettings(true); });
byId('user-audit').addEventListener('click', () => {
  byId('audit-filter').elements.target.value = selected.id;
  updatePanel('audit');
  loadAudit();
});

api('session').then(({ verified }) => {
  if (verified) return openWorkspace();
  status('session-status', '');
  verifyForm.hidden = false;
  verifyForm.elements.code.focus();
}).catch(error => status('session-status', error.message, true));

const ticketLabels = { '': '全部', open: '待处理', in_progress: '处理中', resolved: '已解决' };
const ticketDrafts = new Map();
let ticketPage = 1;
let ticketFilter = '';
let ticketQuery = '';
let activeTicket;
let inboxVersion = 0;
let savingTicket = false;

async function refreshTicketCount() {
  try {
    const { counts } = await api('tickets', { summary: 1 });
    const badge = byId('ticket-count');
    badge.textContent = counts.open;
    badge.hidden = !counts.open;
    badge.title = counts.open + ' 条待处理工单';
  } catch {
    byId('ticket-count').hidden = true;
  }
}

function ticketTime(value) {
  return value ? displayTime(value) : '时间未知';
}

function renderTicket(ticket) {
  activeTicket = ticket;
  byId('thread-empty').hidden = true;
  byId('thread').hidden = false;
  byId('ticket-title').textContent = ticket.message.slice(0, 80);
  byId('ticket-meta').textContent = '#' + ticket.id + ' · ' + ticket.email;
  byId('ticket-state').value = ticket.status;
  byId('ticket-user').disabled = !ticket.account;
  const history = byId('ticket-history');
  history.replaceChildren();
  for (const event of [ticket, ...ticket.events]) {
    const staff = event.actor === 'support';
    const row = document.createElement('div');
    row.className = staff ? 'staff' : 'customer';
    row.append(span((staff ? '管理员' : '用户') + ' · ' + ticketTime(event.created), 'author'),
      span(event.message || '状态更新为「' + ticketLabels[event.status] + '」', 'bubble'));
    history.append(row);
  }
  history.scrollTop = history.scrollHeight;
  byId('ticket-message').value = ticketDrafts.get(ticket.id)?.text || '';
  byId('ticket-resolve').checked = ticket.status === 'resolved';
  for (const item of byId('ticket-list').children) {
    item.setAttribute('aria-pressed', String(item.dataset.key === ticket.id));
  }
}

async function selectTicket(id, version = ++inboxVersion) {
  byId('thread').hidden = true;
  byId('thread-empty').hidden = false;
  status('ticket-feedback', '正在读取对话…');
  try {
    const ticket = await api('ticket', { id });
    if (version !== inboxVersion) return;
    renderTicket(ticket);
    status('ticket-feedback', '');
  } catch (error) {
    if (version === inboxVersion) status('ticket-feedback', error.message, true);
  }
}

async function loadTickets(page = ticketPage, preferred = activeTicket?.id) {
  const version = ++inboxVersion;
  status('ticket-feedback', '正在加载工单…');
  byId('thread').hidden = true;
  byId('thread-empty').hidden = false;
  byId('ticket-list').replaceChildren();
  refreshTicketCount();
  try {
    const data = await api('tickets', { q: ticketQuery, status: ticketFilter, page });
    if (version !== inboxVersion) return;
    const counts = data.counts;
    counts[''] = Object.values(counts).reduce((n, value) => n + value, 0);
    const pages = Math.max(1, Math.ceil(counts[ticketFilter] / data.pageSize));
    if (page > pages) return loadTickets(pages, preferred);
    ticketPage = page;
    byId('ticket-tabs').replaceChildren(...Object.entries(ticketLabels).map(([key, label]) => {
      const tab = textButton(label + ' ' + counts[key], () => {
        ticketFilter = key;
        loadTickets(1);
      });
      tab.setAttribute('aria-pressed', String(ticketFilter === key));
      return tab;
    }));
    for (const item of data.items) {
      const button = textButton('', () => selectTicket(item.id));
      button.dataset.key = item.id;
      button.append(span(item.subject, 'subject'), span(ticketLabels[item.status], 'state ' + item.status),
        span(item.email, 'email'), span(ticketTime(item.updated), 'updated'));
      byId('ticket-list').append(button);
    }
    const prev = textButton('上一页', () => loadTickets(page - 1));
    const next = textButton('下一页', () => loadTickets(page + 1));
    prev.disabled = page === 1;
    next.disabled = page === pages;
    byId('ticket-pages').replaceChildren(prev, page + ' / ' + pages, next);
    if (!data.items.length) {
      activeTicket = null;
      status('ticket-feedback', '暂无符合条件的工单。');
      return;
    }
    const selected = data.items.find(item => item.id === preferred) || data.items[0];
    await selectTicket(selected.id, version);
  } catch (error) {
    if (version === inboxVersion) status('ticket-feedback', error.message, true);
  }
}

async function saveTicket(reply) {
  if (!activeTicket || savingTicket) return;
  const { id, revision } = activeTicket;
  const text = byId('ticket-message').value;
  const message = reply ? text.trim() : '';
  if (reply && !message) return status('ticket-feedback', '请填写回复内容。', true);
  const state = reply ? (byId('ticket-resolve').checked ? 'resolved' : 'in_progress') : byId('ticket-state').value;
  const draft = ticketDrafts.get(id);
  const requestId = reply && draft?.state === state ? draft.requestId : crypto.randomUUID();
  if (reply) ticketDrafts.set(id, { text, requestId, state });
  savingTicket = true;
  byId('tickets').inert = true;
  status('ticket-feedback', '正在提交…');
  try {
    await api('ticket', null, { id, revision, message, status: state, requestId });
    if (reply) ticketDrafts.delete(id);
    await loadTickets(ticketPage, id);
    if (!byId('ticket-feedback').classList.contains('error')) {
      status('ticket-feedback', reply ? '回复已发送。' : '状态已更新。');
    }
  } catch (error) {
    byId('ticket-state').value = activeTicket.status;
    status('ticket-feedback', error.message, true);
  } finally {
    savingTicket = false;
    byId('tickets').inert = false;
  }
}

byId('show-tickets').addEventListener('click', () => { updatePanel('tickets'); loadTickets(); });
byId('ticket-refresh').addEventListener('click', () => loadTickets());
byId('ticket-search').addEventListener('submit', event => {
  event.preventDefault();
  ticketQuery = byId('ticket-query').value.trim();
  loadTickets(1);
});
byId('ticket-user').addEventListener('click', () => {
  updatePanel('users');
  openUser(activeTicket.account);
});
byId('ticket-message').addEventListener('input', event => ticketDrafts.set(activeTicket.id, { text: event.target.value }));
byId('ticket-state').addEventListener('change', () => saveTicket(false));
byId('ticket-compose').addEventListener('submit', event => { event.preventDefault(); saveTicket(true); });

const saleForm = byId('partner-sale');
const yuan = cents => '¥' + (cents / 100).toFixed(2);
saleForm.addEventListener('change', event => {
  if (event.target.name === 'hours') saleForm.elements.amount.value = {1:28,5:98,10:168}[event.target.value];
});
saleForm.addEventListener('submit', async event => {
  event.preventDefault();
  const {payment, hours, amount} = saleForm.elements;
  const data = {action:'sale', id:selected.id, revision:selected.revision, payment:payment.value.trim(),
    hours:Number(hours.value), cents:Math.round(Number(amount.value)*100)};
  if (!confirm('已核实 ' + selected.email + ' 实付 ' + yuan(data.cents) + '？将开通 ' + data.hours +
      ' 小时，佣金 ' + yuan(selected.referral ? Math.round(data.cents*0.3) : 0))) return;
  event.submitter.disabled = true;
  try {
    await api('partners', null, data);
    if (selected?.id === data.id) {
      await openUser(data.id, false);
      status('adjust-status', '已开通并记入推广账本。');
    }
  } catch (error) { status('adjust-status', error.message, true); }
  finally { event.submitter.disabled = false; }
});

function partnerTable(title, headings, items, cells) {
  const box = document.createElement('div');
  box.className = 'partner-scroll';
  const table = document.createElement('table');
  const header = table.insertRow();
  for (const label of headings) {
    const th = document.createElement('th');
    th.textContent = label;
    header.append(th);
  }
  for (const item of items) {
    const row = table.insertRow();
    for (const value of cells(item)) row.insertCell().append(value ?? '—');
  }
  box.append(table);
  const h = document.createElement('h3');
  h.textContent = title + ' · ' + items.length;
  byId('partner-book').append(h,box);
}
const ledgerCurrency = byId('ledger-currency');
const ledgerAmount = (currency,cents) => (currency === 'USD' ? '$' : '¥') + (cents/100).toFixed(2);
ledgerCurrency.addEventListener('change',loadPartners);
async function partnerAction(data) {
  try {
    await api('partners', null, {...data,currency:ledgerCurrency.value});
    await loadPartners();
  } catch (error) { status('partner-status', error.message, true); }
}
const receiptNumber = byId('receipt-number');
const receiptSave = byId('receipt-save');
const receiptCancel = byId('receipt-cancel');
function openReceipt(payout) {
  receiptDialog.dataset.payout = payout.id;
  receiptDialog.dataset.currency = payout.currency;
  byId('receipt-target').textContent = payout.method + ' · ' + payout.contact + ' · ' + ledgerAmount(payout.currency,payout.cents);
  receiptNumber.value = '';
  status('receipt-status', '');
  receiptDialog.showModal();
}
receiptCancel.addEventListener('click', () => receiptDialog.close());
receiptDialog.addEventListener('cancel', event => {
  if (receiptSave.disabled) event.preventDefault();
});
receiptDialog.addEventListener('close', () => {
  delete receiptDialog.dataset.payout;
  receiptNumber.value = '';
  byId('receipt-target').textContent = '';
});
byId('receipt-form').addEventListener('submit', async event => {
  event.preventDefault();
  const id = receiptDialog.dataset.payout;
  if (!id || receiptSave.disabled || !receiptDialog.open) return;
  const receipt = receiptNumber.value.trim();
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(receipt)) {
    status('receipt-status', '请输入 6–64 位字母、数字、下划线或短横线。', true);
    receiptNumber.focus();
    return;
  }
  receiptSave.disabled = receiptCancel.disabled = receiptNumber.readOnly = true;
  status('receipt-status', '正在登记…');
  try {
    await api('partners', null, {action:'paid', id, receipt, currency:receiptDialog.dataset.currency});
    receiptDialog.close();
    await loadPartners();
  } catch (error) {
    if (receiptDialog.open) {
      status('receipt-status', error.status ? error.message : '未能确认结果，请取消并刷新账本核对，切勿重复转账。', true);
    }
  } finally {
    receiptSave.disabled = receiptCancel.disabled = receiptNumber.readOnly = false;
  }
});

function payoutActions(p) {
  const box = document.createElement('div');
  if (p.state === 'pending') box.append(textButton('审核通过',()=>{
    if (confirm('已核对伙伴 ' + p.partner + ' 的订单、退款和提现金额 ' +
        ledgerAmount(p.currency,p.cents) + '？通过后由你线下转账并登记回执，系统不会自动转账。')) {
      partnerAction({id:p.id,action:'claim'});
    }
  }));
  if (p.state === 'processing' && p.mine) box.append(textButton('登记已转账',()=>openReceipt(p)));
  if (p.state === 'pending' || (p.state === 'processing' && p.mine)) box.append(textButton('驳回',()=>{
    const reason = prompt('仅在确认尚未转账后驳回。请输入对方可见的原因');
    if (reason) partnerAction({id:p.id,action:'rejected',reason});
  }));
  return box;
}
function refundAction(o) {
  if (o.refunded === o.cents) return '已全退';
  return textButton('登记退款',()=>{
    const amount = prompt('本次实际退款金额（元），只调整佣金，会员期限请单独核对');
    if (!amount || !/^\d+(\.\d{1,2})?$/.test(amount)) return;
    const receipt = prompt('请填写本次退款流水号');
    if (receipt) partnerAction({action:'refund', payment:o.payment, receipt:receipt.trim(), cents:Math.round(Number(amount)*100)});
  });
}
async function loadPartners() {
  byId('partner-book').replaceChildren();
  status('partner-status', '读取中…');
  try {
    const currency = ledgerCurrency.value;
    const r = await api('partners',{currency});
    if (currency !== ledgerCurrency.value) return;
    if (r.currency !== currency) throw Error('服务端账本版本或币种不匹配，请更新服务后重试。');
    const formatAmount = cents => ledgerAmount(currency,cents);
    byId('partner-book').replaceChildren();
    status('partner-status','累计佣金 ' + formatAmount(r.total) + '　冻结 ' + formatAmount(r.frozen) + '　申请中 ' + formatAmount(r.reserved) + '　已付 ' + formatAmount(r.paid));
    const states = {pending:'待审核', processing:'打款中', paid:'已打款', rejected:'已驳回'};
    partnerTable('提现申请',['时间','伙伴 ID','金额','状态','渠道','收款账号','回执 / 原因','操作'], r.payouts,
      p=>[displayTime(p.created),p.partner,formatAmount(p.cents),states[p.state],p.method,p.contact,p.receipt || p.reason,payoutActions(p)]);
    partnerTable('核款订单',['时间','流水','购买者 ID','伙伴 ID','套餐','实收','已退','佣金','解冻时间','操作'],r.orders,
      o=>[displayTime(o.created),o.payment,o.buyer,o.partner || '直接购买',o.hours ? o.hours+' 小时' : o.days+' 天',formatAmount(o.cents),formatAmount(o.refunded),formatAmount(o.commission),o.blocked?'暂停结算':displayTime(o.unlock),
        currency==='USD'?'Paddle 自动核对':refundAction(o)]);
    const percent=(n,d)=>d?(100*n/d).toFixed(1)+'%':'—';
    partnerTable('渠道转化',['来源','目标地区','访客','注册','付费人数','访客注册率','注册付费率'],r.channels,
      c=>[c.source,c.country,c.visits,c.signups,c.buyers,percent(c.signups,c.visits),percent(c.buyers,c.signups)]);
    partnerTable('退款记录',['时间','原流水','退款流水','金额','经办人'],r.refunds,
      f=>[displayTime(f.created),f.payment,f.receipt,formatAmount(f.cents),f.actor]);
  } catch (error) { status('partner-status',error.message,true); }
}
byId('show-partners').addEventListener('click',()=>{ updatePanel('partners'); loadPartners(); });
byId('refresh-partners').addEventListener('click',loadPartners);

// Read-only reporting and tagged public links. Affiliate commission rules are independent.
const platformNames = {
  linkedin:'LinkedIn',youtube:'YouTube',tiktok:'TikTok',producthunt:'Product Hunt',google:'Google',
  bing:'Bing',reddit:'Reddit',x:'X / Twitter',facebook:'Facebook',instagram:'Instagram',
  alternativeto:'AlternativeTo',github:'GitHub',douyin:'抖音',xiaohongshu:'小红书',bilibili:'B 站',
  zhihu:'知乎',juejin:'掘金',toutiao:'今日头条',wechat:'微信',baidu:'百度',v2ex:'V2EX',jike:'即刻',
  chatgpt:'ChatGPT',discord:'Discord',email:'邮件',
};
const channelNames = {...platformNames,robot:'自动工具',referral:'邀请链接',other:'其他来源',direct:'直接访问',unknown:'未归因'};
const trafficLabels = {
  visits:'访问次数',views:'浏览量',uv:'独立访客 UV',downloads:'下载次数',
  signups:'注册人数',partners:'参与推广人数',buyers:'付费人数',USD:'收入 USD',CNY:'收入 CNY',
};
const botNames = {Baiduspider:'百度 Baiduspider',Bytespider:'头条搜索 Bytespider',Sogou:'搜狗','360Spider':'360 搜索',Shenma:'神马',
  PetalBot:'华为 PetalBot',Googlebot:'Googlebot',Bingbot:'Bingbot',AI:'AI 抓取工具',Preview:'链接预览',
  Crawler:'其他爬虫',Script:'脚本工具',Burst:'高频浏览'};
const groupNames = {human:'疑似真人', bot:'疑似爬虫', all:'全部流量'};
let dailyTraffic = [];
const fmt = n => n.toLocaleString('zh-CN');
const dateLabel = d => new Date((d.day+28800)*1000).toISOString().slice(0,10);

function analyticsTable(id,headers,items) {
  const box=byId(id);
  box.replaceChildren();
  if(!items.length) {
    box.textContent='该时段暂无记录';
    return;
  }
  const table=document.createElement('table');
  const header=table.createTHead().insertRow();
  const body=table.createTBody();
  for(const title of headers) {
    const th=document.createElement('th');
    th.textContent=title;
    header.append(th);
  }
  for(const item of items) {
    const row=body.insertRow();
    for(const cell of item) row.insertCell().append(typeof cell==='number'?fmt(cell):cell);
  }
  box.append(table);
}

function drawTraffic() {
  const key=byId('traffic-metric').value;
  const container=byId('traffic-chart');
  container.replaceChildren();
  if(!dailyTraffic.length)return;
  const peak=Math.max(1,...dailyTraffic.map(d=>d[key]));
  const max=peak<=5?peak:Math.ceil(peak/5)*5;
  const width=Math.max(275,container.clientWidth||720);
  const start=48, span=width-start-10, gap=span/dailyTraffic.length;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 '+width+' 175');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label','每日'+trafficLabels[key]+'，精确数据见每日明细');
  function append(tag,attrs,txt,parent=svg) {
    const e=document.createElementNS(svg.namespaceURI,tag);
    for(const [k,v] of Object.entries(attrs)) e.setAttribute(k,v);
    if(txt!=null)e.textContent=txt;
    parent.append(e);
    return e;
  }
  for(let n=0;n<=Math.min(max,4);n++){
    const v=Math.round(max*n/Math.min(max,4)),y=141-116*v/max;
    append('line',{x1:start,x2:start+span,y1:y,y2:y,stroke:'#dde6f1'});
    append('text',{x:start-6,y:y+4,'text-anchor':'end'},fmt(v));
  }
  const step=Math.max(1, Math.ceil(54/gap));
  dailyTraffic.forEach((d,i)=>{
    const x=start+(i+.5)*gap,h=116*d[key]/max;
    const color=byId('traffic-mode').value==='bot'?'#bd570b':'#275fd4';
    const w=Math.min(64,gap*.72);
    const bar=append('rect',{x:x-w/2,y:141-h,width:w,height:Math.max(1,h),rx:Math.min(4,w*.25),fill:color});
    append('title',{},dateLabel(d)+' · '+trafficLabels[key]+' '+fmt(d[key]),bar);
    if(step===1)append('text',{x,y:133-h,'text-anchor':'middle'},fmt(d[key]));
    if(i%step===0)append('text',{x:Math.min(width-24,x),y:165,'text-anchor':'middle'},dateLabel(d).slice(5));
  });
  container.append(svg);
}
byId('traffic-metric').onchange=drawTraffic;
window.addEventListener('resize',()=>{if(panel==='channels')drawTraffic();});

function renderCrawls(data) {
  if(!data) return;
  const stamp=at=>at?new Date((at+28800)*1000).toISOString().slice(0,19).replace('T',' '):'—';
  const verified=(engine,item)=>['Baiduspider','Bytespider'].includes(engine)?item.confirmed:'—';
  byId('crawl-note').textContent='自 '+stamp(data.since)+' 起监控（北京时间）。按所选日期统计到达应用的站点地图页面、首页、robots.txt 和 sitemap.xml 的 GET 请求，含重试，不受流量分类筛选影响。';
  const keys=Object.keys(data.engines);
  analyticsTable('crawl-summary',['搜索引擎','请求','2xx / 304','DNS 核验通过','robots.txt','sitemap.xml','首次抓取','最近抓取'],
    keys.map(k=>{
      const item=data.engines[k];
      return [botNames[k]||k,item.hits,item.ok,verified(k,item),item.robots,item.sitemap,stamp(item.first),stamp(item.last)];
    }));
  const select=byId('crawl-engine');
  const previous=select.value;
  select.replaceChildren(...keys.map(k=>new Option(botNames[k]||k,k)));
  select.value=keys.includes(previous)?previous:'Baiduspider';
  select.onchange=()=>analyticsTable('crawl-details',['路径','HTTP','请求','DNS 核验通过','当天首次','当天最近'],
    data.rows.filter(r=>r.engine===select.value).map(r=>[
      r.path,String(r.status),r.hits,verified(r.engine,r),stamp(r.first),stamp(r.last)]));
  select.onchange();
}

function renderTraffic(t) {
  renderCrawls(t.crawls);
  const nav=byId('traffic-split');
  nav.replaceChildren();
  const human=t.groups.human||{visits:0,views:0};
  for(const [mode,title] of Object.entries(groupNames)){
    const combined=Object.entries(t.groups).filter(([k])=>mode==='all'||(mode==='bot' && k!=='human'));
    const data=mode==='human'?human:combined.reduce((a,[,v])=>({visits:a.visits+v.visits,views:a.views+v.views}),{visits:0,views:0});
    const card=document.createElement('button');
    card.type='button';
    card.dataset.mode=mode;
    card.setAttribute('aria-pressed',String(t.mode===mode));
    const name=document.createElement('strong');
    name.textContent=title;
    card.append(name,fmt(data.visits)+' 次访问 · '+fmt(data.views)+' 次浏览');
    card.onclick=()=>{byId('traffic-mode').value=mode;loadChannels();};
    nav.append(card);
  }
  const bot=t.mode==='bot';
  byId('traffic-note').textContent='当前显示'+groupNames[t.mode]+'。'+
    (bot?'自动流量不分配账号转化或收入。':'注册、推广、付费和收入按实际账号事件统计，不随访问分类调整。');
  dailyTraffic=t.daily;
  drawTraffic();
  analyticsTable('traffic-days',['日期','访问次数','浏览量','独立访客','下载次数'],
    [...t.daily].reverse().map(d=>[dateLabel(d),d.visits,d.views,d.uv,d.downloads]));
  const regionNames=new Intl.DisplayNames(['zh-CN'],{type:'region'});
  analyticsTable('traffic-regions',['国家 / 地区','访问','浏览','UV','下载'],t.regions.map(r=>[
    r.code==='ZZ'?'未知地区':regionNames.of(r.code)+' · '+r.code,r.visits,r.views,r.uv,r.downloads]));
  analyticsTable('traffic-bots',['类型','访问','浏览'],Object.entries(t.groups)
    .filter(([k])=>k!=='human').sort((a,b)=>b[1].views-a[1].views).map(([k,v])=>[botNames[k]||k,v.visits,v.views]));
  function link(r){
    const a=document.createElement('a');
    a.href=r.path;
    a.target='_blank';
    a.rel='noopener noreferrer';
    const small=document.createElement('small');
    small.textContent=r.path;
    a.append(r.title,small);
    return a;
  }
  analyticsTable('traffic-pages',['页面及路径','浏览量','UV'],t.pages.map(r=>[link(r),r.views,r.uv]));
  analyticsTable('traffic-questions',['题目及路径','展开次数','UV'],t.questions.map(r=>[link(r),r.opens,r.uv]));
  byId('traffic-since').textContent='地区、页面、题目及下载自 '+displayTime(t.since)+' 起记录。下载含普通下载 '+fmt(t.totals.standard)+
    ' 次和加速下载 '+fmt(t.totals.fast)+' 次，其中加速下载已校验 '+fmt(t.totals.verified)+' 次。';
}

const amount = (key,n) => key==='USD' || key==='CNY' ? ledgerAmount(key,n) : n.toLocaleString('zh-CN');
let reportRequest = 0;
async function loadChannels() {
  const request = ++reportRequest;
  const body = byId('channel-rows'), totals = byId('channel-totals');
  body.replaceChildren();
  totals.replaceChildren();
  status('channel-state','正在统计…');
  const by = byId('channel-group').value;
  const mode = byId('traffic-mode').value;
  dailyTraffic=[];
  byId('crawl-engine').onchange=null;
  for(const id of ['crawl-note','crawl-summary','crawl-details'])byId(id).replaceChildren();
  for(const id of ['traffic-split','traffic-note','traffic-chart','traffic-days','traffic-regions',
      'traffic-bots','traffic-pages','traffic-questions','traffic-since'])byId(id).replaceChildren();
  try {
    const report = await api('channels',{days:byId('channel-days').value,by,mode});
    if(request!==reportRequest) return;
    const rows = report.rows.slice();
    renderTraffic(report.traffic);
    const measures=Object.keys(trafficLabels).slice(0,mode==='bot'?4:9);
    [...byId('channel-table').querySelectorAll('thead th')].forEach((th,i)=>{th.hidden=i>measures.length;});
    const labels=measures.map(key=>trafficLabels[key]);
    const sums=measures.map(key=>report.traffic.totals[key] ?? rows.reduce((n,row)=>n+row[key],0));
    sums.forEach((value,i)=>{
      const box=document.createElement('div'), label=document.createElement('span'), number=document.createElement('strong');
      label.textContent=labels[i];
      number.textContent=amount(measures[i],value);
      box.append(label,number);
      totals.append(box);
    });
    if(by==='source' && mode!=='bot') {
      for(const key of Object.keys(platformNames)) {
        if(!rows.some(r=>r.source===key)) rows.push({source:key});
      }
    }
    for(const entry of rows){
      const row=body.insertRow();
      const title=row.insertCell();
      title.textContent=channelNames[entry.source] || '其他来源';
      if(by==='campaign'){
        const code=document.createElement('small');
        code.textContent=entry.campaign || '无活动代号';
        title.append(code);
      }
      for(const key of measures)row.insertCell().textContent=amount(key,entry[key]||0);
    }
    status('channel-state',(report.rows.length?'':'暂无有效事件。')+'统计起点 '+displayTime(report.start)+' · 更新于 '+displayTime(report.now)+'（北京时间） · 已排除内部测试');
  }catch(error){
    if(request===reportRequest) status('channel-state',error.message,true);
  }
}
byId('show-channels').onclick=()=>{updatePanel('channels');loadChannels();};
byId('channel-refresh').onclick=loadChannels;
byId('channel-days').onchange=byId('channel-group').onchange=loadChannels;
for(const [key,name] of Object.entries(platformNames))byId('channel-platform').add(new Option(name,key));
function buildChannelLink(){
  const code=byId('channel-campaign').value.trim().toLowerCase();
  if(code && !/^[a-z][a-z0-9_-]{0,47}$/.test(code)){
    byId('channel-url').value='';
    status('channel-feedback','以字母开头，仅限英文字母、数字、下划线和连字符。',true);
    return;
  }
  const url=new URL(byId('channel-page').value,location.origin);
  url.searchParams.set('utm_source',byId('channel-platform').value);
  if(code)url.searchParams.set('utm_campaign',code);
  byId('channel-url').value=url.href;
  status('channel-feedback','');
}
for(const id of ['channel-page','channel-platform','channel-campaign'])byId(id).oninput=buildChannelLink;
buildChannelLink();
for(const id of ['copy-channel','copy-internal'])byId(id).onclick=async()=>{
  buildChannelLink();
  if(!byId('channel-url').value)return;
  const url=new URL(byId('channel-url').value);
  const test=id==='copy-internal';
  if(test)url.searchParams.set('ow_test','1');
  try{
    await navigator.clipboard.writeText(url.href);
    status('channel-feedback',test?'测试链接已复制，仅供内部使用。':'推广链接已复制。');
  } catch {
    status('channel-feedback','请手动复制 '+url.href);
  }
};
function channelFlag(user) {
  const toggle=byId('channel-exclude');
  toggle.checked=Boolean(user.excludedFromChannels);
  toggle.disabled=false;
  status('channel-user-status','');
  toggle.onchange=async()=>{
    const excluded=toggle.checked;
    toggle.disabled=true;
    try{
      const result=await api('channels',null,{id:user.id,excluded});
      if(selected?.id!==user.id)return;
      user.excludedFromChannels=result.excluded;
      toggle.checked=result.excluded;
      status('channel-user-status',result.excluded?'此账号不纳入渠道统计。':'已恢复统计。');
    }catch(error){
      if(selected?.id===user.id){
        toggle.checked=!excluded;
        status('channel-user-status',error.message,true);
      }
    }finally{if(selected?.id===user.id)toggle.disabled=false;}
  };
}
