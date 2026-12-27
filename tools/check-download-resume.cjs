'use strict';

// Live smoke test. No credentials, local files or full archive download required.
const assert = require('node:assert/strict');
const { accountOrigin } = require('../src/main/accounts');

async function verify() {
  const origin = accountOrigin();
  const request = (path, options) => fetch(origin + path, {
    signal: AbortSignal.timeout(20000), redirect: 'error', ...options,
  });
  const manifest = await request('/release/windows');
  assert.equal(manifest.status, 200);
  const { version, bytes } = await manifest.json();
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(Number.isSafeInteger(bytes) && bytes > 1024);
  const latest = '/downloads/windows';
  const pinned = latest + '-' + version;
  const head = await request(latest, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal(Number(head.headers.get('content-length')), bytes);
  assert.match(head.headers.get('content-disposition'), /Interview-Assistant-Windows-x64\.zip/);
  const etag = head.headers.get('etag');
  assert.ok(etag && !etag.startsWith('W/'));

  async function part(path, start, end) {
    const r = await request(path, { headers: { Range: 'bytes=' + start + '-' + end, 'If-Range': etag } });
    if (r.status !== 206) await r.body?.cancel();
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-range'), 'bytes ' + start + '-' + end + '/' + bytes);
    const data = Buffer.from(await r.arrayBuffer());
    assert.equal(data.length, end - start + 1);
    return data;
  }
  const first = await part(latest, 0, 511);
  const second = await part(latest, 512, 1023);
  assert.deepEqual(Buffer.concat([first, second]), await part(pinned, 0, 1023));
  const invalid = await request(latest, { headers: { Range: 'bytes=' + bytes + '-' } });
  await invalid.body?.cancel();
  assert.equal(invalid.status, 416);
  const internal = await request('/_windows/Interview-Assistant-Windows-' + version + '.zip', { method: 'HEAD' });
  assert.equal(internal.status, 404);
  console.log('PASS', version, bytes, 'HEAD, ETag, resume, pinned ZIP, invalid range, private path');
}
verify().catch(error => { console.error(error.message); process.exitCode = 1; });
