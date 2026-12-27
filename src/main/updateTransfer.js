'use strict';

const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');

const maxBytes = 512 * 1024 * 1024;
const blockSize = 1024 * 1024;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

class RangeUnsupported extends Error {}

// A stalled connection is retried, but a slow, advancing transfer has no fixed deadline.
async function transfer(url, headers, consume, signal) {
  const controller = new AbortController();
  let timer;
  function reset() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 20000);
  }
  function abort() {
    controller.abort();
  }
  signal?.throwIfAborted();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    reset();
    const response = await fetch(url, {
      headers: { ...headers, 'Accept-Encoding': 'identity' },
      redirect: 'error',
      signal: controller.signal,
    });
    return await consume(response, reset);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    controller.abort();
  }
}

async function readBytes(response, size, reset, advance) {
  if (!response.ok || !response.body) throw Error('Download unavailable.');
  const chunks = [];
  let received = 0;
  for await (const chunk of response.body) {
    reset();
    received += chunk.length;
    if (received > size) throw Error('Archive exceeds download limit.');
    chunks.push(chunk);
    advance?.(received);
  }
  if (received !== size) throw Error('Archive size mismatch.');
  return Buffer.concat(chunks, size);
}

function meter(total, progress, delta) {
  const start = performance.now();
  let transferred = 0,
    lastReport = -Infinity,
    shown = 0;
  const partial = new Map();
  function report(key, size, force = false, reused = false) {
    if (!reused) transferred += Math.max(0, size - (partial.get(key) || 0));
    partial.set(key, size);
    const now = performance.now();
    if (!force && now - lastReport < 180) return;
    lastReport = now;
    const received = [...partial.values()].reduce((sum, n) => sum + n, 0);
    shown = Math.max(shown, received);
    const speed = Math.round((transferred * 1000) / Math.max(1, now - start));
    const seconds =
      speed > 0 && total > shown && now - start >= 450 ? Math.ceil((total - shown) / speed) : 0;
    progress({ phase: 'download', size: shown, total, speed, seconds, delta });
  }
  return report;
}

async function cached(file, length) {
  try {
    if ((await fs.stat(file)).size !== length + 64) return;
    const bytes = await fs.readFile(file);
    const data = bytes.subarray(64);
    if (data.length === length && digest(data) === bytes.toString('ascii', 0, 64)) return data;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function store(file, bytes) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(tmp, Buffer.concat([Buffer.from(digest(bytes)), bytes]), {
      flag: 'wx',
      mode: 0o600,
    });
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

// Inclusive byte ranges, requested against the immutable version URL. Each
// verified checkpoint is independent of the app process and the worker count.
async function fetchRanges({ url, bytes, ranges, cache, progress, delta = false, write }) {
  await fs.mkdir(cache, { recursive: true, mode: 0o700 });
  const controller = new AbortController();
  const total = ranges.reduce((sum, { start, end }) => sum + end - start + 1, 0);
  const report = meter(total, progress, delta);
  let cursor = 0,
    completed = 0;
  report('initial', 0, true);
  async function worker() {
    while (cursor < ranges.length) {
      controller.signal.throwIfAborted();
      const { start, end } = ranges[cursor++];
      const length = end - start + 1;
      const file = path.join(cache, start + '-' + end + '.part');
      let data = await cached(file, length);
      const reused = Boolean(data);
      if (!data) {
        for (let attempt = 0; ; attempt++) {
          try {
            data = await transfer(
              url,
              { Range: 'bytes=' + start + '-' + end },
              async (r, reset) => {
                if ([200, 404, 416].includes(r.status)) throw new RangeUnsupported();
                if (r.status !== 206) throw Error('Range download unavailable.');
                if (
                  r.headers.get('content-range') !== 'bytes ' + start + '-' + end + '/' + bytes ||
                  (r.headers.has('content-length') &&
                    Number(r.headers.get('content-length')) !== length)
                ) {
                  throw new RangeUnsupported('Invalid byte range.');
                }
                return readBytes(r, length, reset, (n) => report(start, n));
              },
              controller.signal,
            );
            break;
          } catch (error) {
            if (controller.signal.aborted || error instanceof RangeUnsupported || attempt >= 3)
              throw error;
            report(start, 0);
            await delay(300 * 2 ** attempt, undefined, { signal: controller.signal });
          }
        }
        await store(file, data);
      }
      try {
        await write(start, data);
      } catch (error) {
        // A checkpoint may be internally consistent but fail the publisher's
        // file digest or decompression. Never keep retrying those same bytes.
        await fs.rm(file, { force: true });
        throw error;
      }
      completed++;
      report(start, length, completed === ranges.length, reused);
    }
  }
  const workers = Array.from({ length: Math.min(4, ranges.length) }, worker);
  try {
    await Promise.all(workers);
  } catch (error) {
    controller.abort();
    await Promise.allSettled(workers);
    throw error;
  }
}

async function writeAt(handle, data, position) {
  for (let offset = 0; offset < data.length; ) {
    const { bytesWritten } = await handle.write(
      data,
      offset,
      data.length - offset,
      position + offset,
    );
    if (!bytesWritten) throw Error('Incomplete disk write.');
    offset += bytesWritten;
  }
}

async function verify(file, expected) {
  const hash = createHash('sha256');
  for await (const chunk of require('node:fs').createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw Error('Archive checksum mismatch.');
}

async function sequential(release, dest, origin, progress) {
  await transfer(origin + '/downloads/windows-' + release.version, {}, async (response, reset) => {
    if (response.status !== 200 || !response.body) throw Error('Download unavailable.');
    const total = release.bytes || Number(response.headers.get('content-length')) || 0;
    if (total > maxBytes) throw Error('Archive size mismatch.');
    const report = meter(total, progress, false);
    report(0, 0, true);
    let size = 0;
    const handle = await fs.open(dest, 'wx', 0o600);
    try {
      for await (const chunk of response.body) {
        reset();
        if (size + chunk.length > (total || maxBytes))
          throw Error('Archive exceeds download limit.');
        await writeAt(handle, chunk, size);
        size += chunk.length;
        report(0, size, size === chunk.length);
      }
      if (total && size !== total) throw Error('Archive size mismatch.');
      report(0, size, true);
      progress({ phase: 'verify', size, total: total || size });
    } finally {
      await handle.close();
    }
  });
  await verify(dest, release.sha256);
}

async function fullDownload(release, dest, origin, progress, cache) {
  const bytes = release.bytes;
  if (!bytes || bytes <= blockSize) return sequential(release, dest, origin, progress);
  const ranges = [];
  for (let start = 0; start < bytes; start += blockSize) {
    ranges.push({ start, end: Math.min(start + blockSize, bytes) - 1 });
  }
  const handle = await fs.open(dest, 'wx', 0o600);
  try {
    try {
      await fetchRanges({
        url: origin + '/downloads/windows-' + release.version,
        bytes,
        ranges,
        cache,
        progress,
        write: (start, data) => writeAt(handle, data, start),
      });
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (!(error instanceof RangeUnsupported)) throw error;
    await fs.rm(dest, { force: true });
    return sequential(release, dest, origin, progress);
  }
  progress({ phase: 'verify', size: bytes, total: bytes });
  try {
    await verify(dest, release.sha256);
  } catch (error) {
    await fs.rm(cache, { recursive: true, force: true });
    throw error;
  }
}

module.exports = {
  maxBytes,
  blockSize,
  transfer,
  readBytes,
  digest,
  fetchRanges,
  writeAt,
  verify,
  fullDownload,
};
