"""Build the 1.16.42 bridge and 1.16.43 public release from the verified 1.16.41 runtime."""
from pathlib import Path
import hashlib
import json
import subprocess
import sys
import zipfile


def package(source, output, bridge):
    with source.open("rb") as fp:
        if hashlib.file_digest(fp, "sha256").hexdigest() != "1cc452c85891dfae80da895ef602d0dc2ca7feada9e940bf0277b7837640fb5d":
            raise ValueError("Unexpected 1.16.41 runtime")
    output.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(source) as old:
        runtime = output / "runtime.exe"
        runtime.write_bytes(old.read("OfferWinner.exe"))
        exe = output / "OfferWinner.exe"
        subprocess.run(["node", "tools/brand-windows.mjs", runtime, exe, "1.16.43"], check=True)
        for version in ("1.16.42", "1.16.43"):
            target = output / f"OfferWinner-{version}-x64.zip"
            with zipfile.ZipFile(target, "x", compression=zipfile.ZIP_DEFLATED) as new:
                for entry in old.infolist():
                    name = entry.filename
                    if name == "OfferWinner.exe":
                        data = (runtime if version == "1.16.42" else exe).read_bytes()
                    elif name == "resources/app/package.json":
                        meta = json.loads(old.read(entry))
                        meta["version"] = version
                        data = json.dumps(meta, ensure_ascii=False, indent=2).encode()
                    elif name in ("resources/app/src/main/windowsUpdate.js",
                                  "resources/app/src/main/updateTransfer.js",
                                  "resources/app/tools/Install-Windows.ps1"):
                        data = Path(name.removeprefix("resources/app/")).read_bytes()
                    else:
                        data = old.read(entry)
                    info = zipfile.ZipInfo(name, entry.date_time)
                    info.create_system = 0
                    new.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
            if version == "1.16.42":
                subprocess.run([sys.executable, "tools/build-update-zip.py", target, bridge,
                                output / "bridge.zip"], check=True)


if __name__ == "__main__":
    package(*map(Path, sys.argv[1:]))
