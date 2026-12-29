"""Storage. SQLite by default; PostgreSQL on the user's own server if a URL is configured. Event rows can only be added."""
import json
import sqlite3
import threading
from pathlib import Path

from . import vault

TABLES = [
    "CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS logins (id TEXT PRIMARY KEY, name TEXT NOT NULL, wrapped {blob} NOT NULL, totp {blob}, admin INTEGER NOT NULL DEFAULT 0, off INTEGER NOT NULL DEFAULT 0, made TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS companies (id TEXT PRIMARY KEY, name {blob} NOT NULL, made TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS events (company TEXT NOT NULL, seq INTEGER NOT NULL, hash TEXT NOT NULL, prev TEXT NOT NULL, data {blob} NOT NULL, PRIMARY KEY (company, seq))",
    "CREATE TABLE IF NOT EXISTS files (id TEXT NOT NULL, company TEXT NOT NULL, meta {blob} NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, status TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (id, company))",
    "CREATE TABLE IF NOT EXISTS activity (n INTEGER PRIMARY KEY {auto}, at TEXT NOT NULL, kind TEXT NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, at TEXT, hash TEXT, body TEXT, changed TEXT, diff TEXT, error TEXT)",
]
NO = "This table only accepts new rows."


class Db:
    def __init__(self, folder, url=""):
        self.lock = threading.RLock()
        self.pg = url.startswith("postgres")
        self.path = Path(folder) / "Database" / "apex.db"
        if self.pg:
            import psycopg
            self.con = psycopg.connect(url)
            t = {"blob": "BYTEA", "auto": "GENERATED ALWAYS AS IDENTITY"}
        else:
            self.con = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
            for p in ("journal_mode=WAL", "synchronous=FULL", "foreign_keys=ON", "busy_timeout=5000"):
                self.con.execute("PRAGMA " + p)
            t = {"blob": "BLOB", "auto": "AUTOINCREMENT"}
        with self.tx() as x:
            for s in TABLES:
                x(s.format(**t))
            for tab in ("events", "activity"):
                if self.pg:
                    x("CREATE OR REPLACE FUNCTION apex_no_change() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION '%s'; END $$ LANGUAGE plpgsql" % NO)
                    x(f"CREATE OR REPLACE TRIGGER {tab}_keep BEFORE UPDATE OR DELETE ON {tab} FOR EACH ROW EXECUTE FUNCTION apex_no_change()")
                else:
                    for op in ("UPDATE", "DELETE"):
                        x(f"CREATE TRIGGER IF NOT EXISTS {tab}_no_{op.lower()} BEFORE {op} ON {tab} BEGIN SELECT RAISE(ABORT, '{NO}'); END")

    def tx(self):
        return _Tx(self)

    def all(self, sql, *a):
        with self.tx() as x:
            return x(sql, *a).fetchall()

    def one(self, sql, *a):
        r = self.all(sql, *a)
        return r[0] if r else None

    def run(self, sql, *a):
        with self.tx() as x:
            x(sql, *a)

    def meta(self, k, default=None):
        r = self.one("SELECT v FROM meta WHERE k = ?", k)
        return json.loads(r[0]) if r else default

    def set_meta(self, k, v):
        self.run("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, json.dumps(v))

    def log(self, kind, who, text, at):
        self.run("INSERT INTO activity (at, kind, who, text) VALUES (?, ?, ?, ?)", at, kind, who, text)

    # ---------- the encrypted event log ----------
    @staticmethod
    def _aad(c, seq, h):
        return f"event|{c}|{seq}|{h}"

    def add_events(self, x, dek, company, events):
        for e in events:
            x("INSERT INTO events (company, seq, hash, prev, data) VALUES (?, ?, ?, ?, ?)", company, e["seq"], e["hash"], e["prev"],
              vault.seal(dek, json.dumps(e, ensure_ascii=False, separators=(",", ":")).encode(), self._aad(company, e["seq"], e["hash"])))

    def events(self, dek, company):
        return [json.loads(vault.unseal(dek, bytes(d), self._aad(company, s, h))) for s, h, d in
                self.all("SELECT seq, hash, data FROM events WHERE company = ? ORDER BY seq", company)]

    def backup_to(self, path):
        with self.lock:
            out = sqlite3.connect(path)
            try:
                self.con.backup(out)
            finally:
                out.close()

    def close(self):
        with self.lock:
            self.con.close()


class _Tx:
    """One transaction: commits when the block ends, undoes everything if it raises."""

    def __init__(self, db):
        self.db = db

    def __enter__(self):
        self.db.lock.acquire()
        try:
            if not self.db.pg:
                self.db.con.execute("BEGIN IMMEDIATE")
        except BaseException:
            self.db.lock.release()
            raise
        return lambda sql, *a: self.db.con.execute(sql.replace("%", "%%").replace("?", "%s") if self.db.pg and a else sql, a or None) if self.db.pg else self.db.con.execute(sql, a)

    def __exit__(self, t, v, tb):
        try:
            if self.db.pg:
                (self.db.con.rollback if t else self.db.con.commit)()
            else:
                self.db.con.execute("ROLLBACK" if t else "COMMIT")
        finally:
            self.db.lock.release()
