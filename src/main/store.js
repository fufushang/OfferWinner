'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const app = require('electron').app;
function createStore(directory, legacy) {
  let library;
  const emptyLibrary = () => ({schemaVersion:2, seq:0, docs:[], preparations:[]});

  function load() {
    if (library) return library;
    let data = emptyLibrary();
    if (directory) {
      try {
        data = JSON.parse(fs.readFileSync(path.join(directory,'knowledge.json'),'utf8'));
        if (!Array.isArray(data.docs) || ![undefined,1,2].includes(data.schemaVersion)) throw Error('Unsupported material library.');
        if (data.schemaVersion !== 2) {
          data.preparations = (data.preparations || []).map(({round,materials,technical,...p}) => ({
            ...p, resumes:p.resume ? [p.resume] : [], job:[p.job,technical].filter(Boolean).join('\n\n')
          }));
          data.schemaVersion=2;
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        if (legacy) data = legacy();
      }
    }
    const seq = data.docs.reduce((max,d) => Math.max(max, Number(String(d.id).match(/^doc_(\d+)$/)?.[1]) || 0), data.seq || 0);
    library = {...emptyLibrary(), ...data, seq};
    return library;
  }
  function commit(change) {
    const next = {...load(), ...change};
    if (directory) {
      const target = path.join(directory,'knowledge.json');
      fs.mkdirSync(directory,{recursive:true,mode:0o700});
      const temporary = target + '.' + randomUUID() + '.tmp';
      try {
        fs.writeFileSync(temporary,JSON.stringify(next),{mode:0o600});
        fs.renameSync(temporary,target);
      } finally { fs.rmSync(temporary,{force:true}); }
    }
    library = next;
  }
  function summary() { return load().docs.map(({id,name,chars}) => ({id,name,chars})); }
  function preview(id) {
    const doc = load().docs.find(d => d.id === id);
    if (!doc) throw Error('Document unavailable.');
    return doc.text;
  }
  function add(name,text) {
    const data = load(), clean = (text || '').trim();
    if (!clean) throw Error('Content is empty');
    const seq = data.seq + 1;
    commit({seq,docs:[...data.docs,{id:'doc_'+seq,name,text:clean,chars:clean.length}]});
    return summary();
  }
  function update(id,{name,text}={}) {
    const docs = load().docs.map(d => {
      if (d.id !== id) return d;
      const clean = typeof text === 'string' ? text.trim() : d.text;
      return {...d,name:typeof name === 'string' ? name : d.name,text:clean,chars:clean.length};
    });
    commit({docs}); return summary();
  }
  function preparations(owner) { return load().preparations.filter(p => p.owner === owner); }
  function preparation(owner,id) {
    const p = preparations(owner).find(p => p.id === id);
    if (!p) throw Error('Interview preparation unavailable.');
    return p;
  }
  function savePreparation(owner,input) {
    if (!owner || !input || typeof input !== 'object') throw Error('Invalid preparation.');
    for (const key of ['company','position','job']) {
      if (typeof input[key] !== 'string' || input[key].length > (key==='job' ? 100002 : 200)) throw Error('Invalid preparation.');
    }
    if (!input.company.trim() || !input.position.trim()) throw Error('Enter a company and position.');
    const data = load();
    const prev = input.id === null ? null : preparation(owner,input.id);
    if (input.revision !== (prev?.revision || 0)) throw Error('Preparation changed. Reopen it and try again.');
    const ids = new Set(data.docs.map(d => d.id));
    const resumes=input.resumes;
    if (!Array.isArray(resumes) || resumes.length>3 || new Set(resumes).size!==resumes.length ||
        (resumes.length ? !resumes.includes(input.resume) : input.resume!==null)) throw Error('Invalid resume selection.');
    if (!resumes.every(id=>ids.has(id))) throw Error('Document unavailable.');
    const record = {owner,id:prev?.id || randomUUID(),revision:input.revision+1,company:input.company.trim(),
      position:input.position.trim(),job:input.job.trim(),resume:input.resume,resumes:[...resumes]};
    commit({preparations:[record,...data.preparations.filter(p => p.id !== record.id)]});
    return record;
  }
  function refs(id) {return load().preparations.filter(p => p.resumes.includes(id));}
  function usage(owner,id) {
    const all = refs(id);
    if (all.some(p => p.owner !== owner)) throw Error('A different account uses this document.');
    return all.map(p => ({id:p.id,revision:p.revision,name:p.company+' · '+p.position}));
  }
  function remove(id,owner,confirmed=[]) {
    const used = usage(owner,id);
    if (JSON.stringify(used.map(p => [p.id,p.revision])) !== JSON.stringify(confirmed)) throw Error('Document references changed. Check them before deleting.');
    const data=load();
    commit({docs:data.docs.filter(d=>d.id!==id), preparations:data.preparations.map(p => {
      if (!p.resumes.includes(id)) return p;
      const resumes=p.resumes.filter(ref=>ref!==id);
      return {...p,revision:p.revision+1,resumes,resume:p.resume===id ? resumes[0] || null : p.resume};
    })});
    return summary();
  }
  function clear() {
    if (load().preparations.some(p=>p.resumes.length)) throw Error('Remove linked documents individually.');
    commit({docs:[]}); return summary();
  }
  function buildContext(maxChars=60000,selected) {
    const docs=load().docs;
    const ordered=selected ? selected.map(id=>docs.find(d=>d.id===id)).filter(Boolean) : docs;
    const text=ordered.map(d=>'### 资料：'+d.name+'\n'+d.text).join('\n\n---\n\n');
    return text.length > maxChars ? text.slice(0,maxChars)+'\n\n[资料过长，已截断]' : text;
  }
  function interviewMaterials(settings,owner,id,limit=settings.maxContextChars || 60000) {
    if (id === undefined || id === null) return {context:buildContext(limit),job:settings.jobDescription || '',profile:settings.interviewProfile || ''};
    const p=preparation(owner,id);
    return {context:buildContext(limit,p.resume ? [p.resume] : []),profile:'',
      job:[p.company,p.position,p.job].filter(Boolean).join('\n')};
  }
  function resumeFor(owner,id) {
    const docs = load().docs;
    if (id != null) return docs.find(doc => doc.id === preparation(owner,id).resume);
    if (docs.length === 1) return docs[0];
    const selected = new Set(preparations(owner).map(p => p.resume).filter(Boolean));
    return selected.size === 1 ? docs.find(doc => selected.has(doc.id)) : undefined;
  }
  function _reset() {library=emptyLibrary();}
  return {snapshot:load,initialize:()=>commit({}),install:commit,add,update,remove,clear,summary,buildContext,preview,usage,preparations,preparation,savePreparation,interviewMaterials,resumeFor,_reset};
}

function ownedLegacy(data, email) {
  const plans = data.preparations.filter(p=>p.owner===email);
  const owned = new Set(plans.flatMap(p=>p.resumes));
  for (const p of data.preparations) {
    if (p.owner !== email) for (const id of p.resumes) owned.delete(id);
  }
  const docs = data.docs.filter(d=>owned.has(d.id));
  const ids = new Set(docs.map(d=>d.id));
  return {schemaVersion:2,seq:data.seq,docs,preparations:plans.map(p=>({
    ...p, resumes:p.resumes.filter(id=>ids.has(id)),resume:ids.has(p.resume)?p.resume:null,
  }))};
}

function forAccount(directory, legacyEmail) {
  if (!directory) throw Error('Account directory required.');
  const legacy = legacyEmail && (() => {
    const source = createStore(app.getPath('userData'));
    return ownedLegacy(source.snapshot(),legacyEmail);
  });
  const isolated = createStore(directory, legacy);
  if (legacy && !fs.existsSync(path.join(directory,'knowledge.json'))) isolated.initialize();
  return isolated;
}

module.exports = { ...createStore(app?.getPath('userData')), forAccount, ownedLegacy };
