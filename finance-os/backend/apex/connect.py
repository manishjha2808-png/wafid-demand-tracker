"""APEX CONNECT's helper. Chrome starts it, talks to it over stdin/stdout, and it hands files to APEX on this computer.
It accepts files and page tables, and gives back only the return figures a person has released in APEX.
It has no message type for passwords, cookies or codes, and refuses anything it does not know."""
import csv
import http.client
import io
import json
import os
import struct
import sys
from pathlib import Path
from urllib.parse import quote

from . import files, paths

NAME = "com.apex.connect"
EXT_ID = "jkbppkcepahfmcegehijiejojpklkpfn"


def recv(f):
    n = f.read(4)
    if len(n) < 4:
        return None
    size = struct.unpack("=I", n)[0]
    if size > 64 * 1024 * 1024:
        return None
    return json.loads(f.read(size))


def send(f, m):
    b = json.dumps(m).encode()
    f.write(struct.pack("=I", len(b)) + b)
    f.flush()


def api(root, method, path, body=None):
    run = json.loads((Path(root) / "Database" / "runtime.json").read_text())
    c = http.client.HTTPConnection("127.0.0.1", run["port"], timeout=60)
    try:
        c.request(method, path, body, {"X-Apex": "1", "X-Apex-Token": (Path(root) / "Database" / "connect.token").read_text(), "Content-Type": "application/octet-stream"})
        r = c.getresponse()
        d = json.loads(r.read())
        return r.status, d
    finally:
        c.close()


def handle(root, m):
    t = m.get("type") if isinstance(m, dict) else None
    try:
        if t == "status":
            return {"ok": True, **api(root, "GET", "/api/connect/status")[1]}
        if t in ("packs", "result"):
            keep = ("id", "filled", "same", "wrong", "left", "did", "host")
            st, d = api(root, "GET", f"/api/connect/packs?host={quote(str(m.get('host', '')))}") if t == "packs" else api(root, "POST", "/api/connect/result", json.dumps({k: m.get(k) for k in keep}).encode())
            for p in d.get("packs") or []:          # Chrome takes at most 1 MB in one message from the helper
                if p.get("file") and len(p["file"]["text"]) > 600_000:
                    p["file"] = {"name": p["file"]["name"], "big": True}
            return {"ok": st == 200, "locked": st == 423, **d}
        if t == "file":                              # a download the user told the extension to send; Chrome supplies the path
            p = Path(str(m.get("path", "")))
            if not p.is_absolute() or p.is_symlink() or not p.is_file() or p.suffix.lower() not in files.TYPES:
                return {"ok": False, "error": "That file cannot be sent."}
            if p.stat().st_size > files.MAX:
                return {"ok": False, "error": "The file is larger than 60 MB."}
            name, data = p.name, p.read_bytes()
        elif t == "table":                           # visible table text from the page
            rows = m.get("rows")
            if not isinstance(rows, list) or not rows or len(rows) > 20000:
                return {"ok": False, "error": "The page has no table to send."}
            s = io.StringIO()
            csv.writer(s).writerows([[str(c)[:500] for c in r[:60]] for r in rows if isinstance(r, list)])
            name, data = files.safe(str(m.get("name") or "page")) + ".csv", s.getvalue().encode()
        else:
            return {"ok": False, "error": "Unknown message."}
        st, d = api(root, "POST", f"/api/connect/send?name={quote(name)}&host={quote(str(m.get('host', '')))}", data)
        return {"ok": st == 200, "locked": st == 423, **d}
    except (OSError, ValueError, KeyError):
        return {"ok": False, "closed": True, "error": "APEX is not open. Start it, sign in, and send again."}


def last_root():
    """The data folder of the copy of APEX that ran last."""
    try:
        return json.loads(paths.pointer().with_name("connect.json").read_text(encoding="utf-8"))["path"]
    except (OSError, ValueError, KeyError):
        return None


def main(root=None):
    root = paths.data_dir(root or os.environ.get("APEX_DATA") or last_root())
    if os.name == "nt":
        import msvcrt
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    while True:
        m = recv(sys.stdin.buffer)
        if m is None:
            return
        send(sys.stdout.buffer, {"id": m.get("id") if isinstance(m, dict) else None, **handle(root, m)})


def host_dirs():
    """Where Chrome and Chromium look for native hosts on Linux and macOS."""
    h = Path.home()
    if sys.platform == "darwin":
        return [h / "Library/Application Support/Google/Chrome/NativeMessagingHosts"]
    return [h / ".config/google-chrome/NativeMessagingHosts", h / ".config/chromium/NativeMessagingHosts"]


def register(command, root, dirs=None):
    """Tell Chrome (and Edge) about the helper, for this Windows user only. Only our own extension ID may call it."""
    d = Path(root) / "Database"
    man = {"name": NAME, "description": "APEX CONNECT helper", "path": command, "type": "stdio", "allowed_origins": [f"chrome-extension://{EXT_ID}/"]}
    if os.name == "nt":
        import winreg
        paths.pointer().parent.mkdir(parents=True, exist_ok=True)
        paths.pointer().with_name("connect.json").write_text(json.dumps({"path": str(root)}), encoding="utf-8")
        f = d / f"{NAME}.json"
        f.write_text(json.dumps(man, indent=1), encoding="utf-8")
        for k in (r"Software\Google\Chrome\NativeMessagingHosts", r"Software\Microsoft\Edge\NativeMessagingHosts"):
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, k + "\\" + NAME) as h:
                winreg.SetValueEx(h, "", 0, winreg.REG_SZ, str(f))
        return [str(f)]
    out = []
    for x in dirs or host_dirs():
        x.mkdir(parents=True, exist_ok=True)
        (x / f"{NAME}.json").write_text(json.dumps(man, indent=1))
        out.append(str(x / f"{NAME}.json"))
    return out
