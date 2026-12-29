import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from apex import net  # noqa: E402

net.install()
from apex.api import make_app  # noqa: E402
from apex.core import Apex  # noqa: E402

PW = "correct horse 42"
H = {"x-apex": "1"}


class Box:
    """One running APEX with a signed-in administrator."""

    def __init__(self, root, url=None):
        self.root = Path(root)
        self.apex = Apex(root, url)
        self.app = make_app(self.apex, timer=False)
        self.c = TestClient(self.app, base_url="http://127.0.0.1", headers=H, raise_server_exceptions=False)
        if not self.apex.ready():
            r = self.c.post("/api/setup", json={"user": "owner", "name": "Owner", "password": PW})
            assert r.status_code == 200, r.text
            self.recovery = r.json()["recovery"]
        else:
            assert self.c.post("/api/login", json={"user": "owner", "password": PW}).status_code == 200

    def post(self, p, d=None, code=200, **k):
        r = self.c.post(p, json=d if d is not None else {}, **k) if "files" not in k else self.c.post(p, data=d, **k)
        assert r.status_code == code, (r.status_code, r.text[:400])
        return r.json()

    def view(self, cid, name, **a):
        return self.post(f"/api/c/{cid}/view/{name}", a)

    def exec(self, cid, cmd, args, code=200):
        return self.post(f"/api/c/{cid}/exec", {"cmd": cmd, "args": args}, code)

    def upload(self, path, name, data, code=200, **form):
        return self.post(path, form, code, files={"file": (name, data)})

    def other(self, user, pw=PW):
        c = TestClient(self.app, base_url="http://127.0.0.1", headers=H, raise_server_exceptions=False)
        assert c.post("/api/login", json={"user": user, "password": pw}).status_code == 200
        return c


@pytest.fixture
def box(tmp_path):
    b = Box(tmp_path / "PROJECT_APEX")
    yield b
    b.apex.close()


@pytest.fixture
def demo(box):
    box.cid = box.post("/api/companies", {"demo": True})["id"]
    return box


@pytest.fixture
def gst():
    from apex.engine import Engine
    e = Engine()
    yield lambda st, pan: json.loads(e.js.eval(f"JSON.stringify(Sample.gst('{st}','{pan}'))"))
    e.close()
