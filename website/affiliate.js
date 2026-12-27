'use strict';
const get = id => document.getElementById(id);
const usd = document.documentElement.lang === 'en';
function calculate() {
  const count = Number(get('count').value);
  const cents = Number(get('plan').value);
  const discount = get('purchase')?.value === '10' ? Math.round(cents / 10) : 0;
  const commission = Math.floor(((cents-discount)*30+50)/100);
  get('people').value = count + (usd ? '' : ' 人');
  get('estimate').textContent = (usd ? '$' : '¥') + (count * commission / 100).toFixed(2);
}
get('count').oninput = get('plan').onchange = calculate;
if (usd) get('purchase').onchange = calculate;
calculate();
async function partnerRequest(action, data) {
  const res = await fetch('/web-api/' + action, data ? {
    method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  } : {});
  const result = await res.json();
  if (!res.ok) throw Object.assign(Error(result.error), {status:res.status});
  return result;
}
async function startPartnerPage() {
  const code = new URLSearchParams(location.search).get('ref');
  if (code) get('join').href='/login?next='+(usd ? '/en/affiliate' : '/affiliate');
  if (code && /^[a-f0-9]{16}$/.test(code)) {
    try {
      let visitor = crypto.randomUUID();
      try {
        visitor = localStorage.getItem('ow-visitor') || visitor;
        localStorage.setItem('ow-visitor',visitor);
      } catch {}
      const query = new URLSearchParams(location.search);
      const tag = (query.get('utm_source') || 'direct').toLowerCase();
      const source = /^[a-z0-9_-]{1,32}$/.test(tag) ? tag : 'direct';
      const country = (query.get('country') || 'ZZ').toUpperCase();
      await partnerRequest('affiliate-visit',{code,visitor,source,currency:usd?'USD':'CNY',
        country:/^[A-Z]{2}$/.test(country) ? country : 'ZZ'});
      try { localStorage.setItem('ow-ref',JSON.stringify({code,usd,expires:Date.now()+30*86400000})); } catch {}
      get('invite-code').textContent = (usd ? 'Referral code for another device · ' : '换设备注册时填写邀请码 ') + code;
      get('register').href = '/login?next=' + (usd ? '/en/pricing' : '/overview') + '&ref=' + code + '#register';
      get('welcome').hidden = false;
      get('pitch').hidden = true;
      return;
    } catch { get('join').textContent = usd ? 'Invite unavailable. Sign in' : '邀请失效或网络错误，重新登录'; }
  }
  try {
    const result = await partnerRequest(usd ? 'affiliate-usd' : 'affiliate');
    get('pitch').hidden = true;
    get('wallet').hidden = false;
    window.showPartnerWallet(get('wallet'), partnerRequest, location.origin, result, usd);
  } catch (error) {
    if (error.status !== 401) get('join').textContent = usd ? 'Connection failed. Sign in again' : '连接失败，登录重试';
  }
}
startPartnerPage();
