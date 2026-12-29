"""HTTP on 127.0.0.1 only. The desktop window, or a browser on the same computer, is the only client."""
import asyncio
import contextlib
import json
import sys
from pathlib import Path

from cryptography.exceptions import InvalidTag
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response

from . import VERSION, ai, backup, export, files, ocr, sync
from .core import Apex, Refused, now
from .engine import EngineError
from .net import NetworkRefused
from .paths import resource

CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
OPEN = {"/api/state", "/api/setup", "/api/login", "/api/recover", "/api/connect/send", "/api/connect/status", "/api/connect/packs", "/api/connect/result"}


def extension_dir():
    """The folder Chrome is pointed at. The installer puts it beside the backend folder."""
    here = Path(sys.executable).parent.parent if getattr(sys, "frozen", False) else Path(__file__).resolve().parents[2]
    return str(here / "extension") if (here / "extension" / "manifest.json").exists() else None


def make_app(apex: Apex, ui=None, timer=True):
    @contextlib.asynccontextmanager
    async def life(_):
        async def loop():
            while True:
                with contextlib.suppress(Exception):
                    await asyncio.to_thread(apex.tick)
                await asyncio.sleep(60)
        t = asyncio.create_task(loop()) if timer else None
        yield
        if t:
            t.cancel()
        apex.close()

    app = FastAPI(title="APEX", version=VERSION, docs_url=None, redoc_url=None, openapi_url=None, lifespan=life)
    app.state.apex = apex

    def bad(msg, code=400):
        return JSONResponse({"error": msg}, code)

    @app.middleware("http")
    async def guard(req: Request, call_next):
        # A web page elsewhere must not be able to drive this port: the Host must be this computer, and writes need our header.
        host = (req.headers.get("host") or "").rsplit(":", 1)[0]
        if host not in ("127.0.0.1", "localhost"):
            return bad("Open APEX on this computer.", 403)
        p = req.url.path
        if p.startswith("/api/"):
            if req.method != "GET" and req.headers.get("x-apex") != "1":
                return bad("Request refused.", 403)
            if req.headers.get("sec-fetch-site") not in (None, "same-origin", "none"):
                return bad("Request refused.", 403)
            if p not in OPEN:
                try:
                    req.state.s = apex.session(req.cookies.get("apex"))
                except Refused as e:
                    return bad(str(e), e.code)
        r = await call_next(req)
        r.headers.update({"Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" if p.startswith("/api/") else "no-cache"})
        return r

    for t in (Refused, EngineError, files.FileError, ai.NoModel, NetworkRefused, ValueError, RuntimeError):
        app.add_exception_handler(t, lambda _, e: bad(str(e) or "The request is not valid.", getattr(e, "code", 400)))

    @app.exception_handler(InvalidTag)
    async def damaged(_, e):
        return bad("These books were changed outside APEX or are damaged, so they were not opened. Restore a backup from Settings.", 409)

    @app.exception_handler(Exception)
    async def crash(_, e):
        with contextlib.suppress(Exception):
            apex.db.log("error", "APEX", f"{type(e).__name__} in a request.", now())
        return bad("Something went wrong inside APEX. Nothing was changed.", 500)

    def signed(token, **x):
        r = JSONResponse({"ok": True, **x})
        r.set_cookie("apex", token, httponly=True, samesite="strict", path="/")
        return r

    # ---------- sign-in ----------
    @app.get("/api/state")
    def state(req: Request):
        s = apex.sessions.get(req.cookies.get("apex") or "")
        return {"ready": apex.ready(), "user": {"id": s["id"], "name": s["name"], "admin": s["admin"]} if s else None, "version": VERSION, "folder": str(apex.root)}

    @app.post("/api/setup")
    def setup(d: dict):
        t, code = apex.setup(d.get("user", ""), d.get("name", ""), d.get("password", ""))
        return signed(t, recovery=code)

    @app.post("/api/login")
    def login(d: dict):
        return signed(apex.login(d.get("user", ""), d.get("password", ""), d.get("code", "")))

    @app.post("/api/recover")
    def recover(d: dict):
        return signed(apex.recover(d.get("user", ""), d.get("code", ""), d.get("password", "")))

    @app.post("/api/logout")
    def logout(req: Request):
        apex.logout(req.cookies.get("apex"))
        r = JSONResponse({"ok": True})
        r.delete_cookie("apex")
        return r

    @app.post("/api/password")
    def password(req: Request, d: dict):
        apex.change_password(req.state.s, d.get("old", ""), d.get("new", ""))
        return {"ok": True}

    @app.get("/api/logins")
    def logins(req: Request):
        apex.need_admin(req.state.s)
        return [{"id": i, "name": n, "totp": t is not None, "admin": bool(a), "off": bool(o)} for i, n, t, a, o in apex.db.all("SELECT id, name, totp, admin, off FROM logins ORDER BY made")]

    @app.post("/api/logins")
    def add_login(req: Request, d: dict):
        return {"id": apex.add_login(req.state.s, d.get("user", ""), d.get("name", ""), d.get("password", ""), d.get("admin", False))}

    @app.post("/api/logins/off")
    def off(req: Request, d: dict):
        apex.set_login(req.state.s, d["id"], d.get("off", True))
        return {"ok": True}

    @app.post("/api/totp/start")
    def totp_start(req: Request):
        return apex.totp_start(req.state.s)

    @app.post("/api/totp/finish")
    def totp_finish(req: Request, d: dict):
        apex.totp_finish(req.state.s, d.get("code", ""))
        return {"ok": True}

    # ---------- companies and books ----------
    @app.get("/api/companies")
    def companies(req: Request):
        return apex.companies(req.state.s)

    @app.post("/api/companies")
    def new_company(req: Request, d: dict):
        return {"id": apex.create_demo(req.state.s, d.get("which", "main")) if d.get("demo") else apex.create_company(req.state.s, d["company"], d.get("settings"))}

    @app.post("/api/c/{cid}/view/{name}")
    def view(req: Request, cid: str, name: str, d: dict):
        return apex.view(req.state.s, cid, name, d)

    @app.post("/api/c/{cid}/exec")
    def do(req: Request, cid: str, d: dict):
        return apex.exec(req.state.s, cid, d["cmd"], d.get("args") or {})

    @app.post("/api/c/{cid}/ask")
    def ask(req: Request, cid: str, d: dict):
        return apex.ask(req.state.s, cid, str(d.get("q", ""))[:500])

    @app.post("/api/c/{cid}/agents")
    def agents(req: Request, cid: str):
        return apex.run_agents(req.state.s, cid)

    @app.post("/api/group")
    def group(req: Request, d: dict):
        for c in d["ids"]:
            apex.allow(req.state.s, c)
        return apex.engine.call("consolidate", d["ids"], d["to"])

    # ---------- files ----------
    @app.post("/api/c/{cid}/bill")
    async def bill(req: Request, cid: str, file: UploadFile = File(...), password: str = Form("")):
        b = await file.read(files.MAX + 1)
        return await asyncio.to_thread(apex.read_bill, req.state.s, cid, b, file.filename or "bill", password or None)

    @app.post("/api/c/{cid}/propose")
    def propose(req: Request, cid: str, d: dict):
        return apex.propose(req.state.s, cid, d.get("text", ""), d.get("doc", ""), d.get("conf", 1.0), d.get("fix"), d.get("ledgers"), d.get("party"))

    @app.post("/api/c/{cid}/bill/submit")
    def bill_submit(req: Request, cid: str, d: dict):
        return apex.submit_proposal(req.state.s, cid, d.get("news") or [], d["voucher"], bool(d.get("edited")))

    @app.post("/api/c/{cid}/attach")
    async def attach(req: Request, cid: str, file: UploadFile = File(...), voucher: str = Form(""), kind: str = Form("other")):
        b = await file.read(files.MAX + 1)
        h = await asyncio.to_thread(apex.add_doc, req.state.s, cid, b, file.filename or "file", kind if kind in files.FOLDER else "other")
        if voucher:
            apex.exec(req.state.s, cid, "doc.link", {"doc": h, "voucher": voucher})
        return {"id": h}

    @app.get("/api/c/{cid}/doc/{h}")
    def doc(req: Request, cid: str, h: str):
        b, name = apex.get_doc(req.state.s, cid, h)
        return Response(b, media_type="application/octet-stream", headers={"Content-Disposition": f'attachment; filename="{files.safe(name)}"'})

    @app.get("/api/c/{cid}/doc/{h}/pages")
    def pages(req: Request, cid: str, h: str):
        return {"pages": files.pages(*apex.get_doc(req.state.s, cid, h))}

    @app.get("/api/c/{cid}/doc/{h}/page/{n}")
    def page_png(req: Request, cid: str, h: str, n: int):
        b, name = apex.get_doc(req.state.s, cid, h)
        return Response(files.page(b, name, n), media_type="image/png")

    @app.post("/api/c/{cid}/import")
    async def imp(req: Request, cid: str, file: UploadFile | None = File(None), tray: str = Form(""), kind: str = Form("auto"), opts: str = Form("{}")):
        b, name = (await file.read(files.MAX + 1), file.filename or "file") if file else apex.tray_open(req.state.s, tray)
        return await asyncio.to_thread(apex.plan_import, req.state.s, cid, b, name, kind, json.loads(opts))

    @app.post("/api/import/commit")
    def commit(req: Request, d: dict):
        return apex.commit_import(req.state.s, d["token"])

    @app.get("/api/tray")
    def tray(req: Request):
        return apex.tray(req.state.s)

    @app.post("/api/tray/{h}")
    def tray_mark(req: Request, h: str, d: dict):
        apex.tray_mark(req.state.s, h, d.get("status"))
        return {"ok": True}

    @app.post("/api/c/{cid}/export")
    def exp(req: Request, cid: str, d: dict):
        s = req.state.s
        apex.allow(s, cid)
        name = apex.view(s, cid, "meta")["company"]["name"]
        fmt, title, sheets = d.get("fmt", "xlsx"), str(d.get("title", "Report"))[:120], d["sheets"]
        b = json.dumps(d["json"], indent=1).encode() if fmt == "json" else export.pdf(title, sheets, name) if fmt == "pdf" else export.xlsx(f"{name}: {title}", sheets)
        fn = files.safe(f"{title}.{fmt}")
        files.store(apex.root, s["dek"], b, fn, d.get("folder", "paper"), cid, apex.fy(cid))     # an encrypted copy of what left the program
        apex.db.log("export", s["name"], f"Exported a {fmt} file.", now())
        return Response(b, media_type="application/octet-stream", headers={"Content-Disposition": f'attachment; filename="{fn}"'})

    @app.get("/api/c/{cid}/release")
    def rel_list(req: Request, cid: str):
        return apex.released(req.state.s, cid)

    @app.post("/api/c/{cid}/release")
    def rel(req: Request, cid: str, d: dict):
        return apex.release(req.state.s, cid, d["form"], d.get("args") or {}, d["hash"])

    @app.post("/api/c/{cid}/release/{i}/recall")
    def rel_end(req: Request, cid: str, i: str):
        apex.recall(req.state.s, cid, i)
        return {"ok": True}

    # ---------- the extension's helper ----------
    @app.get("/api/connect/status")
    def cstat():
        return {"app": "APEX", "version": VERSION, "on": apex.config()["extension"], "locked": apex.live() is None}

    @app.get("/api/connect/packs")
    def cpacks(req: Request, host: str = ""):
        return apex.packs_for(req.headers.get("x-apex-token"), host)

    @app.post("/api/connect/result")
    async def cresult(req: Request):
        return apex.pack_result(req.headers.get("x-apex-token"), json.loads(await req.body()))

    @app.post("/api/connect/send")
    async def csend(req: Request):
        q = req.query_params
        b = await req.body()
        return await asyncio.to_thread(apex.tray_add, req.headers.get("x-apex-token"), q.get("name", ""), b, q.get("host", ""))

    # ---------- this computer ----------
    @app.get("/api/system")
    def system(req: Request):
        m = ai.models()
        return {"config": apex.config(), "folder": str(apex.root), "extension": extension_dir(), "database": "PostgreSQL" if apex.db.pg else "SQLite", "tesseract": bool(ocr.exe()), "ollama": m is not None, "models": m or [], "memory": ai.memory_gb(), "backups": backup.listing(apex.root, apex.config()["backupFolder"])}

    @app.post("/api/config")
    def config(req: Request, d: dict):
        return apex.set_config(req.state.s, d)

    @app.get("/api/activity")
    def activity(req: Request, kind: str = ""):
        return [dict(zip(("n", "at", "kind", "who", "text"), r)) for r in (apex.db.all("SELECT n, at, kind, who, text FROM activity WHERE kind = ? ORDER BY n DESC LIMIT 500", kind) if kind else apex.db.all("SELECT n, at, kind, who, text FROM activity ORDER BY n DESC LIMIT 500"))]

    @app.post("/api/backup")
    def bk(req: Request):
        return apex.backup_now(req.state.s["name"])

    @app.post("/api/backup/test")
    def bkt(req: Request, d: dict):
        return apex.test_backup(req.state.s, d["name"])

    @app.post("/api/backup/restore")
    def bkr(req: Request, d: dict):
        return apex.restore(req.state.s, d["name"])

    @app.get("/api/sources")
    def sources(req: Request):
        return [dict(zip(("id", "name", "url", "at", "changed", "diff", "error"), r)) for r in apex.db.all("SELECT id, name, url, at, changed, diff, error FROM sources ORDER BY name")]

    @app.post("/api/sources/check")
    def check(req: Request, d: dict):
        if not apex.config()["online"]:
            raise Refused("Online mode is off. Turn it on in Settings to check official sites.")
        return sync.check(apex.db, d["id"], now(), req.state.s["name"])

    # ---------- the interface ----------
    ui = Path(ui or resource("frontend", "dist"))

    @app.get("/{path:path}")
    def page(path: str):
        p = (ui / path).resolve()
        if path.startswith("api/"):
            return bad("Not found.", 404)
        if path and p.is_file() and p.is_relative_to(ui.resolve()):
            return FileResponse(p)
        return FileResponse(ui / "index.html") if (ui / "index.html").exists() else bad("The interface is not built yet.", 404)

    return app
