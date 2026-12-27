'use strict';
const {decode,frames}=require('./events');

async function generateAnswerStream(options){
  const {apiKey,model,temperature=0.6,maxOutputTokens=2048,thinkingBudget=0}=options;
  if(!apiKey)throw Error('请先配置 Gemini API Key');
  const endpoint=new URL('/v1beta/models/'+encodeURIComponent(model)+':streamGenerateContent','https://generativelanguage.googleapis.com');
  endpoint.searchParams.set('alt','sse');
  const parts=text=>({parts:[{text}]});
  const generationConfig={temperature,maxOutputTokens};
  const payload={
    contents:[{...parts(options.userText),role:'user'}],
    systemInstruction:parts(options.systemInstruction),generationConfig
  };
  if(thinkingBudget!=null)generationConfig.thinkingConfig={thinkingBudget};
  const request=()=>fetch(endpoint.href,{
    headers:{'x-goog-api-key':apiKey,'Content-Type':'application/json'},
    signal:options.signal,method:'POST',redirect:'error',body:JSON.stringify(payload)
  });
  let response=await request();
  if(response.status===400 && generationConfig.thinkingConfig){
    await response.body?.cancel?.().catch(()=>{});
    delete generationConfig.thinkingConfig;
    response=await request();
  }
  const fragments=[];
  for await(const event of frames(response,options.onStart)){
    const candidate=decode(event)?.candidates?.[0];
    for(const {text} of candidate?.content?.parts??[]){
      if(!text || typeof text!=='string')continue;
      options.onChunk?.(text);
      fragments.push(text);
    }
  }
  return fragments.join('');
}
exports.generateAnswerStream=generateAnswerStream;
