'use strict';
// Disposable loopback service and synthetic orders. No network requests to billing providers.
const {chromium} = require('playwright');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const assert = require('node:assert/strict');
const path = require('node:path');
async function run() {
  const proc = spawn(process.env.PYTHON || 'python',['-B','-c',`
import tempfile,threading,sqlite3,sys,time,server,admin,os,json,hashlib,windows_releases
from contextlib import closing
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
    server.DB=Path(tmp)/'test.sqlite3'
    server.initialize_database()
    os.environ["ACCOUNT_NGINX_DOWNLOADS"]="0"
    os.environ["ACCOUNT_RELEASE_ROOT"]=tmp
    payload=b"sample"*800000
    (Path(tmp)/(windows_releases.PREFIX+"1.0.0.zip")).write_bytes(payload)
    (Path(tmp)/"windows-release.json").write_text(json.dumps(dict(schemaVersion=2,version="1.0.0",
        bytes=len(payload),sha256=hashlib.sha256(payload).hexdigest(),history=[])))
    with server.AccountServer(('127.0.0.1',0),server.Handler) as h:
        threading.Thread(target=h.serve_forever,daemon=True).start()
        print(h.server_port,flush=True)
        for cmd in sys.stdin:
            with closing(sqlite3.connect(server.DB)) as db,db:
                if cmd.strip()=='admin':
                    admin.grant_local(db,'staff@example.invalid')
                if cmd.strip()=='sale':
                    db.execute("""INSERT INTO partner_orders(payment,id,buyer,cents,currency,created)
                        SELECT 'fixture','fixture',id,9900,'CNY',? FROM account_profiles
                        WHERE email='buyer@example.invalid'""",(int(time.time()),))
            print('ok',flush=True)
        h.shutdown()
`], {cwd:path.resolve(__dirname,'../backend'),windowsHide:true,stdio:['pipe','pipe','inherit'],
    env:{...process.env,ACCOUNT_PUBLIC_ORIGIN:'',ACCOUNT_WEB_ROOT:path.resolve(__dirname,'..'),PADDLE_LIVE_ENABLED:''}});
  let browser;
  try {
    const baseURL='http://127.0.0.1:'+String((await once(proc.stdout,'data'))[0]).trim();
    const seed=async task=>{proc.stdin.write(task+'\n');await once(proc.stdout,'data');};
    browser=await chromium.launch({channel:'msedge',headless:true});
    const errors=[];
    async function openPage() {
      const p=await browser.newPage({baseURL,viewport:{width:1366,height:900},userAgent:'Mozilla/5.0 fixture'});
      await p.route('**/*',r=>r.request().url().startsWith(baseURL+'/')?r.continue():r.abort());
      p.on('pageerror',e=>errors.push(e.message));
      p.setDefaultTimeout(7000);
      return p;
    }
    const staff=await openPage();
    const register=async(p,name)=>{
      await p.fill('[name=email]',name+'@example.invalid');
      await p.fill('[name=password]','local-test-only-123');
      await p.click('#submit');
      await p.waitForURL(url=>url.pathname!=='/login');
    };
    await staff.goto('/login#register');
    await register(staff,'staff');
    await seed('admin');
    await staff.goto('/admin#channels');
    await staff.waitForSelector('#channels:visible');
    await staff.fill('#channel-campaign','earn01');
    const link=await staff.inputValue('#channel-url');
    assert.equal(link,baseURL+'/en/affiliate?utm_source=linkedin&utm_campaign=earn01');
    for(const who of ['buyer','tester']){
      const page=await openPage();
      await page.goto(link+(who==='tester'?'&ow_test=1':''));
      await page.click('#join');
      await page.waitForSelector('[name=referral]:visible');
      await register(page,who);
      await page.waitForSelector('.ow-stats');
      await page.goto('/en');
      const fast=page.waitForEvent('download');
      await page.click('#fast-download');
      await fast;
      const standard=page.waitForEvent('download');
      await page.click('#standard-download');
      await standard;
      await page.goto('/en/questions/google-arrays-streams');
      const response=page.waitForResponse(r=>r.url().endsWith('/web-api/traffic-event'));
      await page.locator('article summary').first().click();
      assert.equal((await response).status(),200);
      await page.goto('/en/affiliate');
      await page.reload();
      await page.waitForSelector('.ow-stats');
    }
    await seed('sale');
    await staff.selectOption('#channel-group','campaign');
    await staff.waitForSelector('#channel-rows small');
    const summary=()=>staff.locator('#channel-totals strong').allTextContents();
    const values=await summary();
    assert.equal(values[0],'1');
    assert.ok(Number(values[1])>=2);
    assert.deepEqual(values.slice(2),['1','2','1','1','1','$0.00','¥99.00']);
    assert.equal(await staff.innerText('#channel-rows small'),'earn01');
    assert.match(await staff.innerText('#traffic-since'),/普通下载 1 次和加速下载 1 次，其中加速下载已校验 1 次/);
    assert.match(await staff.innerText('#traffic-questions'),/garland/);
    assert.equal(await staff.locator('#traffic-chart rect').count(),1);
    await staff.click('#traffic-split [data-mode=bot]');
    await staff.waitForSelector('#channel-totals strong');
    assert.equal((await summary()).length,4);
    await staff.click('#traffic-split [data-mode=human]');
    await staff.waitForSelector('#traffic-questions a');
    if(process.env.CHANNEL_PREVIEW)await staff.screenshot({path:process.env.CHANNEL_PREVIEW});
    await staff.click('#show-users');
    await staff.getByText('buyer@example.invalid',{exact:true}).first().click();
    await staff.waitForSelector('#detail-title:has-text("buyer@example.invalid")');
    await staff.check('#channel-exclude');
    await staff.waitForSelector('#channel-user-status:has-text("不纳入")');
    await staff.click('#show-channels');
    await staff.waitForSelector('#channel-totals strong');
    assert.deepEqual(await summary(),['0','0','0','0','0','0','0','$0.00','¥0.00']);
    await staff.setViewportSize({width:390,height:844});
    assert.ok(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
    console.log('Channel dashboard OK: source, campaign, account, affiliate, revenue, exclusions, mobile.');
  }finally{
    proc.stdin.end();
    await browser?.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
