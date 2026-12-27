const {test}=require('node:test');
const assert=require('node:assert/strict');
const store=require('../src/main/store');

test('document index, selection and removal agree',()=>{
  store._reset();
  assert.equal(store.summary().length,0);
  const [first]=store.add('design.md','system design');
  assert.equal(first.chars,13);
  const both=store.add('role.txt','engineering');
  assert.equal(both.length,2);
  const prompt=store.buildContext();
  assert.ok(prompt.includes('design.md')&&prompt.includes('engineering'));
  const remaining=store.remove(first.id);
  assert.deepEqual(remaining.map(d=>d.name),['role.txt']);
  store.clear();
  assert.equal(store.buildContext(),'');
});
test('editing a material preserves its stable identifier',()=>{
  store._reset();
  const [before]=store.add('before','draft');
  const [after]=store.update(before.id,{name:'after',text:'revision'});
  assert.equal(after.name,'after');
  assert.equal(after.id,before.id);
  assert.equal(after.chars,8);
  assert.match(store.buildContext(),/revision/);
  store.clear();
});
test('context includes a truncation marker only when the limit is exceeded',()=>{
  store._reset();
  store.add('sample','1234567890'.repeat(100));
  const clipped=store.buildContext(200);
  assert.ok(clipped.includes('已截断')&&clipped.length<=240);
  assert.ok(!store.buildContext(1200).includes('已截断'));
  store.clear();
});
test('preparations select only their own material and keep requirements separate from experience', () => {
  store._reset();
  const [a]=store.add('Resume A','RESUME_A');
  const b=store.add('Resume B','RESUME_B').at(-1);
  const extra=store.add('Project notes','PROJECT_A').at(-1);
  const input={id:null,revision:0,company:'A',position:'Engineer',resume:a.id,resumes:[a.id,b.id,extra.id],job:'JOB_A TECH_A'};
  const first=store.savePreparation('owner',input);
  assert.throws(()=>store.savePreparation('owner',{...first,resumes:[a.id,b.id,extra.id,'fourth']}),/Invalid resume/);
  assert.throws(()=>store.savePreparation('owner',{...first,resume:null}),/Invalid resume/);
  assert.throws(()=>store.savePreparation('owner',{...first,resumes:[b.id]}),/Invalid resume/);
  const second=store.savePreparation('owner',{...input,company:'B',resume:b.id,resumes:[b.id],job:'JOB_B TECH_B'});
  const global={jobDescription:'GLOBAL_JOB',interviewProfile:'GLOBAL_PROFILE'};
  const one=store.interviewMaterials(global,'owner',first.id);
  assert.match(one.context,/RESUME_A/); assert.doesNotMatch(one.context,/PROJECT_A/);
  assert.doesNotMatch(one.context,/RESUME_B|TECH_A/);
  assert.match(one.job,/TECH_A/); assert.doesNotMatch(one.job,/GLOBAL/);
  assert.equal(one.profile,'');
  assert.throws(()=>store.interviewMaterials(global,'another',first.id));
  assert.throws(()=>store.interviewMaterials(global,'owner','missing'));
  assert.match(store.interviewMaterials(global,'owner',second.id).context,/RESUME_B/);
  const detached=store.savePreparation('owner',{...first,resume:null,resumes:[]});
  assert.equal(store.interviewMaterials(global,'owner',first.id).context,'');
  assert.equal(store.preview(a.id),'RESUME_A');
  assert.throws(()=>store.savePreparation('owner',first),/changed/);
  const both=store.savePreparation('owner',{...detached,resume:b.id,resumes:[b.id]});
  const refs=store.usage('owner',b.id);
  assert.equal(refs.length,2);
  assert.throws(()=>store.remove(b.id,'owner'),/references changed/);
  assert.throws(()=>store.clear(),/individually/);
  store.remove(b.id,'owner',refs.map(p=>[p.id,p.revision]));
  assert.equal(store.preparation('owner',both.id).resume,null);
  assert.equal(store.preparation('owner',second.id).resume,null);
  assert.throws(()=>store.preview(b.id));
  assert.throws(()=>store.savePreparation('owner',{...input,resume:b.id}));
});

test('legacy materials survive migration and failed writes leave the saved preparation intact', t => {
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-migration-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const file=path.join(directory,'knowledge.json');
  fs.writeFileSync(file,JSON.stringify({schemaVersion:1,docs:[{id:'doc_9',name:'legacy',text:'original',chars:8},
    {id:'doc_8',name:'supplement',text:'other',chars:5}],preparations:[{id:'old',owner:'user',revision:1,company:'Company',
    position:'Role',round:'first',job:'old duties',technical:'old stack',resume:'doc_9',materials:['doc_8']}]}));
  let fail=false;
  function reopen() {
    const mod={exports:{}};
    const load=name=>{
      if(name==='electron') return {app:{getPath:()=>directory}};
      if(name==='node:fs') return {...fs,renameSync:(from,to)=>{
        if(fail) throw Error('Fixture write failure');
        return fs.renameSync(from,to);
      }};
      return require(name);
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../src/main/store'),'utf8'),{require:load,module:mod});
    return mod.exports;
  }
  let local=reopen();
  const migrated=local.preparation('user','old');
  assert.equal(migrated.resumes.join(','),'doc_9');
  assert.equal(migrated.job,'old duties\n\nold stack');
  assert.equal(local.preview('doc_8'),'other');
  assert.doesNotMatch(local.interviewMaterials({},'user','old').context,/supplement/);
  const p=local.savePreparation('user',migrated);
  fail=true;
  assert.throws(()=>local.savePreparation('user',{...p,company:'Changed'}),/write failure/);
  assert.equal(local.preparation('user',p.id).company,'Company');
  assert.equal(fs.readdirSync(directory).length,1);
  fail=false;
  local=reopen();
  assert.equal(local.preview('doc_9'),'original');
  assert.equal(local.preparation('user',p.id).resume,'doc_9');
  assert.equal(local.add('next','new').at(-1).id,'doc_10');
  assert.equal(JSON.parse(fs.readFileSync(file)).schemaVersion,2);
});
