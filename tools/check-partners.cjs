'use strict';
// Optional local end-to-end test. Run with Playwright and PYTHON pointing at Python 3.
const {chromium} = require('playwright');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const assert = require('node:assert/strict');
const path = require('node:path');

async function smoke() {
  const server = spawn(process.env.PYTHON || 'python', ['-B','-c',`
import tempfile, threading, server, sqlite3, admin, sys, time
from test_paddle_sandbox import Sandbox
from paddle_sandbox import SandboxHandler, Checkout
from pathlib import Path
from contextlib import closing
with tempfile.TemporaryDirectory() as tmp:
    server.DB = Path(tmp) / 'test.db'
    server.initialize_database()
    # Local fixture only. All order creation, verification and payout requests use the real UI.
    provider = Sandbox()
    provider.transactions = {}
    provider.prices = {'pass2h':('pri_'+'d'*26,1999),'monthly':('pri_'+'a'*26,7999),'quarterly':('pri_'+'b'*26,17999)}
    checkout = SandboxHandler.checkout = Checkout(live=False)
    checkout.prices, checkout.token = provider.prices, 'test_offline'
    checkout.api = provider.provider
    with closing(sqlite3.connect(server.DB)) as db:
        checkout.initialize(db)
    with server.AccountServer(('127.0.0.1',0),SandboxHandler) as http:
        threading.Thread(target=http.serve_forever,daemon=True).start()
        print(http.server_port,flush=True)
        for task in sys.stdin:
            with closing(sqlite3.connect(server.DB)) as db, db:
                if task.strip() == 'admin':
                    admin.grant_local(db,'admin@example.com')
                elif task.strip() == 'complete':
                    txn = list(provider.transactions)[-1]
                    provider.transactions[txn]['status']='completed'
                    checkout.reconcile(db,txn,int(time.time()))
                elif task.strip() == 'age-usd':
                    db.execute("UPDATE partner_orders SET created=created-31*86400 WHERE currency='USD'")
                elif task.strip() == 'age':
                    db.execute("UPDATE partner_orders SET created=created-60*86400 WHERE payment='test-payment-1001'")
            print('ok',flush=True)
        http.shutdown()
`],{cwd:path.resolve(__dirname,'../backend'),windowsHide:true,env:{...process.env,ACCOUNT_PUBLIC_ORIGIN:'',ACCOUNT_WEB_ROOT:path.resolve(__dirname,'..')},stdio:['pipe','pipe','inherit']});
  let browser;
  try {
    const baseURL='http://127.0.0.1:'+String((await once(server.stdout,'data'))[0]).trim();
    async function fixture(action) {
      server.stdin.write(action+'\n');
      await once(server.stdout,'data');
    }
    const channel=process.argv.includes('--edge') ? 'msedge' : 'chrome';
    browser=await chromium.launch({channel,headless:true});
    const errors=[];
    async function page(width=1280) {
      const p=await browser.newPage({baseURL,viewport:{width,height:900}});
      p.setDefaultTimeout(8500);
      await p.route('https://cdn.paddle.com/**',route=>route.fulfill({
        contentType:'application/javascript',
        body:`window.Paddle={
          Environment:{set(mode){if(mode!=='sandbox') throw Error('Sandbox only');}},
          Initialize(config){if(config.token!=='test_offline')throw Error('Fixture only');},
          Checkout:{open({transactionId}){if(!transactionId)throw Error('Missing checkout');document.title='Local checkout fixture';}}
        }`
      }));
      p.on('pageerror',error=>errors.push(error.message));
      return p;
    }
    const partner=await page();
    await partner.goto('/pricing');
    for (const [hours, amount] of [[1,28],[5,98],[10,168]]) {
      await partner.click('[data-wechat="'+hours+' 小时包"]');
      assert.equal(await partner.textContent('#wechat-plan'),hours+' 小时包 · ¥'+amount);
      await partner.click('.wechat-close');
    }
    await partner.goto('/affiliate');
    await partner.selectOption('#plan','16800');
    assert.equal(await partner.textContent('#estimate'),'¥504.00');
    await partner.click('#join');
    async function register(p,name) {
      await p.fill('[name=email]',name+'@example.com');
      await p.fill('[name=password]','local-test-only-123');
      await p.click('#submit');
      await p.waitForURL(url=>url.pathname!=='/login');
    }
    await register(partner,'a');
    const link=await partner.inputValue('[aria-label="推广链接"]');
    const desktop=await page();
    const wallet={currency:'CNY',code:new URL(link).searchParams.get('ref'),signups:0,visits:0,orders:[],payouts:[],
      total:0,frozen:0,reserved:0,paid:0,available:0,mature:0};
    await desktop.addInitScript(data=>{
      window.dashboardAccount={
        displayName: async()=> 'Local test', onReturnHome(){}, onInterfaceLanguage(){},
        manage: async action=>{ if(action==='affiliate') return data; throw Error(action); }
      };
    },wallet);
    const file=require('node:url').pathToFileURL(path.resolve(__dirname,'../src/renderer/dashboard.html'));
    file.searchParams.set('releaseOrigin',baseURL);
    await desktop.goto(file.href);
    await desktop.locator('nav a[href="#affiliate"]').click();
    assert.equal(await desktop.inputValue('[aria-label="推广链接"]'),link);
    const download=desktop.waitForEvent('download');
    await desktop.getByText('保存推广海报').click();
    assert.equal((await download).suggestedFilename(),'OfferWinner.png');
    const buyer=await page(390);
    await buyer.goto(link);
    await buyer.locator('#register[href*="ref="]').waitFor();
    await buyer.click('#register');
    await buyer.locator('[name=referral]').waitFor();
    assert.equal(await buyer.inputValue('[name=referral]'),new URL(link).searchParams.get('ref'));
    await register(buyer,'b');
    await buyer.goto('/my-account');
    await buyer.getByText('试用剩余 20:00').waitFor();
    await buyer.goto('/en/pricing');
    assert.equal(new URL(buyer.url()).pathname,'/pricing');
    const overseas=await page();
    await overseas.goto('/login?next=/en/pricing#register');
    await register(overseas,'overseas');
    assert.match(await overseas.textContent('main'),/79\.99[\s\S]*179\.99/);
    await overseas.goto('/en/my-account');
    await overseas.getByText('Trial left 30:00').waitFor();
    const admin=await page();
    await admin.goto('/login#register');
    await register(admin,'admin');
    await fixture('admin');
    await admin.goto('/admin');
    await admin.getByText('b@example.com',{exact:true}).first().click();
    await admin.fill('#partner-sale [name=payment]','test-payment-1001');
    await admin.selectOption('#partner-sale select','10');
    admin.once('dialog',d=>d.accept());
    await admin.click('#partner-sale button');
    await admin.getByText('已开通并记入推广账本。').waitFor();
    await buyer.goto('/my-account');
    await buyer.getByText('时长剩余 11:20:00').waitFor();
    await buyer.locator('#billing-history').getByText('¥168.00').waitFor();
    await fixture('age');
    const receipt='SIM-LOCAL-'+channel+'-1001';
    const withdraw=partner.getByRole('button',{name:/申请提现/});
    async function checkWallet(state, reserved, paid, available) {
      await partner.reload();
      await partner.locator('.ow-stats').waitFor();
      if (state) await partner.locator('.ow-list').getByText(state,{exact:true}).waitFor();
      const balances=await partner.locator('.ow-stats strong').allTextContents();
      assert.deepEqual(balances,['¥50.40','¥0.00',reserved,paid,available]);
      assert.equal(await withdraw.isEnabled(),available==='¥50.40');
      console.log(channel, state || '可申请', balances.join(' '));
    }
    async function checkLedger(state, reserved, paid) {
      await admin.locator('#partner-book').getByText(state,{exact:true}).waitFor();
      assert.equal(await admin.textContent('#partner-status'),
        '累计佣金 ¥50.40　冻结 ¥0.00　申请中 '+reserved+'　已付 '+paid);
      await admin.getByText('提现申请 · 1',{exact:true}).waitFor();
    }
    await checkWallet(null,'¥0.00','¥0.00','¥50.40');
    await partner.fill('[placeholder="本人收款微信号"]','LOCAL_TEST_A_001');
    await withdraw.click();
    await partner.getByText('审核中').waitFor();
    await checkWallet('审核中','¥50.40','¥0.00','¥0.00');
    await admin.click('#show-partners');
    await checkLedger('待审核','¥50.40','¥0.00');
    admin.once('dialog',d=>d.accept());
    await admin.getByText('审核通过').click();
    await checkLedger('打款中','¥50.40','¥0.00');
    await checkWallet('打款中','¥50.40','¥0.00','¥0.00');
    const openReceipt=admin.getByRole('button',{name:'登记已转账'});
    const dialog=admin.getByRole('dialog',{name:'登记转账回执'});
    const number=dialog.getByLabel('转账流水号');
    const save=dialog.getByRole('button',{name:'确认登记'});
    await openReceipt.click();
    await dialog.getByText('wechat · LOCAL_TEST_A_001 · ¥50.40').waitFor();
    await number.fill('bad');
    await save.click();
    await dialog.getByText(/请输入 6/).waitFor();
    await dialog.getByRole('button',{name:'取消'}).click();
    await openReceipt.click();
    assert.equal(await number.inputValue(),'');
    await number.fill(receipt);
    await save.click();
    await dialog.waitFor({state:'hidden'});
    await checkLedger('已打款','¥0.00','¥50.40');
    await admin.reload();
    await admin.click('#show-partners');
    await checkLedger('已打款','¥0.00','¥50.40');
    await admin.getByText(receipt,{exact:true}).waitFor();
    assert.equal(await openReceipt.count(),0);
    assert.equal(await admin.getByText('LOCAL_TEST_A_001').count(),0);
    await checkWallet('已打款','¥0.00','¥50.40','¥0.00');
    // The same affiliate receives USD from an international customer, independent of CNY.
    await partner.goto('/en/affiliate');
    await partner.getByLabel('Channel',{exact:true}).selectOption('youtube');
    await partner.getByPlaceholder('Target country, e.g. US').fill('US');
    await partner.getByText('Build link').click();
    const usdLink=await partner.inputValue('[aria-label="Referral link"]');
    assert.match(usdLink,/utm_source=youtube&country=US/);
    const friend=await page(390);
    await friend.goto('/en/affiliate');
    assert.equal(await friend.textContent('#estimate'),'$216.00');
    await friend.selectOption('#plan','1999');
    assert.equal(await friend.textContent('#estimate'),'$54.00');
    assert.equal(await friend.locator('#plan option[value="2999"]').count(),0);
    await friend.selectOption('#plan','17999');
    assert.equal(await friend.textContent('#estimate'),'$486.00');
    await friend.goto(usdLink.replace('/en/affiliate?', '/en?'));
    assert.equal(new URL(friend.url()).pathname,'/en/affiliate');
    await friend.locator('#register[href*="ref="]').waitFor();
    await friend.click('#register');
    await friend.locator('[name=referral]').waitFor();
    assert.equal(await friend.inputValue('[name=market]'),'intl');
    await register(friend,'global-friend');
    await friend.goto('/pricing?lang=zh');
    assert.equal(new URL(friend.url()).pathname,'/en/pricing');
    await friend.click('[data-checkout=quarterly]');
    await friend.waitForFunction(()=>document.title==='Local checkout fixture');
    await fixture('complete');
    await friend.getByText(/Quarterly Pro active until/).waitFor();
    await friend.goto('/en/my-account');
    await friend.getByText('USD 161.99').waitFor();
    // A discounted quarter alone no longer reaches the $50 payout threshold.
    await friend.goto('/en/pricing');
    await friend.click('[data-checkout=pass2h]');
    await friend.waitForFunction(()=>document.title==='Local checkout fixture');
    await fixture('complete');
    await friend.getByText(/Interview Pass added/).waitFor();
    async function usdWallet(state, held, reserved, paid, available) {
      await partner.reload();
      await partner.locator('.ow-stats').waitFor();
      assert.deepEqual(await partner.locator('.ow-stats strong').allTextContents(),
        ['$54.60',held,reserved,paid,available]);
      if(state) await partner.locator('.ow-list').getByText(state,{exact:true}).waitFor();
      console.log(channel,'USD fixture',state || 'balance',held,reserved,paid,available);
    }
    await usdWallet(null,'$54.60','$0.00','$0.00','$0.00');
    await partner.getByText('youtube · US').waitFor();
    await partner.getByText('Signup to paid 100.0%').waitFor();
    await fixture('age-usd');
    await usdWallet(null,'$0.00','$0.00','$0.00','$54.60');
    await partner.getByLabel('Payout method').selectOption('wise');
    await partner.getByPlaceholder('Payout email').fill('fixture@example.invalid');
    await partner.getByText('Request payout $54.60').click();
    await partner.getByText('Pending',{exact:true}).waitFor();
    await usdWallet('Pending','$0.00','$54.60','$0.00','$0.00');
    await admin.selectOption('#ledger-currency','USD');
    admin.once('dialog',d=>d.accept());
    await admin.getByText('审核通过').click();
    await admin.getByText('打款中',{exact:true}).waitFor();
    await usdWallet('Processing','$0.00','$54.60','$0.00','$0.00');
    await openReceipt.click();
    await dialog.getByText('wise · fixture@example.invalid · $54.60').waitFor();
    await number.fill('SIM-USD-'+channel);
    await save.click();
    await admin.getByText('SIM-USD-'+channel).waitFor();
    assert.match(await admin.textContent('#partner-status'),/已付 \$54\.60/);
    await usdWallet('Paid','$0.00','$0.00','$54.60','$0.00');
    await admin.selectOption('#ledger-currency','CNY');
    await checkLedger('已打款','¥0.00','¥50.40');
    await partner.goto('/affiliate');
    await checkWallet('已打款','¥0.00','¥50.40','¥0.00');
    assert.deepEqual(errors,[]);
    console.log('Partner browser flow passed');
  } finally {
    server.stdin.end();
    await browser?.close();
  }
}
smoke().catch(e=>{console.error(e);process.exitCode=1;});
