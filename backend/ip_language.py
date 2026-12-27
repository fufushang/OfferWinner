"""Offline language hint only. No IP storage, remote lookups or price decisions."""
from bisect import bisect_right
from functools import lru_cache
from ipaddress import ip_address, ip_network
import os
from pathlib import Path
from http.cookies import CookieError, SimpleCookie


@lru_cache(maxsize=2)
def ranges(path, modified):
    blocks = {4: [], 6: []}
    for line in path.read_text(encoding="ascii").splitlines():
        network = ip_network(line)
        blocks[network.version].append((int(network.network_address), int(network.broadcast_address)))
    for table in blocks.values():
        table.sort()
        if not table or any(left[1] >= right[0] for left, right in zip(table, table[1:])):
            raise ValueError("Incomplete or overlapping address ranges")
    return blocks


def from_address(value, database):
    if not value or not database:
        return None
    try:
        address = ip_address(value)
        address = getattr(address, "ipv4_mapped", None) or address
        if not address.is_global or address.is_multicast:
            return None
        path = Path(database)
        table = ranges(path, path.stat().st_mtime_ns)[address.version]
        number = int(address)
        index = bisect_right(table, (number, 1 << 128)) - 1
        return "zh-CN" if index >= 0 and number <= table[index][1] else "en"
    except (OSError, ValueError):
        return None


def detect(handler):
    # Only a configured local reverse proxy can supply the client address.
    if not os.getenv("ACCOUNT_PUBLIC_ORIGIN") or handler.client_address[0] not in ("127.0.0.1", "::1"):
        return None
    if os.getenv("ACCOUNT_TRUST_COUNTRY_HEADER") == "1":
        country = handler.headers.get("X-Country-Code", "")
        if country == "CN":
            return "zh-CN"
        if len(country) == 2 and country.isascii() and country.isalpha() and country.isupper() and country != "ZZ":
            return "en"
    return from_address(handler.headers.get("X-Real-IP"), os.getenv("ACCOUNT_CN_RANGES"))


def home_language(handler, query):
    lang = query.get("lang", [""])[0]
    if lang in ("zh", "en"):
        return lang
    cookies = SimpleCookie()
    try:
        cookies.load(handler.headers.get("Cookie", ""))
    except CookieError:
        pass
    saved = cookies.get("ow-language")
    if saved and saved.value in ("zh", "en"):
        return saved.value
    return "en" if detect(handler) == "en" else "zh"
