"""The application behind the API: sessions, companies, the write path, documents, backups and the import tray."""
import datetime as dt
import ipaddress
import json
import os
import re
import secrets
import threading
import time
import zipfile
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.exceptions import InvalidTag

from . import ai, backup, files, net, ocr, paths, sync, vault
from .db import Db
from .engine import Engine, EngineError

IDLE = 30 * 60
SERVER_ONLY = {"company.create", "doc.add"}          # these need a file or a login behind them, so only the backend may issue them
DEFAULTS = {"model": "", "useModel": False, "online": False, "extension": True, "backupFolder": "", "backupKeep": 14, "backupHours": 24}


class Refused(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def today():
    return dt.date.today().isoformat()


def local_db(url):
    """A PostgreSQL server must be on this computer or on the office network."""
    h = urlsplit(url).hostname or "127.0.0.1"
    try:
        ok = ipaddress.ip_address(h).is_private or ipaddress.ip_address(h).is_loopback
    except ValueError:
        ok = h == "localhost"
    if not ok:
        raise Refused("The database address is outside your office network. APEX keeps financial data local.")
    return url


class Apex:
    def __init__(self, root=None, db_url=None):
        self.root = paths.data_dir(root)
        self.url = local_db(db_url or os.environ["APEX_DB_URL"]) if (db_url or os.environ.get("APEX_DB_URL")) else ""
        self.lock = threading.RLock()
        self.db = Db(self.root, self.url)
        self.engine = Engine()
        self.sessions, self.fails, self.opened, self.plans, self.seen = {}, {}, set(), {}, {}
        self.packs, self.last_cid = {}, None        # figures released to the extension, and the company last looked at
        sync.seed(self.db)
        self.token_file = self.root / "Database" / "connect.token"
        if not self.token_file.exists():
            paths.write_private(self.token_file, secrets.token_urlsafe(32))

    # ---------- settings ----------
    def config(self):
        return {**DEFAULTS, **(self.db.meta("config") or {})}

    def set_config(self, s, d):
        self.need_admin(s)
        bad = set(d) - set(DEFAULTS)
        if bad:
            raise Refused(f"Setting {bad.pop()} is not known.")
        if d.get("backupFolder"):
            p = Path(d["backupFolder"])
            if not p.is_absolute() or str(p).startswith(("\\\\", "//")) or not p.is_dir():
                raise Refused("Choose a folder that exists on this computer or an attached drive.")
        if "backupKeep" in d and not 1 <= int(d["backupKeep"]) <= 365:
            raise Refused("Keep between 1 and 365 backups.")
        c = {**self.config(), **d}
        self.db.set_meta("config", c)
        self.db.log("settings", s["name"], "Changed: " + ", ".join(sorted(d)), now())
        return c

    # ---------- sign-in ----------
    def ready(self):
        return bool(self.db.one("SELECT 1 FROM logins LIMIT 1"))

    def setup(self, user, name, password):
        with self.lock:
            if self.ready():
                raise Refused("APEX is already set up on this computer.", 409)
            uid = self.check_user(user, name)
            why = vault.check_password(password)
            if why:
                raise Refused(why)
            dek, code = os.urandom(32), vault.recovery_code()
            with self.db.tx() as x:
                x("INSERT INTO logins (id, name, wrapped, admin, made) VALUES (?, ?, ?, 1, ?)", uid, name.strip(), vault.wrap(dek, password), now())
                x("INSERT INTO meta (k, v) VALUES (?, ?)", "recovery", json.dumps(vault.wrap(dek, vault.norm_code(code)).hex()))
            self.db.log("login", name, "Set up APEX on this computer.", now())
            return self.start(uid, name.strip(), dek, True), code

    @staticmethod
    def check_user(user, name):
        uid = str(user).strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,30}", uid) or uid.startswith(("ai-", "demo-")):
            raise Refused("Choose a user ID of 3 to 31 letters, digits, dots or dashes.")
        if not str(name).strip():
            raise Refused("Enter a name.")
        return uid

    def start(self, uid, name, dek, admin):
        t = secrets.token_urlsafe(32)
        self.sessions[t] = {"id": uid, "name": name, "dek": dek, "admin": bool(admin), "seen": time.time()}
        return t

    def login(self, user, password, code=""):
        uid = str(user).strip().lower()
        with self.lock:
            n, until = self.fails.get(uid, (0, 0))
            if time.time() < until:
                raise Refused(f"Too many wrong attempts. Try again in {int(until - time.time()) + 1} seconds.", 429)
            r = self.db.one("SELECT name, wrapped, totp, admin, off FROM logins WHERE id = ?", uid)
            # An unknown user costs the same time as a wrong password.
            dek = vault.unwrap(bytes(r[1]) if r else os.urandom(76), password)
            ok = r and dek and not r[4]
            if ok and r[2] is not None and not vault.totp_ok(vault.unseal(dek, bytes(r[2]), "totp|" + uid).decode(), code):
                if not code:
                    raise Refused("Enter the 6-digit code from your authenticator app.", 428)
                ok = False
            if not ok:
                n += 1
                self.fails[uid] = (n, time.time() + min(900, 15 * 2 ** (n - 5)) if n >= 5 else 0)
                self.db.log("login", uid[:31], "Wrong sign-in attempt.", now())
                raise Refused("The user ID, password or code is not right.", 401)
            self.fails.pop(uid, None)
            self.db.log("login", r[0], "Signed in.", now())
            return self.start(uid, r[0], dek, r[3])

    def recover(self, user, code, password):
        """Reset a forgotten password with the recovery code printed at setup."""
        uid = str(user).strip().lower()
        with self.lock:
            n, until = self.fails.get("recovery", (0, 0))
            if time.time() < until:
                raise Refused("Too many wrong attempts. Try again later.", 429)
            w = self.db.meta("recovery")
            dek = vault.unwrap(bytes.fromhex(w), vault.norm_code(code)) if w else None
            r = self.db.one("SELECT name, admin FROM logins WHERE id = ?", uid)
            if not dek or not r:
                self.fails["recovery"] = (n + 1, time.time() + 30 * 2 ** n if n >= 2 else 0)
                raise Refused("The recovery code or user ID is not right.", 401)
            why = vault.check_password(password)
            if why:
                raise Refused(why)
            self.db.run("UPDATE logins SET wrapped = ?, totp = NULL, off = 0 WHERE id = ?", vault.wrap(dek, password), uid)
            self.db.log("login", r[0], "Password reset with the recovery code. The second factor was removed.", now())
            return self.start(uid, r[0], dek, r[1])

    def session(self, token):
        s = self.sessions.get(token or "")
        if not s:
            raise Refused("Sign in first.", 401)
        if time.time() - s["seen"] > IDLE:
            self.logout(token)
            raise Refused("You were signed out after 30 minutes without use.", 401)
        s["seen"] = time.time()
        return s

    def logout(self, token):
        s = self.sessions.pop(token, None)
        if s:
            self.db.log("login", s["name"], "Signed out.", now())
        if not self.live():
            for c in list(self.opened):              # nothing readable stays in memory once everyone has left
                self.engine.call("unload", c)
            self.opened.clear()
            self.plans.clear()
            self.packs.clear()

    def live(self):
        """The data key while somebody is signed in, else None."""
        return next((s["dek"] for s in self.sessions.values() if time.time() - s["seen"] <= IDLE), None)

    @staticmethod
    def need_admin(s):
        if not s["admin"]:
            raise Refused("Only an administrator of this computer can do this.", 403)

    def add_login(self, s, user, name, password, admin=False):
        self.need_admin(s)
        uid = self.check_user(user, name)
        why = vault.check_password(password)
        if why:
            raise Refused(why)
        if self.db.one("SELECT 1 FROM logins WHERE id = ?", uid):
            raise Refused("That user ID is taken.", 409)
        self.db.run("INSERT INTO logins (id, name, wrapped, admin, made) VALUES (?, ?, ?, ?, ?)", uid, name.strip(), vault.wrap(s["dek"], password), int(bool(admin)), now())
        self.db.log("login", s["name"], f"Added sign-in for {name}.", now())
        return uid

    def change_password(self, s, old, new):
        r = self.db.one("SELECT wrapped FROM logins WHERE id = ?", s["id"])
        if not vault.unwrap(bytes(r[0]), old):
            raise Refused("The current password is not right.", 401)
        why = vault.check_password(new)
        if why:
            raise Refused(why)
        self.db.run("UPDATE logins SET wrapped = ? WHERE id = ?", vault.wrap(s["dek"], new), s["id"])
        self.db.log("login", s["name"], "Changed the password.", now())

    def set_login(self, s, uid, off):
        self.need_admin(s)
        if uid == s["id"]:
            raise Refused("You cannot switch off your own sign-in.")
        self.db.run("UPDATE logins SET off = ? WHERE id = ?", int(bool(off)), uid)
        for t in [t for t, x in self.sessions.items() if x["id"] == uid]:
            self.logout(t)

    def totp_start(self, s):
        s["totp"] = vault.totp_secret()
        import segno
        uri = f"otpauth://totp/APEX:{s['id']}?secret={s['totp']}&issuer=APEX"
        return {"secret": s["totp"], "svg": segno.make(uri).svg_inline(scale=5, dark="#171513", light="#ffffff")}

    def totp_finish(self, s, code):
        if not s.get("totp") or not vault.totp_ok(s["totp"], code):
            raise Refused("That code does not match. Check the clock on both devices and try the next code.")
        self.db.run("UPDATE logins SET totp = ? WHERE id = ?", vault.seal(s["dek"], s.pop("totp").encode(), "totp|" + s["id"]), s["id"])
        self.db.log("login", s["name"], "Turned on the second factor.", now())

    # ---------- companies ----------
    def companies(self, s):
        out = []
        for cid, name, made in self.db.all("SELECT id, name, made FROM companies ORDER BY made"):
            row = {"id": cid, "name": vault.unseal(s["dek"], bytes(name), "company|" + cid).decode(), "made": made}
            try:
                u = self.member(s, cid)
            except (EngineError, InvalidTag):        # one damaged company must not lock the others
                out.append({**row, "damaged": True})
                continue
            if u:
                out.append({**row, "role": u["role"]})
        return out

    def open(self, s, cid):
        with self.lock:
            if cid in self.opened:
                return
            if not self.db.one("SELECT 1 FROM companies WHERE id = ?", cid):
                raise Refused("Company not found.", 404)
            self.engine.call("load", cid, self.db.events(s["dek"], cid))
            self.opened.add(cid)
            self.seen = {k: v for k, v in self.seen.items() if k[0] != cid}

    def member(self, s, cid):
        self.open(s, cid)
        u = next((u for u in self.engine.call("view", cid, "meta", {"me": s["id"]}, today())["users"] if u["id"] == s["id"]), None)
        return u if u and not u.get("off") and not u.get("ai") else None

    def allow(self, s, cid):
        u = self.member(s, cid)
        if not u:
            raise Refused("You do not have access to this company.", 403)
        return u

    def _new(self, s, name, build):
        cid = secrets.token_hex(6)
        with self.lock:
            try:
                events = build(cid)
                with self.db.tx() as x:
                    x("INSERT INTO companies (id, name, made) VALUES (?, ?, ?)", cid, vault.seal(s["dek"], name.encode(), "company|" + cid), now())
                    self.db.add_events(x, s["dek"], cid, events)
            except BaseException:
                self.engine.call("unload", cid)
                raise
            self.opened.add(cid)
        return cid

    def create_company(self, s, company, settings=None):
        def build(cid):
            self.engine.call("load", cid, [])
            who = {"id": s["id"], "name": s["name"]}
            ev = [self.engine.call("exec", cid, "company.create", {"company": company, "owner": who, "settings": settings or {}}, s["id"], now())]
            for t in self.engine.call("view", cid, "team", {}, today()):
                ev.append(self.engine.call("exec", cid, "user.add", {"id": t["id"], "name": t["name"], "role": t["level"], "ai": True}, s["id"], now()))
            return ev
        return self._new(s, company.get("name") or "", build)

    def create_demo(self, s, which="main"):
        log = self.engine.call("sample", which, {"id": s["id"], "name": s["name"]})

        def build(cid):
            self.engine.call("load", cid, log)
            return log
        return self._new(s, log[0]["args"]["company"]["name"], build)

    # ---------- the single write path ----------
    def exec(self, s, cid, cmd, args, by=None, trusted=False):
        """Check the rules, write the encrypted event, then keep it. If the disk write fails, the books in memory go back too."""
        self.allow(s, cid)
        if not trusted and (cmd in SERVER_ONLY or (cmd == "user.add" and not self.db.one("SELECT 1 FROM logins WHERE id = ?", str((args or {}).get("id"))))):
            raise Refused("Create a sign-in for this person first." if cmd == "user.add" else "This cannot be done directly.", 403)
        with self.lock:
            v = (args or {}) if cmd == "voucher.submit" else (args or {}).get("voucher") if cmd == "voucher.amend" else None
            if isinstance(v, dict) and isinstance(v.get("gst"), dict):
                seen = self.seen.get((cid, v.get("doc") or ""))
                if seen:                              # what the readers found on this document stays with the entry
                    have = {f["msg"] for f in v.get("flags") or []}
                    v["flags"] = (v.get("flags") or []) + [f for f in seen["flags"] if f["msg"] not in have]
                    v["conf"] = min(v.get("conf") or 1, seen["conf"])
                v.update(self.engine.call("view", cid, "recheck", {"voucher": v, "id": (args or {}).get("id")}, today()))
            e = self.engine.call("exec", cid, cmd, args, by or s["id"], now())
            try:
                with self.db.tx() as x:
                    self.db.add_events(x, s["dek"], cid, [e])
            except BaseException as err:
                self.engine.call("undoLast", cid)
                raise Refused("The entry was not saved because the disk or database refused it. Nothing was changed.", 507) from err
        return {"seq": e["seq"], "hash": e["hash"], "id": f"V{e['seq']}"}

    def view(self, s, cid, name, args=None):
        self.allow(s, cid)
        a = {**(args or {}), "me": s["id"]}
        self.last_cid = cid
        return self.engine.call("view", cid, name, a, today())

    # ---------- documents ----------
    def fy(self, cid):
        m = self.engine.call("view", cid, "meta", {}, today())
        return f"{m['fy']}-{(m['fy'] + 1) % 100:02d}"

    def add_doc(self, s, cid, data, name, kind, by=None, extra=None):
        self.allow(s, cid)
        if not data or len(data) > files.MAX:
            raise Refused("The file is empty or larger than 60 MB.")
        if Path(name).suffix.lower() not in files.TYPES:
            raise Refused("This file type is not accepted.")
        h = files.digest(data)
        r = self.db.one("SELECT 1 FROM files WHERE id = ? AND company = ?", h, cid)
        if r:
            raise Refused("This exact file has already been uploaded.", 409)
        h, rel = files.store(self.root, s["dek"], data, name, kind, cid, self.fy(cid))
        self.exec(s, cid, "doc.add", {"id": h, "name": files.safe(name), "kind": kind, "size": len(data), **(extra or {})}, by, trusted=True)
        self.db.run("INSERT INTO files (id, company, meta, path, size, status, at) VALUES (?, ?, ?, ?, ?, 'kept', ?)", h, cid, vault.seal(s["dek"], name.encode(), "filename|" + h), rel, len(data), now())
        return h

    def get_doc(self, s, cid, h):
        self.allow(s, cid)
        r = self.db.one("SELECT path, meta FROM files WHERE id = ? AND company = ?", h, cid)
        if not r:
            raise Refused("The original file is not on this computer. In the demo company, files are placeholders.", 404)
        return files.load(self.root, s["dek"], r[0], h), vault.unseal(s["dek"], bytes(r[1]), "filename|" + h).decode()

    def read_bill(self, s, cid, data, name, password=None, h=None):
        """OCR or text, then the rule reader, then (if switched on) a local model as a second, independent reader."""
        got = ocr.read(data, name, password)
        h = h or self.add_doc(s, cid, data, name, "bill", "ai-invoice", {"text": got["text"][:4000], "read": got["how"]})
        return {**self.propose(s, cid, got["text"], h, got["conf"]), "how": got["how"], "ocr": round(got["conf"], 3), "text": got["text"][:20000]}

    def propose(self, s, cid, text, h="", conf=1.0, fix=None, ledgers=None, party=None):
        c, args, note = self.config(), {"text": text, "doc": h, "ocrConf": conf, "fix": fix, "ledgers": ledgers, "party": party}, ""
        if c["useModel"] and not fix:
            try:
                args["second"] = ai.read_bill(c["model"], text)
                note = "Checked by a second reading with your local model."
            except ai.NoModel as e:
                note = str(e) + " The rule reader was used alone."
        self.allow(s, cid)
        r = self.view(s, cid, "propose", args)
        if h and r.get("voucher"):
            self.seen[(cid, h)] = {"flags": r["voucher"]["flags"], "conf": r["conf"]}
        return {**r, "doc": h, "model": note}

    def submit_proposal(self, s, cid, news, voucher, edited):
        """Unchanged drafts belong to the Invoice AI, so the person who uploaded can still be the checker. Edited drafts belong to the editor."""
        by = s["id"] if edited else "ai-invoice"
        with self.lock:
            have = {x["id"] for x in self.view(s, cid, "ledgers")}
            for n in news:
                if n["id"] not in have:
                    self.exec(s, cid, "ledger.add", n, by)
            return self.exec(s, cid, "voucher.submit", voucher, by)

    def run_agents(self, s, cid):
        """Agents submit the drafts they are allowed to. Every one waits for a person."""
        done, asks = 0, 0
        with self.lock:
            if self.view(s, cid, "meta")["me"].get("role") == "head":        # companies made before an agent existed
                for t in self.view(s, cid, "team"):
                    if not t["active"] and not t.get("off"):
                        self.exec(s, cid, "user.add", {"id": t["id"], "name": t["name"], "role": t["level"], "ai": True}, trusted=True)
            for d in self.view(s, cid, "drafts"):
                if d.get("voucher"):
                    self.exec(s, cid, "voucher.submit", d["voucher"], d["by"])
                    done += 1
                else:
                    asks += 1
        return {"drafted": done, "questions": asks}

    # ---------- imports: show first, save on confirmation ----------
    def plan_import(self, s, cid, data, name, kind, opts=None):
        self.allow(s, cid)
        opts = opts or {}
        if kind == "auto":
            kind = files.detect(data, name)
        if kind == "zip":
            with zipfile.ZipFile(BytesIO(data)) as z:
                inner = [i for i in z.infolist() if not i.is_dir() and i.file_size < files.MAX]
                if len(inner) != 1 or inner[0].flag_bits & 1:
                    raise Refused("Unzip this file first. APEX opens a zip only when it holds one file without a password.")
                data, name = z.read(inner[0]), inner[0].filename
            kind = files.detect(data, name)
        if kind in ("unknown", "locked"):
            raise Refused("This PDF needs a password. Open it, save a copy without the password, and import that." if kind == "locked" else "APEX could not tell what this file is. Choose the type yourself.")
        if kind == "bill":
            return {"kind": "bill", **self.read_bill(s, cid, data, name, opts.get("password"))}
        e = self.engine
        if kind == "tally":
            p = e.call("plan", cid, "tally", {"text": files.text(data), "name": name, "groups": opts.get("groups")})
        elif kind in ("trial", "daybook"):
            p = e.call("plan", cid, "table", {"rows": files.rows(data, name), "kind": kind, "name": name, "groups": opts.get("groups")})
        elif kind == "gl":
            p = e.call("plan", cid, "gl", {"rows": files.rows(data, name), "name": name, "groups": opts.get("groups"), "oneSided": opts.get("oneSided") is True, "today": now()[:10]})
        elif kind in ("sales", "purchases"):
            p = e.call("plan", cid, kind, {"rows": files.rows(data, name), "name": name})
        elif kind == "bank":
            led = opts.get("ledger")
            if not led:
                return {"kind": "bank", "need": "ledger", "banks": self.view(s, cid, "bank")["banks"]}
            r = e.call("read", cid, "bank", {"rows": files.rows(data, name), "ledger": led})
            p = {"cmd": r["cmd"], "args": r["args"], "ok": True, "err": [], "n": r["n"], "warn": [f"{len(r['gaps'])} places where the running balance does not follow. Lines may be missing from the file."] if r["gaps"] else [], "open": r["open"], "close": r["close"]}
        elif kind in ("gstr2b", "GSTR-1", "GSTR-3B"):
            r = e.call("read", cid, "gstr2b" if kind == "gstr2b" else "filed", {"json": json.loads(files.text(data)), "form": kind, "arn": opts.get("arn", ""), "on": opts.get("on", "")})
            p = {**r, "ok": True, "err": [], "warn": []}
            mine = (self.view(s, cid, "meta")["company"] or {}).get("gstin")
            j = json.loads(files.text(data))
            theirs = j.get("gstin") or (j.get("data") or {}).get("gstin") if isinstance(j, dict) else None
            if theirs and mine and theirs != mine:
                p.update(ok=False, err=[f"This file belongs to GSTIN {theirs}. This company is {mine}."])
        elif kind == "26as":
            p = {"cmd": "portal.ledger", "args": {"kind": "26as", "rows": files.tds26(files.rows(data, name))}, "ok": True, "err": [], "warn": []}
            p["n"] = len(p["args"]["rows"])
        elif kind in ("credit", "ais"):
            t = files.rows(data, name)
            got = files.credit_ledger(t) if kind == "credit" else files.ais(t, name)
            p = {"cmd": "portal.ledger", "args": {"kind": kind, "rows": got}, "ok": True, "err": [], "n": len(got),
                 "warn": [f"Closing balance on {got[0]['at']}: IGST {got[0]['igst']:.2f}, CGST {got[0]['cgst']:.2f}, SGST {got[0]['sgst']:.2f}."] if kind == "credit" else [f"Read as financial year {got[0]['fy']}-{(got[0]['fy'] + 1) % 100:02d}."]}
        else:
            raise Refused("That import type is not known.")
        cmd, args = p.get("cmd") or "import.batch", p.get("args")
        t = secrets.token_urlsafe(16)
        self.plans[t] = {"cid": cid, "cmd": cmd, "args": args, "data": data, "name": name, "kind": kind, "ok": p["ok"]}
        if len(self.plans) > 20:
            self.plans.pop(next(iter(self.plans)))
        return {"kind": kind, "token": t, "ok": p["ok"], "err": p["err"][:100], "warn": p["warn"][:100], "n": p.get("n"), "oneSided": p.get("oneSided"), "period": p.get("period") or (args or {}).get("period"), "control": {k: v for k, v in (p.get("control") or {}).items() if k != "close"}, "mapped": (p.get("mapped") or [])[:2000], "open": p.get("open"), "close": p.get("close")}

    def commit_import(self, s, token):
        p = self.plans.get(token)
        if not p or not p["ok"]:
            raise Refused("Read the file again before importing it.")
        r = self.exec(s, p["cid"], p["cmd"], p["args"])
        self.plans.pop(token, None)
        try:                                         # keep the source file; a repeat upload of the same file is not an error here
            self.add_doc(s, p["cid"], p["data"], p["name"], {"bank": "bank", "gstr2b": "gst", "GSTR-1": "gst", "GSTR-3B": "gst", "credit": "gst", "26as": "tax", "ais": "tax"}.get(p["kind"], "import"))
        except Refused:
            pass
        self.db.log("import", s["name"], f"Imported {p['kind']} file.", now())
        chk = self.engine.call("compare", p["cid"], r["seq"]) if p["cmd"] == "import.batch" else None
        return {**r, "kind": p["kind"], "check": chk and {"different": len(chk["diff"]), "ledgers": len(chk["rows"]), "vouchers": chk["vouchers"], "move": chk["move"]}}

    # ---------- figures released to the browser extension ----------
    RELEASE = 2 * 3600

    def release(self, s, cid, form, args, h):
        """Second person-made step after sign-off: hand one form's figures to the extension for two hours. Nothing is sent anywhere."""
        if not self.config()["extension"]:
            raise Refused("Switch on APEX CONNECT in Settings first.")
        self.exec(s, cid, "portal.release", {"form": form, "args": args, "hash": h, "today": today()})
        p = self.view(s, cid, "portalPack", {"form": form, "args": args, "full": True})
        i = secrets.token_urlsafe(9)
        with self.lock:
            for k in [k for k, x in self.packs.items() if x["cid"] == cid and x["pack"]["form"] == p["form"] and x["pack"]["key"] == p["key"]]:
                self.packs.pop(k)
            self.packs[i] = {"cid": cid, "user": s["name"], "till": time.time() + self.RELEASE, "at": now(), "pack": p, "result": None}
        return {"id": i}

    def released(self, s, cid):
        self.allow(s, cid)
        self._expire()
        return [{"id": i, "form": x["pack"]["form"], "name": x["pack"]["name"], "label": x["pack"]["label"], "at": x["at"], "till": x["till"], "result": x["result"]} for i, x in self.packs.items() if x["cid"] == cid]

    def recall(self, s, cid, i):
        self.allow(s, cid)
        if i in self.packs and self.packs[i]["cid"] == cid:
            self.packs.pop(i)

    def _expire(self):
        t = time.time()
        for k in [k for k, x in self.packs.items() if x["till"] < t]:
            self.packs.pop(k, None)

    def _helper(self, token):
        if not secrets.compare_digest(token or "", self.token_file.read_text()):
            raise Refused("The connector is not registered with this copy of APEX.", 403)
        if not self.config()["extension"]:
            raise Refused("APEX CONNECT is switched off in Settings.", 403)
        if self.live() is None:
            self.packs.clear()
            raise Refused("APEX is locked. Open it and sign in.", 423)
        self._expire()

    def packs_for(self, token, host):
        """Only what a person released, and only for the portal that is open."""
        self._helper(token)
        host = str(host).lower()
        fits = lambda h: bool(h) and (host == h or host.endswith("." + h))
        need = []
        if self.last_cid:
            need = [n for n in self.engine.call("view", self.last_cid, "portalForms", {}, today())["needs"] if fits(n["host"])]
        return {"packs": [{"id": i, **{k: x["pack"][k] for k in ("form", "name", "label", "company", "who", "period", "fields", "notes", "where", "file")}} for i, x in self.packs.items() if any(fits(h) for h in x["pack"]["hosts"])], "needs": need}

    def pack_result(self, token, d):
        self._helper(token)
        x = self.packs.get(str(d.get("id")))
        if not x:
            raise Refused("These figures are no longer released. Send them again from APEX.", 404)
        n = {k: max(0, min(999, int(d.get(k) or 0))) for k in ("filled", "same", "wrong", "left")}
        x["result"] = {**n, "did": "saved" if d.get("did") == "saved" else "attached" if d.get("did") == "attached" else "filled", "at": now()}
        host = re.sub(r"[^a-z0-9.\-]", "", str(d.get("host", "")).lower())[:80]
        what = {"saved": "Pressed the save button", "attached": "Attached the return file", "filled": f"Filled {n['filled']} boxes, {n['wrong']} did not keep the value"}[x["result"]["did"]]
        self.db.log("portal", x["user"], f"{what} for {x['pack']['name']}, {x['pack']['label']}, on {host}.", now())
        return {"ok": True}

    # ---------- the tray that the browser extension fills ----------
    def tray_add(self, token, name, data, host):
        if not secrets.compare_digest(token or "", self.token_file.read_text()):
            raise Refused("The connector is not registered with this copy of APEX.", 403)
        if not self.config()["extension"]:
            raise Refused("APEX CONNECT is switched off in Settings.", 403)
        dek = self.live()
        if not dek:
            raise Refused("APEX is locked. Open it and sign in, then send again.", 423)
        if Path(name).suffix.lower() not in files.TYPES or not data or len(data) > files.MAX:
            raise Refused("This file type or size is not accepted.")
        h = files.digest(data)
        if self.db.one("SELECT 1 FROM files WHERE id = ?", h):
            return {"id": h, "duplicate": True}
        host = re.sub(r"[^a-z0-9.\-]", "", str(host).lower())[:80]
        h, rel = files.store(self.root, dek, data, name, "other", "_tray", "")
        self.db.run("INSERT INTO files (id, company, meta, path, size, status, at) VALUES (?, '_tray', ?, ?, ?, 'new', ?)", h, vault.seal(dek, json.dumps({"name": files.safe(name), "host": host, "kind": files.detect(data, name)}).encode(), "tray|" + h), rel, len(data), now())
        self.db.log("import", "APEX CONNECT", f"Received a file from {host}.", now())
        return {"id": h, "duplicate": False}

    def tray(self, s):
        return [{"id": i, "size": z, "at": at, "status": st, **json.loads(vault.unseal(s["dek"], bytes(m), "tray|" + i))} for i, m, z, st, at in self.db.all("SELECT id, meta, size, status, at FROM files WHERE company = '_tray' ORDER BY at DESC")]

    def tray_open(self, s, h):
        r = self.db.one("SELECT path, meta FROM files WHERE id = ? AND company = '_tray'", h)
        if not r:
            raise Refused("That file is not in the tray.", 404)
        return files.load(self.root, s["dek"], r[0], h), json.loads(vault.unseal(s["dek"], bytes(r[1]), "tray|" + h))["name"]

    def tray_mark(self, s, h, status):
        if status not in ("imported", "dismissed", "new"):
            raise Refused("Status is not known.")
        self.db.run("UPDATE files SET status = ? WHERE id = ? AND company = '_tray'", status, h)

    # ---------- questions ----------
    def ask(self, s, cid, q):
        r = self.view(s, cid, "ask", {"q": q})
        c = self.config()
        if not r["ok"] and c["useModel"]:
            try:
                name = ai.pick_report(c["model"], q, self.view(s, cid, "askNames")["names"])
                if name and name != "none":
                    return {**self.view(s, cid, "askRun", {"name": name, "q": q}), "model": "Your local model chose this report. The figures come from the books."}
            except ai.NoModel as e:
                r["model"] = str(e)
        return r

    # ---------- upkeep ----------
    def backup_now(self, who="APEX"):
        c = self.config()
        r = backup.make(self.root, self.db, c["backupFolder"], c["backupKeep"])
        self.db.log("backup", who, f"Backup made: {r['files']} files.", now())
        return r

    def tick(self):
        """Runs once a minute: automatic backup, idle sign-out, and the record of refused connections."""
        while net.blocked:
            t, host = net.blocked.pop(0)
            self.db.log("network", "APEX", f"Refused a connection to {host}.", dt.datetime.fromtimestamp(t, dt.timezone.utc).isoformat(timespec="seconds"))
        for t in [t for t, x in self.sessions.items() if time.time() - x["seen"] > IDLE]:
            self.logout(t)
        if not self.ready() or self.db.pg:
            return
        c, last = self.config(), backup.listing(self.root, self.config()["backupFolder"])
        if not last or (dt.datetime.now() - dt.datetime.fromisoformat(last[0]["at"])).total_seconds() > c["backupHours"] * 3600:
            self.backup_now()

    def test_backup(self, s, name):
        p = backup.target(self.root, self.config()["backupFolder"]) / files.safe(name)
        if not p.is_file():
            raise Refused("Backup not found.", 404)
        r = backup.test(p, s["dek"], self.engine)
        self.db.log("backup", s["name"], f"Recovery test passed: {r['events']} entries and {r['documents']} documents.", now())
        return r

    def restore(self, s, name):
        self.need_admin(s)
        p = backup.target(self.root, self.config()["backupFolder"]) / files.safe(name)
        self.test_backup(s, name)                    # never replace good data with a backup that does not open
        with self.lock:
            who = s["name"]
            self.sessions.clear()
            for c in list(self.opened):
                self.engine.call("unload", c)
            self.opened.clear()
            self.db.close()
            try:
                r = backup.restore(p, self.root)
            finally:
                self.root = paths.data_dir(self.root)
                self.db = Db(self.root, self.url)
            if not self.token_file.exists():
                paths.write_private(self.token_file, secrets.token_urlsafe(32))
            self.db.log("backup", who, "Restored from a backup. The earlier data was moved aside.", now())
        return r

    def close(self):
        with self.lock:
            self.sessions.clear()
            self.db.close()
            self.engine.close()


__all__ = ["Apex", "Refused", "EngineError"]
