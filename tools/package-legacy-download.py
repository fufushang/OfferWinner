"""Combine the portable runtime with the sources of the previous demo release."""
import io
import shutil
import subprocess
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

repo = Path(__file__).resolve().parents[1]
revision = "67b6dd0"
prefix = "resources/app/"
source = subprocess.check_output(["git", "-c", f"safe.directory={repo}", "-C", str(repo),
                                  "archive", "--format=zip", revision, "src", "package.json"])
with ZipFile(sys.argv[1]) as current, ZipFile(io.BytesIO(source)) as old, ZipFile(sys.argv[2], "w", ZIP_DEFLATED) as output:
    for member in current.infolist():
        if member.filename.startswith(prefix+"src/") or member.filename == prefix+"package.json":
            continue
        with current.open(member) as src, output.open(member, "w") as dest:
            shutil.copyfileobj(src, dest)
    for member in old.infolist():
        if not member.is_dir():
            output.writestr(prefix+member.filename, old.read(member))
