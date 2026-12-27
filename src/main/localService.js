'use strict';
const fs=require('node:fs');
const path=require('node:path');

// A checkout or an executable moved to another machine must not inherit a deployment override.
function localService(configFile,location,expected){
  if(!fs.existsSync(configFile))return '';
  const info=JSON.parse(fs.readFileSync(configFile,'utf8'));
  if(info.defaultOrigin!==expected || !Array.isArray(info.roots) ||
     !info.roots.some(root=>path.isAbsolute(root)&&path.resolve(root)===path.resolve(location)))return '';
  const url=new URL(info.accountOrigin);
  if(url.protocol!=='https:'||url.origin!==info.accountOrigin)throw Error('Invalid local service origin');
  return url.origin;
}
module.exports={localService};
