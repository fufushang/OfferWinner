'use strict';

// Run against an isolated account server, with a fresh desktop profile and no AI keys.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {connectPage, until} = require('./check-beta-windows.cjs');

async function run() {
  const [exe, python] = process.argv.slice(2);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ia-member-'));
  const profile = path.join(dir, 'profile');
  const server = spawn(python, ['-B','-c', [
    'import server',
    'server.initialize_database()',
    'http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)',
    'print(http.server_port, flush=True)',
    'http.serve_forever()',
  ].join('\n')], {cwd:path.resolve(__dirname,'../backend'), env:{...process.env,ACCOUNT_DB:path.join(dir,'users.sqlite')},stdio:['ignore','pipe','ignore'],windowsHide:true});
  let desktop, app;
  try {
    const port = await new Promise((resolve,reject)=>{
      server.stdout.once('data',data=>resolve(Number(data.toString().trim())));
      server.once('error',reject);
      server.once('exit',()=>reject(Error('Account server stopped')));
    });
    desktop = spawn(path.resolve(exe), ['--user-data-dir='+profile,'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1'], {
      env:{...process.env,INTERVIEW_ACCOUNT_ORIGIN:'http://127.0.0.1:'+port}, stdio:'ignore'
    });
    const target = await until(async()=>{
      try {
        const port = parseInt(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8'));
        return (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.url.includes('index.html'));
      } catch {return false;}
    },'desktop',45000);
    app = await connectPage(target.webSocketDebuggerUrl,dir);
    await app.wait('!!state.settings','initial settings');
    await app.js("localStorage.setItem('workspace-onboarded','1');location.reload()");
    await app.wait("!!state.settings && document.body.dataset.view==='welcome'",'old guest profile locked');
    async function denied(expression) {
      assert.match(await app.js('('+expression+').then(()=>\"allowed\",e=>e.message)'),/注册或登录/);
    }
    await denied('window.api.capturePractice()');
    await denied('window.api.checkAnswer({})');
    await denied('window.api.reviewPractice({})');
    await app.js('startListening()');
    assert.equal(await app.js('!!listeningRun || state.listening'),false);
    for(const action of ['localCoding','generateAnswer']){
      const error=await app.js('new Promise((resolve,reject)=>{setTimeout(()=>reject(Error("No error from protected action")),8000);const off=window.api.onAnswerError(e=>{if(e.reqId===942){off();resolve(e.message)}});window.api.'+action+'({reqId:942,question:"test",engine:"deepseek"})})');
      assert.match(error,/注册或登录/);
    }
    const creds={email:'practice-'+randomUUID()+'@example.test',password:randomUUID()};
    await app.js("document.querySelector('#accountEmail').value="+JSON.stringify(creds.email)+";document.querySelector('#accountPassword').value="+JSON.stringify(creds.password)+";document.querySelector('[value=register]').click()");
    await app.wait("document.body.dataset.view==='compact'",'registered member');
    assert.equal(await app.js('window.api.practiceAccess()'),true);
    assert.equal(await app.js('window.api.capturePractice().then(x=>x.length>0)'),true);
    await app.js("document.getElementById('sessionAction').click()");
    await app.wait('inSession','member interview');
    await app.js("accountAction('logout')");
    await app.wait("!inSession && document.body.dataset.view==='welcome'",'logout');
    await denied('window.api.practiceAccess()');
    await app.js("accountAction('login',"+JSON.stringify(creds)+")");
    await app.wait("document.body.dataset.view==='compact'",'returning member');
    assert.equal(await app.js('window.api.practiceAccess()'),true);
    console.log('PASS: legacy guest, capture, typed and interview answers, validation, review, voice, registration, member capture/session, logout and login.');
  } finally {
    app?.socket.close();
    desktop?.kill();
    server.kill();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:20,retryDelay:400});
  }
}
run().catch(error=>{console.error(error.message);process.exitCode=1;});
