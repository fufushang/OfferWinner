"""Build a separate, portable Windows test client from the current src tree."""
from pathlib import Path
import json
import shutil
import subprocess
import zipfile
import hashlib
import sys

ORIGIN = 'https://test.offerwinner.com'
ROOT = Path(__file__).resolve().parents[1]
VERSION = '1.16.39-test.1'
NAME = 'OfferWinner-Test-' + VERSION + '-win-x64'


def change(file, old, new, count=1):
    text = file.read_text(encoding='utf-8')
    if text.count(old) != count:
        raise ValueError(f'Unexpected source in {file.name}: {old}')
    file.write_bytes(text.replace(old, new).encode())


def build(out):
    runtime = ROOT/'node_modules/electron/dist'
    target = out/NAME
    out.mkdir(parents=True, exist_ok=True)
    if target.exists() or (out/(NAME+'.zip')).exists():
        raise FileExistsError('Choose an unused build directory')
    shutil.copytree(runtime, target, ignore=shutil.ignore_patterns('default_app.asar'))
    (target/'electron.exe').rename(target/'OfferWinner Test.exe')
    app = target/'resources/app'
    app.mkdir(parents=True)
    shutil.copy2(ROOT/'LICENSE', app/'LICENSE')
    shutil.copy2(ROOT/'THIRD_PARTY_NOTICES.md', app/'THIRD_PARTY_NOTICES.md')
    package = json.loads((ROOT/'package.json').read_text())
    package.update(name='offerwinner-test',productName='OfferWinner Test',version=VERSION,homepage=ORIGIN)
    for key in ('build','devDependencies','scripts'):
        package.pop(key,None)
    (app/'package.json').write_text(json.dumps(package,indent=2), encoding='utf8')
    deps = subprocess.check_output(['npm.cmd','ls','--omit=dev','--parseable','--all'], cwd=ROOT, text=True)
    for name in deps.splitlines()[1:]:
        folder = Path(name)
        relative = folder.relative_to(ROOT/'node_modules')
        shutil.copytree(folder, app/'node_modules'/relative,ignore=shutil.ignore_patterns('node_modules','.git','.env'))
    files = subprocess.check_output(['git','ls-files','-z','src'],cwd=ROOT).decode().split(chr(0))
    for name in filter(None,files):
        (app/name).parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(ROOT/name,app/name)
    (app/'src/shared/beta.json').write_text(json.dumps(dict(accountOrigin=ORIGIN,managedAI=True,
        windowsStartupUpdates=False,googleSignIn=False)),encoding='utf8')
    main = app/'src/main'
    renderer = app/'src/renderer'
    shutil.copy2(ROOT/'tools/staging-gateway.cjs',main/'staging-gateway.cjs')
    change(main/'main.js',"app.setName('OfferWinner');","""app.setName('OfferWinner Test');
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const profile = path.join(app.getPath('appData'),'OfferWinner-Test');
  require('node:fs').mkdirSync(profile,{recursive:true});
  app.setPath('userData',profile);
  app.setPath('sessionData',profile);
}""")
    change(main/'singleInstance.js',"'interview-copilot'", "'OfferWinner-Test'")
    change(main/'settings.js',"displayName: 'OfferWinner'", "displayName: 'OfferWinner Test'")
    change(main/'accounts.js',"process.env.INTERVIEW_ACCOUNT_ORIGIN || require('../shared/beta.json').accountOrigin || localOrigin","require('../shared/beta.json').accountOrigin")
    change(main/'accounts.js','  origin = accountOrigin(origin);',"""  origin = accountOrigin(origin);
  const stageFetch = require('./staging-gateway.cjs').stagingGateway(directory, vault, origin);""")
    change(main/'accounts.js','fetch(origin + route, {','stageFetch(origin + route, {',2)
    change(main/'accounts.js',"      const error = new Error('Account service unavailable. Check your connection.');","""      if (!cause.cause && cause.name === 'Error') throw cause;
      const error = new Error('Account service unavailable. Check your connection.');""")
    change(renderer/'index.html','<strong>OfferWinner</strong>', '<strong>OfferWinner · TEST</strong>')
    change(renderer/'index.html','<form id="accountForm">','''<form id="accountForm">
        <label class="setting">TEST · 访问密码 / Site key
          <input id="previewPassword" type="password" autocomplete="off" maxlength="32" placeholder="preview · 首次登录 / first login">
        </label>''')
    change(renderer/'accounts.js',"email: $('accountEmail').value, password:", "previewPassword:$('previewPassword').value.trim(), email: $('accountEmail').value, password:")
    change(renderer/'accounts.js',"    await displayAccount(await window.api.account(action, credentials));","""    await displayAccount(await window.api.account(action, credentials));
    if (['login','register'].includes(action)) $('previewPassword').value = '';""")
    # Only ephemeral, unguessable staging fixture IDs are honored during browser QA.
    change(main/'interfaceLanguage.js',"      credentials: 'omit',", """      headers: process.env.OW_QA_FIXTURE ? {'X-OW-QA-Fixture':process.env.OW_QA_FIXTURE} : {},
      credentials: 'omit',""")
    archive = out/(NAME+'.zip')
    with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for file in sorted(target.rglob('*')):
            if file.is_file():
                z.write(file,file.relative_to(target))
    with zipfile.ZipFile(archive) as z:
        assert not z.testzip()
        assert json.loads(z.read('resources/app/src/shared/beta.json'))['accountOrigin']==ORIGIN
        assert not any(n.endswith(('.env','.sqlite3','.token','.bin.key','access.json')) for n in z.namelist())
    print(archive)
    print(hashlib.sha256(archive.read_bytes()).hexdigest())


if __name__=='__main__':
    build(Path(sys.argv[1]).resolve())
