'use strict';

const actionNames={solve:'Ask AI',reset:'New question',capture:'Screenshot',visibility:'Show/Hide',Up:'Move Up',Left:'Move Left',Down:'Move Down',Right:'Move Right','scroll-up':'Scroll Up','scroll-down':'Scroll Down'};
let bindings={};
let unavailableShortcuts = [];
function keyLabel(action) {
  return (bindings[action] || '').replace('Mod',navigator.platform.startsWith('Mac')?'⌘':'Ctrl');
}
function keyChips(el, action) {
  el.querySelectorAll('kbd').forEach(k=>k.remove());
  for(const key of keyLabel(action).split('+')){const chip=document.createElement('kbd');chip.textContent=key;el.append(chip);}
}
function renderShortcutConflicts(actions = unavailableShortcuts) {
  unavailableShortcuts = actions;
  for (const control of document.querySelectorAll('[data-shortcut-control]')) {
    const action = control.dataset.shortcutControl;
    const unavailable = actions.includes(action);
    control.toggleAttribute('data-shortcut-unavailable', unavailable);
    let button = control.querySelector('.shortcut-conflict');
    if (!button && unavailable) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'shortcut-conflict';
      button.textContent = '!';
      button.onclick = () => openDashboardOutsideSession('shortcuts/' + action).catch(error => toast(error.message, true));
      control.append(button);
    }
    if (!button) continue;
    button.hidden = !unavailable;
    button.title = keyLabel(action) + ' unavailable. Change shortcut.';
    button.setAttribute('aria-label', button.title);
  }
}
function renderShortcuts(values) {
  bindings=values;
  for(const [id,action] of Object.entries({barCapture:'capture',barSolve:'solve',generateBtn:'solve',barHide:'visibility',sessionAction:'session',resetSessionContext:'reset'})) keyChips($(id),action);
  for (const [id,action] of Object.entries({barCapture:'capture',barSolve:'solve',generateBtn:'solve'})) {
    $(id).setAttribute('aria-keyshortcuts', bindings[action].replace('Mod', navigator.platform.startsWith('Mac') ? 'Meta' : 'Control'));
    $(id).title = uiText(actionNames[action]) + '  ' + keyLabel(action);
  }
  const quickKeys = $('gearKeys');
  quickKeys.replaceChildren();
  for (const action of ['solve','reset','capture','visibility','Up','Left','Down','Right','scroll-up','scroll-down']) {
    const row = document.createElement('div');
    const label = document.createElement('dt');
    const keys = document.createElement('dd');
    label.textContent = uiText(actionNames[action]);
    keys.dataset.shortcutControl = action;
    keys.className = 'shortcut-control';
    keyChips(keys, action);
    row.append(label, keys);
    quickKeys.append(row);
  }
  renderShortcutConflicts();

}
$('gearCode').replaceChildren(...codeLanguages.map(name => new Option(name, name)));
function syncGearLanguages(settings) {
  $('gearOutput').value = settings.answerLanguage || 'auto';
  $('gearCode').value = codeLanguages.includes(settings.codeLanguage) ? settings.codeLanguage : 'C++';
  $('gearAudio').value = settings.sttLanguage || 'en-US';
}
async function refreshGear() {
  const [account, settings] = await Promise.all([
    window.api.account('account'), window.api.getSettings(), loadCaptureDisplays(),
  ]);
  updateGearAccount(account);
  syncGearLanguages(settings);
}
for (const [id, field] of [
  ['gearOutput','answerLanguage'], ['gearCode','codeLanguage'],
  ['gearAudio','sttLanguage'],
]) {
  $(id).onchange = async () => {
    try {
      state.settings = await window.api.saveSettings({[field]: $(id).value});
    } catch (error) { toast(error.message, true); }
    syncGearLanguages(state.settings);
  };
}
let panelBeforeMenu = '';
function closeGear() {
  if (panel === 'menu') return showPanel(panelBeforeMenu);
}
function openGear() {
  if (tourStep >= 0 && document.body.dataset.menuTour==='toolbar') {
    const first=visibleSteps.findIndex(([id])=>$('toolMenu').contains($(id)));
    if(first>=0){moveMenuTour(first-tourStep);return;}
  }
  if (tourStep >= 0) endTour(false);
  if (panel === 'menu') return closeGear();
  panelBeforeMenu = panel;
  showPanel('menu');
  refreshGear().catch(e => toast(e.message,true));
}
$('barSettings').onclick = openGear;
$('closeGear').onclick = closeGear;
function showAdvancedSettings(open) {
  $('advancedSettings').hidden = !open;
  $('advancedTitle').hidden = !open;
  $('backToQuick').hidden = !open;
  $('quickTitle').hidden = open;
  $('toolMenu').scrollTop = 0;
  if (open) {
    updateEngine();
    advancedStatus();
    $('backToQuick').focus();
  } else if (panel === 'menu') $('openAdvanced').focus();
}
$('openAdvanced').onclick = () => showAdvancedSettings(true);
$('backToQuick').onclick = () => showAdvancedSettings(false);

// A native listbox in the top layer lets us space the rows independently of
// the Windows picker. The original selects still own values and persistence.
function bindQuickChoices() {
  const menu = $('toolMenu');
  const list = $('quickChoices');
  let field;
  function close(restoreFocus = false) {
    if (!field) return;
    const previous = field;
    field = null;
    list.hidePopover();
    previous.setAttribute('aria-expanded', 'false');
    if (restoreFocus) previous.focus({preventScroll:true});
  }
  function commit() {
    if (!field || list.selectedIndex < 0) return;
    const target = field;
    const value = list.value;
    close(true);
    if (target.value === value || !Array.from(target.options).some(option => option.value === value)) return;
    target.value = value;
    target.dispatchEvent(new Event('change', {bubbles:true}));
  }
  function open(select) {
    if (field === select) return close(true);
    close();
    if (!select.options.length) return;
    field = select;
    list.replaceChildren(...Array.from(select.options, option => option.cloneNode(true)));
    list.selectedIndex = select.selectedIndex;
    list.setAttribute('aria-label', select.closest('label').querySelector('span').textContent);
    select.setAttribute('aria-expanded', 'true');
    const rect = select.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    const above = rect.top - bounds.top - 12;
    const below = bounds.bottom - rect.bottom - 12;
    list.style.width = rect.width + 'px';
    list.style.left = rect.left + 'px';
    list.showPopover();
    const content = Array.from(list.options).reduce((total, option) => total + option.getBoundingClientRect().height, 12);
    const height = Math.min(content, 264, Math.max(above, below));
    list.style.height = height + 'px';
    list.style.top = (height <= below ? rect.bottom + 5 : rect.top - height - 5) + 'px';
    list.focus({preventScroll:true});
    list.selectedOptions[0]?.scrollIntoView({block:'nearest'});
  }
  for (const select of menu.querySelectorAll('.quick-setting-fields select, #codingEngine')) {
    select.setAttribute('aria-controls', list.id);
    select.setAttribute('aria-expanded', 'false');
    select.addEventListener('mousedown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      open(select);
    });
    select.addEventListener('keydown', event => {
      if (!['Enter',' ','F4'].includes(event.key) && !(event.altKey && event.key === 'ArrowDown')) return;
      event.preventDefault();
      open(select);
    });
  }
  list.addEventListener('click', event => {
    if (event.target.tagName === 'OPTION') commit();
  });
  list.addEventListener('keydown', event => {
    if (event.key === 'Tab') return close(true);
    if (['Enter',' '].includes(event.key)) {
      event.preventDefault();
      commit();
    }
  });
  document.addEventListener('pointerdown', event => {
    if (event.target !== field && !list.contains(event.target)) close();
  }, true);
  document.addEventListener('keydown', event => {
    if (!field || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close(true);
  }, true);
  menu.addEventListener('scroll', () => close());
  window.addEventListener('resize', () => close());
  window.addEventListener('blur', () => close());
  new MutationObserver(() => { if (menu.hidden) close(); }).observe(menu,{attributes:true,attributeFilter:['hidden']});
}
bindQuickChoices();

document.addEventListener('click', event => {
  if (panel === 'menu' && tourStep < 0 && !tourStarting &&
      !event.target.closest('#toolMenu,#barSettings,#tutorialCard,dialog:modal')) {
    if (event.target.closest('#livePanel,#actionDock,#codingDialog')) showPanel('chat');
    else closeGear();
  }
});
$('gearInterview').onclick = () => {
  if (inSession && document.body.dataset.writtenAnswer === 'true') $('backToInterview').click();
  return openInterviewWorkspace();
};
$('gearWritten').onclick = async () => {
  if (!inSession) return openPracticeWorkspace('written').catch(error => toast(error.message, true));
  if (!await canStartPractice() || !inSession) return false;
  await showPanel('chat');
  if (inSession) openCoding();
};
$('upgradePro').onclick = () => window.api.openPricing()
  .catch(() => toast(uiText('Could not open the pricing page.'), true));
let account;
const dashboardLinks = [...$('toolMenu').querySelectorAll('[data-dashboard-section]')];
function updateGearAccount(user) {
  account = user;
  $('gearAccount').textContent = account ? uiText('Signed in as {email}', {email: account.email}) : uiText('Not logged in');
  $('gearWorkspaceModes').hidden = !account;
  for (const link of dashboardLinks) link.hidden = !account;
}
window.addEventListener('account-state', e => updateGearAccount(e.detail));
async function openDashboardOutsideSession(section) {
  if (workspaceMode === 'written') throw Error(uiText('End the written session to open the dashboard.'));
  if (inSession) throw Error(uiText('End the interview to open the dashboard.'));
  return window.api.openDashboard(section);
}
for (const link of dashboardLinks) {
  link.onclick = async () => {
    try {
      await openDashboardOutsideSession(link.dataset.dashboardSection);
      if (panel === 'menu') await closeGear();
    } catch (error) { toast(error.message, true); }
  };
}
function notice(title, body) {
  $('noticeTitle').textContent = title; $('noticeBody').textContent = body; $('gearNotice').showModal();
}
// The walkthrough uses the settings menu itself. Include only controls the
// current account, workspace mode and provider actually expose.
const menuGuide = [
  ['upgradePro','Open the plans and billing page.'],
  ['listenSwitch','Turn audio on or off for the next interview.'],
  ['sessionAction','Start an interview using the current audio setting.'],
  ['openWorksheet','Open the problem worksheet.'],
  ['openWorkspace','Open or collapse the answer workspace.'],
  ['barCapture','Capture the selected display for a question about what is on screen.'],
  ['barSolve','Request an answer using your question and the selected source.'],
  ['barHide','Hide the assistant or show it again using the visibility shortcut.'],
  ['barSettings','Open Settings to adjust languages, display and shortcuts.'],
  ['gearInterview','Open the interview workspace from this menu.'],
  ['gearWritten','Open the written worksheet to enter or capture a problem.'],
  ['gearOutput','Choose the language for answers, or follow the question. Changes are saved when you select an option.'],
  ['gearCode','Choose the programming language used for code answers and the written worksheet.'],
  ['gearAudio','Choose the language spoken in the interview for live transcription.'],
  ['gearDisplay','Choose the display used when capturing a screenshot.'],
  ['openAdvanced','Choose how worksheet problems and screenshots are processed.'],
  ['openShortcuts','Open the dashboard shortcut settings to change a binding.'],
  ['openDashboard','Open the dashboard to prepare interviews, manage materials or review sessions.'],
  ['openModelCredentials','Open the credential settings to configure your model and transcription provider.'],
  ['exitBar','Quit closes the assistant. Select Done to finish the tutorial.'],
];
let tourStep=-1, tourStarting=false, tutorialFromDashboard=false, beforeTour;
let visibleSteps=[];
const tourCard=$('tutorialCard');
let highlightedControl;
function clearTourHighlight() {
  if(!highlightedControl)return;
  highlightedControl.classList.remove('tour-focus');
  const ids=(highlightedControl.getAttribute('aria-describedby') || '').split(/\s+/).filter(id=>id && id!=='tourBody');
  if(ids.length)highlightedControl.setAttribute('aria-describedby',ids.join(' '));
  else highlightedControl.removeAttribute('aria-describedby');
  highlightedControl=null;
}
function placeMenuTip() {
  if(!highlightedControl || tourCard.hidden)return;
  const r=highlightedControl.getBoundingClientRect(), gap=12, pad=8;
  const w=tourCard.offsetWidth,h=tourCard.offsetHeight;
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  const x=clamp(r.left+(r.width-w)/2,pad,innerWidth-pad-w);
  const y=clamp(r.top+(r.height-h)/2,pad,innerHeight-pad-h);
  const positions={below:[x,r.bottom+gap],above:[x,r.top-gap-h],left:[r.left-gap-w,y],right:[r.right+gap,y]};
  const order=document.body.dataset.menuTour==='toolbar'?['below','above','left','right']:['left','right','below','above'];
  const side=order.find(key=>{
    const [a,b]=positions[key];
    return a>=0 && b>=0 && a+w<=innerWidth && b+h<=innerHeight;
  }) || (r.top>innerHeight-r.bottom?'above':'below');
  const [a,b]=positions[side];
  const left=clamp(a,pad,innerWidth-w-pad),top=clamp(b,pad,innerHeight-h-pad);
  tourCard.style.left=left+'px';tourCard.style.top=top+'px';
  tourCard.dataset.side=side;
  tourCard.style.setProperty('--tip-x',clamp(r.left+r.width/2-left,12,w-12)+'px');
  tourCard.style.setProperty('--tip-y',clamp(r.top+r.height/2-top,12,h-12)+'px');
}
const menuObserver=new MutationObserver(records=>{
  if(tourStep<0 || records.every(record=>tourCard.contains(record.target)))return;
  if($('toolMenu').hidden){endTour(false);return;}
  paintTour();
});
function paintTour() {
  if(tourStep<0)return;
  const previous=tourCard.dataset.target;
  visibleSteps=menuGuide.filter(([id])=>{
    const target=$(id);
    if (inSession && target.hasAttribute('data-dashboard-section')) return false;
    return target.getClientRects().length && !target.disabled;
  });
  const current=visibleSteps.findIndex(([id])=>id===previous);
  tourStep=current>=0?current:Math.min(tourStep,visibleSteps.length-1);
  if(tourStep<0){endTour(false);return;}
  const [id,body]=visibleSteps[tourStep], control=$(id);
  const label=control.closest('label');
  const changed=highlightedControl!==control;
  document.body.dataset.menuTour=$('toolMenu').contains(control)?'settings':'toolbar';
  if(changed){
    clearTourHighlight();
    highlightedControl=control;control.classList.add('tour-focus');
    control.setAttribute('aria-describedby',[control.getAttribute('aria-describedby'),'tourBody'].filter(Boolean).join(' '));
    control.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  tourCard.dataset.target=id;
  const name=control.cloneNode(true);
  name.querySelectorAll('kbd,[aria-hidden=true],#captureCount').forEach(part=>part.remove());
  const title=label?(label.querySelector('span') || label.firstChild).textContent:control.getAttribute('aria-label') || name.textContent;
  $('tourTitle').textContent=title.trim();
  $('tourBody').textContent=uiText(inSession && id==='listenSwitch'
    ? 'Pause or resume audio without ending this interview.' : body);
  $('tourProgress').textContent=uiText('Step {current} of {total}',{current:tourStep+1,total:visibleSteps.length});
  $('previousTour').textContent=uiText('Previous');
  $('previousTour').hidden=tourStep===0;
  $('previousTour').disabled=tourStep===0;
  $('nextTour').textContent=uiText(tourStep===visibleSteps.length-1?'Done':'Next');
  tourCard.hidden=false;
  placeMenuTip();
}
function moveMenuTour(offset) {
  const index=tourStep+offset;
  if(index<0)return;
  if(index>=visibleSteps.length){endTour();return;}
  delete tourCard.dataset.target;
  tourStep=index;paintTour();$('nextTour').focus({preventScroll:true});
}
async function endTour(restore=true) {
  menuObserver.disconnect();
  tourStep=-1;
  tourCard.hidden=true;
  delete tourCard.dataset.target;
  clearTourHighlight();
  delete document.body.dataset.menuTour;
  const back=tutorialFromDashboard && !inSession;
  tutorialFromDashboard=false;
  if(!restore || !beforeTour)return;
  if (panel !== beforeTour.panel) await showPanel(beforeTour.panel);
  if(back)await setView('dashboard');
  else if(beforeTour.worksheet && !$('codingDialog').open)openCoding();
  else if(panel==='menu')$('gearMenuTutorial').focus();
}
async function startTutorial() {
  if(tourStarting || tourStep>=0)return;
  tourStarting=true;
  try {
    beforeTour={panel,worksheet:$('codingDialog').open};
    $('codingDialog').close();
    // Quick settings already loaded the controls. Start locally, without
    // waiting for another account refresh or resizing the live workspace.
    if (panel !== 'menu') {
      await showPanel('menu');
      await refreshGear().catch(error=>toast(error.message,true));
      if(panel!=='menu')return;
    }
    menuObserver.observe($('toolMenu'),{subtree:true,attributes:true,attributeFilter:['hidden']});
    menuObserver.observe($('commandBar'),{subtree:true,attributes:true,attributeFilter:['hidden','disabled']});
    menuObserver.observe(document.body,{attributes:true,attributeFilter:['data-workspace-mode']});
    tourStep=0;paintTour();$('nextTour').focus({preventScroll:true});
  } finally {tourStarting=false;}
}
function openMenuTutorial(fromDashboard) {
  if(fromDashboard && inSession)return toast(uiText('End the current session before starting the menu tutorial.'),true);
  if(tourStep<0 && !tourStarting){tutorialFromDashboard=fromDashboard;return startTutorial();}
}
window.api.onOpenTutorial(()=>openMenuTutorial(true));
$('gearMenuTutorial').onclick=()=>openMenuTutorial(false);
$('previousTour').onclick=()=>moveMenuTour(-1);
$('nextTour').onclick=()=>moveMenuTour(1);
$('skipTour').onclick=()=>endTour();
$('toolMenu').addEventListener('click',event=>{
  const target=event.target.closest('button');
  if(tourStep>=0 && target && !tourCard.contains(target) && target.id!=='gearMenuTutorial')endTour(false);
},true);
$('commandBar').addEventListener('click',event=>{
  const target=event.target.closest('button');
  if(tourStep>=0 && target && target.id!=='barSettings')endTour(false);
},true);
document.addEventListener('scroll',placeMenuTip,true);
window.addEventListener('resize',()=>{if(tourStep>=0)paintTour();});
document.addEventListener('keydown',event=>{
  if(document.querySelector('dialog:modal'))return;
  if(tourStep>=0 && !event.target.closest?.('select,input,textarea')) {
    const action={ArrowLeft:'previousTour',ArrowRight:'nextTour',Escape:'skipTour'}[event.key];
    if(action){event.preventDefault();event.stopImmediatePropagation();$(action).click();}
  } else if(tourStep<0 && event.key==='Escape' && panel==='menu'){
    event.preventDefault();
    if (!$('advancedSettings').hidden) return showAdvancedSettings(false);
    if (!$('transcriptPage').hidden) return showTranscript(false);
    openGear();$('barSettings').focus();
  }
},true);
$('closeNotice').onclick = () => $('gearNotice').close();
async function gearAction(action) {
  if (document.body.dataset.view === 'welcome') return;
  if ($('endDialog').open) return;
  if (action === 'quit') return requestSessionExit('quit');
  if(action==='session'){
    if (inSession || workspaceMode === 'written' || !$('finishInterview').hidden) return requestSessionExit();
    $('sessionAction').click();
    return;
  }
  if(action==='scroll-up' || action==='scroll-down') {
    const log=$('chatLog');
    log.scrollBy({top:action==='scroll-up'?-160:160,behavior:'instant'});
    return;
  }
  // The request event starts the Solve transition, independently of the first answer token.
  if (action === 'capture') {
    if (panel === 'menu') await showPanel('chat');
    if ($('codingEngine').value === 'deepseek') await queueScreenProblem();
    else { await showPanel('chat'); await captureCoding(); }
  }
  if (action === 'solve') return submitWorkspaceQuestion();
  if (action === 'reset') {
    clearScreenProblem();
    if (state.generating) { $('cancelBtn').click(); state.reqId++; }
    if (inSession) archiveChatTurn();
    else clearChatTurns();
    $('answer').textContent = '';
    $('answerFormatted').hidden = true;
    $('answerSource').value = 'auto';
    clearQuestionInput();
    setAnswerOptions(false);
    if (inSession) showTranscript(false);
    else { $('clearTranscript').click(); await showPanel(''); }
  }
}
$('barCapture').onclick = () => gearAction('capture');
$('resetSessionContext').onclick=()=>gearAction('reset');
$('barSolve').onclick = () => gearAction('solve');
$('barHide').onclick = () => window.api.hideAssistant().catch(e => toast(e.message,true));
window.api.onGearAction(gearAction);

$('backToResponse').onclick = () => showTranscript(false);
window.api.onShortcutConflicts(renderShortcutConflicts);
function renderWorkspaceLanguage() {
  for (const select of document.querySelectorAll('.phone-speaker')) {
    select.setAttribute('aria-label',uiText('Change speaker'));
    for (const option of select.options) option.textContent = uiText(phoneRoles[option.value]);
  }
  setWorkspaceMode(workspaceMode);
  syncAudio();
  renderCaptionStatus();
  renderPendingScreenshot();
  updateEngine();
  if (!$('advancedSettings').hidden) advancedStatus();
  if (panel === 'menu') loadCaptureDisplays();
  updateGearAccount(account);
  $('recordPractice').textContent = uiText(activePractice ? 'Finish saved session' : 'Start saving locally');
  if ($('practiceDialog').open) showPracticeReview().catch(error => toast(error.message, true));
  if (Object.keys(bindings).length) renderShortcuts(bindings);
  if (tourStep >= 0) paintTour();
}
window.api.onInterfaceLanguage(language => {
  applyInterfaceLanguage(language);
  renderAccountLanguage();
  const names = new Map(Array.from($("langSelect").options, option => [option.value, option.text]));
  for (const option of $("gearAudio").options) option.textContent = names.get(option.value) || option.value;
  listInputDevices();
  if (state.settings) renderWorkspaceLanguage();
});
function renderShortcutPreferences(info) {
  unavailableShortcuts = info.conflicts;
  const audio = $('gearAudio');
  if (!audio.options.length) {
    const names = new Map(Array.from($('langSelect').options, option => [option.value, option.text]));
    audio.replaceChildren(...info.schema.sttLanguage.map(value => new Option(names.get(value) || value, value)));
  }
  syncGearLanguages(info.values);
  renderShortcuts({...info.schema.shortcuts,...info.values.shortcuts});
}
window.api.preferences().then(renderShortcutPreferences).catch(e=>toast(e.message,true));
window.api.onPreferences(async values=>{
  const previous=state.settings?.sttLanguage;
  state.settings={...state.settings,...values};
  $('langSelect').value=values.sttLanguage;
  renderCaptionTranslationSetting();
  const info=await window.api.preferences();
  renderShortcutPreferences(info);
  if(previous && previous!==values.sttLanguage && state.listening){await stopListening();await startListening();}
  if(tourStep>=0)paintTour();
});
