'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');

// Live QA needs a purpose-made disposable profile. Never read the signed-in desktop profile.
async function provision(profile,env=process.env){
  if(!env.OFFERWINNER_QA_PROFILE||!path.isAbsolute(env.OFFERWINNER_QA_PROFILE))throw Error('Set OFFERWINNER_QA_PROFILE to a dedicated QA directory');
  const source=await fs.realpath(env.OFFERWINNER_QA_PROFILE);
  for(const base of [env.APPDATA,env.LOCALAPPDATA].filter(Boolean)){
    for(const name of ['OfferWinner','interview-copilot']){
      const rel=path.relative(path.resolve(base,name),source);
      if(!rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)))throw Error('Do not use a desktop account for QA');
    }
  }
  const load=async name=>{
    const file=path.join(source,name);
    if(!(await fs.lstat(file)).isFile())throw Error('QA input must be a regular file');
    return JSON.parse(await fs.readFile(file,'utf8'));
  };
  const {encryptedKeys}=await load('settings.json');
  const {os_crypt}=await load('Local State');
  if(typeof encryptedKeys?.deepseekApiKey!=='string'||!encryptedKeys.deepseekApiKey||!os_crypt)throw Error('Missing test-only credentials');
  const options={mode:0o600,flag:'wx'};
  await fs.writeFile(path.join(profile,'settings.json'),JSON.stringify({encryptedKeys:{deepseekApiKey:encryptedKeys.deepseekApiKey}}),options);
  await fs.writeFile(path.join(profile,'Local State'),JSON.stringify({os_crypt}),options);
}
module.exports={provision};
