'use strict';
const schema = require('../shared/preferences.json');
const defaults = Object.fromEntries(Object.entries(schema).map(([key, values]) =>
  [key, Array.isArray(values) ? values[0] : values]));
function selectPreferences(settings) {
  return Object.fromEntries(Object.keys(schema).filter(key => settings[key] !== undefined).map(key => [key, settings[key]]));
}
function migratePreferences(settings) {
  if (!settings.shortcuts || !['transcripts', 'responses'].some(key => Object.hasOwn(settings.shortcuts, key))) return settings;
  const shortcuts = { ...settings.shortcuts };
  delete shortcuts.transcripts;
  delete shortcuts.responses;
  return { ...settings, shortcuts };
}
function validate(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Error('Invalid preferences.');
  for (const [field, value] of Object.entries(patch)) {
    if (field === 'shortcuts') {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k=>!Object.hasOwn(schema.shortcuts,k))) throw Error('Unknown shortcut action.');
      const keys=Object.values({...schema.shortcuts,...value});
      if (keys.some(key=>typeof key!=='string' || !/^(Mod|Alt)(\+Shift)?\+([A-Z0-9]|Enter|Up|Down|Left|Right|\\)$/.test(key)) || new Set(keys).size!==keys.length) throw Error('Choose a different, unique shortcut for each action.');
    } else if (!Object.hasOwn(schema,field) || !schema[field].includes(value)) throw Error('Unsupported preference.');
  }
  return patch;
}
module.exports={schema,defaults,selectPreferences,migratePreferences,validate};
