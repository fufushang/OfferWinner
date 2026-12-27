const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Windows product and process names come from the branded executable resource', async (t) => {
  const { NtExecutable, NtExecutableResource, Resource } = await import('resedit');
  const { brandWindows } = await import('../tools/brand-windows.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offerwinner-brand-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const input = path.join(tmp, 'runtime.exe');
  const output = path.join(tmp, 'OfferWinner.exe');
  const exe = NtExecutable.createEmpty(false, false);
  const resources = NtExecutableResource.from(exe);
  const lang = { lang: 1033, codepage: 1200 };
  const version = Resource.VersionInfo.createEmpty();
  version.setStringValues(lang, { FileDescription: 'Electron', LegalCopyright: 'Runtime notice' });
  version.outputToResourceEntries(resources.entries);
  resources.outputResource(exe);
  fs.writeFileSync(input, Buffer.from(exe.generate()));
  assert.throws(() => brandWindows(input, output, '1.16.65536'));
  brandWindows(input, output, '1.16.43');
  const result = NtExecutableResource.from(NtExecutable.from(fs.readFileSync(output)));
  const [info] = Resource.VersionInfo.fromEntries(result.entries);
  const strings = info.getStringValues(lang);
  for (const key of ['FileDescription', 'ProductName', 'CompanyName', 'InternalName']) {
    assert.equal(strings[key], 'OfferWinner');
  }
  assert.equal(strings.OriginalFilename, 'OfferWinner.exe');
  assert.equal(strings.LegalCopyright, 'Runtime notice');
  assert.equal(strings.ProductVersion, '1.16.43');
  assert.equal(strings.FileVersion, '1.16.43');
});
