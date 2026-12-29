"""The only way out of this computer. Everything else is refused at socket level, and each attempt is written down."""
import contextlib
import ipaddress
import socket
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

_allow = threading.local()
blocked = []          # (time, destination) of refused attempts, moved into the activity log by the app
_installed = False
# Official sites the program may read, and only while online mode is on.
HOSTS = {"www.gst.gov.in", "services.gst.gov.in", "tutorial.gst.gov.in", "cbic-gst.gov.in", "www.cbic.gov.in", "gstcouncil.gov.in", "www.incometax.gov.in", "www.incometaxindia.gov.in",
         "incometaxindia.gov.in", "www.mca.gov.in", "www.rbi.org.in", "sezindia.gov.in", "commerce.gov.in"}


class NetworkRefused(ConnectionError):
    pass


def _local(host):
    try:
        return ipaddress.ip_address(str(host).split("%")[0]).is_loopback
    except ValueError:
        return str(host).lower() in ("localhost", "", "ip6-localhost")


def _hook(event, args):
    if event == "socket.connect":
        addr = args[1]
        host = addr[0] if isinstance(addr, tuple) else ""       # a string address is a local pipe or unix socket
    elif event == "socket.getaddrinfo":
        host = args[0] if isinstance(args[0], str) else (args[0] or b"").decode() if args[0] else ""
    else:
        return
    if _local(host) or getattr(_allow, "on", False):
        return
    blocked.append((time.time(), str(host)))
    raise NetworkRefused(f"Connection to {host} was refused: APEX works offline unless you start an online check.")


def install():
    global _installed
    if not _installed:
        sys.addaudithook(_hook)
        _installed = True


@contextlib.contextmanager
def permitted():
    _allow.on = True
    try:
        yield
    finally:
        _allow.on = False


class _SameList(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def check(url):
    u = urlsplit(url)
    if u.scheme != "https" or u.hostname not in HOSTS or u.port not in (None, 443):
        raise NetworkRefused(f"{u.hostname or url} is not on the list of official sites.")


def fetch(url, limit=3_000_000, timeout=25):
    """Read one official page. Sends no cookies, no user data and a plain program name."""
    check(url)
    with permitted():
        op = urllib.request.build_opener(_SameList(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))
        with op.open(urllib.request.Request(url, headers={"User-Agent": "APEX/0.1", "Accept": "text/html,application/pdf"}), timeout=timeout) as r:
            return r.status, r.headers.get_content_type(), r.read(limit)
