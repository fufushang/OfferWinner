import hashlib
import importlib.util
import json
import tempfile
import unittest
import zipfile
from pathlib import Path


spec = importlib.util.spec_from_file_location('public_package', Path(__file__).with_name('package-public-windows.py'))
packaging = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packaging)


class PublicPackageTests(unittest.TestCase):
    def fixture(self, directory):
        archive = directory / 'internal.zip'
        with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as zipped:
            zipped.writestr('Interview Assistant.exe', b'fixture executable')
            zipped.writestr('ffmpeg.dll', b'fixture runtime')
            zipped.writestr(packaging.PACKAGE, json.dumps({'version': '1.14.5', 'name': 'interview-copilot'}))
            zipped.writestr(packaging.CLIENT_CONFIG, json.dumps({
                'accountOrigin': 'http://127.0.0.1:18745', 'managedAI': True, 'windowsStartupUpdates': False,
            }))
            zipped.writestr('resources/app/src/renderer/index.html', 'fixture renderer')
        return archive, hashlib.sha256(archive.read_bytes()).hexdigest()

    def test_customer_archive_uses_https_and_keeps_the_runtime_intact(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            source, digest = self.fixture(directory)
            target = directory / 'customer.zip'
            release = packaging.package_release(source, target, 'https://Interview.Example.com:443/', '1.14.6', digest)
            self.assertEqual(release['accountOrigin'], 'https://interview.example.com')
            with zipfile.ZipFile(target) as archive:
                self.assertEqual(json.loads(archive.read(packaging.PACKAGE))['version'], '1.14.6')
                self.assertEqual(json.loads(archive.read(packaging.CLIENT_CONFIG)), {
                    'accountOrigin': 'https://interview.example.com', 'managedAI': True,
                    'windowsStartupUpdates': True,
                })
                self.assertEqual(archive.read('Interview Assistant.exe'), b'fixture executable')
                self.assertEqual(archive.read('resources/app/src/renderer/index.html'), b'fixture renderer')

    def test_unsafe_or_local_origins_are_rejected(self):
        for origin in ('http://example.com', 'https://127.0.0.1', 'https://192.168.1.10',
                       'https://interview.local', 'https://user:secret@example.com',
                       'https://example.com/path', 'https://example.com?a=1'):
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                packaging.public_origin(origin)

    def test_wrong_hash_and_stale_version_do_not_create_a_customer_archive(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            source, digest = self.fixture(directory)
            target = directory / 'customer.zip'
            with self.assertRaisesRegex(ValueError, 'checksum'):
                packaging.package_release(source, target, 'https://interview.example.com', '1.14.6', '0' * 64)
            with self.assertRaisesRegex(ValueError, 'higher'):
                packaging.package_release(source, target, 'https://interview.example.com', '1.14.5', digest)
            self.assertFalse(target.exists())


if __name__ == '__main__':
    unittest.main()
