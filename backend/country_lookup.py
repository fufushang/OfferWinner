"""Build and query a local DB-IP Country Lite range index (CC BY 4.0).
Data: https://db-ip.com/db/download/ip-to-country-lite
Only country codes are passed to the channel ledger.
"""
from functools import lru_cache
import gzip
import ipaddress
import mmap
import os
from pathlib import Path
import re
import struct
import tempfile

ROW = struct.Struct('>17s17s2s')
DEFAULT = Path(__file__).with_name('country-lite.bin')


def key(ip):
    return bytes([ip.version]) + ip.packed.rjust(16, b'\0')


def build(source, target):
    last = b''
    with gzip.open(source, 'rt', encoding='ascii') as src, tempfile.NamedTemporaryFile(
            dir=target.parent, delete=False) as dst:
        try:
            for line in src:
                first, end, country = line.strip().split(',')
                lo, hi = key(ipaddress.ip_address(first)), key(ipaddress.ip_address(end))
                if not (last < lo <= hi and lo[0]==hi[0] and re.fullmatch('[A-Z]{2}', country)):
                    raise ValueError('Invalid or unordered country record')
                dst.write(ROW.pack(lo, hi, country.encode('ascii')))
                last = hi
            if not last:
                raise ValueError('No country records')
            dst.close()
            Path(dst.name).chmod(0o644)
            os.replace(dst.name, target)
        finally:
            dst.close()
            Path(dst.name).unlink(missing_ok=True)


@lru_cache(maxsize=2)
def index(path, modified):
    with path.open('rb') as f:
        return mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)


def country(address, path=None):
    try:
        ip = ipaddress.ip_address(address)
        ip = getattr(ip, 'ipv4_mapped', None) or ip
        if not ip.is_global or ip.is_multicast:
            return 'ZZ'
        path = path or Path(os.getenv('ACCOUNT_COUNTRY_FILE', DEFAULT))
        data = index(path, path.stat().st_mtime_ns)
        query = key(ip)
        left, right = 0, len(data)//ROW.size
        while left < right:
            mid = (left+right)//2
            start, end, code = ROW.unpack_from(data,mid*ROW.size)
            if query < start:
                right = mid
            elif query > end:
                left = mid+1
            else:
                return code.decode('ascii')
    except (ValueError, OSError, TypeError, OverflowError, struct.error):
        pass
    return 'ZZ'


def peer(handler):
    # The production loopback proxy replaces X-Forwarded-For with $remote_addr.
    remote = handler.client_address[0]
    if remote in ('127.0.0.1', '::1') and handler.public.startswith('https://'):
        return handler.headers.get('X-Forwarded-For', '')
    return remote


if __name__ == '__main__':
    import sys
    build(Path(sys.argv[1]), Path(sys.argv[2]))
