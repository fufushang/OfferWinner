'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const downloadWindows = require('../website/download');

const zip = Buffer.from('0123456789abcdefghijklmnopq');
const release = { bytes: zip.length, version: '1.16.10', sha256: createHash('sha256').update(zip).digest('hex') };

function run(read, { signal = new AbortController().signal, manifest = release, progress = () => {} } = {}) {
  return downloadWindows({ signal, progress, chunkSize: 5, request: async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url === '/release/windows-setup') return globalThis.Response.json(manifest);
    assert.equal(url, '/downloads/windows-setup.exe');
    const [, first, last] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range);
    return read(Number(first), Number(last), options.signal);
  } });
}

function partial(start, end, data = zip.subarray(start, end + 1)) {
  return new globalThis.Response(data, { status: 206,
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + zip.length } });
}

test('four concurrent ranges reassemble out of order, including a short tail', async () => {
  let active = 0, peak = 0;
  const samples = [];
  const output = await run(async (start, end) => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, start === 0 ? 30 : 2));
    active--;
    return partial(start, end);
  }, { progress: p => samples.push(p.received) });
  assert.equal(peak, 4);
  assert.deepEqual(Buffer.from(output), zip);
  assert.equal(samples.at(-1), zip.length);
});

test('retry continues at first missing byte and does not double count', async () => {
  const starts = [];
  const output = await run((start, end) => {
    starts.push(start);
    return start === 0 ? partial(start, end, zip.subarray(0, 2)) : partial(start, end);
  });
  assert.equal(starts.filter(x => x === 0).length, 1);
  assert.ok(starts.includes(2));
  assert.deepEqual(Buffer.from(output), zip);
});

test('ignore neither HTTP 200 nor a mismatched range or bad digest', async () => {
  await assert.rejects(run(() => new globalThis.Response(zip)), /range/);
  await assert.rejects(run(() => partial(4, 9)), /range/);
  await assert.rejects(run((a, b) => partial(a, b), { manifest: { ...release, sha256: '0'.repeat(64) } }), /checksum/);
  for (const invalid of [{ bytes: -1 }, { bytes: 1024 ** 3 }, { version: '../bad' }, { sha256: '' }]) {
    await assert.rejects(run(assert.fail, { manifest: { ...release, ...invalid } }), /manifest/);
  }
});

test('cancel shuts down every connection', async () => {
  const controller = new AbortController();
  let closed = 0;
  const result = run((a, b, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { closed++; reject(signal.reason); });
  }), { signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(closed, 4);
});

test('both languages retain a direct link even without browser crypto', () => {
  for (const file of ['index.html', 'en.html']) {
    const html = fs.readFileSync(path.join(__dirname, '../website', file), 'utf8');
    assert.match(html, /id="fast-download" hidden/);
    assert.match(html, /id="standard-download" href="\/downloads\/windows-setup\.exe"/);
    assert.match(html, /src="\/site\/download.js"/);
    assert.match(html, /download="OfferWinner-Setup.exe"/);
  }
});

test('a cancelled or unverified transfer never triggers file saving', async () => {
  const vm = require('node:vm');
  const script = fs.readFileSync(path.join(__dirname, '../website/download.js'), 'utf8');
  const elements = new Map();
  let saves = 0;
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hasAttribute: () => false, removeAttribute: () => {}, addEventListener: () => {},
      querySelector: element, click: () => { saves++; },
    });
    return elements.get(id);
  };
  let valid = false;
  vm.runInNewContext(script, {
    document: { documentElement: {lang:'en'}, getElementById: element, querySelector: element },
    window: { addEventListener: () => {} },
    crypto: globalThis.crypto, AbortController, AbortSignal: globalThis.AbortSignal,
    ReadableStream: globalThis.ReadableStream, performance: globalThis.performance,
    Blob, URL: {createObjectURL: () => 'blob:test'}, setTimeout, clearTimeout,
    fetch: async path => path === '/release/windows-setup'
      ? globalThis.Response.json(valid ? release : {...release, sha256: '0'.repeat(64)})
      : partial(0, zip.length - 1),
  });
  const fast = element('fast-download');
  const cancelled = fast.onclick();
  element('transfer-cancel').onclick();
  await cancelled;
  assert.equal(element('transfer-status').textContent, 'Download cancelled');
  assert.equal(saves, 0);
  await fast.onclick();
  assert.match(element('transfer-status').textContent, /Checksum failed/);
  assert.equal(saves, 0);
  valid = true;
  await fast.onclick();
  assert.equal(saves, 1);
  assert.equal(element('transfer-save').hidden, false);
  assert.equal(fast.disabled, false);
});
