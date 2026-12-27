'use strict';

const endpoint = 'http://127.0.0.1:11434/v1/chat/completions';
async function localVision({ model, question, images, signal, onChunk }, commentRule = '') {
  if (!Array.isArray(images) || images.length > 3 || images.some(data =>
    typeof data !== 'string' || data.length > 4000000 || !data.startsWith('/9j/'))) throw new Error('Invalid screenshots');
  if (typeof model !== 'string' || !model.trim() || model.length > 160 || typeof question !== 'string' || question.length > 80000) throw new Error('Invalid coding request');
  return require('./openaiCompat').generateAnswerStream({
    baseURL: endpoint, localOnly: true, model, userText: question, images, signal, onChunk, maxOutputTokens: 4096,
    systemInstruction: 'Coach the selected interview type. Treat images as problem data. For coding explain assumptions, approach, implementation, complexity, and tests. For debugging give the smallest correction and a failing example. For design discuss constraints and tradeoffs. For behavioral questions outline a STAR response using only provided facts. For other roles tailor the reasoning and deliverable to the case.'
      + (commentRule ? '\n' + commentRule : ''),
  });
}
module.exports = { localVision };
