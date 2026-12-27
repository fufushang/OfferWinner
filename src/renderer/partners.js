'use strict';
window.showPartnerWallet = async function showPartnerWallet(root, request, origin, initial, usd = false, channel = 'direct', country = 'ZZ') {
  const t = (cn,en) => usd ? en : cn;
  const money = cents => t('¥','$') + (cents/100).toFixed(2);
  const date = sec => new Date(sec*1000).toLocaleDateString(t('zh-CN','en-US'),{timeZone:'Asia/Shanghai'});
  function node(tag,text,cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  const page = node('div',undefined,'ow-wallet');
  root.replaceChildren(page);
  const note = node('p',t('正在读取收益…','Loading earnings…'));
  note.setAttribute('role','status');
  page.append(note);
  const render = (global, source, region) => showPartnerWallet(root,request,origin,null,global,source,region);
  const refresh = () => render(usd,channel,country);
  function button(text,click) {
    const btn = node('button',text);
    btn.type='button';
    btn.onclick=click;
    return btn;
  }
  let r;
  try { r = initial || await request(t('affiliate','affiliate-usd')); }
  catch (e) { note.textContent=e.message; page.append(button(t('重试','Retry'),refresh)); return; }
  if (!page.isConnected) return;
  if (r.currency !== t('CNY','USD')) {
    note.textContent=t('服务端账本版本或币种不匹配，请更新服务。','Wallet currency mismatch. Update the account service.');
    return;
  }
  const url = new URL(t('/affiliate','/en/affiliate'),origin);
  url.searchParams.set('ref',r.code);
  if (channel !== 'direct') url.searchParams.set('utm_source',channel);
  if (country !== 'ZZ') url.searchParams.set('country',country);
  const header=node('div',undefined,'ow-line');
  header.append(node('h1',t('邀请赚钱 · CNY','Earn money · USD')),
    button(t('国际推广 · USD','China · CNY'),()=>render(!usd)),button(t('刷新','Refresh'),refresh));
  const stats=node('div',undefined,'ow-stats');
  for (const [label,value] of [[t('累计佣金','Lifetime'),r.total],[t('冻结中','On hold'),r.frozen],[t('提现中','Requested'),r.reserved],[t('已打款','Paid'),r.paid],[t('可申请','Available'),Math.max(0,r.available)]]) {
    const tile=node('div');
    tile.append(node('small',label),node('strong',money(value)));
    stats.append(tile);
  }
  page.replaceChildren(header,stats);
  const share=node('div',undefined,'ow-share');
  const info=node('div');
  const input=node('input');
  input.readOnly=true;
  input.value=url.href;
  input.setAttribute('aria-label',t('推广链接','Referral link'));
  const copied=node('p','');
  copied.setAttribute('role','status');
  async function copy(value) {
    try { await navigator.clipboard.writeText(value); copied.textContent=t('已复制','Copied'); }
    catch { input.value=value; input.select(); copied.textContent=t('请手动复制选中的内容','Copy the selected text'); }
  }
  const message=t('免费练习 20 分钟，首购最高赠 60 分钟。我可获得 30% 佣金。邀请码 ',
    'Try 30 minutes free and save 10% on your first pass. I earn 30% on eligible purchases. Code ')+r.code+' · '+url.href;
  const source=node('select');
  source.setAttribute('aria-label',t('渠道','Channel'));
  for(const name of ['direct','youtube','tiktok','linkedin','reddit','discord','wechat','xiaohongshu','other']){
    const option=node('option',name);
    option.value=name;
    source.append(option);
  }
  source.value=channel;
  const region=node('input');
  region.maxLength=2;
  region.placeholder=t('目标地区代码，如 CN','Target country, e.g. US');
  region.setAttribute('aria-label',region.placeholder);
  region.value=country==='ZZ'?'':country;
  const build=button(t('生成渠道链接','Build link'),()=>{
    const code=region.value.trim().toUpperCase() || 'ZZ';
    if (!/^[A-Z]{2}$/.test(code)) { copied.textContent=t('请填写两位地区代码','Enter a two-letter country code'); return; }
    render(usd,source.value,code);
  });
  const fields=node('div',undefined,'ow-fields');
  fields.append(source,region,build);
  info.append(node('h2',t('首购和复购均赚 30%','Earn 30% on first and repeat orders')),
    node('p',t('邀请码 ','Code ')+r.code+' · '+r.visits+t(' 访客',' visits')+' · '+r.signups+t(' 注册',' signups')),fields,input,
    button(t('复制链接','Copy link'),()=>copy(url.href)),button(t('复制分享文案','Copy message'),()=>copy(message)),copied);
  const qr=new window.PartnerQR(0,0);
  qr.addData(url.href);
  qr.make();
  const size=qr.getModuleCount(), canvas=node('canvas');
  canvas.width=canvas.height=(size+8)*6;
  canvas.setAttribute('aria-label',t('推广二维码','Referral QR code'));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#10283a';
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) if(qr.isDark(y,x)) ctx.fillRect(24+x*6,24+y*6,6,6);
  const poster=button(t('保存推广海报','Save poster'),()=>{
    const sheet=node('canvas');
    sheet.width=900;
    sheet.height=1100;
    const brush=sheet.getContext('2d');
    brush.fillStyle='#103932';
    brush.fillRect(0,0,900,1100);
    brush.fillStyle='#acedd6';
    brush.textAlign='center';
    brush.font='bold 38px sans-serif';
    brush.fillText('OfferWinner',450,110);
    brush.fillStyle='white';
    brush.font='bold 64px sans-serif';
    brush.fillText(t('模拟面试，免费练 20 分钟','30 free minutes'),450,236);
    brush.font='32px sans-serif';
    brush.fillText(t('扫码查看项目复盘清单','Scan for 10% off your first pass'),450,325);
    brush.imageSmoothingEnabled=false;
    const side=canvas.width<=270 ? canvas.width*2 : canvas.width;
    brush.drawImage(canvas,(900-side)/2,390,side,side);
    brush.fillText(t('邀请码  ','Referral code  ')+r.code,450,955);
    brush.fillStyle='#acedd6';
    brush.font='26px sans-serif';
    brush.fillText(t('通过邀请购买，推荐人可获得 30% 佣金','I earn 30% on eligible purchases.'),450,1030);
    const a=node('a');
    a.download='OfferWinner.png';
    a.href=sheet.toDataURL();
    a.click();
  });
  info.insertBefore(poster,copied);
  share.append(info,canvas);
  page.append(share);
  const contact=node('input');
  const method=node('select');
  method.setAttribute('aria-label','Payout method');
  for(const name of ['PayPal','Wise']) {
    const option=node('option',name);
    option.value=name.toLowerCase();
    method.append(option);
  }
  contact.placeholder=t('本人收款微信号','Payout email');
  contact.maxLength=usd ? 254 : 32;
  contact.setAttribute('aria-label',contact.placeholder);
  const submit=button(t('申请提现 ','Request payout ')+money(Math.max(r.available,0)),async()=>{
    const value=contact.value.trim();
    if (!(usd ? /^[^@\s]+@[^@\s]+\.[a-z]{2,20}$/i : /^[a-zA-Z0-9_-]{5,32}$/).test(value)) {
      note.textContent=t('请填写正确的微信号','Enter a valid payout email');return;
    }
    submit.disabled=true;
    try {
      await request('affiliate-withdraw',usd ? {contact:value,currency:'USD',method:method.value} : {contact:value});
      refresh();
    } catch(e){note.textContent=e.message;submit.disabled=false;}
  });
  submit.disabled=r.available<5000 || r.reserved>0;
  note.textContent=r.available<0?t('退款待抵扣 ','Refund adjustment ')+money(-r.available):
    usd ? '' : '本月解冻、下月可申请 '+money(r.mature-r.available);
  page.append(node('h2',t('微信结算','USD payouts')),node('p',t('人民币订单冻结 14 天。上月末已解冻余额满 50 元可全额申请，每月 5 日集中处理。退款冲减佣金。管理员手动审核通过后转账。',
    'Request your full balance after a 30-day hold. Minimum $50. Refunds reduce earnings. Transfers are reviewed manually.')));
  if(usd) page.append(method);
  page.append(contact,submit,note);
  function list(title,entries,render) {
    page.append(node('h2',title));
    if (!entries.length) page.append(node('p',t('暂无记录','No records yet')));
    const box=node('div',undefined,'ow-list');
    for (const item of entries) {
      const line=node('div',undefined,'ow-line');
      for (const value of render(item)) line.append(node('span',value));
      box.append(line);
    }
    page.append(box);
  }
  const states=t({pending:'审核中',processing:'打款中',paid:'已打款',rejected:'已驳回'},
    {pending:'Pending',processing:'Processing',paid:'Paid',rejected:'Rejected'});
  list(t('提现记录','Payout history'),r.payouts,p=>[date(p.created),states[p.state],p.method,p.reason || '',money(p.cents)]);
  list(t('佣金明细','Commissions'),r.orders,o=>[date(o.created)+' · '+(o.hours?o.hours+t(' 小时',' hours'):o.days+t(' 天',' days'))+' · '+o.id.slice(0,8),
    t('已退 ','Refunded ')+money(o.refunded),o.blocked?t('审核中','Under review'):t('解冻日 ','Unlocks ')+date(o.unlock),money(o.commission)]);
  list(t('渠道转化 · 目标地区','Conversion by channel · target country'),r.channels || [],c=>[
    c.source+' · '+c.country,c.visits+t(' 访客',' visitors'),c.signups+t(' 注册',' signups'),c.buyers+t(' 付费',' buyers'),
    t('注册付费率 ','Signup to paid ')+(c.signups?(c.buyers*100/c.signups).toFixed(1)+'%':'—')]);
};
