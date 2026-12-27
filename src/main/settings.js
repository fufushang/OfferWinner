'use strict';

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');
const keys = require('./keyStore');
const { migratePreferences } = require('./preferences');

const { interfaceLanguage } = require('./interfaceLanguage');

const {PROVIDERS}=require('./config');
const defaultsForModels=Object.fromEntries(Object.values(PROVIDERS).map(item=>[item.modelField,item.defaultModel]));
const DEFAULTS = {
  displayName: 'OfferWinner',
  ...defaultsForModels,
  provider: 'deepseek',
  ollamaBaseURL:process.env.OLLAMA_BASE_URL||PROVIDERS.ollama.baseURL,
  ...Object.fromEntries(['gemini','deepgram','openai','deepseek'].map(name=>[
    name+'ApiKey',process.env[name.toUpperCase()+'_API_KEY']||''
  ])),
  sttLanguage:'en-US', translateSystemCaptions:false,
  answerLanguage:'auto', maxChars:500, maxContextChars:60000,
  jobDescription:'', interviewProfile:'',
  autoAnswer:true, hotkey:'Control+A'
};
const settingsPath=directory=>path.join(directory??app.getPath('userData'),'settings.json');

function write(settings, directory) {
  const contents = JSON.stringify(keys.encode(settings, safeStorage), null, 2);
  const target = settingsPath(directory);
  const tmp = target + '.' + require('crypto').randomUUID() + '.tmp';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    fs.writeFileSync(tmp, contents, { mode: 0o600 });
    fs.renameSync(tmp, target);
  } finally { fs.rmSync(tmp, {force:true}); }
}

function load(directory) {
  const defaults = { ...DEFAULTS };
  // Machine-level keys must not be inherited by another signed-in user.
  if (directory) for (const field of keys.fields) defaults[field] = '';
  if (!fs.existsSync(settingsPath(directory))) return { ...defaults, interfaceLanguage: interfaceLanguage(null, app) };
  const disk = JSON.parse(fs.readFileSync(settingsPath(directory), 'utf8'));
  const settings = migratePreferences(keys.decode(disk, safeStorage));
  if (['Interview Assistant', 'Real Time Interview Copilot'].includes(settings.displayName)) settings.displayName = DEFAULTS.displayName;
  if (settings.deepseekModel === 'deepseek-chat') settings.deepseekModel = 'deepseek-flash';
  if (keys.fields.some(key => disk[key]) && keys.available(safeStorage)) write(settings, directory);
  return { ...defaults, ...settings, interfaceLanguage: interfaceLanguage(settings.interfaceLanguage, app) };
}

function save(partial, directory) {
  const merged = { ...load(directory), ...partial };
  write(merged, directory);
  return merged;
}

module.exports = { load, save, DEFAULTS, settingsPath };
