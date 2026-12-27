'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {validVoice} = require('../shared/phone-voice');

function voiceStore(directory, email, action, sample) {
  const key = createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
  const file = path.join(directory, 'phone-voice-' + key + '.json');
  if (action === 'read' && sample === undefined) {
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (record.schemaVersion === 1 && validVoice(record.vector)) return record;
      throw Error('Cannot read your voice profile. Please record it again.');
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  if (action === 'delete' && sample === undefined) { fs.rmSync(file, {force:true}); return null; }
  if (action !== 'save' || !validVoice(sample?.vector) || typeof sample.device !== 'string' || sample.device.length > 256) {
    throw Error('Invalid voice sample.');
  }
  const record = {schemaVersion:1, vector:sample.vector, device:sample.device, updatedAt:new Date().toISOString()};
  const tmp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(record), {mode:0o600});
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, {force:true}); }
  return record;
}
function validPhoneSetup(value) {
  return value && typeof value.device === 'string' && value.device.length <= 256 &&
    !/[\p{Cc}]/u.test(value.device) && (value.other === null || validVoice(value.other)) &&
    Object.keys(value).every(k => ['device','other'].includes(k));
}
module.exports = {voiceStore, validPhoneSetup};
