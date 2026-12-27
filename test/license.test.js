const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const read = name => fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8').replaceAll('\r\n', '\n');
const notices = read('THIRD_PARTY_NOTICES.md');

test('project attribution and third-party terms are kept separate', () => {
  assert.equal(pkg.author, 'fufushang');
  assert.equal(pkg.license, 'MIT');
  const license = read('LICENSE').trim();
  assert.match(license, /^MIT License\n\nCopyright \(c\) 2026 fufushang\n/);
  const upstream = notices.match(/## interview-copilot\n+https:\/\/github\.com\/([^/]+)\/interview-copilot\n/);
  assert.ok(upstream);
  const author = upstream[1];
  assert.notEqual(author, pkg.author);
  assert.ok(notices.includes(license.replace(pkg.author, author)));
  assert.ok(notices.includes(read('src/renderer/katex.LICENSE.txt').trim()));
  assert.ok(notices.includes('Copyright (c) 2009 Kazuhiko Arase'));
  const readme = read('README.md');
  assert.ok(readme.includes('THIRD_PARTY_NOTICES.md'));
  assert.ok(!readme.includes(author) && !JSON.stringify(pkg).includes(author));
});

test('packaging paths distribute both license documents', () => {
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(pkg.build.extraResources.includes(file));
    assert.ok(read('tools/build-windows-beta.sh').includes('cp "$repo/'+file+'" "$win/resources/'+file+'"'));
    assert.ok(read('tools/portable-offerwinner.cjs').includes("'"+file+"'"));
    assert.ok(read('tools/package-staging-windows.py').includes("shutil.copy2(ROOT/'"+file+"', app/'"+file+"')"));
  }
});
