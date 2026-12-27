'use strict';
const {GenError}=require('./llm');

// Lines may straddle arbitrary byte and UTF-8 boundaries, including the final frame.
async function* frames(response, start) {
  if(!response.ok || !response.body){
    await response.body?.cancel?.().catch(()=>{});
    throw new GenError(response.status,'生成失败 ('+response.status+')');
  }
  start?.();
  const input=response.body.getReader();
  const utf8=new TextDecoder();
  let tail='';
  try {
    while(true) {
      const {done,value}=await input.read();
      const lines=(tail+utf8.decode(value,{stream:!done})).split(/\r?\n/);
      tail=done?'':lines.pop();
      for(const raw of lines){
        const line=raw.trimStart();
        if(line.startsWith('data:'))yield line.substring(5).trim();
      }
      if(done)break;
    }
  } finally {
    input.releaseLock?.();
  }
}

function decode(data) {
  try{return JSON.parse(data);}catch{return null;}
}
module.exports={decode,frames};
