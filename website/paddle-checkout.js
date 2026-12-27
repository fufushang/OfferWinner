'use strict';

(() => {
  const status = document.getElementById('checkout-status');
  const buttons = document.querySelectorAll('[data-checkout]');
  const token = document.currentScript.dataset.token;
  const sandbox = document.currentScript.dataset.mode === 'sandbox';
  const storageKey = sandbox ? 'paddle-sandbox-transaction' : 'paddle-live-transaction';
  const labels = { pass2h: 'Interview Pass', starter5h: 'Starter', hours: 'Prepaid hours', monthly: 'Monthly Pro', quarterly: 'Quarterly Pro' };
  let current;
  let timer;
  const message = text => { status.textContent = (sandbox ? 'Sandbox · ' : '') + text; };
  const lock = busy => { for (const button of buttons) button.disabled = busy; };

  async function request(path, options) {
    const result = await fetch('/web-api/paddle/orders' + path, options);
    if (result.status === 401 && options) {
      location.assign('/login?next=/en/pricing');
      return null;
    }
    if (options && (result.status === 403 || result.status === 409)) {
      message((await result.json()).error);
      lock(false);
      return null;
    }
    if (!result.ok) throw new Error('Sandbox order unavailable');
    return result.json();
  }

  async function check(id) {
    if (id !== current) return;
    try {
      const order = await request('/' + id);
      if (!order || current !== id) return;
      if (order.state !== 'pending') {
        current = null;
        sessionStorage.removeItem(storageKey);
        lock(false);
        if (order.state === 'active') {
          message(order.expiresAt == null
            ? labels[order.plan] + ' added to your prepaid balance.'
            : labels[order.plan] + ' active until ' + new Date(order.expiresAt * 1000).toLocaleString());
          const link = document.createElement('a');
          link.href = '/en/my-account';
          link.textContent = ' · View account ↗';
          status.append(link);
        } else {
          message(order.state === 'review' ? 'Order needs review. No access granted.' : 'Order canceled.');
        }
        return;
      }
    } catch {
      if (current !== id) return;
      sessionStorage.removeItem(storageKey);
      message('Verification unavailable. Check My Account before retrying.');
      lock(false);
      return;
    }
    timer = setTimeout(() => check(id), 3000);
  }

  function follow(id) {
    clearTimeout(timer);
    current = id;
    sessionStorage.setItem(storageKey, id);
    check(id);
  }

  if (!window.Paddle || !token.startsWith(sandbox ? 'test_' : 'live_')) {
    message('Checkout unavailable. Check your connection and reload.');
    return;
  }
  if (sandbox) Paddle.Environment.set('sandbox');
  Paddle.Initialize({
    token,
    checkout: { settings: { locale: 'en' } },
    eventCallback(event) {
      if (current && ['checkout.completed', 'checkout.payment.failed'].includes(event.name)) {
        // Only the server's Paddle API lookup can grant access or generate a payment alert.
        fetch('/web-api/paddle/recheck/' + current, { method: 'POST', keepalive: true }).catch(() => {});
      }
      if (event.name === 'checkout.completed') {
        if (current) message('Payment received. Waiting for server verification…');
      } else if (event.name === 'checkout.closed' || event.name === 'checkout.error') {
        lock(false);
        if (current) message('Checking payment status. You can also check My Account.');
      }
    },
  });
  document.getElementById('pricing-availability').textContent =
    sandbox ? 'Sandbox only. Use a test card. Purchases apply to your local test account.'
      : 'One-time payment via Paddle. Your pass is added to your signed-in account after payment verification.';
  for (const button of buttons) {
    button.disabled = false;
    button.addEventListener('click', async () => {
      lock(true);
      message('Preparing checkout…');
      try {
        const order = await request('', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plan: button.dataset.checkout }),
        });
        if (!order) return;
        follow(order.transactionId);
        Paddle.Checkout.open({ transactionId: order.transactionId });
      } catch {
        lock(false);
        message('Could not open checkout. Please retry or contact support.');
      }
    });
  }
  const previous = new URLSearchParams(location.search).get('_ptxn') || sessionStorage.getItem(storageKey);
  if (/^txn_[a-z0-9]{26}$/.test(previous)) follow(previous);
})();
