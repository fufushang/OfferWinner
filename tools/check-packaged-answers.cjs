'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const {createInterface} = require('node:readline');
const {connectPage,until} = require('./check-beta-windows.cjs');

// Scope the test transport to this child process and the official chat endpoint.
// Electron 33's Node fetch does not follow Chromium's proxy settings.
async function useLoopbackProxy(proc, proxy, out) {
  if(!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(proxy))throw Error('Set IA_ACCEPTANCE_PROXY to an explicit local QA proxy');
  const lines = createInterface({input:proc.stderr});
  let inspector;
  const watch = line => {
    const match = line.match(/^Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[\w-]+)/);
    if (match) inspector = match[1];
  };
  lines.on('line',watch);
  let debug;
  try {
    await until(()=>inspector, 'local test transport',10000);
    debug = await connectPage(inspector, out);
    await debug.js(`(async()=>{
      const ses = process.mainModule.require('electron').session.fromPartition('qa-deepseek-proxy');
      await ses.setProxy({mode:'fixed_servers',proxyRules:${JSON.stringify(proxy)}});
      const endpoint='https://api.deepseek.com/chat/completions';
      const route=await ses.resolveProxy(endpoint);
      if(!route.startsWith('PROXY 127.0.0.1:')) throw Error('Unexpected proxy route');
      const original=globalThis.fetch;
      globalThis.qaDeepSeekRequests=[];
      globalThis.fetch=async (input,options)=>{
        if(input!==endpoint) return original(input,options);
        const started=new Date().toISOString();
        const response=await ses.fetch(input,{...options,redirect:'error'});
        globalThis.qaDeepSeekRequests.push({started,status:response.status,route});
        return response;
      };
      return true;
    })()`);
    return debug;
  } catch (e) {debug?.socket.close();throw e;}
  finally {lines.off('line',watch);}
}

async function main() {
  const [exe,out,archive] = process.argv.slice(2).map(x => path.resolve(x));
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'ia-code-judge-'));
  const results = [];
  const proxy = process.env.IA_ACCEPTANCE_PROXY;
  if (proxy && (archive || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(proxy))) throw Error('Expected live mode and loopback HTTP proxy');
  let proc, page, debug;
  try {
    if(!archive)await require('./qa-profile.cjs').provision(profile);
    proc = spawn(exe,['--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
      ...(proxy ? ['--inspect=127.0.0.1:0'] : [])],{stdio:['ignore','ignore',proxy?'pipe':'ignore']});
    const tab = await until(async () => {
      try {
        const port = parseInt(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8'));
        return (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.url.endsWith('/index.html'));
      } catch {return false;}
    },'packaged desktop',45000);
    page = await connectPage(tab.webSocketDebuggerUrl,out);
    await page.wait('!!state.settings','settings loaded');
    if (proxy) debug = await useLoopbackProxy(proc, proxy, out);
    await page.js("localStorage.setItem('workspace-onboarded','1');showPanel('chat')");
    async function solve(lang, question) {
      if (archive) {
        const answer = lang === 'Python' ? await fs.readFile(archive,'utf8') : [
          '力扣 6 · Z 字形变换', '```cpp', 'class Solution {', 'public:',
          '    string convert(string s, int numRows) {',
          '        if (numRows == 1 || numRows >= (int)s.size()) return s;',
          '        vector<string> rows(numRows);', '        int row = 0, step = 1;',
          '        for (char c : s) {', '            rows[row] += c;',
          '            if (row == 0) step = 1;', '            if (row == numRows - 1) step = -1;',
          '            row += step;', '        }', '        string result;',
          '        for (const auto& line : rows) result += line;', '        return result;',
          '    }', '};', '```'].join('\n');
        await page.js("beginChatTurn("+JSON.stringify(question)+");$('answer').textContent="+JSON.stringify(answer)+";formatAnswer($('answer').textContent,$('answerFormatted'));$('answerFormatted').hidden=false;true");
        return;
      }
      await page.js("openCoding(); $('codingEngine').value='deepseek'; $('gearCode').value="+JSON.stringify(lang)+"; $('codingPrompt').value="+JSON.stringify(question)+"; $('analyzeBtn').click(); true");
      await until(()=>page.js("!state.generating"),'DeepSeek answer',150000);
      assert(await page.js("!!document.querySelector('#answerFormatted .answer-check') && !$('answerFormatted').hidden"),
        'No checkable answer');
    }
    async function verify(name, match) {
      const panel = '#answerFormatted .answer-check';
      await page.clickElement(panel+' button');
      await until(()=>page.js("!document.querySelector('#answerFormatted .answer-check button').disabled"),'answer check',70000);
      const status = await page.js("document.querySelector('#answerFormatted .answer-check [role=status]').innerText");
      console.log(name,match.test(status));
      await page.js("document.querySelector('#answerFormatted .answer-check [role=status]').scrollIntoView({block:'center'})");
      await page.shot(name);
      results.push({name,passed:match.test(status)});
      await fs.writeFile(path.join(out,'results.json'),JSON.stringify(results,null,2)+'\n');
      assert.match(status,match);
    }
    await solve('C++','力扣第6题 Z 字形变换。给定字符串 s 和行数 numRows，按 Z 字排列后逐行读取。用 C++17 实现力扣的 class Solution，入口 string convert(string s, int numRows)。给出一个完整代码块。');
    const original = await page.js("$('answer').textContent");
    const block = /(```(?:cpp|c\+\+)[^\n]*\n)([\s\S]*?)(```)/i;
    const cpp = original.match(block);
    assert(cpp);
    assert(/public\s*:/.test(cpp[2]), 'Model generated non-public method');
    const broken = original.replace(block, (_m,start,body,end)=>start+body.replace(/public\s*:/,'')+end);
    const display = async value => page.js("formatAnswer("+JSON.stringify(value)+",$('answerFormatted'))");
    await display(broken);
    await verify('01-private',/编译失败[\s\S]*private[\s\S]*样例未运行/);
    await display(original);
    await verify('02-public',/编译通过[\s\S]*3\/3/);
    await solve('Python','力扣热题 1 两数之和。输入整数数组 nums 和整数 target，返回两个不同下标，其元素之和为 target。用 Python 3 实现 Solution.twoSum。代码块只包含可提交给力扣的实现，常规调用由评测器负责。将演示用例放在代码块以外。');
    if (debug) {
      const requests = await debug.js('globalThis.qaDeepSeekRequests');
      assert.equal(requests.length,2);
      assert(requests.every(r=>r.status===200));
      await fs.writeFile(path.join(out,'proxy.json'), JSON.stringify(requests,null,2)+'\n');
    }
    await verify('03-python',/语法检查通过[\s\S]*3\/3/);
  } finally {
    debug?.socket.close();
    page?.socket.close();
    if(proc && proc.exitCode===null) proc.kill();
    await fs.rm(profile,{force:true,recursive:true,maxRetries:12,retryDelay:350});
  }
}
module.exports = {useLoopbackProxy};
if (require.main === module) main().catch(e=>{console.error("QA check failed");process.exitCode=1});
