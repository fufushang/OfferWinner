'use strict';

const accountMenu = document.querySelector('[data-site-account]');
const toggle = accountMenu.querySelector('summary');
const logout = accountMenu.querySelector('button');
const status = accountMenu.querySelector('[role="status"]');
window.addEventListener('storage',event=>{
  if (event.key === 'ia-account-epoch') location.reload();
});
window.addEventListener('pageshow',event=>{ if(event.persisted) location.reload(); });

document.addEventListener('click', event => {
  if (!accountMenu.contains(event.target)) accountMenu.open = false;
});
accountMenu.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !accountMenu.open) return;
  accountMenu.open = false;
  toggle.focus();
});
logout.addEventListener('click', async () => {
  if (logout.disabled) return;
  logout.disabled = true;
  status.textContent = '';
  try {
    const response = await fetch('/web-api/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!response.ok) throw Error();
    try { localStorage.setItem('ia-account-epoch',crypto.randomUUID()); } catch {}
    const home = accountMenu.dataset.logoutHome;
    if (home) location.replace(home);
    else location.reload();
  } catch {
    status.textContent = status.dataset.error;
    logout.disabled = false;
  }
});
