'use strict';
const app = process.versions.electron && require('electron').app;
const exit = (code) => (app ? app.exit(code) : process.exit(code));
const { OW_UPDATE_TEST_ORIGIN: origin, OW_UPDATE_TEST_DIR: work } = process.env;
(async () => {
  if (app) {
    app.setPath('userData', work);
    await app.whenReady();
  }
  const { releaseInfo, download } = require('../src/main/windowsUpdate');
  const release = await releaseInfo('0.0.0', origin);
  let received = 0;
  const hash = await download(
    release,
    work + '/rebuilt.zip',
    origin,
    (event) => {
      if (event.phase === 'download' && event.delta) received = event.total;
    },
    work + '/cache',
    work + '/installed',
  );
  if (hash !== release.delta.installSha256) throw Error('Unexpected full fallback');
  require('fs').writeFileSync(
    work + '/result.json',
    JSON.stringify({
      version: release.version,
      map: release.delta.bytes,
      changed: received,
      full: release.bytes,
      verified: hash,
    }),
  );
})()
  .then(() => exit(0))
  .catch((e) => {
    console.error(e);
    exit(1);
  });
