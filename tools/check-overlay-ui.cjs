'use strict';
// Run with Electron. A separate, offline profile drives the real renderer with synthetic inputs.
const {app, BrowserWindow, ipcMain, screen, nativeImage} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'..');
const output = path.join(root, 'out', 'offerwinner-ui');
fs.mkdirSync(output,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(output,'profile-')));
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
const schema = require('../src/shared/preferences.json');
const settings = {interfaceLanguage:'zh-CN', sttLanguage:'zh', answerLanguage:'auto',codeLanguage:'Python', managedAI:true,
  autoAnswer:require('../src/main/settings').DEFAULTS.autoAnswer};
const user = {email:'demo@example.invalid'};
const answer = [
  '我会先把 C++ 和 Qt 的基础打牢，再把 AI 能力用到桌面产品里。',
  '- 近期：优化 Qt 编辑器的渲染性能，补齐图形学基础，争取独立负责渲染模块的开发和交付。',
  '- 中期：把检索增强生成（RAG）接入现有产品，用内部文档做知识库，让用户能直接查到操作步骤。',
  '- 长期：负责从方案设计到上线的全过程，带团队做好性能优化，也能把新功能的价值讲清楚。',
  '我想继续深耕桌面开发。比如做编辑器时，我会先解决大文件打开慢的问题，再尝试用 AI 帮用户定位和修改内容。我会跟踪打开耗时和任务完成率，看看这些改动到底有没有帮到用户。'
].join('\n');
const solution = ['用哈希表保存数值和下标，查找当前数字的补数。','~~~python',
 'def two_sum(nums, target):','    seen = {}','    for i, x in enumerate(nums):',
 '        if target - x in seen:', '            return [seen[target - x], i]', '        seen[x] = i','~~~',
 '时间复杂度 O(n)，空间复杂度 O(n)。'].join('\n').replaceAll('~~~',String.fromCharCode(96).repeat(3));
async function run(){
  const mainWindow = new BrowserWindow({
    width:512,height:554,show:false,opacity:0,transparent:true,frame:false,skipTaskbar:true,
    webPreferences:{preload:path.join(root,'src/main/preload.js'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}
  });
  const wc = mainWindow.webContents;
  wc.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  wc.session.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*','wss://*/*']},(_d,cb)=>cb({cancel:true}));
  let errors=0;
  wc.on('console-message',(_e,level,_msg,line,source)=>{if(level>=3){errors++; console.log('Renderer error',path.basename(source),line);}});
  const source=fs.readFileSync(path.join(root,'src/main/main.js'),'utf8');
  vm.compileFunction(source.slice(source.indexOf('function protectWindow('),source.indexOf('function createWindow('))+
    '\nprotectWindow(win);',['win'])(mainWindow);
  const dashboard = new BrowserWindow({show:false,opacity:0,skipTaskbar:true});
  const nativeMove = process.argv.includes('--native-move');
  const overlay = require('../src/main/overlay').bindOverlay(mainWindow,
    nativeMove ? require('electron').globalShortcut : { register:()=>true, unregister(){} },screen);
  vm.compileFunction(source.slice(source.indexOf("ipcMain.handle('workspace-view'"),source.indexOf("ipcMain.handle('account-action'")),
    ['mainWindow','dashboardWindow','ipcMain','screen','welcomeBounds','revealWindow','overlayController'])(mainWindow,{hide:()=>dashboard.hide(),close:()=>dashboard.hide()},ipcMain,screen,
      require('../src/main/overlay').welcomeBounds,require('../src/main/singleInstance').revealWindow,overlay);
  vm.compileFunction(source.slice(source.indexOf("  created.on('close', event"), source.indexOf("  mainWindow.webContents.on('render-process-gone'")),
    ['created','mainWindow','revealWindow'])(mainWindow, mainWindow, require('../src/main/singleInstance').revealWindow);
  vm.compileFunction(source.slice(source.indexOf("ipcMain.on('close-window'"),source.indexOf("ipcMain.handle('get-settings'")),
    ['ipcMain','mainWindow'])(ipcMain,mainWindow);
  const handlers = {
    'open-dashboard':()=>{dashboard.showInactive();mainWindow.hide();},
    'get-settings':()=>settings, 'save-settings':(_e,v)=>Object.assign(settings,v),
    'preference-info':()=>({schema,values:settings,conflicts:[]}),
    'account-action':()=>user,'practice-access':()=>true,
    'interview-access':()=>({...user,trial:false,now:1,access:{expiresAt:3200,status:'active'}}),
    'interview-stop':()=>true,'capture-displays':()=>[{id:'1',name:'Display 1',primary:true},{id:'2',name:'External Monitor 2560 × 1440'}],
    'practice-capture':()=>nativeImage.createFromPath(path.join(root,'website/guide-images/worksheet.png')).resize({width:160}).toJPEG(75).toString('base64'),
    'overlay-follow':(_event,mode)=>overlay.followPointer(mode),
  };
  for(const [name,fn] of Object.entries(handlers))ipcMain.handle(name,fn);
  const codingRequests = [], engines = [];
  for(const channel of ['generate-answer','local-coding'])ipcMain.on(channel,(_e,{reqId,language,question,engine})=>{
    if (channel==='local-coding') engines.push(engine);
    if (channel==='local-coding') codingRequests.push({language, ordinary:question?.startsWith('Solve in '+language+'\n')});
    wc.send('answer-start',{reqId});
    wc.send('answer-chunk',{reqId,delta:channel==='generate-answer'?answer:solution});
    wc.send('answer-done',{reqId,aborted:false});
  });
  await mainWindow.loadFile(path.join(root,'src/renderer/index.html'));
  mainWindow.showInactive();
  const js=str=>wc.executeJavaScript(str);
  const step=async str=>{await js(str);await wait(140)};
  const check=async (expr,msg)=>assert.ok(await js(expr),msg);
  const click=async id=>{
    await check("!!$('"+id+"').getClientRects().length",id+' hidden');
    await step("$('"+id+"').click()");
  };
  const shortcut=async action=>{wc.send('gear-action',action);await wait(200)};
  const pointer=async selector=>{
    const point=await js("(()=>{const b=document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()");
    for(const type of ['mouseMove','mouseDown','mouseUp'])wc.sendInputEvent({type,...point,button:'left',clickCount:1});
    await wait(150);
  };
  const shot=async name=>{
    await wait(150);
    await check(`(()=>{
      const gear=$('barSettings').getBoundingClientRect();
      const end=$('finishInterview').getBoundingClientRect();
      const edge=document.body.dataset.view==='compact' ? innerWidth : $('commandBar').getBoundingClientRect().right;
      if (!gear.width || gear.right>edge || edge-gear.right>18) return false;
      if (end.width && (end.right>gear.left || gear.left-end.right>10)) return false;
      return document.body.dataset.view!=='compact' ||
        $('actionDock').getBoundingClientRect().right<= (end.width ? end.left : gear.left);
    })()`, name+' settings must be rightmost without overlapping session or dock controls');
    const data=await wc.capturePage();
    fs.writeFileSync(path.join(output,name+'.png'),data.toPNG());
    assert.ok(!data.isEmpty());
    await check("['commandBar','actionDock','toolMenu','chatLog'].every(id=>$(id).scrollWidth<=$(id).clientWidth+1)",name+' horizontal overflow');
    await check("$('actionDock').getBoundingClientRect().bottom<=innerHeight && $('barCapture').getBoundingClientRect().right<=innerWidth",name+' footer offscreen');
    console.log('PASS',name,mainWindow.getSize());
  };
  await wait(350);
  await step("openDashboardHome()");
  assert.ok(dashboard.isVisible() && !mainWindow.isVisible());
  await step("startSession(false)");
  assert.ok(!dashboard.isVisible() && mainWindow.isVisible());
  await check("!Object.hasOwn(bindings,'responses')", 'retired key removed');
  for (const type of ['keyDown','keyUp']) wc.sendInputEvent({type,keyCode:'1',modifiers:['alt']});
  await wait(100);
  await check("$('transcriptPage').hidden && !$('chatPage').hidden", 'Alt+1 leaves the view unchanged');
  if (nativeMove) await require('./check-pointer-windows.cjs')(mainWindow);
  await shot('empty');
  await check("$('autoAnswer').checked && !$('modeMenu') && !$('modeDialog')", 'default auto-answer, no answer style selector');
  await step("$('autoAnswer').click()");
  await check("!state.settings.autoAnswer && !$('autoAnswer').checked", 'manual opt-out persists');
  await step("state.listening=true; $('sessionAudioMode').value='audio'; state.sessionStart=Date.now()-768000; audioChannelStatus.sys='open';captureChannels.sys.attempt={lastSignalAt:Date.now()};syncAudio();renderSessionClock();handleTranscript('interviewer',{text:'你接下来三年的职业规划是什么？',isFinal:true,language:'zh'});");
  await click('generateBtn');
  await check("$('answerFormatted').querySelectorAll('.numbered-point').length===3 && !$('answerFormatted').querySelector('details').open", 'answer summary');
  await check("$('interviewerCaptionText').clientWidth>350 && $('questionBox').clientWidth>350", 'single column panel width');
  await check("!$('viewTranscript') && !$('livePanel').contains($('transcript')) && $('livePanel').innerText.split('你接下来三年的职业规划是什么？').length===2",'single interviewer question');
  await shot('interview');
  for (const [language,label] of [['en','✎ Edit question'],['zh-CN','✎ 编辑问题']]) {
    wc.send('interface-language-changed',language);
    await wait(220);
    await check("$('editInterviewerQuestion').textContent.trim()==="+JSON.stringify(label), 'localized question edit');
    const before = await js('state.reqId');
    await pointer('#editInterviewerQuestion');
    await check(`(() => {
      const box=$('questionBox');
      return document.activeElement===box && box.value===state.questions.latest.text &&
        box.selectionStart===0 && box.selectionEnd===box.value.length &&
        state.draftQuestionId===state.questions.latest.id && !state.generating;
    })()`, 'question copied and selected for editing');
    assert.equal(await js('state.reqId'),before);
    await check("$('answerSource').value==='conversation'", 'question edit uses conversation input');
    // Restore automatic routing for the independent screenshot scenario below.
    await step("clearQuestionInput();$('answerSource').value='auto';renderAnswerSource()");
    console.log('PASS edit question', language);
  }
  const normalSize = mainWindow.getSize();
  mainWindow.setSize(940,600);
  await shot('wide-interview');
  await check("$('chatPage').clientWidth>850 && !$('transcript').clientHeight",'no wide transcript column');
  mainWindow.setSize(...normalSize);
  await click('finishInterview');
  await check("inSession && state.listening && $('endDialog').open && document.activeElement===$('keepWorking')", 'audio stays on while confirming');
  await shot('end-live');
  wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await wait(160);
  await check("!$('endDialog').open && inSession && state.listening", 'Escape cancels end');
  await shortcut('session');
  await check("$('endDialog').open && inSession",'shortcut confirms');
  await click('keepWorking');
  await step("$('answerFormatted').querySelector('summary').click()");
  await check("$('answerFormatted').querySelector('details').open", 'answer detail');
  await shot('compact-reading');
  await check(`(()=>{
    const log=$('chatLog'), input=document.querySelector('.composer'), speaker=document.querySelector('.speaker');
    return getComputedStyle($('answerFormatted')).fontSize==='14px' &&
      getComputedStyle($('interviewerCaptionText')).fontSize==='16px' &&
      speaker.offsetHeight && !$('workspaceTitle').offsetHeight && !$('transcript').clientHeight && log.clientHeight>=280 &&
      log.scrollHeight>=log.clientHeight && $('livePanel').scrollTop===0 &&
      Math.abs(input.getBoundingClientRect().bottom-$('actionDock').getBoundingClientRect().top)<2;
  })()`, 'only question and answer occupy the main pane');
  await step("$('answerFormatted').querySelector('summary').click()");
  const home = mainWindow.getBounds();
  await click('barSettings');
  await shot('menu');
  await pointer('#gearMenuTutorial');
  await check("tourStep===0 && inSession && state.listening && !visibleSteps.some(([id])=>id==='openDashboard')",'tutorial during active audio');
  wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await wait(160);
  await check("tourStep===-1 && inSession && state.listening && panel==='menu'",'Escape keeps active audio');
  await check("!!$('gearAudio').offsetHeight && !!$('conversationSettings').offsetHeight && !!$('openAdvanced').offsetHeight",'interview-specific settings');
  await click('openAdvanced');
  await check("$('screenImage').checked && !$('visionModelLabel').offsetHeight",'default image and OCR');
  await click('screenTextOnly');
  await check("localStorage.getItem('screen-input')==='ocr'",'OCR-only saved');
  await step("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await check("$('advancedSettings').hidden && !$('toolMenu').hidden",'Escape returns to quick settings');
  await check("new Set([...document.querySelectorAll('.quick-setting-fields select')].map(s=>s.offsetWidth)).size===1",'uniform fields');
  for(const id of ['gearOutput','gearCode','gearAudio','gearDisplay']){
    await pointer('#'+id);
    await shot('list-'+id);
    await check(`(()=>{
      const s=$('quickChoices'), r=s.getBoundingClientRect(), m=$('toolMenu').getBoundingClientRect();
      const anchor=$('${id}').getBoundingClientRect();
      return s.matches(':popover-open') && r.width>=150 && Math.abs(r.left-anchor.left)<1 &&
        r.top>=m.top && r.bottom<=m.bottom && r.right<=m.right &&
        [...s.options].every(o=>o.offsetHeight>=34 && o.scrollWidth<=o.clientWidth+1);
    })()`,id+' list bounds');
    if(id==='gearOutput'){
      await pointer('#quickChoices option:nth-child(2)');
      await check("!$('quickChoices').matches(':popover-open') && state.settings.answerLanguage==='en'",'select and persist language');
    } else {
      await step("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
      await check("!$('quickChoices').matches(':popover-open') && !$('toolMenu').hidden",'Escape dismisses only list');
    }
  }
  await step("$('gearCode').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  await check("document.activeElement===$('quickChoices')",'keyboard opens list');
  await step("$('quickChoices').value='Java';$('quickChoices').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  await check("state.settings.codeLanguage==='Java' && $('gearCode').value==='Java' && document.activeElement===$('gearCode')",'keyboard commits and restores focus');
  await pointer('#gearDisplay');
  await pointer('#gearCode');
  await check("$('gearCode').getAttribute('aria-expanded')==='true' && $('gearDisplay').getAttribute('aria-expanded')==='false'",'switch between lists');
  await pointer('#quickChoices option[value="Java"]');
  await check("state.settings.codeLanguage==='Java' && $('gearCode').value==='Java'",'Java selected before screenshot');
  if(process.platform==='win32'){
    assert.equal(require('./check-window-protection.cjs').checkAffinity(mainWindow),0x11);
    console.log('PASS Windows window affinity. Microphone permission:',require('electron').systemPreferences.getMediaAccessStatus('microphone'));
  }
  await check("!$('toolMenu').hidden && !$('livePanel').hidden && $('toolMenu').scrollHeight<=$('toolMenu').clientHeight+1", 'settings contents');
  await click('closeGear');
  assert.ok(Math.abs(mainWindow.getBounds().x-home.x)<=2);
  const area = screen.getDisplayMatching(home).workArea;
  if (area.width >= 848) {
    mainWindow.setPosition(area.x+area.width-home.width-5,home.y);
    await click('barSettings');
    await check("document.body.dataset.menuDock==='left'", 'right-edge menu');
    await shot('menu-left');
    await step("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    await check("$('toolMenu').hidden",'Escape dismisses menu');
    mainWindow.setBounds(home);
  }
  await click('barSettings');
  await click('gearWritten');
  await check("inSession && state.listening && $('codingDialog').open && !$('codingDialog').matches(':modal')",'in-session worksheet');
  await shot('worksheet');
  await check("$('closeCoding').textContent==='返回面试' && $('finishLabel').textContent==='结束面试'",'worksheet inside interview');
  await click('closeCoding');
  await check("inSession && state.listening && !$('codingDialog').open",'worksheet returns without stopping');
  await click('barSettings');
  await click('gearWritten');
  await click('barCapture');
  await shortcut('capture');
  await check("$('tourPreview').querySelectorAll('button').length===2",'multi-image capture');
  await step("$('tourPreview').querySelector('button').click()");
  await shot('preview');
  await check("$('worksheetCount').textContent==='1 / 3'", 'pending screenshot count');
  await click('barSettings');
  await click('openAdvanced');
  await pointer('#codingEngine');
  await pointer('#quickChoices option[value="ollama"]');
  await check("$('codingEngine').value==='deepseek' && $('advancedStatus').classList.contains('warning')", 'queued image stays on selected service');
  await click('closeGear');
  await shortcut('solve');
  await check("!$('codingDialog').open && $('tourPreview').hidden && !!$('answerFormatted').querySelector('pre')",'screenshot solution');
  assert.equal(codingRequests.at(-1).language,'Java');
  assert.equal(engines.at(-1),'deepseek-screen');
  await shot('solution');
  await check("document.querySelectorAll('#expandSolution').length===1 && $('expandSolution').offsetHeight>0 && !document.querySelector('.speaker').offsetHeight",'review action retained after switching to code');
  await click('openWorkspace');
  await shot('compact');
  await click('finishInterview');
  await check("$('endDialog').open && inSession", 'compact end confirmation');
  await click('keepWorking');
  await check("document.body.dataset.view==='compact'", 'compact restored');
  if(process.platform==='win32') assert.equal(require('./check-window-protection.cjs').checkAffinity(mainWindow),0x11);
  await check("!$('livePanel').getClientRects().length && $('barSolve').getClientRects().length>0", 'compact actions');
  await click('openWorkspace');
  await click('backToInterview');
  await check("inSession && state.listening && state.history.length>0 && !!$('interviewerCaption').getClientRects().length", 'interview restored');
  await step("handleTranscript('interviewee',{text:'候选人正在回答。',isFinal:true,language:'zh'});handleTranscript('interviewer',{text:'你会如何验证结果？',isFinal:true,language:'zh'})");
  await click('generateBtn');
  await check(`$('livePanel').innerText.split('你会如何验证结果？').length===2 &&
    !$('livePanel').innerText.includes('候选人正在回答') && !!$('chatHistory').querySelector('.past-turn .prior-reply') &&
    buildRecentDialogue().includes('候选人正在回答') && !$('answerFormatted').hidden`,'follow-up preserves speaker context without repeating questions');
  await check(`$('chatHistory').querySelector('summary').textContent.includes('职业规划') &&
    $('chatHistory').querySelector('.prior-reply').textContent.includes('打牢') &&
    $('answerRegion').getBoundingClientRect().top <= $('chatLog').getBoundingClientRect().top+10`, 'latest answer follows its caption');
  await click('jumpTurns');
  await check("$('chatLog').scrollTop===0 && $('jumpTurns').dataset.latest==='true'", 'jump to interview history');
  await shot('interview-history');
  await step("$('chatHistory').querySelector('summary').click()");
  await check("!$('chatHistory').querySelector('details').open", 'collapse previous answer');
  await click('jumpTurns');
  await check("$('jumpTurns').dataset.latest==='false' && $('chatLog').scrollTop>0", 'jump to latest answer');
  await shot('interview-latest');
  await step("handleTranscript('interviewer',{text:'如果测试没有通过，你会怎么办？',isFinal:true,language:'zh'});triggerGenerate('auto')");
  await check(`$('chatHistory').lastElementChild.querySelector('summary').textContent==='你会如何验证结果？' &&
    $('chatHistory').lastElementChild.querySelector('.prior-reply').textContent.includes('打牢') &&
    $('answerQuestion').hidden && $('interviewerCaptionText').textContent.includes('如果测试没有通过') &&
    !$('answerFormatted').hidden`, 'two successive voice questions keep both answers');
  await click('barSettings');
  await click('conversationSettings');
  await check("!!$('transcript').clientHeight && $('transcript').innerText.includes('候选人正在回答') && $('toolMenu').contains($('transcriptPage'))", 'settings conversation');
  await shot('transcript');
  await click('backToResponse');
  await click('closeGear');
  await click('toggleAnswerOptions');
  await shot('options');
  await click('toggleAnswerOptions');
  await step("renderShortcuts({...bindings,capture:'Mod+K',solve:'Alt+5'})");
  await check("$('barCapture').getAttribute('aria-keyshortcuts')==='Control+K' && $('generateBtn').getAttribute('aria-keyshortcuts')==='Alt+5'", 'shortcut remapping');
  await click('listenSwitch');
  await check("!state.listening && inSession", 'pause audio');
  const interviewStart = await js('state.sessionStart');
  await step("$('questionBox').value='draft';$('questionBox').dispatchEvent(new Event('input'))");
  await pointer('#barSettings');
  await pointer('#gearMenuTutorial');
  await check("tourStep===0 && !$('tutorialCard').hidden && !state.listening && inSession", 'paused interview starts tutorial');
  await pointer('#nextTour');
  await check("tourStep===1 && $('tutorialCard').dataset.target==='listenSwitch'", 'in-session audio step');
  await shot('paused-tutorial');
  await pointer('#previousTour');
  await check("tourStep===0", 'previous tutorial step');
  await pointer('#skipTour');
  await check("tourStep===-1 && panel==='menu' && inSession && !state.listening && $('questionBox').value==='draft' && !!$('answer').textContent", 'skip keeps paused session and draft');
  await pointer('#gearMenuTutorial');
  await step("for(let i=0;i<=menuGuide.length && tourStep>=0;i++) $('nextTour').click()");
  await check("tourStep===-1 && panel==='menu' && inSession && !state.listening && $('questionBox').value==='draft'", 'finish returns to paused interview');
  assert.equal(await js('state.sessionStart'),interviewStart);
  const verifyCloseSettings = async (language, hint) => {
    const point=await js("(()=>{const r=$('closeGear').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
    wc.sendInputEvent({type:'mouseMove',...point});
    await wait(180);
    await check("getComputedStyle($('closeGearHint')).visibility==='visible' && $('closeGearHint').textContent==="+JSON.stringify(hint), 'localized hover hint');
    await shot('close-settings-'+language);
    await pointer('#closeGear');
    assert.ok(mainWindow.isVisible() && !dashboard.isVisible());
    await check("inSession && !state.listening && panel==='chat' && $('toolMenu').hidden && !$('livePanel').hidden && !$('endDialog').open",'close only settings');
    assert.equal(await js('state.sessionStart'), interviewStart);
    console.log('PASS settings close hint and paused interview preserved',language);
  };
  await verifyCloseSettings('zh','关闭设置，不会关闭主窗口。');
  await check("$('questionBox').value==='draft' && !!$('answer').textContent",'closing settings preserves draft and answer');
  console.log('PASS paused interview tutorial: open, previous, next, skip, complete, preserve session');
  await shortcut('reset');
  await check("!$('answer').textContent && $('tourPreview').hidden", 'new question');
  const beforeCompound = await js('state.reqId');
  await js(`(async()=>{
    state.settings.autoAnswer=true;
    state.listening=true;
    state.questions.reset();
    captureChannels.sys.attempt={lastSignalAt:Date.now()-800};
    const say=text=>handleTranscript('interviewer',{text,isFinal:true,speechFinal:true,language:'zh'});
    say('请简单介绍一下你自己');
    await new Promise(resolve=>setTimeout(resolve,710));
    say('以及最近负责的项目');
  })()`);
  await wait(500);
  await check(`state.reqId===${beforeCompound+1} && !$('answerFormatted').hidden &&
    $('interviewerCaptionText').textContent==='请简单介绍一下你自己以及最近负责的项目' &&
    $('answerQuestion').textContent===$('interviewerCaptionText').textContent`, 'two endpoints yield one complete introduction question');
  await step(`(() => {
    const start=Date.now()-8000;
    const input=(role,time,text)=>new window.DeepgramLive({language:'zh',
      onTranscript:result=>playbackTranscripts.receive(role,result,true,start+time)}).transcript(text,true,true);
    input('interviewer',0,'在C++中,把派生类对象按值传给一个接收鸡类对象的函数时');
    input('interviewee',6000,'把派生类对象按职传给一个接收机位对象的函数时');
    playbackTranscripts.flush();
    input('interviewer',8000,'为什么在函数里调用虚函数,执行的却是积累的实现');
  })()`);
  await check(`state.reqId===${beforeCompound+2} && !$('answerFormatted').hidden &&
    $('interviewerCaptionText').textContent==='在C++中,把派生类对象按值传给一个接收基类对象的函数时为什么在函数里调用虚函数,执行的却是基类的实现' &&
    $('answerQuestion').textContent===$('interviewerCaptionText').textContent`, 'C++ question survives a six-second playback echo');
  const earlierCount=await js("$('chatHistory').childElementCount");
  await step("handleTranscript('interviewer',{text:'补充一下，不能改成指针。',isFinal:true,speechFinal:true,language:'zh'})");
  await check(`state.reqId===${beforeCompound+3} && $('chatHistory').childElementCount===${earlierCount} &&
    $('answerQuestion').textContent.includes('把派生类对象') && $('answerQuestion').textContent.endsWith('不能改成指针。')`,
    'spoken amendment updates the current answer');
  await step("state.settings.autoAnswer=false;state.listening=false;captureChannels.sys.attempt=null");
  await step("handleTranscript('interviewer',{text:'下一题，先提供一些背景。',isFinal:true});handleTranscript('interviewer',{text:'下一题，新的条件。',isFinal:true})");
  await click('speakerHistory');
  await check(`!$('interviewerEarlier').hidden && $('interviewerEarlier').innerText.includes('先提供一些背景') &&
    $('interviewerEarlier').innerText.includes('不能改成指针') && !$('interviewerEarlier').innerText.includes('候选人正在回答')`,
    'interviewer history includes unanswered statements and excludes candidate speech');
  await click('speakerHistory');
  wc.send('interface-language-changed','en');
  await wait(300);
  await click('barSettings');
  await shot('english');
  await verifyCloseSettings('en','Close settings. The main window stays open.');
  mainWindow.setSize(400,368);
  await shot('small');
  await check("$('editInterviewerQuestion').getBoundingClientRect().right<=$('resetSessionContext').getBoundingClientRect().left && $('resetSessionContext').getBoundingClientRect().right<=innerWidth", 'English edit action fits narrow header');
  await click('barSettings');
  await pointer('#gearDisplay');
  await check("(()=>{const box=$('quickChoices').getBoundingClientRect();return box.height>0 && box.top>=6 && box.bottom<=$('gearDisplay').getBoundingClientRect().top})()", 'open above on short screens');
  await pointer('#toolMenu h2');
  await check("!$('quickChoices').matches(':popover-open') && !$('toolMenu').hidden",'click outside list retains menu');
  await check("!document.querySelector('#toolMenu .session-action,#toolMenu [data-shortcut-control=session]') && !!$('finishInterview').offsetWidth", 'only the toolbar offers session end');
  await click('finishInterview');
  await check("inSession && $('endDialog').open && document.activeElement===$('keepWorking')", 'safe default');
  await shot('end-confirm');
  await click('confirmEnd');
  await check('!inSession','end session');
  assert.ok(dashboard.isVisible() && !mainWindow.isVisible());
  console.log('PASS dashboard restored and Alt+1 ignored');
  await step('renderShortcuts('+JSON.stringify(schema.shortcuts)+')');
  await step("openPracticeWorkspace('written')");
  await check("!$('chatHistory').childElementCount && $('jumpTurns').hidden && !$('answerQuestion').textContent && !$('interviewerEarlier').childElementCount", 'new workspace clears history');
  await check("!$('listenSwitch').getClientRects().length && $('codingDialog').open", 'standalone worksheet');
  for (const language of ['zh-CN','en']) {
    wc.send('interface-language-changed', language);
    await wait(240);
    await check("!$('codingMode') && !$('codingLanguage') && !document.querySelector('#codingDialog > .worksheet-settings') && $('toolMenu').contains($('gearCode'))", 'worksheet has no task or language selectors');
    await shot(language==='en' ? 'standalone' : 'standalone-zh');
    await check("!$('worksheetInputOptions') && !$('captureDisplay') && !$('codingDialog').querySelector('select') && $('worksheetCount').textContent==='0 / 3'",'clean worksheet and single display selector');
    await click('barSettings');
    await check("!$('gearAudio').offsetHeight && !$('conversationSettings').offsetHeight && !!$('openAdvanced').offsetHeight", 'written settings hide audio and conversation');
    await shot('written-settings-'+language);
    await pointer('#gearDisplay');
    await pointer('#quickChoices option[value="2"]');
    assert.equal(settings.captureDisplay,'2');
    await click('openAdvanced');
    await check("$('advancedSettings').offsetHeight && !$('gearDisplay').offsetHeight && !$('screenModeSetting').hidden", 'advanced settings replace quick controls');
    await click('screenImage');
    await shot('advanced-'+language);
    await pointer('#codingEngine');
    await pointer('#quickChoices option[value="ollama"]');
    await check("!$('visionModelLabel').hidden && $('screenModeSetting').hidden && localStorage.getItem('worksheet-engine')==='ollama'",'local service conditional options');
    await step("$('visionModel').value='gemma3:4b';$('visionModel').dispatchEvent(new Event('input'))");
    await shot('local-vision-'+language);
    await pointer('#codingEngine');
    await pointer('#quickChoices option[value="deepseek"]');
    await click('backToQuick');
    await pointer('#gearCode');
    await pointer('#quickChoices option:first-child');
    await check("$('gearCode').value==='Python' && state.settings.codeLanguage==='Python'", 'language saved from quick settings');
    await click('closeGear');
  }
  await click('openWorkspace');
  await shot('compact-written');
  await pointer('#barSettings');
  await check("!$('toolMenu').hidden && !$('endDialog').open", 'compact settings open without ending test');
  await click('closeGear');
  await click('openWorkspace');
  mainWindow.close();
  await wait(200);
  await check("$('endDialog').open && $('confirmEnd').textContent==='End and quit'",'native close must confirm');
  await click('keepWorking');
  await step("$('codingPrompt').value='draft'");
  await click('closeCoding');
  await click('openWorksheet');
  await check("$('codingPrompt').value==='draft'",'preserve draft');
  await click('finishInterview');
  await check("$('endDialog').open && !$('endDraft').hidden && $('endTitle').textContent==='End this test?'",'test draft warning');
  await click('keepWorking');
  await step("$('codingPrompt').select()");
  await wc.insertText('Two sum');
  await check("$('codingPrompt').value==='Two sum'",'replace retained draft');
  await click('generateBtn');
  await check("!$('codingDialog').open && !$('answerFormatted').hidden && $('questionBox').value==='Two sum'", 'typed answer');
  assert.deepEqual(codingRequests.at(-1),{language:'Python',ordinary:true});
  console.log('PASS Chinese and English worksheets, settings, screenshot and ordinary typed solve');
  await step("updatePracticeRecording()");
  await check("activePractice?.mode==='written'", 'local written record started');
  await step("window.savedFinish=finishPracticeRecording;finishPracticeRecording=async()=>null;true");
  await click('finishInterview');
  await click('confirmEnd');
  await check("$('endDialog').open && !$('endError').hidden && $('codingPrompt').value==='Two sum' && activePractice",'failed save retains content');
  await step("finishPracticeRecording=window.savedFinish;delete window.savedFinish");
  await click('confirmEnd');
  await check("!activePractice && !$('endDialog').open",'retry saved');
  console.log('PASS local recording retry after simulated failure');
  assert.ok(dashboard.isVisible() && !mainWindow.isVisible());
  console.log('PASS standalone test exit');
  await step("openPracticeWorkspace('written')");
  await click('barSettings');
  await click('openAdvanced');
  await click('screenTextOnly');
  await pointer('#codingEngine');
  await pointer('#quickChoices option[value="ollama"]');
  await step("$('visionModel').value='test-vision:qa';$('visionModel').dispatchEvent(new Event('input'))");
  const loaded = new Promise(resolve=>wc.once('did-finish-load',resolve));
  wc.reload();
  await loaded;
  await wait(450);
  await step("openPracticeWorkspace('written')");
  await click('barSettings');
  await check("$('gearDisplay').value==='2' && $('gearCode').value==='Python'",'screen and language restored');
  await click('openAdvanced');
  await check("$('codingEngine').value==='ollama' && $('visionModel').value==='test-vision:qa' && $('screenTextOnly').checked",'advanced choices restored');
  await click('closeGear');
  await click('barCapture');
  await check("$('worksheetCount').textContent==='1 / 3' && $('codingImages').childElementCount===1", 'local image count');
  await pointer('#codingImages button');
  await check("$('worksheetCount').textContent==='0 / 3'", 'remove local image');
  await click('barCapture');
  await click('generateBtn');
  assert.equal(engines.at(-1),'ollama');
  await check("$('worksheetCount').textContent==='0 / 3' && !codingImages.length",'submitted local screenshots cleared');
  console.log('PASS settings restored after reload and local screenshot routing');
  await click('barSettings');
  await check("!document.querySelector('#toolMenu .session-action,#toolMenu [data-shortcut-control=session]') && !!$('finishInterview').offsetWidth", 'no duplicate written end action');
  await click('exitBar');
  await check("$('endDialog').open && $('confirmEnd').textContent===uiText('End and quit')",'quit from menu');
  const closed = new Promise(resolve=>mainWindow.once('closed',resolve));
  await js("$('confirmEnd').click()");
  await closed;
  console.log('PASS native close cancellation and explicit quit');
  assert.equal(errors,0);
  dashboard.close();
}
app.whenReady().then(run).then(()=>app.quit()).catch(error=>{console.error(error);app.exit(1)});
setTimeout(()=>app.exit(2),65000);
