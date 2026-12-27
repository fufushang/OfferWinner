'use strict';

const codingImages = [];
let pendingScreens=[];
let screenProblem;
let screenAnswer;
let screenHistory=[];
let displayedScreenTurn;
let debugTurn;
let captureFailed = false;
let localSubmission;
const textOnly = navigator.platform.startsWith('Win') && localStorage.getItem('screen-input') === 'ocr';
$('screenTextOnly').checked = textOnly;
$('screenImage').checked = !textOnly;
$('screenTextOnly').onchange = $('screenImage').onchange = () => {
  saveAdvancedSetting('screen-input', $('screenTextOnly').checked ? 'ocr' : 'image');
  renderPendingScreenshot();
};
function updateWorksheetCount() {
  const count = $('codingEngine').value === 'ollama' ? codingImages.length : pendingScreens.length;
  $('worksheetCount').textContent = count + ' / 3';
}
function clearScreenProblem(){
  localSubmission = undefined;
  delete document.body.dataset.writtenAnswer;
  pendingScreens=[];screenAnswer=displayedScreenTurn=undefined;screenHistory=[];
  debugTurn = undefined;
  captureFailed = false;
  $('retryPixels').hidden=true;
  renderPendingScreenshot();
}
function screenshotError(error) {
  const detail = error.message.replace(/^Error invoking remote method 'practice-capture': (?:Error: )?/, '');
  if (/display is disconnected/i.test(detail)) {
    return uiText('Choose a connected display in Quick settings → Screen.');
  }
  if (/account|注册|登录|remove a screenshot/i.test(detail)) return detail;
  return 'Screenshot failed. Check screen capture permissions and the selected display, then retry.';
}
function renderPendingScreenshot(){
  updateWorksheetCount();
  screenProblem=pendingScreens.at(-1);
  const panel=$('tourPreview'),first=$('tourCaptureImage');
  panel.replaceChildren();
  first.removeAttribute('src');
  const ready=pendingScreens.filter(entry=>entry.preview);
  ready.forEach((entry,i)=>{
    const image=i===0?first:document.createElement('img');
    image.src='data:image/jpeg;base64,'+entry.preview;
    image.alt='Screenshot '+(i+1);
    const button=document.createElement('button');
    button.title='Remove screenshot '+(i+1);button.setAttribute('aria-label',button.title);
    button.append(image);button.onclick=()=>{
      pendingScreens=pendingScreens.filter(item=>item!==entry);
      renderPendingScreenshot();
    };
    panel.append(button);
  });
  if(!ready.length)panel.append(first);
  panel.hidden=!ready.length;
  if (ready.length) {
    const hint=document.createElement('span');
    hint.textContent=uiText($('screenTextOnly').checked ? 'Send text only' :
      navigator.platform.startsWith('Win') ? 'Image + OCR' : 'Send images');
    panel.append(hint);
  }
  const capturingScreenshot = pendingScreens.length > ready.length;
  $('captureLabel').textContent = uiText(capturingScreenshot ? 'Capturing…' : captureFailed ? 'Retry Screenshot' : ready.length ? 'Add shot' : 'Screenshot');
  $('barCapture').classList.toggle('capture-failed', captureFailed && !capturingScreenshot);
  $('captureCount').textContent = ready.length;
  $('captureCount').hidden = !ready.length;
  const queueStatus = $('captureQueueStatus');
  const count = ready.length ? ready.length + (ready.length === 1 ? ' screenshot queued' : ' screenshots queued') : '';
  const description = [count, captureFailed && uiText('Last screenshot failed')].filter(Boolean).join('. ');
  if (queueStatus.textContent !== description) queueStatus.textContent = description;
  renderAnswerSource();
  if(document.body.dataset.view==='compact')setView('compact');
}
async function queueScreenProblem(){
  if(pendingScreens.length>=3){toast('Three screenshots queued. Remove a preview or press Solve.',true);return;}
  $('retryPixels').hidden=true;
  captureFailed = false;
  const entry={result:window.api.capturePractice()};
  pendingScreens.push(entry);renderPendingScreenshot();
  try{
    const jpeg=await entry.result;
    if(!pendingScreens.includes(entry))return;
    captureFailed = false;
    entry.preview=jpeg;renderPendingScreenshot();
  }catch(error){
    if(!pendingScreens.includes(entry))return;
    captureFailed = true;
    pendingScreens=pendingScreens.filter(item=>item!==entry);renderPendingScreenshot();toast(screenshotError(error),true);
  }
}
function startScreenTurn(entries,images,engine,supplement,transcript,prior,replace,lastFinal=state.history.at(-1) ?? null){
  const previous = prior.map(({images,answer})=>({images,answer}));
  const debugging = Boolean(debugTurn && debugTurn === replace);
  const debugPrevious = debugging ? previous : replace?.debugPrevious;
  startCodingAnswer(debugging ? 'Debug screenshot solution' : supplement || uiText('Screenshot question'),{
    engine,jpeg:images[0],images,supplement,transcript,
    previous,
  });
  screenAnswer={entries,images,engine,supplement,transcript,replace,lastFinal,debugPrevious,reqId:state.reqId};
}
function workspaceAnswerSource(mode, hasScreenshots, canFollowUp) {
  if (mode !== 'auto') return mode;
  return hasScreenshots || canFollowUp ? 'screenshots' : 'conversation';
}

function currentAnswerSource() {
  return workspaceAnswerSource($('answerSource').value, Boolean(screenProblem), Boolean(screenFollowUpContext()));
}

function renderAnswerSource() {
  const debugging = renderScreenDebug();
  const followUp = screenProblem ? null : screenFollowUpContext();
  const fromScreenshots = workspaceAnswerSource($('answerSource').value, Boolean(screenProblem), Boolean(followUp)) === 'screenshots';
  const action = debugging ? 'Debug solution' : fromScreenshots && followUp ? 'Send follow-up' :
    fromScreenshots ? 'Answer screenshot' : 'Answer question';
  const toolbarAction = $('barSolveLabel');
  toolbarAction.textContent = uiText(debugging ? 'Debug' : fromScreenshots && followUp ? 'Follow up' :
    fromScreenshots ? 'Solve screenshot' : 'Answer');
  toolbarAction.title = uiText(action);
  $('answerActionLabel').textContent = uiText($('codingDialog').open && !screenProblem ? 'Solve now' : action);
  if (debugging) {
    $('submitAnswerInput').textContent = ['Original screenshots and previous answer', screenProblem && 'New screenshots', manualWorkspaceQuestion() && 'Typed error description'].filter(Boolean).map(text => uiText(text)).join(' + ');
    return;
  }
  const manual = manualWorkspaceQuestion();
  const written = workspaceMode === 'written';
  const hasTranscript = !written && state.history.length > 0;
  const conversation = manual ? (hasTranscript ? 'Typed question and recent transcript' : 'Typed question') :
    hasTranscript ? 'Identify the question from recent speech' :
      written ? 'Enter a problem or capture a screenshot.' : 'Waiting for a question or speech';
  $('quickAnswerInput').textContent = uiText('One or two sentences') + ' · ' + uiText(conversation);
  let submit = [conversation];
  if (fromScreenshots) {
    if (screenProblem) {
      const input = $('screenTextOnly').checked ? 'OCR text from screenshots' : 'Queued screenshots';
      submit = [input, manual && 'Typed supplement', hasTranscript && 'Recent transcript'];
    } else if (followUp) {
      submit = ['Previous screenshots and answer', followUp.question && 'Typed follow-up', followUp.hasNewSpeech && 'New transcript'];
    } else {
      submit = ['Capture a screenshot or follow up on the previous one'];
    }
  }
  $('submitAnswerInput').textContent = submit.filter(Boolean).map(text => uiText(text)).join(' + ');
}

$('answerSource').onchange = renderAnswerSource;

async function submitWorkspaceQuestion(){
  if(state.generating)return;
  let worksheetSupplement;
  const worksheet = $('codingDialog');
  if (worksheet.open && !debugTurn) {
    if (!screenProblem || currentAnswerSource() !== 'screenshots') return $('analyzeBtn').click();
    worksheetSupplement = $('codingPrompt').value.trim();
    worksheet.close();
  }
  await showPanel('chat');
  if(state.generating)return;
  if (debugTurn) return submitScreenDebug();
  if (currentAnswerSource() === 'screenshots') {
    if(screenProblem)return solveScreenProblem(worksheetSupplement);
    if(!followUpScreen()) toast('Capture a screenshot or add a follow-up to the previous screenshot.',true);
    return;
  }
  if($('questionBox').value.trim() || state.history.length)triggerGenerate();
  else if (document.hasFocus()) $('questionBox').focus();
}

function renderScreenDebug() {
  const hasScreenAnswer = displayedScreenTurn && displayedScreenTurn.reqId === state.reqId;
  if (!hasScreenAnswer) debugTurn = undefined;
  $('debugScreenAnswer').hidden = !hasScreenAnswer || state.generating || Boolean(debugTurn);
  $('screenDebugControls').hidden = !debugTurn;
  $('answerSourceLabel').hidden = Boolean(debugTurn);
  $('quickAnswer').disabled = Boolean(debugTurn);
  $('expandSolution').disabled = Boolean(debugTurn);
  $('retryPixels').disabled = Boolean(debugTurn);
  const box = $('questionBox');
  if (debugTurn) box.setAttribute('aria-describedby', 'screenDebugHint');
  else box.removeAttribute('aria-describedby');
  return Boolean(debugTurn);
}

$('debugScreenAnswer').onclick = () => {
  if (state.generating || !displayedScreenTurn || displayedScreenTurn.reqId !== state.reqId) return;
  debugTurn = displayedScreenTurn;
  renderAnswerSource();
  $('questionBox').focus();
};
$('cancelScreenDebug').onclick = () => {
  debugTurn = undefined;
  renderAnswerSource();
  $('debugScreenAnswer').focus();
};

async function submitScreenDebug() {
  const turn = debugTurn;
  const question = manualWorkspaceQuestion();
  const entries = pendingScreens.slice();
  if (!question && !entries.length) {
    toast('Describe the error or capture a screenshot before submitting.', true);
    $('questionBox').focus();
    return;
  }
  let evidence;
  try { evidence = await Promise.all(entries.map(entry => entry.result)); }
  catch { return; }
  if (debugTurn !== turn || state.generating || entries.some(entry => !pendingScreens.includes(entry))) return;
  const original = turn.sourceImages || turn.images;
  const prior = evidence.length ? [{ images: original, answer: turn.answer.slice(0, 80000) }] : [];
  const instruction = [
    'Debug the previous solution for this same problem. Identify the cause, give a minimal correction and include a regression example.',
    evidence.length && 'The current screenshots show new debugging evidence. The earlier screenshots show the original problem.',
    question.slice(0, 5000),
    !evidence.length && 'Previous solution:\n' + turn.answer.slice(0, 6500),
  ].filter(Boolean).join('\n');
  const engine = $('screenTextOnly').checked ? 'deepseek-screen' : 'deepseek-image';
  const { transcript } = continuedScreenDialogue(turn, state.history);
  recordTypedTurn(question);
  startScreenTurn(entries, evidence.length ? evidence : original, engine, instruction, transcript, prior, turn);
}
async function solveScreenProblem(supplement = manualWorkspaceQuestion()){
  const entries=pendingScreens.slice();
  if(!entries.length || state.generating)return;
  let images;
  try{images=await Promise.all(entries.map(entry=>entry.result));}catch{return;}
  if(entries.some(entry=>!pendingScreens.includes(entry)) || state.generating)return;
  const engine=$('screenTextOnly').checked?'deepseek-screen':'deepseek-image';
  recordTypedTurn(supplement);
  startScreenTurn(entries,images,engine,supplement,buildRecentDialogue(15),screenHistory.filter(t=>t.engine===engine).slice(-2));
}
function restoreReviewedTurn(request){
  const turn=request?.replace;
  if(!turn || state.reqId!==request.reqId)return;
  turn.reqId=state.reqId;displayedScreenTurn=turn;
  $('answer').textContent=turn.answer;
  formatAnswer(turn.answer,$('answerFormatted'));$('answerFormatted').hidden=false;
  $('retryPixels').hidden=turn.engine!=='deepseek-screen' || !!screenProblem;
}
function screenFollowUpContext(){
  const turn=displayedScreenTurn;
  if(!turn || turn.reqId!==state.reqId)return null;
  const question=manualWorkspaceQuestion();
  const {hasNewSpeech,transcript}=continuedScreenDialogue(turn,state.history);
  return question || hasNewSpeech ? {turn,question,transcript,hasNewSpeech} : null;
}

function followUpScreen(){
  const context=screenFollowUpContext();
  if(!context || state.generating)return false;
  const {turn,question,transcript}=context;
  const engine=$('screenTextOnly').checked?'deepseek-screen':turn.engine;
  recordTypedTurn(question);
  const prompt=['Follow up on the same source pages using the latest constraints.',question,'Previous answer:',turn.answer.slice(0,6500)].filter(Boolean).join('\n');
  startScreenTurn([],turn.images,engine,prompt,transcript,screenHistory.filter(t=>t!==turn && t.engine===engine).slice(-2),turn);
  return true;
}
window.api.onAnswerDone(({reqId,aborted})=>{
  if (localSubmission?.reqId === reqId) {
    const {images} = localSubmission;
    localSubmission = undefined;
    if (!aborted && state.reqId === reqId && $('answer').textContent) {
      for (const image of images) {
        const index = codingImages.indexOf(image);
        if (index !== -1) codingImages.splice(index, 1);
      }
      renderCodingImages();
    }
  }
  const turn=screenAnswer;
  if(!turn || turn.reqId!==reqId)return;
  if(!aborted && state.reqId===reqId && $('answer').textContent){
    const {entries,images,engine,supplement,transcript,replace,lastFinal,debugPrevious}=turn;
    const sourceImages = replace ? replace.sourceImages || replace.images : images;
    displayedScreenTurn={images,sourceImages,engine,supplement,transcript,lastFinal,debugPrevious,answer:$('answer').textContent,reqId};
    if(replace)screenHistory=screenHistory.filter(t=>t!==replace);
    screenHistory=[...screenHistory,displayedScreenTurn].slice(-3);
    pendingScreens=pendingScreens.filter(e=>!entries.includes(e));
    renderPendingScreenshot();
    $('retryPixels').hidden=engine!=='deepseek-screen' || !!screenProblem;
  }else restoreReviewedTurn(turn);
  screenAnswer=undefined;
  renderAnswerSource();
});
window.api.onAnswerError(({reqId})=>{
  if (localSubmission?.reqId === reqId) localSubmission = undefined;
  if(reqId!==screenAnswer?.reqId)return;
  $('retryPixels').hidden=screenAnswer.engine!=='deepseek-screen' || !screenProblem;
  restoreReviewedTurn(screenAnswer);
  screenAnswer=undefined;
  renderAnswerSource();
});
$('retryPixels').onclick=async()=>{
  if(state.generating || debugTurn)return;
  $('screenImage').checked=true;$('screenImage').onchange();
  if(pendingScreens.length)return solveScreenProblem();
  const turn=displayedScreenTurn;
  if(turn?.reqId===state.reqId && turn.engine==='deepseek-screen')
    startScreenTurn([],turn.images,'deepseek-image',turn.supplement,turn.transcript,turn.debugPrevious ?? screenHistory.filter(t=>t!==turn && t.engine==='deepseek-image').slice(-2),turn,turn.lastFinal);
};
async function loadCaptureDisplays(){
  const select = $('gearDisplay');
  try {
    const [displays,settings]=await Promise.all([window.api.captureDisplays(),window.api.getSettings()]);
    const value=settings.captureDisplay || 'primary';
    select.replaceChildren(new Option(uiText('Primary display'),'primary'),
      ...displays.map(d=>new Option(d.name+(d.primary ? uiText(' (primary)') : ''),d.id)));
    if (![...select.options].some(o=>o.value===value)) select.add(new Option(uiText('Disconnected display'),value));
    select.value=value;
  } catch (error) {
    toast(error.message, true);
  }
}
$('gearDisplay').onchange = async () => {
  const select = $('gearDisplay');
  try {
    const settings = await window.api.saveSettings({captureDisplay:select.value});
    select.value = settings.captureDisplay;
  } catch (error) {
    toast(error.message, true);
    await loadCaptureDisplays();
  }
};
function openCoding() {
  if ($('endDialog').open) return;
  if (!inSession && !writtenAccessActive) return openPracticeWorkspace('written').catch(error => toast(error.message, true));
  if (!inSession) setWorkspaceMode('written');
  updateEngine();
  const worksheet = $('codingDialog');
  if (panel !== 'chat') showPanel('chat');
  if (!worksheet.open) worksheet.show();
  $('gearWritten').setAttribute('aria-pressed', 'true');
  $('gearInterview').setAttribute('aria-pressed', 'false');
  renderAnswerSource();
  $('codingPrompt').focus();
}
$('expandSolution').onclick = () => {
  const answer=$('answer').textContent;
  if (!answer || state.generating || debugTurn) return;
  const question = ['Review the preceding solution. Verify assumptions, work an example and explain edge cases. For coding problems include a corrected implementation if needed.',
    $('questionBox').value, answer].join('\n');
  const turn=displayedScreenTurn;
  if(turn && turn.reqId===state.reqId){
    const instruction=['Recheck the source material independently. Verify labels, numbers and the answer.',turn.supplement,question].filter(Boolean).join('\n').slice(0,12000);
    const engine=$('screenTextOnly').checked?'deepseek-screen':turn.engine;
    const {transcript}=continuedScreenDialogue(turn,state.history);
    startScreenTurn([],turn.images,engine,instruction,transcript,screenHistory.filter(t=>t!==turn && t.engine===engine).slice(-2),turn);
  } else if ($('codingEngine').value === 'ollama') {
    startCodingAnswer('Review solution',{engine:'ollama',question,model:$('visionModel').value.trim(),images:codingImages.slice()});
  } else startCodingAnswer('Review solution',{engine:'deepseek',question});
};
function updateEngine() {
  const local = $('codingEngine').value === 'ollama';
  $('captureBtn').hidden = !local;
  $('codingImages').hidden = !local;
  $('visionModelLabel').hidden = !local;
  $('screenModeSetting').hidden = local || !navigator.platform.startsWith('Win');
  updateWorksheetCount();
}
function advancedStatus(key = 'Changes save automatically') {
  $('advancedStatus').textContent = uiText(key);
  $('advancedStatus').classList.toggle('warning', key !== 'Changes save automatically');
}
function saveAdvancedSetting(key, value) {
  try {
    localStorage.setItem(key, value);
    advancedStatus();
  } catch {
    advancedStatus('Could not save settings. Please try again.');
  }
}
const engineSelect = $('codingEngine');
const modelName = $('visionModel');
engineSelect.value = localStorage.getItem('worksheet-engine') === 'ollama' ? 'ollama' : 'deepseek';
modelName.value = localStorage.getItem('worksheet-model') || modelName.defaultValue;
engineSelect.onchange = () => {
  if (capturing || pendingScreens.length || codingImages.length) {
    engineSelect.value = codingImages.length || capturing ? 'ollama' : 'deepseek';
    advancedStatus('Submit or remove screenshots before switching services.');
    return;
  }
  // Do not reuse screenshots or follow-up context across services.
  clearScreenProblem();
  saveAdvancedSetting('worksheet-engine', engineSelect.value);
  updateEngine();
};
modelName.oninput = () => {
  if (modelName.value.trim()) saveAdvancedSetting('worksheet-model', modelName.value.trim());
  else advancedStatus('Enter a local model name.');
};
modelName.onblur = () => {
  if (!modelName.value.trim()) {
    modelName.value = localStorage.getItem('worksheet-model') || modelName.defaultValue;
    advancedStatus();
  } else modelName.value = modelName.value.trim();
};
updateEngine();
function renderCodingImages() {
  updateWorksheetCount();
  $('codingImages').replaceChildren(...codingImages.map((data, index) => {
    const item = document.createElement('button');
    item.title = 'Remove screenshot ' + (index + 1);
    const image = document.createElement('img');
    image.src = 'data:image/jpeg;base64,' + data;
    image.width = 140;
    image.alt = item.title;
    item.append(image);
    item.onclick = () => { codingImages.splice(index, 1); renderCodingImages(); };
    return item;
  }));
}
let capturing = false;
async function captureCoding() {
  if ($('endDialog').open) return;
  if (!inSession && !writtenAccessActive) {
    await openPracticeWorkspace('written').catch(error => toast(error.message, true));
    if (!writtenAccessActive) return;
  }
  if ($('codingEngine').value !== 'ollama') {
    openCoding();
    $('codingStatus').textContent = uiText('Type or paste the problem in the worksheet.');
    return;
  }
  if (capturing) return;
  capturing = true;
  try {
    if (codingImages.length >= 3) throw new Error('Remove a screenshot before capturing another.');
    codingImages.push(await window.api.capturePractice());
    renderCodingImages();
    $('codingStatus').textContent = '';
  } catch (error) { $('codingStatus').textContent = screenshotError(error); }
  finally { capturing = false; openCoding(); }
}
$('captureBtn').onclick = captureCoding;
window.api.onCapturePractice(captureCoding);
$('openWorksheet').onclick = openCoding;
$('backToInterview').onclick = () => {
  if (state.generating) return;
  clearScreenProblem();
  $('answerSource').value = 'auto';
  clearQuestionInput();
  showTranscript(false);
  const replies = $('chatHistory').querySelectorAll('.prior-reply');
  replies[replies.length - 1]?.scrollIntoView({block:'start'});
  $('questionBox').focus({preventScroll:true});
};
$('codingDialog').addEventListener('close', () => {
  $('gearWritten').setAttribute('aria-pressed', String(workspaceMode === 'written'));
  $('gearInterview').setAttribute('aria-pressed', String(workspaceMode === 'interview'));
  renderAnswerSource();
});
$('closeCoding').onclick = () => {
  $('codingDialog').close();
  if (workspaceMode === 'written') $('openWorksheet').focus();
};
$('codingDialog').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  event.preventDefault();
  $('closeCoding').click();
});
$('analyzeBtn').onclick = () => {
  const prompt = $('codingPrompt').value.trim();
  const engine = $('codingEngine').value;
  const images = engine === 'ollama' ? codingImages.slice() : [];
  if (!images.length && !prompt) {
    $('codingStatus').textContent = uiText('Add a screenshot or enter a problem.');
    return;
  }
  const question = ['Solve in ' + $('gearCode').value, prompt].filter(Boolean).join('\n');
  $('codingDialog').close();
  $('questionBox').value = prompt;
  startCodingAnswer(prompt || uiText('Screenshot question'), { engine, question, model: $('visionModel').value.trim(), images });
};
function startCodingAnswer(label, request) {
  beginChatTurn(label, true);
  state.reqId++;
  state.answerSnapshot = state.questions.snapshot(state.reqId, label, null, activePractice?.id);
  renderAnswerSource();
  state.generating = true;
  updateCounter('');
  setAnswerGenerating(true);
  localSubmission = request.engine === 'ollama' && request.images.length
    ? {reqId:state.reqId,images:request.images} : undefined;
  window.api.localCoding({ reqId: state.reqId, language: $('gearCode').value, ...request });
}
function openPracticeExample(id) {
  const example = practiceExamples.find(item => item.id === id);
  if (!example) return;
  $('codingPrompt').value = practicePrompt(example, interfaceLanguage);
  codingImages.length = 0;
  renderCodingImages();
  openCoding();
  $('codingPrompt').focus();
  $('codingPrompt').setSelectionRange(0,0);
  $('codingPrompt').scrollTop = 0;
}
