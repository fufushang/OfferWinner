"""Publish immutable ZIPs before atomically promoting the release manifest."""
import base64
import gzip
import hashlib
import json
import os
import re
import shutil
import struct
import sys
import tempfile
import zipfile
from pathlib import Path

VERSION = r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}"
PREFIX = "Interview-Assistant-Windows-"


def prepare_update_map(archive, stage, directory):
    """Describe ranges in the public ZIP and a byte-exact, uncompressed install ZIP.

    A portable install has extracted files, not the original compressed bytes.
    Supplying the ZIP framing lets the client copy those files without recompression.
    The existing installer still checks a SHA-256 supplied by the release service.
    """
    def encode(data):
        return base64.b64encode(data).decode('ascii')

    files = []
    plain = stage / 'install.zip'
    with zipfile.ZipFile(archive) as source, archive.open('rb') as raw:
        items = [entry for entry in source.infolist() if not entry.is_dir()]
        if (len(items) > 10000 or sum(e.file_size for e in items) > 1024**3 or
                any(e.compress_type not in (0, 8) or e.flag_bits & 1 for e in items)):
            return None
        with zipfile.ZipFile(plain, 'w', allowZip64=False) as install:
            for entry in items:
                raw.seek(entry.header_offset + 26)
                name_size, extra_size = struct.unpack('<HH', raw.read(4))
                start = raw.tell() + name_size + extra_size
                digest = hashlib.sha256()
                with source.open(entry) as src, install.open(zipfile.ZipInfo(entry.filename), 'w') as dst:
                    while chunk := src.read(1024 * 1024):
                        digest.update(chunk)
                        dst.write(chunk)
                files.append(dict(name=entry.filename, size=entry.file_size, hash=digest.hexdigest(),
                                  offset=start, length=entry.compress_size, method=entry.compress_type))
    with plain.open('rb') as stream:
        install_hash = hashlib.file_digest(stream, 'sha256').hexdigest()
        stream.seek(0)
        for item, record in zip(files, install.infolist()):
            stream.seek(record.header_offset)
            item['header'] = encode(stream.read(30 + len(record.filename.encode('utf8'))))
        stream.seek(install.start_dir)
        data = json.dumps(dict(files=files, trailer=encode(stream.read())), separators=(',', ':')).encode()
    if len(data) > 8 * 1024 * 1024:
        return None
    compressed = gzip.compress(data, compresslevel=6, mtime=0)
    sha = hashlib.sha256(compressed).hexdigest()
    ready = stage / ('windows-map-' + sha + '.gz')
    ready.write_bytes(compressed)
    ready.chmod(0o644)
    os.replace(ready, directory / ready.name)
    return dict(format=1, sha256=sha, bytes=len(compressed), installSha256=install_hash)


def inspect_archive(path):
    with zipfile.ZipFile(path) as archive:
        version = json.loads(archive.read("resources/app/package.json"))["version"]
    if not isinstance(version, str) or not re.fullmatch(VERSION, version):
        raise ValueError("Invalid Windows package version")
    with path.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    return {"version": version, "sha256": digest, "bytes": path.stat().st_size}


def publish(archive, directory):
    directory.mkdir(parents=True, exist_ok=True)
    alias = directory / (PREFIX + "x64.zip")
    manifest = directory / "windows-release.json"
    target = inspect_archive(archive)
    def order(version):
        return tuple(map(int, version.split(".")))
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        stage = Path(tmp)
        entries = {}
        for path in directory.glob(PREFIX + "*.zip"):
            version = path.stem[len(PREFIX):]
            if re.fullmatch(VERSION, version):
                entry = inspect_archive(path)
                if entry["version"] != version:
                    raise ValueError("Historic archive has the wrong version: " + version)
                entries[version] = entry
        paths_to_copy = []
        for path in ([alias, archive] if alias.exists() else [archive]):
            entry = target if path == archive else inspect_archive(path)
            version = entry["version"]
            if version in entries:
                if entries[version] != entry:
                    raise ValueError("Different bytes already published for " + version)
                continue
            paths_to_copy.append((path,version))
            entries[version] = entry
        version = target["version"]
        if any(order(other) > order(version) for other in entries):
            raise ValueError("Refusing to promote an older version")
        for path, copy_version in paths_to_copy:
            copy = stage / (PREFIX + copy_version + ".zip")
            shutil.copyfile(path, copy)
            copy.chmod(0o644)
            os.replace(copy, directory / copy.name)
        history = [entries[v] for v in sorted(entries, key=order, reverse=True) if v != version]
        payload = {**target, "history": history, "schemaVersion": 2}
        delta = prepare_update_map(archive, stage, directory)
        if delta:
            payload['delta'] = delta
        ready = stage / "manifest"
        ready.write_text(json.dumps(payload)+"\n", encoding="utf-8")
        ready.chmod(0o644)
        # New servers resolve /downloads/windows using the manifest's immutable ZIP.
        os.replace(ready, manifest)
        canonical = directory / (PREFIX + version + ".zip")
        if not alias.exists() or not os.path.samefile(alias, canonical):
            os.link(canonical, stage / "alias")
            os.replace(stage / "alias", alias)
    return payload


def manifest_path(directory, legacy=False):
    # Pre-1.16.42 installers time out on new Windows executable resources.
    # Keep their full-download fallback on the same signed-off bridge as their manifest.
    bridge = directory / "windows-bridge.json"
    if legacy and bridge.is_file():
        return bridge
    return directory / "windows-release.json"


def download_name(directory, route):
    if route != "/downloads/windows" and not re.fullmatch("/downloads/windows-" + VERSION, route):
        return None
    try:
        manifest = json.loads(manifest_path(directory, route == "/downloads/windows").read_bytes())
    except (OSError, ValueError):
        return None
    if route == "/downloads/windows":
        if manifest.get("schemaVersion") != 2:
            return PREFIX + "x64.zip"
        version = manifest["version"]
    else:
        version = route.removeprefix("/downloads/windows-")
        if manifest.get("schemaVersion") == 2 and version not in {e["version"] for e in [manifest, *manifest["history"]]}:
            return None
    return PREFIX + version + ".zip" if re.fullmatch(VERSION, version) else None


if __name__ == "__main__":
    publish(Path(sys.argv[1]), Path(sys.argv[2]))
