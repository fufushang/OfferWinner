'use strict';
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const lock = require('../package-lock.json');
const root = path.resolve(__dirname, '..');
const target = path.join(root, 'dist', 'OfferWinner-' + pkg.version + '-win-' + process.arch);
async function build() {
  if (process.platform !== 'win32') throw Error('Use a Windows build host.');
  const runtime=path.dirname(require('electron'));
  if(fs.existsSync(target))throw Error('Build already exists. Archive the previous directory first.');
  const dest=path.join(target,'resources','app');
  fs.cpSync(runtime,target,{recursive:true,filter:file=>path.basename(file)!=='electron.exe'});
  const {brandWindows}=await import('./brand-windows.mjs');
  brandWindows(path.join(runtime,'electron.exe'),path.join(target,'OfferWinner.exe'),pkg.version);
  fs.mkdirSync(path.join(dest,'tools'),{recursive:true});
  for(const file of pkg.build.files) {
    const source=path.join(root,file);
    if(!fs.lstatSync(source).isFile()||fs.realpathSync(source)!==source)throw Error('Expected regular file: '+file);
    fs.mkdirSync(path.dirname(path.join(dest,file)),{recursive:true});
    fs.copyFileSync(source,path.join(dest,file));
  }
  for(const notice of ['LICENSE','THIRD_PARTY_NOTICES.md']){
    fs.copyFileSync(path.join(root,notice),path.join(target,'resources',notice));
  }
  const installed=path.dirname(require.resolve('electron/package.json'));
  const modules=path.dirname(installed);
  for(const [key,meta] of Object.entries(lock.packages)){
    if(!key || meta.dev || !key.startsWith('node_modules/'))continue;
    const folder=path.join(modules,key.slice('node_modules/'.length));
    if(JSON.parse(fs.readFileSync(path.join(folder,'package.json'))).version!==meta.version)throw Error('Run npm ci before packaging '+key);
    fs.cpSync(folder,path.join(dest,key),{recursive:true,filter:p=>path.basename(p)!=='node_modules'});
  }
  console.log('OfferWinner portable build complete:',target);
}
build().catch(error=>{console.error(error.message);process.exitCode=1;});
