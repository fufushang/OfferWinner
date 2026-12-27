"""Prepare a customer ZIP from a verified Windows release for a public HTTPS origin."""
import argparse
import copy
import hashlib
import ipaddress
import json
import os
import re
import shutil
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import urlsplit


PACKAGE = 'resources/app/package.json'
CLIENT_CONFIG = 'resources/app/src/shared/beta.json'
VERSION = r'(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}'


def public_origin(value):
    url = urlsplit(value)
    if (url.scheme != 'https' or not url.hostname or url.username or url.password or
            url.path not in ('', '/') or url.query or url.fragment):
        raise ValueError('Use a public HTTPS origin with no path, query or credentials.')
    host = url.hostname.rstrip('.').encode('idna').decode('ascii')
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        labels = host.split('.')
        if (len(labels) < 2 or len(host) > 253 or labels[-1] in {'localhost', 'local', 'internal'} or
                any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label, re.I) for label in labels)):
            raise ValueError('Use a public DNS name.') from None
    else:
        if not ip.is_global or ip.is_multicast:
            raise ValueError('A private or loopback address cannot be shipped to customers.')
        if ip.version == 6:
            host = '[' + host + ']'
    if url.port == 0:
        raise ValueError('Use a valid HTTPS port.')
    return 'https://' + host + (f':{url.port}' if url.port not in (None, 443) else '')


def package_release(source, target, origin, version, expected_sha256):
    origin = public_origin(origin)
    if not re.fullmatch(VERSION, version):
        raise ValueError('Use a numeric release version such as 1.14.6.')
    if target.exists():
        raise FileExistsError('Choose a new output ZIP.')
    with source.open('rb') as original:
        if hashlib.file_digest(original, 'sha256').hexdigest() != expected_sha256.lower():
            raise ValueError('The source ZIP does not match its release checksum.')

    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as stage, zipfile.ZipFile(source) as original:
        ready = Path(stage) / 'customer.zip'
        names = set(original.namelist())
        if not {PACKAGE, CLIENT_CONFIG, 'Interview Assistant.exe', 'ffmpeg.dll'} <= names or len(names) != len(original.infolist()):
            raise ValueError('The source runtime is incomplete or has duplicate entries.')
        package = json.loads(original.read(PACKAGE))
        if not re.fullmatch(VERSION, package.get('version', '')) or tuple(map(int, version.split('.'))) <= tuple(map(int, package['version'].split('.'))):
            raise ValueError('The customer release must have a higher version than the source runtime.')
        config = json.loads(original.read(CLIENT_CONFIG))
        if not config.get('managedAI'):
            raise ValueError('Use a runtime with account-managed answers and voice enabled.')
        package['version'] = version
        config['accountOrigin'] = origin
        config['windowsStartupUpdates'] = True
        replacements = {PACKAGE: package, CLIENT_CONFIG: config}
        with zipfile.ZipFile(ready, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as output:
            for entry in original.infolist():
                if entry.filename in replacements:
                    output.writestr(copy.copy(entry), json.dumps(replacements[entry.filename], ensure_ascii=False) + '\n')
                elif entry.is_dir():
                    output.writestr(copy.copy(entry), b'')
                else:
                    with original.open(entry) as reader, output.open(copy.copy(entry), 'w') as writer:
                        shutil.copyfileobj(reader, writer, length=1024 * 1024)
        with zipfile.ZipFile(ready) as output:
            if output.testzip() is not None:
                raise ValueError('The customer ZIP failed verification.')
        os.link(ready, target)

    with target.open('rb') as result:
        return {'version': version, 'accountOrigin': origin, 'sha256': hashlib.file_digest(result, 'sha256').hexdigest(), 'bytes': target.stat().st_size}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('target', type=Path)
    parser.add_argument('--origin', required=True)
    parser.add_argument('--version', required=True)
    parser.add_argument('--source-sha256', required=True)
    args = parser.parse_args()
    print(json.dumps(package_release(args.source, args.target, args.origin, args.version, args.source_sha256)))
