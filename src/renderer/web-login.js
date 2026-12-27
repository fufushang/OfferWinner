'use strict';
const form = document.querySelector('form');
const titles = {login:'Sign in', register:'Create account', 'request-reset':'Request reset code', 'reset-password':'Reset password'};
const statusLine = document.querySelector('#status');
const nextPage = form.dataset.returnPath;
let mode, feedback = '';
const next = new URLSearchParams(location.search).get('next');
let international = nextPage === '/en' || nextPage.startsWith('/en/');
if (!next) {
  try { international = localStorage.getItem('site-language') === 'en'; } catch {}
}
form.elements.market.value = international ? 'intl' : 'cn';
try {
  const saved = JSON.parse(localStorage.getItem('ow-ref') || 'null');
  if (saved && !!saved.usd === international && saved.expires > Date.now() && /^[a-f0-9]{16}$/.test(saved.code)) form.elements.referral.value = saved.code;
  else if (saved?.expires <= Date.now()) localStorage.removeItem('ow-ref');
} catch {}
const incoming = new URLSearchParams(location.search).get('ref');
if (incoming && /^[a-f0-9]{16}$/.test(incoming)) form.elements.referral.value = incoming;
function render() {
  const hash = location.hash.slice(1);
  mode = Object.hasOwn(titles, hash) ? hash : 'login';
  document.querySelector('h1').textContent = document.querySelector('#submit').textContent = titles[mode];
  document.querySelector('#market').hidden = mode !== 'register';
  document.querySelector('#referral').hidden = mode !== 'register';
  document.querySelector('#code').hidden = !(form.elements.code.required = mode === 'reset-password');
  document.querySelector('#password').hidden = !(form.elements.password.required = mode !== 'request-reset');
  form.elements.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  document.querySelector('#password span').textContent = mode === 'reset-password' ? 'New password' : 'Password';
  for (const link of document.querySelectorAll('nav a')) link.hidden = link.hash === '#' + mode;
  form.elements.password.value = form.elements.code.value = '';
  statusLine.textContent = feedback;
  feedback = '';
}
form.onsubmit = async event => {
  event.preventDefault();
  const action = mode, submit = document.querySelector('#submit');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const {email, password, code, referral} = form.elements;
    const data = {email:email.value};
    if (action === 'reset-password') Object.assign(data, {code:code.value.trim(), newPassword:password.value});
    if (['register','login'].includes(action)) data.password = password.value;
    if (action === 'register') {
      data.referral = referral.value.trim();
      data.market = form.elements.market.value;
      try { data.visitor = localStorage.getItem('ow-visitor') || ''; } catch {}
    }
    const res = await fetch('/web-api/' + action, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
    const result = await res.json();
    if (!res.ok) throw Error(result.error || 'Account service unavailable.');
    if (['register','login'].includes(action)) {
      try { localStorage.setItem('ia-account-epoch',crypto.randomUUID()); } catch {}
      try { localStorage.removeItem('ow-ref'); } catch {}
      location.replace(nextPage);
    }
    else {
      feedback = result.message;
      location.hash = action === 'request-reset' ? 'reset-password' : 'login';
    }
  } catch (error) { statusLine.textContent = error.message; }
  finally { submit.disabled = false; }
};
window.addEventListener('hashchange', render);
render();
