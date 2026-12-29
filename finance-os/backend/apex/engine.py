"""Runs the calculation engine (plain JavaScript files) inside this process. No model and no network is involved."""
import atexit
import json
import threading
from pathlib import Path

from py_mini_racer import MiniRacer

from .paths import resource

FILES = ["core", "gst", "tds", "store", "law", "books", "intake", "bank", "recon", "tax", "comply", "audit",
         "importer", "planning", "agents", "ask", "sample", "portal", "views"]
# V8 alone has no TextEncoder; the engine needs only this one browser function.
SHIM = """globalThis.console={log(){},error(){}};
globalThis.TextEncoder=class{encode(s){s=unescape(encodeURIComponent(String(s).toWellFormed?String(s).toWellFormed():String(s)));const b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i);return b;}};"""


class EngineError(Exception):
    """A rule of the books was broken. The message is written for the user."""


class Engine:
    def __init__(self):
        self.lock = threading.RLock()
        self.js = MiniRacer()
        self.js.eval(SHIM)
        for f in FILES:
            self.js.eval(Path(resource("engine", f + ".js")).read_text(encoding="utf-8"))
        atexit.register(self.close)    # V8 keeps a thread that would otherwise hold the program open

    def close(self):
        with self.lock:
            if self.js:
                self.js.close()
                self.js = None

    def call(self, fn, *args):
        with self.lock:
            out = json.loads(self.js.call("call", json.dumps({"fn": fn, "a": list(args)}, ensure_ascii=False)))
        if not out["ok"]:
            raise EngineError(out["error"] if not out.get("bug") else "The request could not be processed: " + out["error"])
        return out.get("v")
