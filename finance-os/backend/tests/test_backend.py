import io
import json
import os
import socket
import sqlite3
import struct
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
from conftest import PW, Box

from apex import ai, backup, connect, files, net, ocr, vault

ROOT = Path(__file__).resolve().parents[1]


def bill_text(me, sup, no="SY/501", total="11800.00"):
    return ["Steel Yard Private Limited", "TAX INVOICE", f"GSTIN: {sup}", f"Invoice No: {no}", "Invoice Date: 15/12/2026", f"Bill to GSTIN {me}", "Place of Supply: 27", "Description: MS plate", "HSN 72085100", "Taxable Value: 10000.00", "CGST 9%: 900.00", "SGST 9%: 900.00", f"Total Amount: {total}"]


def pdf(lines):
    from reportlab.pdfgen import canvas
    b = io.BytesIO()
    c = canvas.Canvas(b)
    for i, t in enumerate(lines):
        c.setFont("Helvetica", 12)
        c.drawString(60, 780 - i * 22, t)
    c.save()
    return b.getvalue()


def scan(lines):
    import pypdfium2
    b = io.BytesIO()
    pypdfium2.PdfDocument(pdf(lines))[0].render(scale=200 / 72).to_pil().convert("L").save(b, "PNG")
    return b.getvalue()


# ---------- sign-in and keys ----------
def test_password_lockout_recovery_and_second_factor(box, monkeypatch):
    c = box.c
    assert c.post("/api/setup", json={"user": "x", "name": "x", "password": PW}).status_code == 409
    for _ in range(4):
        assert c.post("/api/login", json={"user": "owner", "password": "wrong password"}).status_code == 401
    c.post("/api/login", json={"user": "owner", "password": "wrong password"})
    assert c.post("/api/login", json={"user": "owner", "password": PW}).status_code == 429, "even the right password waits"
    box.apex.fails.clear()
    r = c.post("/api/recover", json={"user": "owner", "code": box.recovery.lower().replace("-", " "), "password": "another secret 7"})
    assert r.status_code == 200 and c.post("/api/login", json={"user": "owner", "password": PW}).status_code == 401
    k = box.post("/api/totp/start")
    assert vault.totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59) == "287082", "RFC 6238 test value"
    box.post("/api/totp/finish", {"code": "000000"}, 400)
    box.post("/api/totp/finish", {"code": vault.totp(k["secret"])})
    assert c.post("/api/login", json={"user": "owner", "password": "another secret 7"}).status_code == 428
    assert c.post("/api/login", json={"user": "owner", "password": "another secret 7", "code": vault.totp(k["secret"])}).status_code == 200


def test_requests_from_other_pages_or_machines_are_refused(box):
    assert box.c.get("/api/companies", headers={"host": "evil.example"}).status_code == 403
    assert box.c.post("/api/backup", headers={"x-apex": "0"}).status_code == 403
    assert box.c.get("/api/companies", headers={"sec-fetch-site": "cross-site"}).status_code == 403
    box.c.cookies.clear()
    assert box.c.get("/api/companies").status_code == 401


def test_idle_sign_out_forgets_the_keys(demo):
    for s in demo.apex.sessions.values():
        s["seen"] -= 3600
    assert demo.c.get("/api/companies").status_code == 401
    assert not demo.apex.opened and demo.apex.live() is None


# ---------- encryption and the append-only store ----------
def test_nothing_readable_on_disk(demo, gst):
    demo.upload(f"/api/c/{demo.cid}/attach", "secret plan.pdf", pdf(["CONFIDENTIAL TURNOVER 12345678"]), kind="paper")
    demo.apex.db.con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    blob = b"".join(p.read_bytes() for p in demo.root.rglob("*") if p.is_file())
    for word in (b"Demo Components", b"Steel Yard", b"DC/26-27", b"CONFIDENTIAL", b"%PDF", PW.encode()):
        assert word not in blob, word


def test_events_cannot_be_changed_and_tampering_is_found(demo):
    db = demo.apex.db
    for q in ("UPDATE events SET hash = 'x'", "DELETE FROM events", "DELETE FROM activity"):
        with pytest.raises(sqlite3.IntegrityError, match="only accepts new rows"):
            db.run(q)
    # Somebody with the file and their own tools removes the guard and swaps two rows: opening the books must fail.
    db.con.execute("DROP TRIGGER events_no_update")
    db.con.execute("UPDATE events SET data = (SELECT data FROM events WHERE seq = 5) WHERE seq = 6")
    demo.apex.engine.call("unload", demo.cid)
    demo.apex.opened.clear()
    ok = demo.post("/api/companies", {"demo": True, "which": "sister"})["id"]
    assert [bool(c.get("damaged")) for c in demo.c.get("/api/companies").json()] == [True, False]
    assert "Restore a backup" in demo.post(f"/api/c/{demo.cid}/view/meta", {}, 409)["error"] and demo.view(ok, "meta")["company"]


def test_disk_failure_leaves_books_unchanged(demo, monkeypatch):
    before = demo.view(demo.cid, "meta")["hash"]
    monkeypatch.setattr(demo.apex.db, "add_events", lambda *a: (_ for _ in ()).throw(OSError("disk full")))
    demo.exec(demo.cid, "ledger.add", {"id": "zz", "name": "ZZ", "group": "Sundry creditors"}, 507)
    assert demo.view(demo.cid, "meta")["hash"] == before and not any(x["id"] == "zz" for x in demo.view(demo.cid, "ledgers"))
    monkeypatch.undo()
    demo.exec(demo.cid, "ledger.add", {"id": "zz", "name": "ZZ", "group": "Sundry creditors"})
    demo.apex.engine.call("unload", demo.cid)
    demo.apex.opened.clear()
    assert demo.view(demo.cid, "verify")["ok"]


# ---------- people ----------
def test_roles_and_maker_checker_over_http(demo):
    v = {"type": "Payment", "date": "2026-12-20", "lines": [{"l": "rent", "a": 100000}, {"l": "hdfc", "a": -100000}], "narr": "Extra rent for storage"}
    demo.exec(demo.cid, "user.add", {"id": "asha", "name": "Asha", "role": "senior"}, 403)
    demo.post("/api/logins", {"user": "asha", "name": "Asha", "password": PW})
    other = demo.other("asha")
    assert other.get("/api/companies").json() == [] and other.post(f"/api/c/{demo.cid}/view/trial", json={}).status_code == 403
    assert other.post("/api/logins", json={"user": "bad", "name": "Bad", "password": PW}).status_code == 403
    demo.exec(demo.cid, "user.add", {"id": "asha", "name": "Asha", "role": "senior"})
    i = demo.exec(demo.cid, "voucher.submit", v)["id"]
    demo.exec(demo.cid, "voucher.approve", {"id": i}, 400)
    assert other.post(f"/api/c/{demo.cid}/exec", json={"cmd": "voucher.approve", "args": {"id": i}}).status_code == 200
    assert demo.view(demo.cid, "voucher", id=i)["status"] == "posted"
    demo.exec(demo.cid, "doc.add", {"id": "0" * 64, "name": "x"}, 403)


def test_client_cannot_hide_warnings(demo, gst):
    g = {"side": "P", "docType": "Invoice", "docNo": "X9", "docDate": "2026-12-20", "gstin": gst("27", "AAACS9981S"), "pos": "27", "source": "Domestic", "value": 11800, "items": [{"taxable": 100, "rate": 18, "cgst": 5, "sgst": 13, "igst": 0, "hsn": "72085100", "ledger": "purchases"}]}
    i = demo.exec(demo.cid, "voucher.submit", {"type": "Purchase", "date": "2026-12-20", "party": "s1", "gst": {**g, "items": [{**g["items"][0], "rate": 12}]}, "conf": 1, "flags": [], "lines": [{"l": "purchases", "a": 10000}, {"l": "cgstIn", "a": 500}, {"l": "sgstIn", "a": 1300}, {"l": "s1", "a": -11800}]})["id"]
    v = demo.view(demo.cid, "voucher", id=i)
    assert any(f["sev"] == "high" for f in v["flags"]) and v["raw"]["steps"] == [2, 3, 4]


# ---------- reading documents ----------
@pytest.mark.parametrize("kind", ["pdf", "scan", "scanned pdf"])
def test_bill_to_posted_entry(demo, gst, kind):
    t = bill_text(gst("27", "AAACD0000D"), gst("27", "AAACS9981S"), "SY/" + str(len(kind) + 500))
    b, name = (pdf(t), "bill.pdf") if kind == "pdf" else (scan(t), "bill.png")
    if kind == "scanned pdf":
        from PIL import Image
        o = io.BytesIO()
        Image.open(io.BytesIO(b)).save(o, "PDF", resolution=200)
        b, name = o.getvalue(), "scan.pdf"
    r = demo.upload(f"/api/c/{demo.cid}/bill", name, b)
    assert r["how"] == ("Text PDF" if kind == "pdf" else "Tesseract OCR") and not r["questions"], r["questions"]
    lines = {x["l"]: x["a"] for x in r["voucher"]["lines"]}
    assert lines == {"purchases": 1000000, "cgstIn": 90000, "sgstIn": 90000, "s1": -1180000}
    i = demo.post(f"/api/c/{demo.cid}/bill/submit", {"news": r["news"], "voucher": r["voucher"]})["id"]
    demo.exec(demo.cid, "voucher.approve", {"id": i})
    v = demo.view(demo.cid, "voucher", id=i)
    assert v["document"]["id"] == files.digest(b) and v["ai"]
    d = demo.c.get(f"/api/c/{demo.cid}/doc/{files.digest(b)}")
    assert d.content == b, "the original comes back byte for byte"
    demo.upload(f"/api/c/{demo.cid}/bill", name, b, 409)


def test_scan_without_tesseract_says_so(demo, monkeypatch):
    monkeypatch.setattr(ocr, "exe", lambda: None)
    assert "Tesseract is not installed" in demo.upload(f"/api/c/{demo.cid}/bill", "x.png", scan(["a"]), 400)["error"]


def test_imports_show_first_and_save_on_confirmation(demo):
    head = ["Date", "Narration", "Chq/Ref No", "Withdrawal", "Deposit", "Closing Balance"]
    rows = [["26-12-2026", "UPI TEA STALL", "R1", "250.00", "", "99750.00"], ["27-12-2026", "NEFT CR BRAVO", "R2", "", "1000.00", "100750.00"]]
    import openpyxl
    wb = openpyxl.Workbook()
    wb.active.append(["Demo Bank statement"])
    for r in [head, *rows]:
        wb.active.append(r)
    b = io.BytesIO()
    wb.save(b)
    n = len(demo.view(demo.cid, "bank", ledger="hdfc")["res"])
    assert demo.upload(f"/api/c/{demo.cid}/import", "st.xlsx", b.getvalue())["need"] == "ledger"
    for name, data in (("st.xlsx", b.getvalue()), ("st.csv", "\n".join(",".join(x) for x in [head, *rows]).encode("utf-16")), ("st.xls", ("<html><table>" + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in x) + "</tr>" for x in [head, *rows]) + "</table>").encode())):
        p = demo.upload(f"/api/c/{demo.cid}/import", name, data, opts=json.dumps({"ledger": "hdfc"}))
        assert (p["kind"], p["n"], p["close"], p["warn"]) == ("bank", 2, 10075000, []), name
    assert len(demo.view(demo.cid, "bank", ledger="hdfc")["res"]) == n, "nothing is saved until confirmed"
    demo.post("/api/import/commit", {"token": p["token"]})
    assert len(demo.view(demo.cid, "bank", ledger="hdfc")["res"]) == n + 2


def test_text_pdf_statement(demo):
    from reportlab.lib.pagesizes import A4
    from reportlab.platypus import SimpleDocTemplate, Table
    b = io.BytesIO()
    SimpleDocTemplate(b, pagesize=A4).build([Table([["Date", "Narration", "Withdrawal", "Deposit", "Closing Balance"], ["01/12/2026", "Statement of account opening item", "", "5000.00", "5000.00"], ["02/12/2026", "NEFT DR LANDMARK ESTATES", "1200.50", "", "3799.50"]], colWidths=[70, 190, 80, 80, 90])])
    p = demo.upload(f"/api/c/{demo.cid}/import", "statement.pdf", b.getvalue(), kind="bank", opts=json.dumps({"ledger": "hdfc"}))
    assert p["n"] == 2 and p["close"] == 379950 and not p["warn"]


def test_gst_files_must_belong_to_the_company(demo, gst):
    j = {"data": {"gstin": gst("24", "AAACB9992B"), "rtnprd": "122026", "docdata": {"b2b": []}}}
    r = demo.upload(f"/api/c/{demo.cid}/import", "2b.json", json.dumps(j).encode())
    assert r["kind"] == "gstr2b" and not r["ok"] and "belongs to GSTIN" in r["err"][0]
    demo.post("/api/import/commit", {"token": r["token"]}, 400)


# ---------- offline and network ----------
def test_no_connection_leaves_the_computer(demo):
    for f in (lambda: urllib.request.urlopen("http://93.184.216.34/", timeout=3), lambda: socket.create_connection(("1.1.1.1", 443), 3), lambda: socket.getaddrinfo("example.com", 80)):
        with pytest.raises(OSError, match="refused"):
            f()
    demo.apex.tick()
    assert any("1.1.1.1" in x["text"] for x in demo.c.get("/api/activity?kind=network").json())


def test_online_check_is_opt_in_logged_and_limited(demo, monkeypatch):
    assert "Online mode is off" in demo.post("/api/sources/check", {"id": "cbic"}, 400)["error"]
    demo.post("/api/config", {"online": True})
    page = ["<html><body><p>Notification 1 of 2026: rate of tax</p></body></html>"]
    monkeypatch.setattr(net, "fetch", lambda url: (200, "text/html", page[0].encode()))
    assert demo.post("/api/sources/check", {"id": "cbic"})["first"]
    page[0] = page[0].replace("</body>", "<p>Notification 2 of 2026: due date moved</p></body>")
    r = demo.post("/api/sources/check", {"id": "cbic"})
    assert r["changed"] and r["new"] == ["Notification 2 of 2026: due date moved"]
    assert any("check for rule changes" in x["text"] for x in demo.c.get("/api/activity?kind=network").json())
    for u in ("https://example.com/", "http://www.gst.gov.in/", "https://www.gst.gov.in:8443/", "https://user@evil.in/"):
        with pytest.raises(net.NetworkRefused):
            net.check(u)
    demo.post("/api/config", {"telemetry": True}, 400)


# ---------- local models ----------
class Fake(BaseHTTPRequestHandler):
    seen, answer, reason = [], {}, "stop"

    def _go(self, d):
        b = json.dumps(d).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        self._go({"models": [{"name": "test:1b", "size": 1}]})

    def do_POST(self):
        Fake.seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        self._go({"message": {"content": json.dumps(Fake.answer)}, "done_reason": Fake.reason})

    def log_message(self, *a):
        pass


def test_model_is_a_second_reader_never_a_calculator(demo, gst, monkeypatch):
    s = HTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    monkeypatch.setattr(ai, "HOST", s.server_address)
    demo.post("/api/config", {"useModel": True, "model": "test:1b"})
    sup = gst("27", "AAACS9981S")
    Fake.answer = {"sellerName": "Steel Yard", "sellerGstin": sup, "invoiceNumber": "SY/509", "invoiceDate": "2026-12-15", "grandTotal": 99999}
    r = demo.upload(f"/api/c/{demo.cid}/bill", "b.pdf", pdf(bill_text(gst("27", "AAACD0000D"), sup, "SY/509")))
    k = next(c for c in r["checks"] if c["name"] == "Second reading agrees")
    assert k["st"] == "fail" and "99999" in k["note"] and r["voucher"]["gst"]["value"] == 1180000, "the model's figure is only a warning"
    Fake.reason = "length"
    r = demo.upload(f"/api/c/{demo.cid}/bill", "c.pdf", pdf(bill_text(gst("27", "AAACD0000D"), sup, "SY/510")))
    assert "did not finish" in r["model"] and r["voucher"]["gst"]["value"] == 1180000, "a model that rambles is ignored"
    Fake.reason = "stop"
    Fake.answer = {"report": "Payables"}
    q = demo.post(f"/api/c/{demo.cid}/ask", {"q": "jinka hisaab chukta nahi hua unki soochi"})
    assert q["ok"] and q["used"] == "Payables" and q["rows"] and "books" in q["model"]
    s.shutdown()
    monkeypatch.setattr(ai, "HOST", ("127.0.0.1", 9))
    assert not demo.post(f"/api/c/{demo.cid}/ask", {"q": "weather"})["ok"], "everything still works without a model"


def test_agents_draft_and_people_approve(demo):
    v = demo.view(demo.cid, "approvals")
    assert all(x["ai"] for x in v) and demo.post(f"/api/c/{demo.cid}/agents")["drafted"] == 0, "running twice does not repeat drafts"
    demo.exec(demo.cid, "voucher.approve", {"id": v[0]["id"]})


# ---------- backup and recovery ----------
def test_backup_test_restore_and_damage(demo, tmp_path):
    demo.upload(f"/api/c/{demo.cid}/attach", "deed.pdf", pdf(["Deed"]), kind="roc")
    h0 = demo.view(demo.cid, "meta")["hash"]
    b = Path(demo.post("/api/backup")["path"])
    r = demo.post("/api/backup/test", {"name": b.name})
    assert r["documents"] == 1 and r["events"] > 150
    demo.exec(demo.cid, "ledger.add", {"id": "after", "name": "After backup", "group": "Sundry creditors"})
    demo.post("/api/backup/restore", {"name": b.name})
    assert demo.c.get("/api/companies").status_code == 401, "everyone signs in again"
    assert demo.c.post("/api/login", json={"user": "owner", "password": PW}).status_code == 200
    assert demo.view(demo.cid, "meta")["hash"] == h0
    assert list((demo.root / "Backups").glob("before-restore-*/Database/apex.db")), "the replaced data is kept"
    raw = bytearray(b.read_bytes())
    raw[len(raw) // 2] ^= 255
    b.write_bytes(raw)
    assert demo.c.post("/api/backup/test", json={"name": b.name}).status_code >= 400


def test_backup_retention_and_schedule(demo, tmp_path):
    d = tmp_path / "usb"
    d.mkdir()
    demo.post("/api/config", {"backupFolder": str(d), "backupKeep": 2})
    import datetime as dt
    for i in range(4):
        backup.make(demo.root, demo.apex.db, str(d), 2, dt.datetime(2026, 12, 1 + i))
    assert [x["name"][5:13] for x in backup.listing(demo.root, str(d))] == ["20261204", "20261203"]
    demo.post("/api/config", {"backupFolder": "relative/path"}, 400)


def test_sudden_power_loss_keeps_every_saved_entry(tmp_path):
    """Kill the process without warning in the middle of writing, then open the books again."""
    root = tmp_path / "PROJECT_APEX"
    b = Box(root)
    cid = b.post("/api/companies", {"demo": True})["id"]
    b.apex.close()
    code = f"""
import sys; sys.path[:0] = [{str(ROOT)!r}, {str(ROOT / 'tests')!r}]
from conftest import Box
b = Box({str(root)!r}); i = 0
while True:
    i += 1; b.exec({cid!r}, 'ledger.add', {{'id': f'k{{i}}', 'name': f'Kill {{i}}', 'group': 'Sundry creditors'}}); print(i, flush=True)
"""
    p = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, text=True)
    last = 0
    while last < 25:
        last = int(p.stdout.readline())
    p.kill()
    last = max([last, *[int(x) for x in p.stdout.read().split() if x.isdigit()]])
    p.wait()
    b = Box(root)
    n = sum(x["name"].startswith("Kill ") for x in b.view(cid, "ledgers"))
    assert n in (last, last + 1) and b.view(cid, "verify")["ok"]
    b.apex.close()


# ---------- the extension's helper ----------
def test_connector_end_to_end(demo, tmp_path):
    env = {**os.environ, "PYTHONPATH": str(ROOT)}
    root = tmp_path / "live"
    p = subprocess.Popen([sys.executable, "-m", "apex", "serve", "--data", str(root), "--port", "0", "--die-with-parent"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env={**env, "HOME": str(tmp_path)})
    try:
        port = int(p.stdout.readline().split()[-1])

        def talk(m):
            b = json.dumps(m).encode()
            o = subprocess.run([sys.executable, "-m", "apex", "connect", "--data", str(root)], input=struct.pack("=I", len(b)) + b, capture_output=True, env=env, timeout=30).stdout
            return json.loads(o[4:])
        f = tmp_path / "gstr2b.json"
        f.write_text(json.dumps({"data": {"rtnprd": "122026", "docdata": {"b2b": []}}}))
        m = {"type": "file", "path": str(f), "host": "gstr2b.gst.gov.in"}
        assert talk(m)["locked"]
        rq = urllib.request.Request(f"http://127.0.0.1:{port}/api/setup", json.dumps({"user": "owner", "name": "O", "password": PW}).encode(), {"x-apex": "1", "content-type": "application/json"})
        urllib.request.urlopen(rq).read()
        assert talk(m)["duplicate"] is False and talk(m)["duplicate"] is True
        assert talk({"type": "table", "name": "Ledger", "rows": [["Date", "Amount"], ["1", "=2"]], "host": "x"})["ok"]
        for bad in ({"type": "file", "path": "/etc/passwd"}, {"type": "file", "path": "x.pdf"}, {"type": "password"}, []):
            assert not talk(bad)["ok"], bad
        if os.name == "nt":
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Software\\Google\\Chrome\\NativeMessagingHosts\\" + connect.NAME) as h:
                man = Path(winreg.QueryValueEx(h, "")[0])
            assert man.is_relative_to(root)
        else:
            man = tmp_path / ".config/google-chrome/NativeMessagingHosts" / (connect.NAME + ".json")
        assert json.loads(man.read_text())["allowed_origins"] == [f"chrome-extension://{connect.EXT_ID}/"]
        p.stdin.close()
        assert p.wait(15) == 0, "closing the window closes the backend"
    finally:
        if p.poll() is None:
            p.kill()
    assert talk(m)["closed"]


def test_tray_and_exports(demo):
    a = demo.apex
    t = a.token_file.read_text()
    assert demo.c.post("/api/connect/send?name=a.json&host=x", content=b"{}", headers={"x-apex-token": "wrong"}).status_code == 403
    assert demo.c.post("/api/connect/send?name=a.exe&host=x", content=b"MZ", headers={"x-apex-token": t}).status_code == 400
    demo.c.post("/api/connect/send?name=26as.txt&host=tdscpc.gov.in", content=b"1^Bravo Motors Limited^AHMB00000B^^^^^500000.00^500.00^500.00", headers={"x-apex-token": t})
    x = demo.c.get("/api/tray").json()[0]
    assert x["kind"] == "26as" or x["kind"] == "unknown"
    p = demo.post(f"/api/c/{demo.cid}/import", {"tray": x["id"], "kind": "26as"}, files={"_": ("", b"")})
    demo.post("/api/import/commit", {"token": p["token"]})
    assert demo.view(demo.cid, "portal")["tds"][0]["as26"] == 500
    r = demo.c.post(f"/api/c/{demo.cid}/export", json={"title": "Test", "fmt": "xlsx", "sheets": [{"name": "A", "head": ["Party", "Amount"], "rows": [["=HYPERLINK(1)", 12.5]]}]})
    import openpyxl
    ws = openpyxl.load_workbook(io.BytesIO(r.content)).active
    assert ws["A5"].value.startswith("'=") and ws["B5"].value == 12.5
    r = demo.c.post(f"/api/c/{demo.cid}/export", json={"title": "Test ₹", "fmt": "pdf", "sheets": [{"name": "A", "head": ["Party", "Amount"], "rows": [["<b>x", 12.5]] * 90}]})
    assert r.content[:5] == b"%PDF-" and "<b>x" in files.pdf_text(r.content)


def test_group_accounts_need_access_to_every_company(demo):
    b = demo.post("/api/companies", {"demo": True, "which": "sister"})["id"]
    g = demo.post("/api/group", {"ids": [demo.cid, b], "to": "2026-12-28"})
    assert g["diff"] == 0 and len(g["rows"]) > 5


@pytest.mark.skipif(not os.environ.get("APEX_TEST_PG"), reason="needs a local PostgreSQL")
def test_postgres(tmp_path):
    b = Box(tmp_path / "PROJECT_APEX", os.environ["APEX_TEST_PG"])
    cid = b.post("/api/companies", {"demo": True})["id"]
    b.exec(cid, "ledger.add", {"id": "pg", "name": "PG", "group": "Sundry creditors"})
    b.apex.engine.call("unload", cid)
    b.apex.opened.clear()
    assert b.view(cid, "verify")["ok"]
    with pytest.raises(Exception, match="only accepts new rows"):
        b.apex.db.run("DELETE FROM events")
    assert b.apex.db.one("SELECT COUNT(*) FROM events")[0] > 150
    b.apex.close()


def test_credit_ledger_and_ais_files(demo):
    led = "Date,Reference,Description,Type,IGST,CGST,SGST,Cess,Total,Balance available: Integrated,Central,State,Cess,Total\n05/12/2026,A1,ITC accrued,Credit,10,0,0,0,10,10,0,0,-,10\n20/12/2026,A2,ITC accrued,Credit,\"1,00,000.00\",5,5,0,100010,\"1,00,010.00\",5,5,-,\"1,00,020.00\"\n"
    p = demo.post(f"/api/c/{demo.cid}/import", {"kind": "auto"}, files={"file": ("ledger.csv", led.encode())})
    assert p["kind"] == "credit" and "IGST 100010.00" in p["warn"][0]
    demo.post("/api/import/commit", {"token": p["token"]})
    bad = led.replace("1,00,020.00", "9,99,999.00")
    r = demo.c.post(f"/api/c/{demo.cid}/import", data={"kind": "credit"}, files={"file": ("l.csv", bad.encode())}, headers={"x-apex": "1"})
    assert r.status_code == 400 and "do not add up" in r.text
    a = "Financial Year,2024-25\nInformation Category,Information Source,Amount\nInterest from deposit,Some Bank,\"12,000\"\n"
    p = demo.post(f"/api/c/{demo.cid}/import", {"kind": "auto"}, files={"file": ("ais.csv", a.encode())})
    assert p["kind"] == "ais" and p["n"] == 1 and "2024-25" in p["warn"][0]
    demo.post("/api/import/commit", {"token": p["token"]})


# ---------- figures for the extension ----------
def test_released_figures_reach_only_the_helper(demo):
    tok = {"x-apex-token": demo.apex.token_file.read_text()}
    get = lambda host, h=tok: demo.c.get(f"/api/connect/packs?host={host}", headers=h)
    a = {"form": "GSTR-3B", "args": {"period": "112026"}}
    assert get("return.gst.gov.in").json()["packs"] == []
    p = demo.view(demo.cid, "portalPack", **a)
    assert "Sign" in demo.post(f"/api/c/{demo.cid}/release", {**a, "hash": p["hash"]}, 400)["error"]
    demo.exec(demo.cid, "signoff", {"form": "GSTR-3B", "period": "112026", "hash": p["signHash"], "criticals": 1, "reason": "Checked"})
    i = demo.post(f"/api/c/{demo.cid}/release", {**a, "hash": p["hash"]})["id"]
    assert get("return.gst.gov.in").json()["packs"][0]["id"] == i
    assert get("gst.gov.in.evil.example").json()["packs"] == [] and get("notgst.gov.in").json()["packs"] == []
    assert get("return.gst.gov.in", {"x-apex-token": "wrong"}).status_code == 403
    r = demo.c.post("/api/connect/result", json={"id": i, "filled": 12, "wrong": 0, "did": "filled", "host": "return.gst.gov.in"}, headers=tok)
    assert r.status_code == 200 and demo.c.get(f"/api/c/{demo.cid}/release").json()[0]["result"]["filled"] == 12
    demo.apex.packs[i]["till"] = 0
    assert get("return.gst.gov.in").json()["packs"] == [], "released figures expire"
    demo.post(f"/api/c/{demo.cid}/release", {**a, "hash": p["hash"]})
    demo.apex.sessions.clear()
    assert get("return.gst.gov.in").status_code == 423 and not demo.apex.packs, "locking takes them back"


def test_older_companies_get_the_missing_ai_employees(demo):
    a, call, who = demo.apex, demo.apex.engine.call, next(iter(demo.apex.sessions.values()))

    def build(cid):
        call("load", cid, [])
        ev = [call("exec", cid, "company.create", {"company": {"name": "Older Company", "state": "27"}, "owner": {"id": who["id"], "name": who["name"]}, "settings": {}}, who["id"], "2026-04-01T00:00:00.000Z")]
        return ev + [call("exec", cid, "user.add", {"id": t["id"], "name": t["name"], "role": t["level"], "ai": True}, who["id"], "2026-04-01T00:00:00.000Z") for t in call("view", cid, "team", {}, "2026-04-01")[:11]]
    cid = a._new(who, "Older Company", build)
    cid = cid["id"] if isinstance(cid, dict) else cid
    assert sum(t["active"] for t in demo.view(cid, "team")) == 11
    demo.post(f"/api/c/{cid}/agents")
    assert sum(t["active"] for t in demo.view(cid, "team")) == 24
