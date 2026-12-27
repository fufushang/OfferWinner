"""Use two existing releases with an isolated loopback catalog. No user install."""
import json
import hashlib
import os
import subprocess
import sys
import tempfile
import threading
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
import server
import windows_releases

def install_copy(work, stats):
    # Exercise the actual ZIP extraction and launcher creation, isolating the
    # two OS shortcut folders from the developer's existing installation.
    script = (ROOT / 'tools/Install-Windows.ps1').read_text(encoding='utf-8-sig')
    for folder in ('DesktopDirectory', 'Programs'):
        script = script.replace(f"[Environment]::GetFolderPath('{folder}')",
                                f"(Join-Path $root 'fixture-{folder}')")
    assert 'GetFolderPath' not in script
    script_path = work / 'install.ps1'
    script_path.write_text(script, encoding='utf-8-sig')
    destination = work / 'test-install'
    subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
                    '-File', script_path, '-Archive', work / 'rebuilt.zip', '-InstallDir', destination,
                    '-Sha256', stats['verified'], '-ExpectedVersion', stats['version']], check=True, timeout=180)
    assert (destination/'Interview Assistant.lnk').is_file()
    return destination / 'versions' / (stats['version'] + '-' + stats['verified'][:12])


def check(old, new):
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        catalog = work / 'releases'
        os.environ['ACCOUNT_RELEASE_ROOT'] = str(catalog)
        os.environ['ACCOUNT_NGINX_DOWNLOADS'] = '0'
        with zipfile.ZipFile(old) as previous:
            previous.extractall(work / 'installed')
        windows_releases.publish(new, catalog)
        with ThreadingHTTPServer(('127.0.0.1', 0), server.Handler) as httpd:
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            try:
                origin = 'http://127.0.0.1:' + str(httpd.server_port)
                client = ROOT / 'tools/check-update-rebuild.cjs'
                launcher = ['node', client]
                if os.name == 'nt':
                    launcher = [ROOT / 'node_modules/electron/dist/electron.exe', client]
                env = os.environ.copy()
                env.pop('ELECTRON_RUN_AS_NODE', None)
                env['OW_UPDATE_TEST_DIR'] = tmp
                env['OW_UPDATE_TEST_ORIGIN'] = origin
                result = subprocess.run(launcher, cwd=ROOT, timeout=150, env=env,
                                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
                if result.returncode:
                    raise RuntimeError(f'Client exit {result.returncode}: '+result.stdout.decode(errors='replace')[:600])
            finally:
                httpd.shutdown()
        stats = json.loads((work/'result.json').read_text())
        installed = install_copy(work, stats) if os.name == 'nt' else None
        with zipfile.ZipFile(new) as full, zipfile.ZipFile(work / 'rebuilt.zip') as rebuilt:
            assert full.namelist() == rebuilt.namelist()
            for name in full.namelist():
                with full.open(name) as a, rebuilt.open(name) as b:
                    digest = hashlib.sha256()
                    while data := a.read(1024*1024):
                        assert data == b.read(len(data)), name
                        digest.update(data)
                    assert not b.read(1)
                if installed:
                    with (installed/name).open('rb') as f:
                        assert digest.digest() == hashlib.file_digest(f, 'sha256').digest(), name
            print('PASS', len(full.namelist()), 'files', stats)


if __name__ == '__main__':
    check(*map(Path, sys.argv[1:]))
