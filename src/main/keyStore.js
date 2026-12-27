'use strict';

const fields = ['deepgramApiKey', 'geminiApiKey', 'openaiApiKey', 'deepseekApiKey'];
function available(vault) {
  return vault.isEncryptionAvailable() && (process.platform !== 'linux' || vault.getSelectedStorageBackend?.() !== 'basic_text');
}
function encode(settings, vault) {
  const disk = { ...settings, encryptedKeys: {} };
  for (const key of fields) {
    if (settings[key]) {
      if (!available(vault)) throw new Error('Unlock the system key store before saving credentials.');
      disk.encryptedKeys[key] = vault.encryptString(settings[key]).toString('base64');
    }
    delete disk[key];
  }
  return disk;
}
function decode(disk, vault) {
  const settings = { ...disk };
  for (const [name, value] of Object.entries(disk.encryptedKeys || {})) {
    if (fields.includes(name)) settings[name] = vault.decryptString(Buffer.from(value, 'base64'));
  }
  delete settings.encryptedKeys;
  return settings;
}
module.exports = { fields, encode, decode, available };
