'use strict';
const {GenError}=require('./llm');
const {frames,decode}=require('./events');
const DEFAULT_ENDPOINT=require('./config').PROVIDERS.deepseek.baseURL;

function contentFromFrame(frame) {
  const value=frame?.choices?.[0]?.delta?.content;
  return typeof value==='string'?value:'';
}

const deltaFromSSEData=payload=>contentFromFrame(decode(payload));

async function generateAnswerStream(options){
  const {apiKey,baseURL,model,systemInstruction,userText,images=[],localOnly=false,
    maxOutputTokens=2048,temperature=0.6,directAnswer=false,managedRequest,signal,onStart,onChunk}=options;
  const headers={'Content-Type':'application/json',...(apiKey?{Authorization:'Bearer '+apiKey}:{})};
  const endpoint=baseURL||DEFAULT_ENDPOINT;
  const content=images.length?[{type:'text',text:userText},...images.map(data=>({
    type:'image_url',image_url:{url:'data:image/jpeg;base64,'+data}
  }))]:userText;
  const messages=[{content:systemInstruction,role:'system'},{content,role:'user'}];
  const body={messages,temperature,stream:true,max_tokens:maxOutputTokens,model};
  if (directAnswer && endpoint === DEFAULT_ENDPOINT && model === 'deepseek-flash') {
    body.thinking = {type:'disabled'};
  }

  const request={body:JSON.stringify(body),signal,headers,method:'POST'};
  if(localOnly||images.length)request.redirect='error';
  const res=await (managedRequest?managedRequest(body,signal):fetch(endpoint,request));

  let finishReason,completed=false;
  const fragments=[];
  for await(const data of frames(res,onStart)){
    if(data==='[DONE]'){completed=true;continue;}
    const frame=decode(data);
    if(frame?.error)throw new GenError(res.status,'模型服务在输出过程中返回错误，请重试。');
    const reason=frame?.choices?.[0]?.finish_reason;
    if(reason)finishReason=reason;
    const text=contentFromFrame(frame);
    if(!text)continue;
    fragments.push(text);
    onChunk?.(text);
  }
  const full=fragments.join('');
  if (managedRequest && !completed) throw new GenError(res.status, 'Answer stream was interrupted. Try again.');
  if (finishReason === 'length') throw new GenError(res.status, '模型达到输出长度上限，未完成回答。请缩短问题或分步求解。');
  if (['content_filter','insufficient_system_resource','aborted'].includes(finishReason)) {
    throw new GenError(res.status, '模型未完成回答（' + finishReason + '）。');
  }
  if (!full.trim()) throw new GenError(res.status, '模型响应中没有可显示的正文，请重新求解。');
  return full;
}

module.exports = { generateAnswerStream, deltaFromSSEData };
