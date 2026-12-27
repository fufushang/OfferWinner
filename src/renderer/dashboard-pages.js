'use strict';
/* global renderPhoneTools */
const detail = document.querySelector('#detail');
const pageParams=new URLSearchParams(location.search);
const webDashboard=location.protocol!=='file:';
document.body.classList.toggle('desktop-dashboard', !webDashboard);
const releaseOrigin=webDashboard ? location.origin : pageParams.get('releaseOrigin');
for (const anchor of document.querySelectorAll('[data-download]'))anchor.href=releaseOrigin+'/downloads/'+anchor.dataset.download;
if (webDashboard) document.querySelector('#dashboardChecks').onclick=()=>window.dashboardAccount.help();
function el(tag, text, cls) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (cls) item.className = cls;
  return item;
}
function link(label, path) {
  const item = el('a',label,'action');
  item.href = path.startsWith('#') ? path : releaseOrigin + path;
  if (!path.startsWith('#')) { item.target = '_blank'; item.rel = 'noreferrer'; }
  return item;
}
function button(label, action) {
  const item = el('button',label);
  item.onclick = action;
  return item;
}
function modal(...content) {
  const dialog = document.querySelector('#preview');
  dialog.classList.remove('practice-preview');
  dialog.removeAttribute('aria-labelledby');
  dialog.querySelector('div').replaceChildren(...content);
  if (!dialog.open) dialog.showModal();
}

function practiceCategory(value) {
  const names = {图论:'Graphs', 调试:'Debugging', 数组:'Arrays', 哈希表:'Hash tables', 栈:'Stacks',
    广度优先搜索:'Breadth-first search', 简单:'Easy', 中等:'Medium'};
  return webDashboard ? value : uiText(names[value] || value);
}

function practiceMeta(example) {
  const tags = el('div', '', 'practice-meta');
  tags.append(el('span', practiceCategory(example.topic)), el('span', practiceCategory(example.difficulty), 'practice-difficulty'));
  return tags;
}

const practiceDrafts = new Map();
function practiceEditor(example) {
  const editor = el('section', '', 'practice-editor');
  const draft = practiceDrafts.get(example.id) || { language: 'python', python: '', cpp: '' };
  practiceDrafts.set(example.id, draft);
  const languageLabel = el('label', uiText('Code language'));
  const language = el('select');
  language.append(new Option('Python 3', 'python'), new Option('C++17', 'cpp'));
  language.value = draft.language;
  languageLabel.append(language);
  const codeLabel = el('label', uiText('Your code'));
  const code = el('textarea');
  code.rows = 12;
  code.maxLength = 60000;
  code.spellcheck = false;
  code.placeholder = uiText('Write a complete program using the input and output format.');
  code.value = draft[draft.language];
  codeLabel.append(code);
  const resultPanel = el('div', '', 'answer-check practice-result');
  const status = el('div');
  status.setAttribute('role', 'status');
  resultPanel.append(status);
  resultPanel.hidden = true;
  const run = button(uiText('Run all samples'), async () => {
    run.disabled = language.disabled = code.readOnly = true;
    resultPanel.hidden = false;
    delete resultPanel.dataset.result;
    status.textContent = uiText('Running samples locally…');
    try {
      const result = await window.dashboardAccount.runPracticeSamples(example.id, language.value, code.value);
      resultPanel.dataset.result = renderAnswerCheckResult(status, result, language.value);
    } catch (error) {
      status.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, '');
    } finally {
      language.disabled = code.readOnly = false;
      run.disabled = !code.value.trim();
    }
  });
  const refresh = () => {
    run.disabled = !code.value.trim();
    resultPanel.hidden = true;
  };
  code.oninput = () => {
    draft[draft.language] = code.value;
    refresh();
  };
  language.onchange = () => {
    draft.language = language.value;
    code.value = draft[draft.language];
    refresh();
  };
  refresh();
  editor.append(el('h3', uiText('Try it yourself')), languageLabel, codeLabel, run, resultPanel);
  return editor;
}

function openExample(example) {
  const copy = localizedPracticeExample(example, webDashboard ? 'zh-CN' : interfaceLanguage);
  const title = el('h2', copy.title);
  title.id = 'practicePreviewTitle';
  const problem = el('section', '', 'practice-problem');
  const samples = el('details', '', 'practice-samples');
  samples.open = true;
  samples.append(el('summary', uiText('{count} samples', {count: example.samples.length})));
  for (const [index, item] of example.samples.entries()) {
    const group = el('div', '', 'practice-sample');
    const input = el('div');
    input.append(el('strong', uiText('Sample {number} · Input', {number: index + 1})), el('pre', item.input));
    const output = el('div');
    output.append(el('strong', uiText('Expected output')), el('pre', item.expected));
    group.append(input, output);
    samples.append(group);
  }
  const solution = el('details', '', 'practice-solution');
  solution.append(el('summary', uiText('View solution')), el('p', copy.answer), el('p', copy.complexity));
  problem.append(el('p', copy.prompt), el('h3', uiText('Input and output')), el('p', copy.io),
    el('h3', uiText('Constraints')), el('p', copy.constraints), solution, samples);
  const body = el('div', '', 'practice-body');
  body.append(problem);
  const desktopRunner = typeof window.dashboardAccount.runPracticeSamples === 'function';
  if (desktopRunner && navigator.platform.startsWith('Win')) {
    body.append(practiceEditor(example));
  } else {
    problem.append(el('p', uiText('Running samples requires the Windows app and a configured WSL runner.'), 'practice-note'));
  }
  const status = el('p', '', 'practice-note');
  status.setAttribute('role', 'status');
  const start = button(webDashboard ? '复制题目' : uiText('Open in written workspace'), async () => {
    try {
      if (webDashboard) {
        await navigator.clipboard.writeText(practicePrompt(example, 'zh-CN'));
        status.textContent = '已复制，可以粘贴到桌面编程工作区。';
      } else {
        if (await window.dashboardAccount.practice(example.id) === false) {
          throw new Error(uiText('Could not open the practice workspace.'));
        }
        document.querySelector('#preview').close();
      }
    } catch (error) { status.textContent = error.message; }
  });
  const content = el('div', '', 'practice-detail');
  content.lang = webDashboard ? 'zh-CN' : interfaceLanguage;
  content.append(title, practiceMeta(example), body, start, status);
  modal(content);
  const dialog = document.querySelector('#preview');
  dialog.classList.add('practice-preview');
  dialog.setAttribute('aria-labelledby', title.id);
  dialog.scrollTop = 0;
}
document.querySelector("#featuredPractice").onclick = () => openExample(practiceExamples.find(e => e.id === "buffer"));

function practiceFilter(label, values) {
  const field = el('label', label);
  const select = el('select');
  select.append(new Option(uiText('All'), ''), ...values.map(value => new Option(practiceCategory(value), value)));
  field.append(select);
  return { field, select };
}

function interviews() {
  const bank = el('div', '', 'practice-bank');
  bank.lang = webDashboard ? 'zh-CN' : interfaceLanguage;
  const filters = el('div', '', 'practice-filters');
  const topic = practiceFilter(uiText('Topic'), [...new Set(practiceExamples.map(example => example.topic))]);
  const difficulty = practiceFilter(uiText('Difficulty'), ['简单', '中等']);
  const count = el('span', '', 'practice-count');
  count.setAttribute('role', 'status');
  const grid = el('div', '', 'gallery practice-gallery');
  const render = () => {
    const matches = findPracticeExamples(topic.select.value, difficulty.select.value);
    count.textContent = uiText('{count} problems', {count: matches.length});
    grid.replaceChildren();
    for (const example of matches) {
      const copy = localizedPracticeExample(example, webDashboard ? 'zh-CN' : interfaceLanguage);
      const card = button('', () => openExample(example));
      card.className = 'practice-card';
      card.append(practiceMeta(example), el('strong', copy.title), el('small', copy.prompt));
      grid.append(card);
    }
    if (!matches.length) grid.append(el('p', uiText('No problems match these filters.')));
  };
  filters.append(topic.field, difficulty.field, count);
  topic.select.onchange = difficulty.select.onchange = render;
  bank.append(el('h1', uiText('Practice library')), filters, grid);
  detail.append(bank);
  render();
}
function versions() {
  const result=el('div');
  detail.append(button(uiText('Check for Windows updates'),async()=>{
    try{
      const release=await window.dashboardAccount.release();
      result.replaceChildren(el('p',(release.installed?uiText('Installed: {version}',{version:release.installed})+' · ':'')+uiText('Latest published: {version}',{version:release.version})),
        link('OfferWinner-Setup.exe','/downloads/windows-setup.exe'),
        link(uiText('Download ZIP'),'/downloads/offerwinner.zip'));
    }catch{result.textContent=uiText('Could not check for updates. Please try again.');}
  }),result);
  for (const latest of [true,false]) {
    const title = latest?'OfferWinner':uiText('OfferWinner · Screenshot Solve');
    const card = el('article','',latest?'version latest':'version');
    const menu = el('details');
    menu.append(el('summary',uiText('Download')));
    const releases=latest?[['Windows','windows-setup.exe']]:[[uiText('Windows legacy'),'windows-legacy']];
    for (const [label,slug] of releases) {
      menu.append(link(uiText('Get for {platform}',{platform:label}), '/downloads/'+slug));
    }
    card.append(el('strong',title),el('small',latest?'Windows x64':uiText('Prior Windows builds')),menu,el('p',latest?uiText('Desktop workspace, screenshot solving and account preferences.'):uiText('Restore the earlier portable app when needed.')));
    if (!latest) {
      const legacy = menu.lastElementChild;
      window.dashboardAccount.release().then(release=>{
        for (const row of release.history || []) {
          if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(row.version) || !/^[a-f0-9]{64}$/.test(row.sha256)) continue;
          const anchor = link('Windows '+row.version,'/downloads/windows-'+row.version);
          anchor.title = 'SHA-256: '+row.sha256;
          menu.insertBefore(anchor,legacy);
        }
      }).catch(()=>card.append(el('p',uiText('Release history unavailable. Reopen Previous versions to retry.'))));
    }
    detail.append(el('h2',latest?uiText('Latest Version'):uiText('Previous Version')),card);
  }
}
const demoPlans = {
  monthly: { name: 'Monthly Pro', price: '$299', period: 'per demo month', allowance: '1,000 demo credits', term: 'Expires after one month.' },
  lifetime: { name: 'Lifetime Pro', price: '$799', period: 'one-time demo price', allowance: 'Unlimited demo credits', term: 'No expiry.' },
};

async function checkout(plan, onConfirmed) {
  try {
    const order = await window.dashboardAccount.manage('demo-checkout',{plan,requestId:crypto.randomUUID()});
    const status = el('p', '', 'billing-status');
    status.setAttribute('role', 'status');
    const confirm = button(uiText('Activate demo plan'), async () => {
      confirm.disabled = true;
      status.textContent = '';
      try {
        await window.dashboardAccount.manage('demo-confirm',{order:order.order});
        document.querySelector('#preview').close();
        await onConfirmed();
      } catch(error) {
        status.textContent = error.message;
        confirm.disabled = false;
      }
    });
    const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: order.currency }).format(order.amountCents / 100);
    modal(el('h2', demoPlans[plan].name), el('p', amount + ' simulated · No charge'), confirm, status);
  } catch(error) { modal(el('p',error.message)); }
}

function pricing() {
  const heading = el('header', '', 'page-heading billing-heading');
  const title = el('div');
  title.append(el('h1', uiText('Billing')), el('p', 'Simulated billing. No payment is collected.'));
  heading.append(title, link('Back to practice', '#home'));
  const content = el('div');
  detail.append(heading, content);
  showBilling(content);
}
function changelog(){
  detail.append(el('h1','Changelog'),el('h2','1.12.0 · Windows'),el('p','Screenshot solutions follow the visible LeetCode editor language. Chinese captions keep 元素 together in collection terminology.'),el('h2','1.11.0 · Windows'),el('p','Check both Tencent Meeting audio inputs before an interview. Chinese captions preserve technical terms and keep split words together.'),el('h2','1.10.0 · Windows'),el('p','Spoken follow-ups and reviews keep the original screenshot and include new transcript turns.'),el('h2','1.9.0 · Windows'),el('p','Solve keeps spoken corrections and speaker turns in order.'),el('h2','1.8.0 · Windows'),el('p','Retry microphone or system audio independently during transcription.'),el('h2','1.7.0 · Windows'),el('p','Three guided coding examples and local practice totals.'),el('h2','1.6.0 · Windows'),el('p','Automatic release history and support conversations.'),el('h2','1.5.0 · Windows'),el('p','Web accounts, password reset by email and startup updates.'));
  detail.append(el('h2','1.4.0 · Windows'),el('p','Consistent screenshot follow-ups and English practice reviews with DeepSeek.'),el('h2','1.3.0 · Windows'),el('p','Multi-page screenshot solving, image review, display selection and per-channel audio status.'),el('h2','1.2.0 · Windows'),el('p','Device checks, account recovery and synchronized preferences.'),el('h2','1.1.0'),el('p','Screenshot previews, interview context and language preferences for Solve.'));
}
function accountForm(action) {
  const form=el('form'),password=el('input'),replacement=el('input'),message=el('p');
  for(const input of [password,replacement]) { input.type='password'; input.required=true;input.maxLength=128; }
  password.placeholder='Current password';password.autocomplete='current-password';
  replacement.placeholder='New password (10–128 characters)';replacement.minLength=10;replacement.autocomplete='new-password';
  const change=action==='change-password',submit=el('button',change?'Save new password':'Permanently delete this account');
  form.append(password);
  if(change) form.append(replacement);
  form.append(submit,message);
  form.onsubmit=async event=>{
    event.preventDefault();submit.disabled=true;
    try {
      await window.dashboardAccount.manage(action,{password:password.value,...(change && {newPassword:replacement.value})});
      if(!change && !webDashboard) window.close(); else if(change) modal(el('p','Password updated.'));
    } catch(error){message.textContent=error.message;submit.disabled=false;}
  };
  modal(el('h2',change?'Change password':'Delete account'),form);
}
function renderBillingHistory(history) {
  const section = el('section', '', 'billing-section');
  section.append(el('h2', 'Recent demo orders'));
  if (!Array.isArray(history) || !history.length) {
    section.append(el('p', Array.isArray(history) ? 'No confirmed demo orders yet.' : 'Order history is unavailable on this account server.'));
    return section;
  }
  const table = el('table', '', 'billing-history');
  const headings = table.createTHead().insertRow();
  for (const label of ['Plan', 'Confirmed', 'Charge']) {
    const cell = el('th', label);
    cell.scope = 'col';
    headings.append(cell);
  }
  const body = table.createTBody();
  for (const order of history) {
    const row = body.insertRow();
    for (const value of [
      demoPlans[order.plan]?.name || order.plan,
      new Date(order.confirmedAt * 1000).toLocaleString(),
      'No charge',
    ]) row.append(el('td', value));
  }
  section.append(table);
  return section;
}

async function showBilling(content, message = '') {
  const status = el('p', 'Loading billing…', 'billing-status');
  status.setAttribute('role', 'status');
  content.replaceChildren(status);
  try {
    const state = await window.dashboardAccount.manage('billing');
    if (!content.isConnected) return;
    const plan = demoPlans[state.plan];
    const summary = el('section', '', 'billing-summary');
    const overview = el('div');
    overview.append(el('h2', uiText('Current plan')), el('strong', plan?.name || 'Free', 'billing-plan-name'),
      el('p', state.credits === null ? 'Unlimited demo credits' : state.credits + ' demo credits remaining'));
    if (state.expires) overview.append(el('p', 'Expires ' + new Date(state.expires * 1000).toLocaleDateString()));
    summary.append(overview);
    if (plan) {
      const requestId = crypto.randomUUID();
      const use = button(uiText('Simulate one use'), async () => {
        use.disabled = true;
        status.textContent = '';
        try {
          await window.dashboardAccount.manage('demo-usage', { requestId });
          await showBilling(content, 'Demo usage recorded.');
        } catch (error) {
          status.textContent = error.message;
          use.disabled = false;
        }
      });
      use.disabled = state.credits === 0;
      summary.append(use);
    }
    const plans = el('section', '', 'billing-section');
    const grid = el('div', '', 'billing-plans');
    for (const [id, offer] of Object.entries(demoPlans)) {
      const card = el('article', '', 'billing-offer');
      const price = el('p', '', 'billing-price');
      price.append(el('strong', offer.price), el('span', offer.period));
      const current = state.plan === id;
      const unavailable = state.plan === 'lifetime' && !current;
      if (current) card.classList.add('billing-current');
      const activate = button(current ? 'Current plan' : unavailable ? 'Lifetime plan active' : 'Try demo plan', async () => {
        activate.disabled = true;
        try { await checkout(id, () => showBilling(content, 'Demo plan activated.')); }
        finally { activate.disabled = false; }
      });
      activate.disabled = current || unavailable;
      card.append(el('h3', offer.name), price, el('p', offer.allowance), el('p', offer.term), activate);
      grid.append(card);
    }
    plans.append(el('h2', uiText('Demo plans')), grid);
    const support = el('section', '', 'billing-section billing-support');
    support.append(el('h2', 'Billing help'), button(uiText('Contact support'), showSupport));
    content.append(summary, plans, renderBillingHistory(state.history), support);
    status.textContent = message;
  } catch (error) {
    status.textContent = error.message;
    content.append(button('Retry', () => showBilling(content)));
  }
}
function setDashboardDisplayName(name) {
  document.querySelector('#dashboardHeading').textContent = name;
}

function formatDashboardShortcut(binding, platform) {
  return binding.replace(/^Mod\+/, platform === 'darwin' ? '⌘+' : 'Ctrl+');
}

function renameApplication() {
  const form = el('form', '', 'preference-form rename-form');
  const label = el('label', uiText('Application name'));
  const input = el('input');
  input.maxLength = 48;
  input.value = document.querySelector('#dashboardHeading').textContent;
  label.append(input);
  const status = el('p');
  status.setAttribute('role', 'status');
  const save = el('button', 'Save name');
  save.type = 'submit';
  const reset = button('Restore default name', () => updateName(''));
  reset.type = 'button';
  async function updateName(name) {
    save.disabled = reset.disabled = input.disabled = true;
    status.textContent = '';
    try {
      const updated = await window.dashboardAccount.displayName(name);
      input.value = updated;
      setDashboardDisplayName(updated);
      status.textContent = 'Application name saved.';
    } catch (error) { status.textContent = error.message; }
    finally { save.disabled = reset.disabled = input.disabled = false; }
  }
  form.onsubmit = event => { event.preventDefault(); return updateName(input.value); };
  const actions = el('div', '', 'preference-actions');
  actions.append(save, reset);
  form.append(label, el('p', uiText('The name appears on this device in Home and the desktop window titles.')), actions, status);
  detail.append(el('h1', uiText('Rename Application')), form);
}

async function personalization(section) {
  const form=el('form','','preference-form'), status=el('p');
  status.setAttribute('role', 'status');
  detail.append(form);
  const info=await window.dashboardAccount.preferences().catch(e=>{status.textContent=e.message;form.append(status);});
  if(!info || !form.isConnected)return;
  const labels=section === 'shortcuts' ? {} : {answerLanguage:'Answer language',codeLanguage:'Code language',sttLanguage:'Meeting audio language'};
  const names={auto:'Follow the question',en:'English',zh:'Chinese','en-US':'English',multi:'Multilingual',ja:'Japanese',ko:'Korean',es:'Spanish',fr:'French',de:'German',pt:'Portuguese',ru:'Russian',hi:'Hindi'};
  const values={...info.values};
  const keys={...info.schema.shortcuts,...values.shortcuts};
  let languageSelect;
  if (!webDashboard && section === 'language') {
    const label = el('label', uiText('Interface language'));
    languageSelect = el('select');
    languageSelect.id = 'interfaceLanguageSelect';
    languageSelect.append(new Option('English', 'en'), new Option('简体中文', 'zh-CN'));
    languageSelect.value = interfaceLanguage;
    label.append(languageSelect);
    form.append(label);
  }
  for(const [field,title] of Object.entries(labels)){
    const label=el('label',uiText(title)), select=el('select');
    select.dataset.preferenceField = field;
    for(const v of info.schema[field])select.add(new Option(uiText(names[v]||v),v));
    select.value=values[field];select.onchange=()=>{values[field]=select.value;};label.append(select);form.append(label);
  }
  if (section !== 'language') {
    if (!section) form.append(el('h3',uiText('Keyboard shortcuts')));
    form.append(el('p',uiText('Select a shortcut, then press the new combination.')));
  }
  const shortcutLabels = {
    solve: 'Solve', reset: 'New question', capture: 'Take screenshot', visibility: 'Show or hide workspace',
    Up: 'Move up', Down: 'Move down', Left: 'Move left', Right: 'Move right',
    'scroll-up': 'Scroll up',
    'scroll-down': 'Scroll down', session: 'Begin or end session',
  };
  const keyInputs=new Map();
  const display=k=>formatDashboardShortcut(k, info.platform);
  const advancedKeys = el('details', '', 'shortcut-options');
  advancedKeys.append(el('summary', uiText('Navigation shortcuts')));
  for(const [action,key] of section === 'language' ? [] : Object.entries(keys)){
    const label=el('label',uiText(shortcutLabels[action] || action)),input=el('input');input.readOnly=true;input.value=display(key);keyInputs.set(action,input);
    input.dataset.shortcutAction = action;
    input.onkeydown=e=>{
      if(['Tab','Escape'].includes(e.key))return;
      e.preventDefault();
      const base=e.code==='Backslash'?'\\':e.key.replace(/^Arrow/,'');
      const k=base.length===1?base.toUpperCase():base;
      if(!/^(?:[A-Z0-9]|Up|Down|Left|Right|Enter|\\)$/.test(k))return;
      if(!(e.ctrlKey||e.metaKey||e.altKey) || (e.altKey&&(e.ctrlKey||e.metaKey))){status.textContent=uiText('Use Ctrl/Command or Alt, optionally with Shift.');return;}
      const next=(e.altKey?'Alt':'Mod')+(e.shiftKey?'+Shift':'')+'+'+k;
      keys[action]=next;input.value=display(next); status.textContent='';
    };
    label.append(input);
    if (!webDashboard) {
      const warning = el('small', uiText('Unavailable — choose another key'), 'shortcut-warning');
      warning.dataset.shortcutWarning = action;
      warning.hidden = !info.conflicts.includes(action);
      label.append(warning);
    }
    const navigation = ['Up','Down','Left','Right','scroll-up','scroll-down'].includes(action);
    (section === 'shortcuts' && navigation ? advancedKeys : form).append(label);
  }
  if (section === 'shortcuts' && advancedKeys.children.length > 1) form.append(advancedKeys);
  const reset=button(uiText('Restore default shortcuts'),()=>{Object.assign(keys,info.schema.shortcuts);for(const [a,input] of keyInputs)input.value=display(keys[a]);});
  reset.type='button';const save=el('button',uiText('Save preferences'));save.type='submit';
  const actions = el('div', '', 'preference-actions');
  actions.append(save);
  if (section !== 'language') actions.append(reset);
  form.append(actions,status);
  if (!webDashboard && section === 'shortcuts') {
    const requested = location.hash.split('/')[1];
    const input = keyInputs.get(requested);
    if (input) {
      const group = input.closest('details');
      if (group) group.open = true;
      input.focus();
    }
  }
  form.onsubmit=async e=>{
    e.preventDefault();save.disabled=true;
    status.textContent = '';
    try{
      const patch=Object.fromEntries(Object.keys(labels).filter(k=>info.values[k]!==values[k]).map(k=>[k,values[k]]));
      const initialKeys={...info.schema.shortcuts,...info.values.shortcuts};
      if(Object.keys(keys).some(k=>initialKeys[k]!==keys[k]))patch.shortcuts={...keys};
      if(Object.keys(patch).length) await window.dashboardAccount.savePreferences(patch);
      Object.assign(info.values,patch);
      if (languageSelect && languageSelect.value !== interfaceLanguage) {
        await window.dashboardAccount.setInterfaceLanguage(languageSelect.value);
      }
      status.textContent=uiText('Preferences saved.');
    }
    catch(err){status.textContent=err.message;}finally{save.disabled=false;}
  };
}
function profile(selected='Your Account') {
  detail.replaceChildren(el('h1',webDashboard ? 'Profile' : uiText('Account settings')));
  if (webDashboard) {
    const tabs=el('div','','tabs');
    for(const name of ['Your Account','Preferences','Billing','Affiliate']) {
      const tab=button(name,()=>{ if (name === 'Billing') location.hash = '#pricing'; else profile(name); });
      tab.setAttribute('aria-pressed',String(name===selected)); tabs.append(tab);
    }
    detail.append(tabs);
  }
  if(selected==='Your Account') {
    const account=el('section','','fields');
    if (webDashboard) account.append(el('b',visitor[0],'avatar'));
    const form=el('div');
    for(const [label,value] of [['Name',visitor],['Email',visitorEmail]]) {
      const field=el('label',uiText(label)), input=el('input');
      input.value=value; input.readOnly=true; field.append(input); form.append(field);
    }
    for(const text of ['Change Password','Delete Account','Log Out']) {
      if (text==='Log Out') {
        form.append(button(uiText(text),async()=>{
          try { await window.dashboardAccount.logout(); }
          catch(error) { modal(el('p',error.message)); }
        }));
      } else {
        form.append(button(uiText(text),()=>accountForm(text==='Change Password'?'change-password':'delete-account')));
      }
    }
    account.append(form); detail.append(account);
  } else if(selected==='Preferences'){personalization();
  } else {
    location.hash='#affiliate';
  }
}
function renderPage(key) {
  detail.className=key;
  detail.replaceChildren();
  if(key==='profile') profile(webDashboard && location.hash==='#profile/preferences'?'Preferences':'Your Account');
  else if (key === 'affiliate') window.showPartnerWallet(detail, window.dashboardAccount.manage, releaseOrigin, null, document.documentElement.lang === 'en' && pageParams.has('interfaceLanguage'));
  else if (key === 'audio-devices') renderDashboardAudio();
  else if (key === 'phone-tools') renderPhoneTools();
  else if (key === 'preparations') showInterviewPreparations();
  else if (key === 'shortcuts' || key === 'language') {
    detail.append(el('h1', uiText(key === 'shortcuts' ? 'Shortcuts' : 'Language')));
    personalization(key);
  } else ({interviews,versions,pricing,changelog,rename:renameApplication,sessions:showDashboardSessions,materials:showDashboardMaterials})[key]();
}
const ticketStates={open:'Open',in_progress:'In progress',resolved:'Resolved'};
async function showSupport(){
  try{
    const {tickets}=await window.dashboardAccount.manage('support');
    const message=el('textarea');message.maxLength=1000;message.placeholder='Describe your issue';
    const send=button('Submit support ticket',async()=>{
      send.disabled=true;
      try {
        await window.dashboardAccount.manage('support-ticket',{message:message.value});
        await showSupport();
      } catch(error){send.disabled=false;status.textContent=error.message;}
    });
    const status=el('p');status.setAttribute('role','status');
    modal(el('h2',uiText('Support')),message,send,status,...tickets.map(ticket=>{
      const item=button(ticket.id+' · '+(ticketStates[ticket.status] || 'Open')+' · '+ticket.message,()=>showTicket(ticket));
      item.className='ticket-row';return item;
    }));
  } catch(error){modal(el('p',error.message));}
}
function showTicket(ticket){
  const reply=el('textarea'), status=el('p');
  reply.maxLength=1000;reply.placeholder='Reply to this ticket';
  let requestId=crypto.randomUUID();
  reply.oninput=()=>{requestId=crypto.randomUUID();};
  const send=button('Send reply',async()=>{
    send.disabled=reply.disabled=true;
    try{
      await window.dashboardAccount.manage('support-reply',{id:ticket.id,message:reply.value,requestId});
      await showSupport();
    }catch(error){status.textContent=error.message;send.disabled=reply.disabled=false;}
  });
  const entries=(ticket.events||[]).map(event=>{
    const item=el('section');
    item.append(el('strong',(event.actor==='support'?'Support':'You')+' · '+ticketStates[event.status]),el('small',new Date(event.created*1000).toLocaleString()));
    if(event.message)item.append(el('p',event.message));
    return item;
  });
  modal(el('h2','Ticket '+ticket.id),el('strong',ticketStates[ticket.status]||'Open'),el('p',ticket.message),
    ...entries,reply,send,status,button('Back to support',showSupport));
}
document.querySelector('#support').onclick=showSupport;
