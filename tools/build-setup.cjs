const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

function releaseVersion(meta) {
  if (
    meta.name !== 'offerwinner' ||
    meta.build?.appId !== 'com.offerwinner.desktop' ||
    meta.main !== 'src/main/main.js' ||
    typeof meta.version !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(meta.version) ||
    meta.version.split('.').some((n) => +n > 65535)
  ) {
    throw new Error('Invalid OfferWinner release');
  }
  return meta.version;
}

async function build(input) {
  if (!input) throw new Error('Usage: npm run setup:win -- <trusted Windows release.zip>');
  const archive = path.resolve(input);
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(archive)) hash.update(chunk);
  const read = (entry) => execFileSync('tar.exe', ['-xOf', archive, entry]);
  const version = releaseVersion(JSON.parse(read('resources/app/package.json')));
  if (
    !read('resources/app/tools/Install-Windows.ps1').equals(
      fs.readFileSync(path.join(__dirname, 'Install-Windows.ps1')),
    )
  ) {
    throw new Error('Use the installer script matching this release');
  }
  const directory = path.resolve(__dirname, '../dist/setup');
  fs.mkdirSync(directory, { recursive: true });
  const output = path.join(directory, 'OfferWinner-' + version + '-x64-Setup.exe');
  execFileSync(
    process.env.MAKENSIS || 'makensis.exe',
    [
      '/V2',
      '/DVERSION=' + version,
      '/DSHA256=' + hash.digest('hex'),
      '/DARCHIVE=' + archive,
      '/DOUTPUT=' + output,
      'windows-setup.nsi',
    ],
    { cwd: __dirname, stdio: 'inherit' },
  );
  const installerHash = createHash('sha256');
  for await (const chunk of fs.createReadStream(output)) installerHash.update(chunk);
  const manifest = { version, bytes: fs.statSync(output).size, sha256: installerHash.digest('hex') };
  fs.writeFileSync(path.join(directory, 'windows-setup.json'), JSON.stringify(manifest));
  console.log(output);
}

if (require.main === module)
  build(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { releaseVersion };
