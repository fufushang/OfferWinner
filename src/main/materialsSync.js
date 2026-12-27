'use strict';

const {createHash, randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function payload(store, settings, owner) {
  const {seq, docs, preparations} = store.snapshot();
  if (preparations.some(item => item.owner !== owner)) throw Error('Material owner mismatch.');
  return {schemaVersion:2, seq, docs, preparations, jobDescription:settings.jobDescription || '',
    interviewProfile:settings.interviewProfile || ''};
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function syncLibrary(space, client, settings, saveContext) {
  let work = Promise.resolve();
  let status = 'local';
  const {store, user, controller, directory} = space;
  const current = () => payload(store, settings(), user.email);
  const request = async body => {
    controller.signal.throwIfAborted();
    const result = await client.materials(user.storageId, body, controller.signal);
    controller.signal.throwIfAborted();
    if (!Number.isSafeInteger(result.revision) || result.revision < 0) throw Error('Invalid revision.');
    return result;
  };

  function install(library, revision) {
    if (!library || library.schemaVersion !== 2 || !Array.isArray(library.docs) ||
        !Array.isArray(library.preparations) || library.preparations.some(p => p.owner !== user.email) ||
        typeof library.interviewProfile !== 'string' || typeof library.jobDescription !== 'string') {
      throw Error('Invalid library.');
    }
    const {seq, docs, preparations, interviewProfile, jobDescription} = library;
    saveContext({interviewProfile, jobDescription});
    store.install({seq, docs, preparations, cloud:{revision, hash:digest(library)}});
    status = 'synced';
  }

  async function exchange(action) {
    const local = current();
    const hash = digest(local);
    const meta = store.snapshot().cloud;
    const base = meta?.revision || 0;
    const dirty = meta ? meta.hash !== hash : !!(local.docs.length || local.preparations.length ||
      local.jobDescription || (local.interviewProfile && !local.interviewProfile.startsWith('Interview practice profile: ')));
    const remote = await request({revision:base});
    if (remote.revision !== base) {
      if (!remote.library || remote.revision < base) return status = 'conflict';
      if (dirty && digest(remote.library) !== hash) {
        if (action !== 'restore') return status = 'conflict';
        fs.writeFileSync(path.join(directory, 'materials-backup-' + randomUUID() + '.json'),
          JSON.stringify(local), {flag:'wx', mode:0o600});
      }
      install(remote.library, remote.revision);
    } else if (!base && action !== 'enable') {
      status = 'local';
    } else if (dirty || !base) {
      const saved = await request({revision:base, library:local});
      if (saved.revision !== base + 1 || saved.conflict) return status = 'conflict';
      store.install({cloud:{revision:saved.revision, hash}});
      status = 'synced';
    } else status = 'synced';
    return status;
  }

  function serialize(fn) {
    const task = work.then(() => {
      controller.signal.throwIfAborted();
      return fn();
    });
    work = task.catch(() => {});
    return task;
  }
  async function refresh(action) {
    try { return await exchange(action); }
    catch (error) {
      controller.signal.throwIfAborted();
      return status = error.code === 'LIMIT' ? 'limit' : 'offline';
    }
  }
  return {
    status: () => status,
    ready: () => work,
    refresh: action => serialize(() => refresh(action)),
    run: (action, fn) => serialize(async () => {
      const result = await fn();
      controller.signal.throwIfAborted();
      if (['upload','upload-one','add','remove','save-preparation','save-context','clear'].includes(action)
          && store.snapshot().cloud) await refresh();
      return result;
    }),
  };
}

module.exports = {syncLibrary};
