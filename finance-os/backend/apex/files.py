"""Documents on disk: encrypted, named by content hash, filed by kind, company and year. Also reads tables and text from files."""
import csv
import functools
import hashlib
import io
import json
import re
import threading
import zipfile
from pathlib import Path

from . import vault

_pdfium = threading.RLock()                            # PDFium is not thread-safe, and the backend answers requests in parallel


def one_at_a_time(f):
    @functools.wraps(f)
    def g(*a, **k):
        with _pdfium:
            return f(*a, **k)
    return g

FOLDER = {"bill": "Purchase_Invoices", "sale": "Sales_Invoices", "bank": "Bank_Statements", "gst": "GST_Returns", "tax": "Income_Tax", "roc": "ROC_MCA", "fema": "FEMA_SEZ",
          "import": "Companies", "audit": "Audit_Reports", "recon": "Reconciliation", "paper": "Working_Papers", "year": "Financial_Years", "other": "Companies"}
MAX = 60 * 1024 * 1024
TYPES = {".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp", ".xlsx", ".xlsm", ".xls", ".csv", ".txt", ".json", ".xml", ".zip"}


class FileError(ValueError):
    pass


def digest(b):
    return hashlib.sha256(b).hexdigest()


def safe(name):
    n = re.sub(r"[^\w.\- ]+", "_", Path(str(name).replace("\\", "/")).name).strip(" .")
    return n[-80:] or "file"


def store(root, dek, data, name, kind, company, fy):
    """Encrypt and save. Returns (hash, path relative to the data folder)."""
    from .paths import write_private
    h = digest(data)
    rel = Path(FOLDER.get(kind, "Companies")) / safe(company) / safe(fy or "General") / f"{h[:16]}_{safe(name)}.apx"
    full = Path(root) / rel
    full.parent.mkdir(parents=True, exist_ok=True)
    write_private(full, vault.seal(dek, data, "file|" + h))
    return h, rel.as_posix()


def load(root, dek, rel, h):
    p = (Path(root) / rel).resolve()
    if not p.is_relative_to(Path(root).resolve()):
        raise FileError("That path is outside the APEX folder.")
    data = vault.unseal(dek, p.read_bytes(), "file|" + h)
    if digest(data) != h:
        raise FileError("The stored file does not match its fingerprint.")
    return data


def sniff(data, name=""):
    """What the bytes are, whatever the extension says."""
    if data[:5] == b"%PDF-":
        return "pdf"
    if data[:8] == b"\x89PNG\r\n\x1a\n" or data[:3] == b"\xff\xd8\xff" or data[:4] in (b"II*\0", b"MM\0*") or (data[:4] == b"RIFF" and data[8:12] == b"WEBP"):
        return "image"
    if data[:4] == b"PK\x03\x04":
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            return "xlsx" if "xl/workbook.xml" in z.namelist() else "zip"
    if data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        return "xls"
    t = text(data)[:4000].lstrip()
    if t[:1] in "{[":
        return "json"
    if re.search(r"<(ENVELOPE|TALLYMESSAGE)", t):
        return "tally"
    if re.search(r"<(html|table|!doctype)", t, re.I):
        return "html"
    return "csv"


def text(data):
    """Tally writes UTF-16; banks write almost anything."""
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16")
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", "replace")


def _cell(v):
    if v is None:
        return ""
    if hasattr(v, "strftime"):
        return v.strftime("%Y-%m-%d")
    return v if isinstance(v, (int, float, str)) else str(v)


def rows(data, name=""):
    """Every sheet or table as a list of rows; the largest one first."""
    k = sniff(data, name)
    if k == "xlsx":
        import openpyxl
        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        out = [[[_cell(c) for c in r] for r in ws.iter_rows(values_only=True)] for ws in wb.worksheets]
    elif k == "xls":
        import xlrd
        wb = xlrd.open_workbook(file_contents=data)
        out = [[[_cell(xlrd.xldate_as_datetime(c.value, wb.datemode)) if c.ctype == 3 else _cell(c.value) for c in s.row(i)] for i in range(s.nrows)] for s in wb.sheets()]
    elif k == "html":
        out = _html(text(data))
    elif k == "csv":
        t = text(data)
        best = max(",\t;|^", key=lambda d: t[:20000].count(d))
        out = [[[c.strip() for c in r] for r in csv.reader(io.StringIO(t), delimiter=best)]]
    elif k == "pdf":
        out = [pdf_rows(data)]
    else:
        raise FileError("No table can be read from this kind of file. Use Excel, CSV or a text PDF.")
    out = [[r for r in s if any(str(c).strip() for c in r)] for s in out]
    out = sorted((s for s in out if s), key=len, reverse=True)
    if not out:
        raise FileError("The file has no rows.")
    return out[0]


def _html(t):
    from html.parser import HTMLParser

    class P(HTMLParser):
        def __init__(self):
            super().__init__()
            self.tables, self.cell = [], None

        def handle_starttag(self, tag, a):
            if tag == "table":
                self.tables.append([])
            elif tag == "tr" and self.tables:
                self.tables[-1].append([])
            elif tag in ("td", "th") and self.tables and self.tables[-1]:
                self.cell = []

        def handle_endtag(self, tag):
            if tag in ("td", "th") and self.cell is not None:
                self.tables[-1][-1].append(" ".join("".join(self.cell).split()))
                self.cell = None

        def handle_data(self, d):
            if self.cell is not None:
                self.cell.append(d)
    p = P()
    p.feed(t)
    return p.tables


def pdf_open(data, password=None):
    import pypdfium2 as pdfium
    try:
        return pdfium.PdfDocument(data, password=password)
    except pdfium.PdfiumError as e:
        if "password" in str(e).lower():
            raise FileError("This PDF needs a password.")
        raise FileError("This PDF is damaged and cannot be opened.")


@one_at_a_time
def pdf_text(data, password=None):
    d = pdf_open(data, password)
    try:
        return "\n".join(d[i].get_textpage().get_text_bounded() for i in range(min(len(d), 60))).replace("\r", "")
    finally:
        d.close()


@one_at_a_time
def pdf_rows(data, password=None):
    """Rebuild a statement table from word positions: same height is a row, wide gaps separate columns by header position."""
    d = pdf_open(data, password)
    lines = []
    try:
        for i in range(min(len(d), 200)):
            tp = d[i].get_textpage()
            n, words, cur = tp.count_chars(), [], None
            for c in range(n):
                ch = tp.get_text_range(c, 1)
                if not ch.strip():
                    cur = None
                    continue
                l, b, r, t = tp.get_charbox(c)
                if cur and abs(cur["y"] - b) < 4 and l - cur["r"] < 2.5:
                    cur["s"] += ch
                    cur["r"] = r
                else:
                    cur = {"s": ch, "l": l, "r": r, "y": b}
                    words.append(cur)
            words.sort(key=lambda w: (-round(w["y"]), w["l"]))
            row = []
            for w in words:
                if row and abs(row[0]["y"] - w["y"]) > 3.5:
                    lines.append(sorted(row, key=lambda z: z["l"]))
                    row = []
                row.append(w)
            if row:
                lines.append(sorted(row, key=lambda z: z["l"]))
    finally:
        d.close()

    def join(ws):                                     # words closer than a normal space gap belong to one cell
        out = []
        for w in ws:
            if out and w["l"] - out[-1]["r"] < 6:
                out[-1]["s"] += " " + w["s"]
                out[-1]["r"] = w["r"]
            else:
                out.append(dict(w))
        return out
    cells = [join(x) for x in lines]
    head = max(cells, key=lambda x: sum(bool(re.search(r"date|narration|description|particular|debit|credit|withdraw|deposit|balance|ref|chq", w["s"], re.I)) for w in x), default=[])
    if len(head) < 3:
        return [[w["s"] for w in x] for x in cells]
    out = []
    for x in cells:
        r = [""] * len(head)
        for w in x:
            mid = (w["l"] + w["r"]) / 2
            k = min(range(len(head)), key=lambda j: min(abs(mid - (head[j]["l"] + head[j]["r"]) / 2), abs(w["l"] - head[j]["l"]), abs(w["r"] - head[j]["r"])))
            r[k] = (r[k] + " " + w["s"]).strip()
        out.append(r)
    return out


def detect(data, name=""):
    """Which import a file belongs to: gstr2b, GSTR-1, GSTR-3B, tally, bank, 26as, bill or unknown."""
    k = sniff(data, name)
    if k == "json":
        try:
            j = json.loads(text(data))
        except ValueError:
            return "unknown"
        d = j.get("data", j) if isinstance(j, dict) else {}
        if isinstance(d, dict) and (d.get("docdata") or (isinstance(d.get("data"), dict) and d["data"].get("docdata"))):
            return "gstr2b"
        if isinstance(j, dict) and j.get("ret_period") and j.get("sup_details"):
            return "GSTR-3B"
        if isinstance(j, dict) and j.get("fp") and any(x in j for x in ("b2b", "b2cs", "hsn", "exp", "nil")):
            return "GSTR-1"
        return "unknown"
    if k == "tally":
        return "tally"
    if k == "image":
        return "bill"
    if k == "zip":
        return "zip"
    if k == "pdf":
        try:
            t = pdf_text(data)
        except FileError:
            return "locked"
        if re.search(r"statement of account|account statement|closing balance", t, re.I):
            return "bank"
        if re.search(r"form\s*(no\.?)?\s*26as|annual tax statement", t, re.I):
            return "26as"
        return "bill"
    try:
        t = rows(data, name)
        head = " ".join(str(c) for r in t[:40] for c in r).lower()
    except FileError:
        return "unknown"
    top = [{re.sub(r"[^a-z0-9]", "", str(c).lower()) for c in r} for r in t[:20]]
    if any({"account", "glaccount", "accountcode", "mainaccount"} & h and {"period", "postingperiod", "fiscalperiod", "accountingperiod"} & h and {"transno", "documentno", "documentnumber", "voucherno", "voucher", "journalno"} & h and any(c.startswith("amount") for c in h) for h in top):
        return "gl"
    if "tan of deductor" in head:
        return "26as"
    if re.search(r"information (category|description)", head) and "source" in head:
        return "ais"
    if re.search(r"balance available|electronic credit ledger", head) and "integrated" in head:
        return "credit"
    if re.search(r"narration|withdrawal|closing balance|transaction remarks", head) and "date" in head:
        return "bank"
    if "gstin" in head and re.search(r"supplier|vendor|itc", head):
        return "purchases"
    if "gstin" in head and re.search(r"invoice|recipient|customer", head):
        return "sales"
    if re.search(r"voucher|debit", head) and "date" in head:
        return "daybook"
    if re.search(r"debit|closing", head):
        return "trial"
    return "unknown"


def tds26(rows_):
    """Form 26AS text or CSV: deductor lines carry a TAN, whatever the column positions."""
    out = []
    for r in rows_:
        c = [str(x).strip() for x in r]
        t = next((i for i, x in enumerate(c) if re.fullmatch(r"[A-Z]{4}\d{5}[A-Z]", x)), None)
        if t is None:
            continue
        nums = [float(x.replace(",", "")) for x in c[t + 1:] if re.fullmatch(r"-?[\d,]+(\.\d+)?", x)]
        name = next((x for x in reversed(c[:t]) if re.search(r"[A-Za-z]{2}", x)), "")
        if len(nums) >= 2 and name:
            out.append({"name": name, "tan": c[t], "amount": nums[0], "tds": nums[1]})
    if not out:
        raise FileError("No deductor lines were found. Use the text (^) file of Form 26AS, not the PDF.")
    return out


def _amt(x):
    x = str(x).replace(",", "").replace("₹", "").strip()
    return 0.0 if x in ("", "-") else float(x) if re.fullmatch(r"-?\d+(\.\d+)?", x) else None


def _day(x):
    from datetime import datetime
    for f in ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d", "%d-%b-%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(str(x).strip(), f).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def credit_ledger(rows_):
    """Closing balance of the electronic credit ledger. The last five columns are IGST, CGST, SGST, cess and their total,
    and the total must agree, so a table read with its columns shifted is refused rather than trusted."""
    best = None
    for r in rows_:
        d = next((x for x in map(_day, r[:4]) if x), None)
        n = [_amt(x) for x in r[-5:]]
        if d and len(r) >= 7 and None not in n:
            if abs(sum(n[:4]) - n[4]) > 1:
                raise FileError(f"On {d} the balances do not add up to the total column. Check that the whole table was copied.")
            if not best or d >= best["at"]:
                best = {"at": d, "igst": n[0], "cgst": n[1], "sgst": n[2], "cess": n[3]}
    if not best:
        raise FileError("No dated balance lines were found. The table needs a date and the five 'Balance available' columns.")
    return [best]


def ais(rows_, name=""):
    """Annual Information Statement saved as CSV or Excel."""
    t = " ".join([name] + [str(c) for r in rows_[:15] for c in r])
    m = re.search(r"(20\d\d)\s*-\s*(?:20)?\d\d", t)
    if not m:
        raise FileError("The financial year is not shown in this file. Put it in the file name, for example AIS 2025-26.csv.")
    fy = int(m[1]) - (1 if re.search(r"(assessment year|\bA\.?Y\.?)\W{0,3}" + m[1], t, re.I) else 0)
    at, out = None, []
    for r in rows_:
        c = [str(x).strip() for x in r]
        low = [x.lower() for x in c]
        if at is None or any(re.search(r"information (category|description)", x) for x in low):
            f = lambda q: next((i for i, x in enumerate(low) if re.search(q, x)), None)      # noqa: E731
            k, src, a = f(r"information (category|description)"), f(r"source"), f(r"amount|value")
            if None not in (k, src, a):
                at = k, src, a
            continue
        if max(at) < len(c) and c[at[0]] and _amt(c[at[2]]):
            out.append({"fy": fy, "category": c[at[0]], "source": c[at[1]], "amount": _amt(c[at[2]])})
    if not out:
        raise FileError("No amounts were found. The file needs columns for information category, source and amount.")
    return out


@one_at_a_time
def pages(data, name=""):
    """How many pages can be shown on screen: 0 when the file is not a picture or a PDF."""
    k = sniff(data, name)
    if k == "image":
        return 1
    if k != "pdf":
        return 0
    import pypdfium2
    try:
        with pypdfium2.PdfDocument(data) as d:
            return len(d)
    except pypdfium2.PdfiumError:
        return 0


@one_at_a_time
def page(data, name, n):
    """One page as a PNG, drawn here, so nothing inside the document can run in the window."""
    from PIL import Image
    if sniff(data, name) == "image":
        im = Image.open(io.BytesIO(data)).convert("RGB")
        im.thumbnail((1800, 2600))
    else:
        import pypdfium2
        with pypdfium2.PdfDocument(data) as d:
            if not 0 <= n < len(d):
                raise FileError("There is no such page.")
            p = d[n]
            im = p.render(scale=min(2.0, 1500 / max(p.get_width(), 1))).to_pil().convert("RGB")
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()
