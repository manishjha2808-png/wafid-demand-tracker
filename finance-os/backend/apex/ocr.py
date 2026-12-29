"""Reading scans on this computer with Tesseract. Returns text with a measured confidence, not a guess."""
import csv
import io
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from . import files
from .paths import resource


def exe():
    for p in (os.environ.get("APEX_TESSERACT"), resource("tesseract", "tesseract.exe"), r"C:\Program Files\Tesseract-OCR\tesseract.exe", shutil.which("tesseract")):
        if p and Path(p).exists():
            return str(p)
    return None


def _run(path):
    x = exe()
    env = {**os.environ, "OMP_THREAD_LIMIT": "1"}      # several scans at once otherwise fight over the processor
    data = Path(x).parent / "tessdata"
    if data.is_dir():
        env["TESSDATA_PREFIX"] = str(data)
    kw = {"creationflags": 0x08000000} if os.name == "nt" else {}            # no console window on Windows
    r = subprocess.run([x, str(path), "stdout", "-l", "eng", "--psm", "6", "tsv"], capture_output=True, timeout=180, env=env, **kw)
    if r.returncode:
        raise files.FileError("The scan could not be read: " + r.stderr.decode("utf-8", "replace")[-160:])
    lines, conf, last = [], [], None
    for w in csv.DictReader(io.StringIO(r.stdout.decode("utf-8")), delimiter="\t", quoting=csv.QUOTE_NONE):
        t = (w.get("text") or "").strip()
        if not t or float(w["conf"]) < 0:
            continue
        k = (w["block_num"], w["par_num"], w["line_num"])
        if k != last:
            lines.append([])
            last = k
        lines[-1].append(t)
        conf.append((float(w["conf"]), len(t)))
    n = sum(b for _, b in conf)
    return "\n".join(" ".join(x) for x in lines), (sum(a * b for a, b in conf) / n / 100 if n else 0)


def read(data, name="", password=None):
    """-> {text, conf, how}. Text PDFs are read directly; only scans go through OCR."""
    k = files.sniff(data, name)
    if k == "pdf":
        t = files.pdf_text(data, password)
        if len(t.strip()) > 80:
            return {"text": t, "conf": 1.0, "how": "Text PDF"}
    elif k != "image":
        return {"text": files.text(data)[:200000], "conf": 1.0, "how": "Text file"}
    if not exe():
        raise files.FileError("This is a scan, and Tesseract is not installed on this computer. Install it once, or type the entry.")
    with tempfile.TemporaryDirectory(prefix="apex") as d:
        pages = []
        if k == "pdf":
            doc = files.pdf_open(data, password)
            try:
                for i in range(min(len(doc), 10)):
                    p = Path(d) / f"{i}.png"
                    doc[i].render(scale=300 / 72).to_pil().save(p)
                    pages.append(p)
            finally:
                doc.close()
        else:
            p = Path(d) / "0.img"
            p.write_bytes(data)
            pages.append(p)
        out = [_run(p) for p in pages]
    w = sum(len(t) for t, _ in out) or 1
    return {"text": "\n".join(t for t, _ in out), "conf": sum(c * len(t) for t, c in out) / w, "how": "Tesseract OCR"}
