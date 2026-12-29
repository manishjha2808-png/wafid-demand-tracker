"""Reading scans on this computer with Tesseract. Returns text with a measured confidence, not a guess."""
import csv
import io
import os
import shutil
import subprocess
from pathlib import Path

from . import files
from .paths import resource


def exe():
    for p in (os.environ.get("APEX_TESSERACT"), resource("tesseract", "tesseract.exe"), r"C:\Program Files\Tesseract-OCR\tesseract.exe", shutil.which("tesseract")):
        if p and Path(p).exists():
            return str(p)
    return None


def _run(png):
    x = exe()
    env = {**os.environ, "OMP_THREAD_LIMIT": "1"}      # several scans at once otherwise fight over the processor
    data = Path(x).parent / "tessdata"
    if data.is_dir():
        env["TESSDATA_PREFIX"] = str(data)
    kw = {"creationflags": 0x08000000} if os.name == "nt" else {}            # no console window on Windows
    r = subprocess.run([x, "stdin", "stdout", "-l", "eng", "--psm", "6", "tsv"], input=png, capture_output=True, timeout=180, env=env, **kw)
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
    # The page goes to Tesseract through memory, so a readable copy never touches the disk.
    out = [_run(b) for b in _pages(data, k, password)]
    n = sum(len(t) for t, _ in out) or 1
    return {"text": "\n".join(t for t, _ in out), "conf": sum(c * len(t) for t, c in out) / n, "how": "Tesseract OCR"}


@files.one_at_a_time
def _pages(data, k, password):
    from PIL import Image
    if k == "image":
        ims = [Image.open(io.BytesIO(data)).convert("RGB")]
    else:
        doc = files.pdf_open(data, password)
        try:
            ims = [doc[i].render(scale=300 / 72).to_pil().convert("L") for i in range(min(len(doc), 10))]
        finally:
            doc.close()
    out = []
    for im in ims:
        b = io.BytesIO()
        im.save(b, "PNG")
        out.append(b.getvalue())
    return out
