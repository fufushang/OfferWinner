'use strict';
// Run against an isolated, read-only copy of the website routes.
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const assert = require('node:assert/strict');
const { guides } = require('./interview-guides.cjs');

async function run() {
  const server = spawn(process.env.PYTHON || 'python', ['-B', '-c', `
import beta_web, sys, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
class Pages(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        if not beta_web.page(self,urlsplit(self.path).path,False):
            self.send_error(404)
with ThreadingHTTPServer(('127.0.0.1',0), Pages) as http:
    threading.Thread(target=http.serve_forever,daemon=True).start()
    print(http.server_port,flush=True)
    sys.stdin.readline()
    http.shutdown()
`], {cwd:path.resolve(__dirname,'../backend'),windowsHide:true,stdio:['pipe','pipe','inherit']});
  let browser;
  try {
    const baseURL = 'http://127.0.0.1:' + String((await once(server.stdout,'data'))[0]).trim();
    browser = await chromium.launch({channel:'msedge',headless:true});
    const errors = [];
    for (const width of [375,1280]) {
      const page = await browser.newPage({baseURL,viewport:{width,height:850}});
      page.setDefaultTimeout(4000);
      page.on('pageerror', e=>errors.push(e.message));
      page.on('response', r=>{ if(r.status()>=400 && !r.url().endsWith('/favicon.ico')) errors.push(r.url()); });
      await page.goto('/en/questions');
      assert.equal(await page.locator('.company-grid a:visible').count(),10);
      assert.equal(await page.locator('.chapter:visible').count(),50);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(process.env.GUIDE_PREVIEW) await page.screenshot({path:path.join(process.env.GUIDE_PREVIEW,'guides-'+width+'.png')});
      await page.selectOption('#source-type','report');
      assert.equal(await page.locator('.question-list a:visible').count(),176);
      await page.selectOption('#source-type','guide');
      assert.equal(await page.locator('.question-list a:visible').count(),204);
      await page.selectOption('#source-type','');
      await page.fill('#guide-search','bytedance redis');
      assert.ok(await page.locator('.question-list a:visible').count()>0);
      await page.fill('#guide-search','xyzzy');
      assert.equal(await page.locator('.chapter:visible').count(),0);
      await page.fill('#guide-search','');
      assert.equal(await page.locator('.chapter:visible').count(),50);
      for (const g of guides) {
        await page.goto(g.route,{waitUntil:'domcontentloaded'});
        assert.equal(await page.innerText('h1'),g.heading||g.title);
        if(g.hub) {
          await page.locator('article summary').first().click();
          assert.equal(await page.locator('details[open] p').innerText(),g.questions[0].answer);
          assert.equal(await page.locator('article a.source').count(),g.questions.length);
        }
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),g.slug);
        if(g.slug==='google-arrays-streams') {
          if(process.env.GUIDE_PREVIEW) await page.screenshot({path:path.join(process.env.GUIDE_PREVIEW,'guide-'+width+'.png')});
          await page.click('#guide-timer');
          await page.getByText('0:59',{exact:true}).waitFor();
          await page.click('#timer-reset');
          assert.equal(await page.innerText('#time-left'),'1:00');
        }
      }
      console.log(width, 'px passed',guides.length);
      await page.close();
    }
    assert.deepEqual(errors,[]);
  } finally {
    server.stdin.end();
    await browser?.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
