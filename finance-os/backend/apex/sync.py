"""Online mode, one job: look at official pages and show what changed since last time. It never edits a rule or a return."""
import hashlib
import re

from . import files, net

SOURCES = [("gst-help", "GST portal: GSTR-3B help", "https://tutorial.gst.gov.in/userguide/returns/GSTR3B.htm"), ("gst-2b", "GST portal: GSTR-2B help", "https://tutorial.gst.gov.in/userguide/returns/FAQ_gstr2b.htm"), ("cbic", "CBIC GST notifications", "https://cbic-gst.gov.in/gst-goods-services-rates.html"),
           ("council", "GST Council", "https://gstcouncil.gov.in/"), ("itd", "Income Tax Department", "https://www.incometaxindia.gov.in/"), ("itp", "Income tax e-filing: news", "https://www.incometax.gov.in/iec/foportal/latest-news"), ("mca", "Ministry of Corporate Affairs", "https://www.mca.gov.in/content/mca/global/en/home.html"), ("rbi", "RBI notifications", "https://www.rbi.org.in/Scripts/NotificationUser.aspx")]


def words(html):
    t = re.sub(r"(?is)<(script|style|noscript|svg)\b.*?</\1>", " ", html)
    t = re.sub(r"(?i)<(br|/p|/li|/tr|/h\d|/div|/td)[^>]*>", "\n", t)
    t = re.sub(r"<[^>]+>", " ", t).replace("&nbsp;", " ").replace("&amp;", "&")
    seen, out = set(), []
    for x in (" ".join(i.split()) for i in t.split("\n")):
        if len(x) > 12 and x not in seen:
            seen.add(x)
            out.append(x[:400])
    return out


def check(db, sid, now, who):
    row = db.one("SELECT name, url, hash, body FROM sources WHERE id = ?", sid)
    if not row:
        raise ValueError("Source not found.")
    name, url, old, body = row
    try:
        st, ct, data = net.fetch(url)
        db.log("network", who, f"Read {url}: {st}, {len(data)} bytes. Reason: check for rule changes.", now)
        lines = words(files.text(data)) if "html" in ct else [hashlib.sha256(data).hexdigest()]
        if not lines:
            raise ValueError("The page has no readable text. Open it in the browser.")
        h = hashlib.sha256("\n".join(lines).encode()).hexdigest()
        before = set((body or "").split("\n"))
        new = [x for x in lines if x not in before][:60] if old and old != h else []
        db.run("UPDATE sources SET at = ?, hash = ?, body = ?, error = '', changed = CASE WHEN ? THEN ? ELSE changed END, diff = CASE WHEN ? THEN ? ELSE diff END WHERE id = ?", now, h, "\n".join(lines), bool(new), now, bool(new), "\n".join(new), sid)
        return {"id": sid, "ok": True, "first": not old, "changed": bool(new), "new": new}
    except (OSError, ValueError) as e:
        db.log("network", who, f"Tried {url}: failed. Reason: check for rule changes.", now)
        db.run("UPDATE sources SET at = ?, error = ? WHERE id = ?", now, str(e)[:200], sid)
        return {"id": sid, "ok": False, "error": str(e)[:200]}


def seed(db):
    for s in SOURCES:
        db.run("INSERT INTO sources (id, name, url) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING", *s)
