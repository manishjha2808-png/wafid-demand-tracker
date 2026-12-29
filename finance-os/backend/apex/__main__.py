"""apex serve | apex connect | apex register | apex backup | apex check"""
import argparse
import json
import os
import shlex
import socket
import sys
from pathlib import Path


def free_port(want):
    for p in (want, 0):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", p))
                return s.getsockname()[1]
            except OSError:
                continue
    raise SystemExit("No free port.")


def launcher(root):
    """Chrome starts a native host with its own arguments, so it needs one file to run."""
    frozen = getattr(sys, "frozen", False)
    if frozen and os.name == "nt":
        return str(Path(sys.executable).with_name("apex-connect.exe"))
    # Chrome may run with another HOME, so the script names the data folder itself.
    env = {"APEX_DATA": str(root), **({} if frozen else {"PYTHONPATH": str(Path(__file__).resolve().parents[1])})}
    run = [str(Path(sys.executable).with_name("apex-connect"))] if frozen else [sys.executable, "-m", "apex", "connect"]
    f = Path(root) / "Database" / "apex-connect.sh"
    f.write_text("#!/bin/sh\n" + " ".join(f"{k}={shlex.quote(v)}" for k, v in env.items()) + " exec " + " ".join(map(shlex.quote, run)) + "\n")
    f.chmod(0o700)
    return str(f)


def main(argv=None):
    a = argparse.ArgumentParser(prog="apex")
    a.add_argument("what", nargs="?", default="serve")
    a.add_argument("--data")
    a.add_argument("--port", type=int, default=17817)
    a.add_argument("--ui")
    a.add_argument("--die-with-parent", action="store_true")
    o, _ = a.parse_known_args(argv)
    # Chrome passes the calling extension's address as the first argument.
    if o.what == "connect" or o.what.startswith("chrome-extension://") or Path(sys.argv[0]).stem == "apex-connect":
        from . import connect
        return connect.main(o.data)
    from . import net, paths
    net.install()
    root = paths.data_dir(o.data)
    from .core import Apex
    if o.what == "register":
        from . import connect
        print("\n".join(connect.register(launcher(root), root)))
        return None
    if o.what == "check":
        x = Apex(root)
        print(json.dumps({"ok": True, "folder": str(root), "events": x.db.one("SELECT COUNT(*) FROM events")[0]}))
        return x.close()
    if o.what == "backup":
        x = Apex(root)
        print(json.dumps(x.backup_now()))
        return x.close()
    import uvicorn

    from . import connect
    from .api import make_app
    port = free_port(o.port)
    paths.write_private(root / "Database" / "runtime.json", json.dumps({"port": port, "pid": os.getpid()}))
    try:
        connect.register(launcher(root), root)
    except OSError:
        pass                                          # the extension is optional
    srv = uvicorn.Server(uvicorn.Config(make_app(Apex(root), o.ui), host="127.0.0.1", port=port, log_level="warning", access_log=False))
    if o.die_with_parent:                             # the desktop window holds our input open; when it closes, we stop cleanly
        import threading

        def watch():
            sys.stdin.buffer.read()
            srv.should_exit = True
        threading.Thread(target=watch, daemon=True).start()
    print(f"APEX READY {port}", flush=True)
    srv.run()
    return None


if __name__ == "__main__":
    main()
