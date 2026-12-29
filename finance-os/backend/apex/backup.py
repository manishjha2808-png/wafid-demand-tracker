"""Backups stay on this computer (or a drive the user picks). A backup counts only after it has been opened and checked."""
import datetime as dt
import hashlib
import json
import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from . import db as dbm, vault

SKIP = {"Backups", "Logs", "AI_Models", "Database"}


def target(root, folder=""):
    p = Path(folder) if folder else Path(root) / "Backups"
    p.mkdir(parents=True, exist_ok=True)
    return p


def make(root, db, folder="", keep=14, now=None):
    if db.pg:
        raise RuntimeError("Books are kept in PostgreSQL. Back that database up with pg_dump.")
    now = now or dt.datetime.now()
    out = target(root, folder) / f"apex-{now:%Y%m%d-%H%M%S}.zip"
    tmp = out.with_suffix(".part")
    man = {}
    with tempfile.TemporaryDirectory(prefix="apexbk") as d:
        snap = Path(d) / "apex.db"
        db.backup_to(snap)
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            def add(p, name):
                b = Path(p).read_bytes()
                man[name] = hashlib.sha256(b).hexdigest()
                z.writestr(name, b)
            add(snap, "Database/apex.db")
            for p in sorted(Path(root).rglob("*.apx")):
                r = p.relative_to(root)
                if r.parts[0] not in SKIP:
                    add(p, r.as_posix())
            z.writestr("manifest.json", json.dumps({"made": now.isoformat(), "files": man}))
    tmp.replace(out)
    old = sorted(target(root, folder).glob("apex-*.zip"))[:-max(1, int(keep))]
    for p in old:
        p.unlink()
    return {"path": str(out), "size": out.stat().st_size, "files": len(man), "removed": len(old)}


def listing(root, folder=""):
    return [{"name": p.name, "size": p.stat().st_size, "at": dt.datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds")} for p in sorted(target(root, folder).glob("apex-*.zip"), reverse=True)]


def extract(path, to):
    """Unpack after checking every fingerprint. Names that point outside the folder are refused."""
    to = Path(to).resolve()
    with zipfile.ZipFile(path) as z:
        man = json.loads(z.read("manifest.json"))["files"]
        for name, h in man.items():
            p = (to / name).resolve()
            if not p.is_relative_to(to):
                raise ValueError("The backup holds an unsafe file name.")
            b = z.read(name)
            if hashlib.sha256(b).hexdigest() != h:
                raise ValueError(f"{name} in the backup is damaged.")
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b)
    return man


def test(path, dek, engine):
    """Restore into a scratch folder, open the books, replay every entry and check every document."""
    with tempfile.TemporaryDirectory(prefix="apextest") as d:
        man = extract(path, d)
        c = sqlite3.connect(Path(d) / "Database" / "apex.db")
        try:
            if c.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("The database in the backup is damaged.")
        finally:
            c.close()
        x = dbm.Db(d)
        try:
            n = 0
            for (cid,) in x.all("SELECT id FROM companies"):
                n += engine.call("load", "restore-test", x.events(dek, cid))["events"]
            engine.call("unload", "restore-test")
            docs = 0
            for h, rel in x.all("SELECT id, path FROM files"):
                if hashlib.sha256(vault.unseal(dek, (Path(d) / rel).read_bytes(), "file|" + h)).hexdigest() != h:
                    raise ValueError("A document in the backup is damaged.")
                docs += 1
        finally:
            x.close()
    return {"events": n, "documents": docs, "files": len(man)}


def restore(path, root, now=None):
    """Replace the live data. What was there is moved aside, not deleted."""
    root, now = Path(root), now or dt.datetime.now()
    with tempfile.TemporaryDirectory(prefix="apexrs", dir=root) as d:
        man = extract(path, d)
        aside = root / "Backups" / f"before-restore-{now:%Y%m%d-%H%M%S}"
        tops = {n.split("/")[0] for n in man} | {p.name for p in root.iterdir() if p.is_dir() and p.name not in SKIP and p != Path(d)}
        for t in tops:
            if (root / t).exists():
                aside.mkdir(parents=True, exist_ok=True)
                shutil.move(root / t, aside / t)
            if (Path(d) / t).exists():
                shutil.move(Path(d) / t, root / t)
            else:
                (root / t).mkdir()
    return {"aside": str(aside)}
