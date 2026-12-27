'use strict';
const fs=require('node:fs');
const path=require('node:path');
const source=path.resolve(__dirname,'..');
function copyRuntime(dest){
  for(const file of require('../package.json').build.files){
    const src=path.join(source,file);
    if(!src.startsWith(source+path.sep)||!fs.lstatSync(src).isFile()||fs.realpathSync(src)!==src)throw Error('Unexpected runtime path');
    const target=path.join(dest,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(src,target);
  }
}
module.exports={copyRuntime};
if(require.main===module)copyRuntime(process.argv[2]);
