'use strict';

(() => {
  const wechat = document.querySelector('#wechat');
  const qr = wechat.querySelector('img');
  const toggle = wechat.querySelector('.wechat-switch');
  const error = wechat.querySelector('.wechat-error');
  let selectedPlan = '';
  let paying = false;

  function showWechat(payment) {
    paying = payment;
    qr.hidden = true;
    error.hidden = true;
    wechat.querySelector('#wechat-title').textContent = payment ? '微信扫码付款' : '添加微信客服';
    wechat.querySelector('#wechat-plan').textContent = selectedPlan || '购买咨询 · 付款核对 · 使用帮助';
    wechat.querySelector('#wechat-note').textContent = payment
      ? '请核对收款人「本站指定收款人」，手动输入上方金额。付款后请联系客服核款开通，切勿重复付款。'
      : selectedPlan
        ? '微信扫一扫，添加「本站客服」。请确认套餐、金额和开通账号。已付款请告知客服付款时间和金额。'
        : '微信扫一扫，添加「本站客服」为好友。此码仅用于咨询，请勿直接向好友转账。';
    toggle.hidden = !selectedPlan;
    toggle.textContent = payment ? '已付款或有疑问？联系微信客服' : '返回微信收款码';
    qr.alt = payment ? '微信收款码' : '微信客服好友码';
    qr.src = payment ? '/site/wechat-payment.png' : '/site/wechat-contact.png';
  }

  qr.onload = () => { qr.hidden = false; };
  qr.onerror = () => { error.hidden = false; };
  toggle.onclick = () => showWechat(!paying);
  wechat.querySelector('.wechat-close').onclick = () => wechat.close();
  for (const button of document.querySelectorAll('[data-wechat]')) {
    button.onclick = () => {
      const plan = button.dataset.wechat;
      selectedPlan = plan ? plan + ' · ' + button.closest('article').querySelector('strong').textContent : '';
      showWechat(Boolean(selectedPlan));
      wechat.showModal();
    };
    button.disabled = false;
  }
})();
