'use strict';

function resourceSection(title) {
  const section = el('section', '', 'dashboard-resource');
  const status = el('p', '', 'resource-status');
  status.setAttribute('role', 'status');
  detail.append(el('h1', uiText(title)), section, status);
  return { section, status };
}

function resourceLabel(title, control) {
  const label = el('label', '', 'resource-field');
  label.append(el('span', uiText(title)), control);
  return label;
}

async function resourceAction(control, status, action) {
  control.disabled = true;
  status.textContent = '';
  try { await action(); }
  catch (error) { status.textContent = uiText(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'')); }
  finally { control.disabled = false; }
}

function showDashboardSessions() {
  const journal=window.dashboardAccount.journal, t=uiText;
  const shell=el('div','','journal-layout'), sidebar=el('section','','journal-index');
  const rows=el('div'), panel=el('section','','journal-detail'), status=el('p','','resource-status');
  status.setAttribute('role','status');
  sidebar.append(el('h1',t('Sessions')),rows);
  shell.append(sidebar,panel);
  detail.append(shell,status);
  const settings=el('dialog'), close=button(t('Done'),()=>settings.close());
  settings.setAttribute('aria-label',t('Local recording settings'));
  let items=[], selected=null, session=null, recordingId='', tab='', loading=0, listing=0, pending=null;
  const clock=new Intl.DateTimeFormat(interfaceLanguage,{hour:'2-digit',minute:'2-digit'});
  const calendar=new Intl.DateTimeFormat(interfaceLanguage,{year:'numeric',month:'short',day:'numeric'});
  const time=(value,formatter=clock)=>Number.isFinite(Date.parse(value)) ? formatter.format(new Date(value)) : '—';
  const mode=item=>t(item.mode==='phone'?'Phone interview':item.mode==='written'?'Written practice':item.mode==='silent'?'Interview without audio':'Interview');
  const title=item=>item.title || mode(item);
  const fail=error=>{status.textContent=error.message;};
  const recordingState=el('p');
  const record=button('',async()=>{
    record.disabled=true;
    try {
      const previous=recordingId;
      await journal(previous?'finish':'start');
      await refresh(previous || undefined,true);
    } catch(error){fail(error);}
    finally {record.disabled=false;}
  });
  record.id='dashboardRecordPractice';
  record.disabled=true;
  settings.append(el('h2',t('Local recording settings')),recordingState,record,close);
  detail.append(settings);
  document.querySelector('#journalSettings').onclick=()=>settings.showModal();

  function renderList() {
    rows.replaceChildren();
    let day='';
    for (const item of items) {
      const group=time(item.startedAt,calendar);
      if (group!==day) {rows.append(el('h3',group));day=group;}
      const row=button('',()=>{shell.dataset.mobile='detail';return select(item.id);});
      row.dataset.sessionId=item.id;
      row.setAttribute('aria-current',String(item.id===selected));
      const duration=Math.max(0,Math.round((Date.parse(item.endedAt)-Date.parse(item.startedAt))/60000));
      const stateLabel=item.endedAt ? t('{minutes} min',{minutes:duration}) : t('Recording in progress');
      row.append(el('strong',title(item)),el('small',time(item.startedAt)+' · '+stateLabel));
      rows.append(row);
    }
    if (!items.length) rows.append(el('p',t('No saved sessions.')),button(t('Local recording settings'),()=>settings.showModal()));
  }
  async function refresh(preferred, afterRecording=false) {
    const revision=++listing;
    const data=await journal('list');
    if (revision!==listing || !shell.isConnected) return;
    items=data.sessions; recordingId=data.recordingId;
    record.disabled=false;
    record.textContent=t(recordingId?'Finish saved session':'Start saving locally');
    recordingState.textContent=t(recordingId?'Recording in progress':'Local saving is off.');
    const wanted=preferred || (afterRecording && recordingId) || selected;
    await select(items.some(s=>s.id===wanted)?wanted:items[0]?.id);
  }
  async function select(id) {
    const revision=++loading;
    selected=id; session=null; tab=''; status.textContent='';
    renderList();panel.replaceChildren();
    if (!id) return;
    panel.append(el('p',t('Loading…')));
    try {
      const result=await journal('session',id);
      if (revision!==loading || !shell.isConnected) return;
      session=result;
      tab=session.report?'report':'events';
      renderDetail();
    } catch(error){if (revision===loading) {panel.replaceChildren();fail(error);}}
  }
  function renderDetail(focusIndex) {
    const item=items.find(s=>s.id===selected);
    if (!item || !session) return;
    panel.replaceChildren();
    const id=item.id;
    const back=button(t('Back to sessions'),()=>{shell.dataset.mobile='list';rows.querySelector('[aria-current=true]')?.focus();});
    back.className='journal-back';
    const header=el('header'), heading=el('div');
    const end=item.endedAt ? (time(item.endedAt,calendar)===time(item.startedAt,calendar)?'':time(item.endedAt,calendar)+' ')+time(item.endedAt) : t('Recording in progress');
    heading.append(el('h2',title(item)),el('p',time(item.startedAt,calendar)+' '+time(item.startedAt)+'–'+end+' · '+mode(item)));
    const exportButton=button(t('Export Markdown'),async()=>{
      exportButton.disabled=true;
      try {const file=await journal('export',id,'md');if(selected===id && panel.isConnected) downloadPractice(file);}
      catch(error){if(id===selected)fail(error);}
      finally {exportButton.disabled=false;}
    });
    exportButton.id='dashboardExportPractice';
    const remove=button(t('Delete session'),async()=>{
      const name=title(item)+' · '+time(item.startedAt,calendar)+' '+time(item.startedAt);
      if(!window.confirm(t('Delete {name}, including its transcript and AI review? This cannot be undone.',{name})))return;
      remove.disabled=true;
      try {
        await journal('delete',id);
        if(!shell.isConnected)return;
        if(selected===id)shell.dataset.mobile='list';
        await refresh();
        if(shell.isConnected)status.textContent=t('Session deleted.');
      } catch(error){fail(error);remove.disabled=id===recordingId;}
    });
    remove.id='dashboardDeleteSession';
    remove.disabled=id===recordingId;
    if(remove.disabled)remove.title=t('Finish recording before deleting this session.');
    const actions=el('div','','resource-actions');
    actions.append(exportButton,remove);
    if (item.endedAt) actions.append(button('邀请赚钱 · 30%',()=>{ location.hash='#affiliate'; }));
    header.append(heading,actions);
    const tabs=el('div','','journal-tabs');
    for(const [key,label] of [['report','AI review'],['events','Questions and transcript']]){
      const toggle=button(t(label),()=>{tab=key;renderDetail();});
      toggle.setAttribute('aria-pressed',String(key===tab));toggle.dataset.tab=key;
      tabs.append(toggle);
    }
    panel.append(back,header,tabs);
    const content=el('div');panel.append(content);
    if (tab==='events') {
      journalTranscript(content,session.events,focusIndex);
      if(!session.endedAt) content.append(button(t('Refresh timeline'),()=>refresh(id)));
    } else if (session.report) {
      journalReport(content,session,index=>{tab='events';renderDetail(index);});
    } else content.append(el('p',t(session.endedAt?'No AI review yet.':'A review is available after the session ends.')));
    if ((!session.report || tab==='report') && session.endedAt && session.events.length) {
      const options=el('div','','journal-generation'), materials=el('input');
      materials.type='checkbox';
      if (item.preparationId) {
        const label=el('label');label.append(materials,t('Use this interview’s resume and job requirements'));options.append(label);
      }
      options.append(el('p',t('Generating a review sends the transcript and selected materials to the review service.')));
      const submit=button(t('Generate review'),async()=>{
        if (pending) return;
        pending=id; renderDetail();status.textContent=t('Generating review…');
        try {
          await journal('review',id,materials.checked);
          if(selected!==id || !shell.isConnected) return;
          const result=await journal('session',id);
          if(selected===id && shell.isConnected){session=result;tab='report';status.textContent=t('Review saved to the session.');}
        } catch(error){if(selected===id && shell.isConnected)fail(error);}
        finally {pending=null;if(shell.isConnected)renderDetail();}
      });
      options.append(submit);options.hidden=true;
      const label=practiceReviewButtonLabel(session);
      const toggle=button(session.report && label===t('Generate AI review')?t('Regenerate review'):label,()=>{
        options.hidden=!options.hidden;
        toggle.setAttribute('aria-expanded',String(!options.hidden));
        if(!options.hidden)submit.focus();
      });
      toggle.id='dashboardReviewPractice';toggle.disabled=!!pending;
      toggle.setAttribute('aria-expanded','false');
      if(pending===id)toggle.textContent=t('Generating review…');
      panel.append(toggle,options);
    }
  }
  refresh().catch(fail);
}

function materialControls(section, editable = true) {
  const api = window.dashboardAccount.materials;
  const bar = el('div', '', 'resource-actions');
  const indicator = el('span', uiText('Checking cloud sync…'), 'resource-stats');
  indicator.setAttribute('role','status');
  const labels = {
    synced:'Cloud sync on', local:'Stored on this device', conflict:'Cloud and local copies differ. Local changes kept.',
    offline:'Sync unavailable. Local changes kept.', limit:'Library exceeds 12 MB. Local changes kept.',
    unavailable:'Cloud sync unavailable',
  };
  const sync = button('', async () => {
    const action = sync.dataset.action;
    if (action === 'enable' && !window.confirm(uiText('Sync all documents, interview preparations, JD and profile to this account? Session history stays on this device.'))) return;
    if (action === 'restore' && !window.confirm(uiText('Back up local materials and replace them with the cloud copy?'))) return;
    sync.disabled = true;
    try {
      const result = await api('sync-' + action);
      if (result === 'synced') showDashboardMaterials();
      else render(result);
    } catch { render('offline'); }
    finally { sync.disabled = false; }
  });
  function render(status) {
    indicator.textContent = uiText(labels[status] || labels.unavailable);
    sync.hidden = !editable || !labels[status] || status === 'unavailable';
    sync.dataset.action = status === 'local' ? 'enable' : status === 'conflict' ? 'restore' : 'refresh';
    sync.textContent = uiText(status === 'local' ? 'Enable cloud sync' : status === 'conflict' ? 'Restore cloud copy' : 'Sync now');
  }
  const update = () => api('sync-status').then(render, () => render('offline'));
  sync.hidden = true;
  bar.append(indicator, sync);
  section.append(bar);
  update();
  return async (action, ...args) => {
    const result = await api(action,...args);
    if (['upload','upload-one','add','remove','save-preparation','save-context','clear'].includes(action)) update();
    return result;
  };
}

function showDashboardMaterials() {
  detail.replaceChildren();
  const { section, status } = resourceSection('My materials');
  const materials = materialControls(section);
  const list = el('ul', '', 'resource-document-list');
  list.id = 'dashboardDocumentList';
  const content = el('fieldset', '', 'resource-fields');
  const context = el('fieldset', '', 'resource-fields');
  const upload = button(uiText('Upload documents'), () => manage(async () => {
    const result = await materials('upload');
    renderDocuments(result.docs);
    if (result.added?.length) await showPreview(result.docs.find(d=>d.id===result.added[0]));
    if (result.errors?.length) status.textContent = result.errors.join(' · ');
  }));
  const paste = el('details');
  const name = el('input');
  const text = el('textarea');
  text.rows = 5;
  const add = button(uiText('Add to knowledge base'), () => manage(async () => {
    if (!text.value.trim()) {
      status.textContent = uiText('Content is empty');
      return;
    }
    const updated=await materials('add', name.value, text.value);
    renderDocuments(updated);
    await showPreview(updated.at(-1));
    name.value = text.value = '';
    paste.open = false;
    status.textContent = uiText('Added to Knowledge Base');
  }));
  add.id = 'dashboardSaveMaterial';
  const clear = button(uiText('Clear library'), () => manage(async () => {
    if (window.confirm(uiText('Clear all unlinked documents?'))) renderDocuments(await materials('clear'));
  }));
  const libraryOptions = el('details');
  libraryOptions.append(el('summary', uiText('Manage library')), clear);
  paste.append(el('summary', uiText('Paste text')), resourceLabel('Name', name), resourceLabel('Content', text), add);
  const search=el('input');
  search.type='search'; search.placeholder=uiText('Search materials');
  search.setAttribute('aria-label',search.placeholder);
  let allDocuments=[];
  search.oninput=()=>renderDocuments(allDocuments);
  content.append(upload, search, list, paste, libraryOptions);
  const columns=el('div','','prep-layout');
  const reader=el('section','','prep-card'), readerTitle=el('h2',uiText('Document preview')), readerText=el('pre','','material-preview');
  reader.append(readerTitle,readerText);
  columns.append(content,reader);
  section.append(columns);
  let selectedId=null;
  async function showPreview(doc) {
    selectedId=doc.id;
    readerText.textContent='';
    readerTitle.textContent=doc.name;
    const text=await materials('preview',doc.id);
    if (selectedId===doc.id) readerText.textContent=text;
  }

  const job = el('textarea');
  const profileInput = el('textarea');
  job.rows = profileInput.rows = 4;
  const contextActions = el('div', '', 'resource-actions');
  const uploadJD = button(uiText('Upload JD file'), () => resourceAction(context, status, async () => {
    const result = await materials('upload-jd');
    if (result?.error) throw new Error(result.error);
    if (result) job.value = result.text;
  }));
  const clearJD = button(uiText('Clear JD'), () => { job.value = ''; job.focus(); });
  const save = button(uiText('Save'), () => resourceAction(context, status, async () => {
    await materials('save-context', job.value, profileInput.value);
    status.textContent = uiText('Interview context saved.');
  }));
  contextActions.append(uploadJD, clearJD, save);
  context.append(el('legend', uiText('Interview context')), resourceLabel('Job description', job),
    resourceLabel('Interview profile', profileInput), contextActions);
  const defaults=el('details');
  defaults.append(el('summary',uiText('Defaults for unprepared interviews')),context);
  section.append(defaults);

  function renderDocuments(documents) {
    allDocuments=documents;
    if (!documents.some(d=>d.id===selectedId)) {
      selectedId=null; readerTitle.textContent=uiText('Document preview');
      readerText.textContent=uiText('Select a document to read its contents.');
    }
    const rows = documents.filter(d=>d.name.toLowerCase().includes(search.value.trim().toLowerCase())).map(document => {
      const row = el('li');
      row.append(button(document.name, () => manage(()=>showPreview(document))), el('small', document.chars.toLocaleString()),
        button(uiText('Delete'), () => manage(async () => {
          const references=await materials('usage',document.id);
          const message=[uiText('Delete this document from My materials?'),document.name,
            ...(references.length ? [uiText('It will also be removed from these interviews:')] : []),
            ...references.map(p=>p.name)].join('\n');
          if (window.confirm(message)) renderDocuments(await materials('remove',document.id,references.map(p=>[p.id,p.revision])));
        })));
      return row;
    });
    list.replaceChildren(...(rows.length ? rows : [el('li', uiText(documents.length?'No matching materials.':'No documents yet.'))]));
    clear.disabled = !documents.length;
  }

  function manage(action) {
    return resourceAction(content, status, action);
  }

  manage(async () => renderDocuments(await materials('list')));
  resourceAction(context, status, async () => {
    const result = await materials('context');
    job.value = result.jobDescription;
    profileInput.value = result.interviewProfile;
  });
}

async function previewMaterial(doc) {
  const text=await window.dashboardAccount.materials('preview',doc.id);
  const body=el('pre',text,'material-preview');
  modal(el('h2',doc.name),body);
}

async function showInterviewPreparations() {
  const {section,status}=resourceSection('Interview preparation');
  const api=materialControls(section,false);
  const t=uiText;
  const locked=el('fieldset','','prep-content');
  section.append(locked);
  const act=fn=>resourceAction(locked,status,fn);
  const action=(label,fn)=>button(t(label),()=>act(fn));
  const go=id=>{ location.hash=id?'preparations/'+id:'preparations'; };
  let plans, docs;
  try { [plans,docs]=await Promise.all([api('preparations'),api('list')]); }
  catch(error){status.textContent=error.message;return;}
  if (!section.isConnected) return;
  const id=location.hash.split('/')[1];
  if (!id) {
    locked.append(action('New interview',()=>go('new')));
    if (!plans.length) locked.append(el('p',t('Create a preparation for a company and position.')));
    for (const item of plans) {
      const row=el('article','','prep-list-item');
      row.append(button(item.company+' · '+item.position,()=>go(item.id)));
      locked.append(row);
    }
    return;
  }
  const item=id==='new'?{id:null,revision:0,company:'',position:'',job:'',resume:null,resumes:[]}:
    plans.find(p=>p.id===id);
  if (!item) {locked.append(action('All interviews',()=>go()));return;}
  let draft={...item,resumes:[...item.resumes]};
  function markDirty() {
    status.textContent=t('Unsaved changes');
  }
  const back=button(t('All interviews'),()=>go());
  const head=el('div','','prep-heading'), identity=el('div','','prep-identity');
  function field(key,label,multiline=false) {
    const input=el(multiline?'textarea':'input');
    input.value=draft[key]; input.maxLength=multiline?100002:200;
    if (multiline) input.rows=4;
    input.dataset.prepField=key;
    input.oninput=()=>{draft[key]=input.value;markDirty();};
    return {input,label:resourceLabel(label,input)};
  }
  for (const [key,label] of [['company','Company'],['position','Position']]) identity.append(field(key,label).label);
  const layout=el('div','','prep-sections');
  const resume=el('section','','prep-card'), title=el('h2',t('Personal resume')), count=el('small','','resume-count');
  title.append(count);
  const cards=el('div','','resume-grid');
  cards.setAttribute('role','radiogroup');
  cards.setAttribute('aria-label',t('Personal resume'));
  resume.append(title,el('p',t('Choose one resume for this interview.')),cards);
  const job=el('section','','prep-card prep-requirements');
  job.append(field('job','Job requirements',true).label);
  layout.append(resume,job);
  function attach(id) {
    if (draft.resumes.length>=3 || draft.resumes.includes(id)) return;
    draft.resumes.push(id);
    if (!draft.resume) draft.resume=id;
    markDirty();
    renderResumes();
  }
  function renderResumes() {
    count.textContent=draft.resumes.length+' / 3';
    cards.replaceChildren();
    for (const id of draft.resumes) {
      const doc=docs.find(d=>d.id===id);
      if (!doc) continue;
      const tile=el('article','','resume-tile');
      const choice=el('label'), radio=el('input');
      radio.type='radio';radio.name='interview-resume';radio.value=id;radio.checked=draft.resume===id;
      radio.onchange=()=>{draft.resume=id;markDirty();};
      const ext=doc.name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase() || t('Text');
      choice.append(radio,el('small',ext,'resume-format'),el('strong',doc.name));
      const actions=el('div','','resume-actions');
      actions.append(action('Preview',()=>previewMaterial(doc)),action('Remove from interview',()=>{
        draft.resumes=draft.resumes.filter(ref=>ref!==id);
        if(draft.resume===id) draft.resume=draft.resumes[0] || null;
        markDirty();
        renderResumes();
      }));
      tile.append(choice,actions);cards.append(tile);
    }
    if (draft.resumes.length===3) return;
    const empty=el('div','','resume-upload');
    const upload=action('Upload resume',async()=>{
      const result=await api('upload-one');
      docs=result.docs;
      if (result.added?.length) attach(result.added[0]);
      if (result.errors?.length) status.textContent=result.errors.join(' · ');
    });
    empty.append(upload);
    const available=docs.filter(d=>!draft.resumes.includes(d.id));
    if (available.length) {
      const picker=el('select');
      picker.setAttribute('aria-label',t('Choose resume'));
      picker.add(new Option(t('Choose from My materials'),''));
      for(const doc of available) picker.add(new Option(doc.name,doc.id));
      picker.onchange=()=>{if(picker.value) attach(picker.value);};
      empty.append(picker);
    }
    cards.append(empty);
  }
  renderResumes();
  async function save() {
    if (!draft.company.trim() || !draft.position.trim()) throw Error(t('Enter a company and position.'));
    const {owner,...updated}=await api('save-preparation',draft);
    draft=updated;
    status.textContent=t('Preparation saved.');
    return updated;
  }
  const mode=el('select');
  mode.setAttribute('aria-label',t('Interview audio'));
  for (const [value,label] of [['interview-audio','With audio'],['interview-silent','Without audio'],['interview-phone','Phone interview (speakerphone)']]) mode.add(new Option(t(label),value));
  const launch=action('Start this interview',async()=>{
    const p=await save();
    if (mode.value==='interview-phone') {location.hash='phone-tools/prepare/'+p.id;return;}
    const opened=await window.dashboardAccount.openWorkspace(mode.value,undefined,p.id);
    if (!opened) throw Error(t('End the current interview and try again.'));
    go(p.id);
  });
  launch.classList.add('action');
  head.append(back,mode,launch);
  job.append(action('Save',async()=>{const p=await save();if(id==='new')go(p.id);else detail.querySelector('h1').textContent=p.company+' · '+p.position;}));
  if (item.id) {
    detail.querySelector('h1').textContent=item.company+' · '+item.position;
    const settings=el('details'); settings.append(el('summary',t('Edit interview details')),identity);
    locked.append(head,settings,layout);
  } else locked.append(head,identity,layout);
}
