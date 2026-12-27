'use strict';

const {setTimeout: wait} = require('node:timers/promises');
const TRANSIENT = new Set([500, 502, 503, 504, 429]);

class GenError extends Error {
  constructor(status, detail) {
    super(detail);
    Object.assign(this, {name:'GenError', status});
  }
}

// A provider owns the answer as soon as the UI acknowledges its stream.
async function generateWithFallback(options) {
  const {models, streamFn, retries=1, onStart, ...params}=options;
  let failure=new Error('没有可用的生成模型');
  for(const model of models){
    let committed=false;
    const begin=()=>{committed=true; onStart?.(model);};
    let attempts=0;
    do {
      params.signal?.throwIfAborted?.();
      try {
        const result=await streamFn({...params,onStart:begin,model});
        return {text:result,model};
      } catch(error) {
        if(committed || error.name==='AbortError' || params.signal?.aborted) throw error;
        failure=error;
        if(!TRANSIENT.has(error.status)||attempts>=retries)break;
        await wait(400 * ++attempts,undefined,{signal:params.signal});
      }
    }while(true);
  }
  throw failure;
}
module.exports={generateWithFallback,TRANSIENT,GenError};
