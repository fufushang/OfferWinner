import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

export function brandWindows(input, output, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || version.split('.').some(n => Number(n) > 65535)) {
    throw new Error('Expected a Windows release version');
  }
  const exe = NtExecutable.from(fs.readFileSync(input));
  const resources = NtExecutableResource.from(exe);
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  if (!versions.length) throw new Error('Missing VERSIONINFO');
  for (const info of versions) {
    for (const lang of info.getAllLanguagesForStringValues()) {
      info.setFileVersion(version, lang.lang);
      info.setProductVersion(version, lang.lang);
      info.setStringValues(lang, {
        FileDescription: 'OfferWinner',
        ProductName: 'OfferWinner',
        CompanyName: 'OfferWinner',
        InternalName: 'OfferWinner',
        OriginalFilename: 'OfferWinner.exe',
        FileVersion: version,
        ProductVersion: version,
      });
    }
    info.outputToResourceEntries(resources.entries);
  }
  const icons = Data.IconFile.from(fs.readFileSync(new URL('../build/offerwinner.ico', import.meta.url)));
  for (const group of Resource.IconGroupEntry.fromEntries(resources.entries)) {
    Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries, group.id, group.lang, icons.icons.map(item => item.data),
    );
  }
  resources.outputResource(exe);
  fs.writeFileSync(output, Buffer.from(exe.generate()), { flag: 'wx' });
}

if (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  brandWindows(...process.argv.slice(2));
}
