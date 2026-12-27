'use strict';
if (location.protocol !== 'file:') {
  window.addEventListener('storage',event=>{
    if (event.key === 'ia-account-epoch') location.reload();
  });
  window.addEventListener('pageshow',event=>{ if(event.persisted) location.reload(); });
  async function request(action, data) {
    const res = await fetch('/web-api/' + action, data === undefined ? {} : {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
    });
    if (res.status === 401 && action !== 'change-password' && action !== 'delete-account') location.replace('/login');
    const result = await res.json();
    if (!res.ok) throw Error(result.error || 'Account service unavailable.');
    if (action==='logout' || action==='delete-account') {
      try { localStorage.setItem('ia-account-epoch',crypto.randomUUID()); } catch {}
    }
    return result;
  }
  window.dashboardAccount = {
    identity: () => request('account'),
    manage: async (action, data) => {
      const result = await request(action, data);
      if (action === 'delete-account') location.replace('/login');
      return result;
    },
    logout: async () => { await request('logout', {}); location.replace('/login'); },
    release: async () => {
      const res = await fetch('/release/windows');
      if (!res.ok) throw Error('Windows release unavailable.');
      return res.json();
    },
    preferences: async () => {
      const [schema, user] = await Promise.all([(await fetch('/web-schema.json')).json(), request('account')]);
      const defaults = Object.fromEntries(Object.entries(schema).map(([k,v])=>[k,Array.isArray(v) ? v[0] : v]));
      return {schema, values:{...defaults, ...user.preferences}, platform:'win32'};
    },
    savePreferences: patch => request('preferences', patch),
    help: () => modal(el('h2','Audio & devices'), el('p','In the desktop Dashboard, open Audio & devices to choose and test your microphone and system audio.'))
  };
}
