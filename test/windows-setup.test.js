const test = require('node:test');
const assert = require('node:assert/strict');
const { releaseVersion } = require('../tools/build-setup.cjs');

test('Windows setup uses the release version and rejects unrelated or invalid metadata', () => {
  const meta = { ...require('../package.json'), version: '2.3.4' };
  assert.equal(releaseVersion(meta), '2.3.4');
  for (const change of [
    { name: 'other' },
    { build: {} },
    { main: 'other' },
    { version: '../2.3.4' },
    { version: '1.2.65536' },
  ]) {
    assert.throws(() => releaseVersion({ ...meta, ...change }));
  }
});
