'use strict';

const english = location.pathname === '/en/my-account';
const locale = english ? 'en' : 'zh-CN';
const accountPath = english ? '/en/my-account' : '/my-account';
const loginPath = '/login?next=' + accountPath;
const byId = id => document.getElementById(id);
const form = byId('account-password');
const submit = form.querySelector('button');
const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
const plans = english
  ? { free: 'Free', pass2h: 'Interview Pass', starter5h: 'Starter', hours: 'Prepaid hours', monthly: 'Monthly Pro', quarterly: 'Quarterly Pro', lifetime: 'Lifetime Pro' }
  : { free: '免费版', pass2h: '2 小时包', starter5h: '5 小时包', hours: '累计小时包', monthly: '月度 Pro', quarterly: '季度 Pro', lifetime: '终身 Pro' };

try {
  localStorage.setItem('site-language', english ? 'en' : 'zh');
} catch { /* Account links still work without browser storage. */ }

if (english) {
  document.documentElement.lang = locale;
  document.title = 'My account · OfferWinner';
  for (const element of document.querySelectorAll('[data-label]')) {
    element.textContent = element.dataset.label;
  }
  for (const link of document.querySelectorAll('[data-english-href]')) {
    link.href = link.dataset.englishHref;
  }
  byId('account-home').setAttribute('aria-label', 'OfferWinner home');
  byId('account-nav').setAttribute('aria-label', 'Main navigation');
  Object.assign(byId('account-language'), {
    href: '/my-account', lang: 'zh-CN', hreflang: 'zh-CN', textContent: '中文',
  });
}
byId('account-reset').href = loginPath + '#request-reset';

async function accountGet(resource) {
  const response = await fetch('/web-api/' + resource);
  if (response.status === 401) location.replace(loginPath);
  if (!response.ok) throw Error();
  return response.json();
}

async function loadAccount() {
  const status = byId('account-status');
  try {
    const { email, access, admin, market } = await accountGet('account');
    byId('account-name').textContent = email.split('@')[0];
    byId('account-email').textContent = email;
    if (market) {
      const link = byId('market-pricing');
      link.href = market === 'cn' ? '/pricing?lang=zh' : '/en/pricing';
      link.textContent = market === 'cn' ? '中国大陆 · CNY ↗' : 'International · USD ↗';
    }
    if (access) {
      const labels = english
        ? { inactive: 'Inactive', active: 'Active', expired: 'Expired' }
        : { inactive: '未开通', active: '有效', expired: '已到期' };
      byId('account-access').textContent = Number.isInteger(access.trialRemaining)
        ? globalThis.formatTrialTime(access.trialRemaining, locale, access.hourPack)
        : labels[access.status] + (access.expiresAt ? ' · ' + globalThis.formatAccessTime(access.expiresAt, locale) : '');
      byId('account-access-row').hidden = false;
    }
    byId('admin-link').hidden = !admin;
    byId('account-details').hidden = false;
    status.hidden = true;
    submit.disabled = false;
  } catch {
    status.textContent = english ? 'Could not load account details. Refresh to retry.' : '账号信息加载失败，请刷新重试。';
  }
}

async function loadBilling() {
  const status = byId('billing-status');
  try {
    const billing = await accountGet('billing');
    if (!english && billing.hourOrders?.length) {
      billing.mode = 'hours';
      billing.plan = '累计小时包';
      billing.expires = null;
      billing.history = billing.hourOrders;
      byId('billing-note').textContent = '微信核款记录 · 剩余时长请查看账号信息。';
    }
    if (billing.mode === 'sandbox') {
      byId('billing-note').textContent = english ? 'Paddle sandbox · Test amounts only. No real charge.' : 'Paddle 沙盒 · 仅模拟金额，未实际扣款。';
    }
    if (billing.mode === 'live') {
      document.querySelector('.account-billing .account-note').textContent = english
        ? 'Paddle orders · Prices before tax. See your receipt for the total.'
        : 'Paddle 订单 · 以下为税前金额，实付金额请查看收据。';
    }
    const plan = code => Object.hasOwn(plans, code) ? plans[code] : code;
    byId('billing-plan').textContent = plan(billing.plan);
    if (billing.expires) {
      byId('billing-expiry').textContent = dateFormat.format(billing.expires * 1000);
      byId('billing-expiry-row').hidden = false;
    }
    if (billing.history.length) {
      const history = byId('billing-history');
      for (const order of billing.history) {
        const row = history.insertRow();
        row.insertCell().textContent = order.hours ? order.hours + ' 小时包' : plan(order.plan);
        row.insertCell().textContent = dateFormat.format(order.confirmedAt * 1000);
        row.insertCell().textContent = order.hours
          ? '¥' + (order.cents/100).toFixed(2) + (order.refunded ? '（已退 ¥' + (order.refunded/100).toFixed(2) + '）' : '')
          : ['live','sandbox'].includes(billing.mode)
          ? 'USD ' + (order.subtotal / 100).toFixed(2) : english ? 'No charge' : '未扣款';
      }
      byId('billing-table').hidden = false;
      byId('billing-empty').hidden = true;
    }
    byId('account-billing').hidden = false;
    status.hidden = true;
  } catch {
    status.textContent = english ? 'Could not load billing. Refresh to retry.' : '账单加载失败，请刷新重试。';
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  const status = byId('account-password-status');
  submit.disabled = true;
  status.textContent = '';
  try {
    const { password, newPassword } = form.elements;
    const response = await fetch('/web-api/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: password.value, newPassword: newPassword.value }),
    });
    if (response.status === 401) {
      status.textContent = english ? 'Check your current password or sign in again.' : '请检查当前密码，或重新登录后再试。';
      return;
    }
    if (!response.ok) throw Error();
    form.reset();
    status.textContent = english ? 'Password updated.' : '密码已更新。';
  } catch {
    status.textContent = english ? 'Could not update your password. Try again.' : '密码更新失败，请重试。';
  } finally {
    submit.disabled = false;
  }
});

loadAccount();
loadBilling();
