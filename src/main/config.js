'use strict';
function chat(id,label,baseURL,defaultModel,...fallbacks){
  return {label,baseURL,defaultModel,fallbacks,type:'openai',keyField:id+'ApiKey',modelField:id+'Model'};
}
exports.PROVIDERS={
  deepseek:chat('deepseek','DeepSeek','https://api.deepseek.com/chat/completions','deepseek-flash'),
  openai:chat('openai','OpenAI','https://api.openai.com/v1/chat/completions','gpt-4o-mini','gpt-4o'),
  ollama:{...chat('ollama','Ollama (local)','http://localhost:11434/v1/chat/completions','llama3.1'),
    keyField:null,baseURLField:'ollamaBaseURL'},
  gemini:{type:'gemini',label:'Gemini',modelField:'genModel',keyField:'geminiApiKey',
    fallbacks:['gemini-2.0-flash'],defaultModel:'gemini-2.5-flash'}
};
