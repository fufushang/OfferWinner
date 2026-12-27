const {test}=require('node:test');
const check=require('node:assert/strict');
const prompts=require('../src/main/prompt');
const draft=patch=>prompts.buildPrompt({maxChars:500,answerLanguage:'en',...patch});
test('direct answer preserves language, maximum length and conversation constraints',()=>{
  const {systemInstruction,userText}=draft({question:'Cache sizing?',transcript:'Interviewer: CPU only'});
  for(const part of ['500','Answer in English.','标准保证与常见实现'])check.ok(systemInstruction.includes(part));
  for(const part of ['Cache sizing?','对话历史','CPU only'])check.ok(userText.includes(part));
});
test('empty question selects the latest turn',()=>{
  const {userText}=draft({question:'  ',transcript:'Interviewer: introduce yourself'});
  check.ok(userText.includes('最新/当前')&&!userText.includes('需要回答的问题'));
});
test('profile can override style without losing the requested limit',()=>{
  const {systemInstruction}=draft({profile:'concise',maxChars:250,answerLanguage:'zh'});
  for(const part of ['250 字符以内','请用中文作答','concise'])check.ok(systemInstruction.includes(part));
});
test('resume reaches the question separately from the job description',()=>{
  const {userText,systemInstruction}=draft({context:'sample resume',jobDescription:'platform engineering'});
  check.ok(userText.includes('sample resume'));
  check.ok(!systemInstruction.includes('sample resume'));
});
test('role prompts only use the first 6000 characters of a position',()=>{
  const {systemInstruction}=draft({jobDescription:'Engineer'+' '.repeat(6000)+'tail'});
  check.ok(systemInstruction.includes('目标岗位 JD')&&systemInstruction.includes('Engineer'));
  check.ok(!systemInstruction.includes('tail'));
});
test('extractor isolates the current question and uses candidate speech as context',()=>{
  const input=prompts.buildExtractionUser('Interviewer: constraints?');
  check.match(input,/Interviewer: constraints\?[\s\S]*current core question is:$/);
  check.ok(prompts.EXTRACTION_SYSTEM.includes('ONLY that question'));
  check.ok(prompts.EXTRACTION_SYSTEM.includes('Candidate turns only for context'));
});
