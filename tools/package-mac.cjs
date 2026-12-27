'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const staging=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'offerwinner-mac-'));
try{
  require('./copy-runtime.cjs').copyRuntime(staging);
  for(const file of require('../package.json').build.extraResources)fs.copyFileSync(path.join(root,file),path.join(staging,file));
  for(const [name,info] of Object.entries(require('../package-lock.json').packages)){
    if(!name||info.dev)continue;
    if(!name.startsWith('node_modules/')||name.includes('..'))throw Error('Invalid dependency path');
    fs.cpSync(path.join(root,name),path.join(staging,name),{recursive:true,filter:p=>path.basename(p)!=='node_modules'});
  }
  const cli=path.join(root,'node_modules/@electron/packager/bin/electron-packager.mjs');
  const version=require('electron/package.json').version;
  const job=spawnSync(process.execPath,[cli,staging,...process.argv.slice(3),'--electron-version='+version],{cwd:root,stdio:'inherit'});
  if(job.error)throw job.error;
  process.exitCode=job.status??1;
}finally{fs.rmSync(staging,{recursive:true,force:true});}
