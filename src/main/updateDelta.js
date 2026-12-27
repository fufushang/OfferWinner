'use strict';

// Electron normally treats .asar files as folders. Hash and copy their actual bytes.
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gunzipSync, inflateRawSync } = require('node:zlib');
const {
  blockSize,
  transfer,
  readBytes,
  digest,
  fetchRanges,
  writeAt,
  verify,
} = require('./updateTransfer');
const sha = /^[a-f0-9]{64}$/;

function supported(delta) {
  return (
    delta?.format === 1 &&
    sha.test(delta.sha256) &&
    sha.test(delta.installSha256) &&
    Number.isSafeInteger(delta.bytes) &&
    delta.bytes > 0 &&
    delta.bytes <= 4 * 1024 * 1024
  );
}

async function fileList(release, origin) {
  const meta = release.delta;
  const raw = await transfer(origin + '/release/windows-map/' + meta.sha256, {}, (r, reset) =>
    readBytes(r, meta.bytes, reset),
  );
  if (digest(raw) !== meta.sha256) throw Error('Update map checksum mismatch.');
  const { files, trailer } = JSON.parse(
    gunzipSync(raw, { maxOutputLength: 8 * 1024 * 1024 }).toString('utf8'),
  );
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.length > 10000 ||
    typeof trailer !== 'string'
  ) {
    throw Error('Invalid update map.');
  }
  let position = 0;
  const names = new Set();
  const entries = files.map((item) => {
    const { name, size, offset, length, method, hash, header } = item;
    if (
      typeof name !== 'string' ||
      name.length > 1024 ||
      /[\\:\x00-\x1f]/.test(name) ||
      name
        .split('/')
        .some(
          (part) =>
            !part || /[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part),
        ) ||
      names.has(name.toLowerCase()) ||
      ![size, offset, length].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      offset + length > release.bytes ||
      ![0, 8].includes(method) ||
      !sha.test(hash) ||
      typeof header !== 'string'
    ) {
      throw Error('Invalid update entry.');
    }
    names.add(name.toLowerCase());
    const prefix = Buffer.from(header, 'base64');
    if (
      prefix.readUInt32LE(0) !== 0x04034b50 ||
      prefix.subarray(30).toString('utf8') !== name ||
      prefix.readUInt32LE(18) !== size ||
      prefix.readUInt32LE(22) !== size
    )
      throw Error('Invalid ZIP header.');
    const at = position + prefix.length;
    position = at + size;
    if (position > 1024 ** 3 + 8 * 1024 * 1024) throw Error('Update too large.');
    return { name, size, offset, length, method, hash, prefix, at };
  });
  return { entries, trailer: Buffer.from(trailer, 'base64'), position };
}

async function reuse(root, item, out) {
  const file = path.join(root, item.name);
  const resolved = await fs.promises.realpath(file).catch(() => null);
  if (!resolved || path.relative(root, resolved) !== item.name.split('/').join(path.sep))
    return false;
  const stat = await fs.promises.stat(file);
  if (!stat.isFile() || stat.size !== item.size) return false;
  let size = 0;
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { highWaterMark: blockSize })) {
    if (size + chunk.length > item.size) return false;
    hash.update(chunk);
    await writeAt(out, chunk, item.at + size);
    size += chunk.length;
  }
  return size === item.size && hash.digest('hex') === item.hash;
}

// Merge nearby changed entries so dozens of tiny JS files do not cost dozens
// of round trips. Large changed binaries are handled by the full downloader.
function groupRanges(missing, bytes) {
  const ranges = [];
  for (const item of missing.sort((a, b) => a.offset - b.offset)) {
    const start = item.offset,
      end = start + item.length - 1;
    const last = ranges.at(-1);
    if (
      !item.length ||
      item.length > 8 * blockSize ||
      item.size > 32 * blockSize ||
      (last && last.end >= start)
    )
      throw Error('Full download required.');
    if (last && start - last.end <= 4096 && end - last.start < blockSize) {
      last.end = end;
      last.items.push(item);
    } else ranges.push({ start, end, items: [item] });
  }
  if (
    ranges.length > 256 ||
    ranges.reduce((sum, r) => sum + r.end - r.start + 1, 0) >= bytes * 0.8
  ) {
    throw Error('Full download is smaller.');
  }
  return ranges;
}

async function deltaDownload(release, dest, origin, progress, cache, installDir) {
  progress({ phase: 'prepare' });
  const { entries, trailer, position } = await fileList(release, origin);
  const root = await fs.promises.realpath(installDir);
  const out = await fs.promises.open(dest, 'wx', 0o600);
  try {
    const missing = [];
    for (const entry of entries) {
      await writeAt(out, entry.prefix, entry.at - entry.prefix.length);
      if (!(await reuse(root, entry, out))) missing.push(entry);
    }
    await writeAt(out, trailer, position);
    const ranges = groupRanges(missing, release.bytes);
    const groups = new Map(ranges.map((r) => [r.start, r.items]));
    await fetchRanges({
      url: origin + '/downloads/windows-' + release.version,
      bytes: release.bytes,
      ranges,
      cache,
      progress,
      delta: true,
      async write(start, data) {
        for (const item of groups.get(start)) {
          const i = item.offset - start;
          const packed = data.subarray(i, i + item.length);
          const decoded =
            item.method === 8
              ? inflateRawSync(packed, { maxOutputLength: item.size || 1 })
              : packed;
          if (decoded.length !== item.size || digest(decoded) !== item.hash)
            throw Error('Invalid delta bytes.');
          await writeAt(out, decoded, item.at);
        }
      },
    });
  } finally {
    await out.close();
  }
  progress({ phase: 'verify' });
  await verify(dest, release.delta.installSha256);
}
module.exports = { supported, deltaDownload };
