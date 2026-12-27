'use strict';
const {fields}=require('./keyStore');

function publicSettings(current,managedAI){
  const settings={...current,managedAI};
  delete settings.encryptedKeys;
  for(const field of fields){
    if(managedAI)delete settings[field];
    else settings[field]=Boolean(current[field]);
  }
  return settings;
}

function directVoiceHeaders(request,webContentsId,secret){
  const address=new URL(request.url);
  if(!webContentsId || request.webContentsId!==webContentsId || address.origin!=='wss://api.deepgram.com' ||
     address.pathname!=='/v1/listen' || address.username || address.password ||
     typeof secret!=='string'||!secret||/[\r\n]/.test(secret))return {cancel:true};
  const headers={...request.requestHeaders};
  for(const name of Object.keys(headers))if(name.toLowerCase()==='authorization')delete headers[name];
  return {requestHeaders:{...headers,Authorization:'Token '+secret}};
}
module.exports={publicSettings,directVoiceHeaders};
