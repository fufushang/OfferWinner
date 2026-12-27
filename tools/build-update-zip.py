"""Keep the old executable entry only in the updater ZIP, never in the public ZIP."""
from pathlib import Path
import argparse
import shutil
import zipfile


def build_update(public, bridge, output):
    with zipfile.ZipFile(public) as source:
        if 'OfferWinner.exe' not in source.namelist() or 'Interview Assistant.exe' in source.namelist():
            raise ValueError('Expected a clean OfferWinner Windows ZIP')
    with public.open('rb') as source, output.open('xb') as target:
        shutil.copyfileobj(source, target)
    with zipfile.ZipFile(output, 'a') as archive:
        entry = zipfile.ZipInfo('Interview Assistant.exe')
        entry.create_system = 0
        archive.writestr(entry, bridge.read_bytes())
        # Extract both executables early so Windows can finish inspecting them before directory promotion.
        archive.filelist.sort(key=lambda item: not item.filename.endswith('.exe'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    for name in ('public', 'bridge', 'output'):
        parser.add_argument(name, type=Path)
    build_update(**vars(parser.parse_args()))
