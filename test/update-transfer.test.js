'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const { gzipSync } = require('node:zlib');
const { download } = require('../src/main/windowsUpdate');
const { blockSize, digest } = require('../src/main/updateTransfer');

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-transfer-'));
  const body = randomBytes(6 * blockSize + 119);
  const release = { version: '2.0.7', sha256: digest(body), bytes: body.length };
  const state = { starts: [], peak: 0, active: 0, whole: 0 };
  const server = createServer(async (req, res) => {
    if (req.url.startsWith('/release/windows-map/')) return res.end(state.map);
    if (req.url === '/downloads/windows-2.0.7' && !req.headers.range) {
      state.whole++;
      return res.end(body);
    }
    assert.equal(req.url, '/downloads/windows-2.0.7');
    const [, start, end] = req.headers.range.match(/^bytes=(\d+)-(\d+)$/).map(Number);
    state.starts.push(start);
    state.peak = Math.max(++state.active, state.peak);
    await pause(40);
    state.active--;
    if (state.ignore) return res.end(body);
    if (state.down === start) return res.writeHead(503).end();
    res.writeHead(206, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + body.length });
    res.end(state.corrupt ? Buffer.alloc(end - start + 1) : body.subarray(start, end + 1));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await fs.rm(base, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const events = [];
  const run = (name) =>
    download(release, path.join(base, name), origin, (e) => events.push(e), base, base);
  return { state, base, release, events, run, body };
}

test('parallel pinned downloads retry interrupted blocks and resume from verified checkpoints', async (t) => {
  const { state, base, release, events, run, body } = await fixture(t);
  state.down = 5 * blockSize;
  await assert.rejects(run('partial'), /unavailable/);
  await assert.rejects(fs.stat(path.join(base, 'partial')), { code: 'ENOENT' });
  assert.ok(state.peak > 1 && state.peak <= 4);
  assert.equal(state.starts.filter((n) => n === state.down).length, 4);
  const dir = path.join(base, release.sha256, 'full');
  assert.equal((await fs.readdir(dir)).length, 6);
  await fs.writeFile(
    path.join(dir, '0-' + (blockSize - 1) + '.part'),
    Buffer.alloc(blockSize + 64),
  );
  state.down = null;
  state.starts = [];
  events.length = 0;
  await run('partial');
  assert.deepEqual(
    state.starts.sort((a, b) => a - b),
    [0, 5 * blockSize],
  );
  assert.equal(state.whole, 0);
  assert.ok((await fs.readFile(path.join(base, 'partial'))).equals(body));
  assert.equal(events.at(-1).phase, 'verify');
  assert.ok(events.every((e, i) => !i || e.size >= events[i - 1].size));
  assert.ok(!(await fs.stat(dir).catch(() => null)));
});

test('servers ignoring Range fall back to one verified full stream', async (t) => {
  const { state, base, run, body } = await fixture(t);
  state.ignore = true;
  await run('full');
  assert.equal(state.whole, 1);
  assert.ok((await fs.readFile(path.join(base, 'full'))).equals(body));
});

test('bad range data is rejected and cannot poison the next attempt', async (t) => {
  const { state, base, release, run } = await fixture(t);
  state.corrupt = true;
  await assert.rejects(run('bad'), /checksum/);
  await assert.rejects(fs.stat(path.join(base, 'bad')), { code: 'ENOENT' });
  assert.ok(!(await fs.stat(path.join(base, release.sha256, 'full')).catch(() => null)));
  state.corrupt = false;
  assert.equal(await run('fixed'), release.sha256);
});

test('untrusted delta metadata or unsafe filenames trigger verified full fallback', async (t) => {
  const { state, release, events, run } = await fixture(t);
  state.map = gzipSync(JSON.stringify({ files: [{ name: '../outside' }], trailer: '' }));
  release.delta = {
    format: 1,
    sha256: digest(state.map),
    installSha256: '0'.repeat(64),
    bytes: state.map.length,
  };
  assert.equal(await run('safe'), release.sha256);
  assert.ok(events.some((e) => e.phase === 'fallback'));
  events.length = 0;
  release.delta.sha256 = '0'.repeat(64);
  assert.equal(await run('mismatch'), release.sha256);
  assert.ok(events.some((e) => e.phase === 'fallback'));
});
