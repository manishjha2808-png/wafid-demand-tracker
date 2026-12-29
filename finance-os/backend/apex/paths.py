"""Where things live on disk."""
import json
import os
import sys
from pathlib import Path

FOLDERS = ["Database", "Companies", "Financial_Years", "Purchase_Invoices", "Sales_Invoices", "Bank_Statements", "GST_Returns",
           "Income_Tax", "ROC_MCA", "FEMA_SEZ", "Audit_Reports", "Reconciliation", "Working_Papers", "Backups", "Logs", "AI_Models"]


def resource(*p):
    """Bundled read-only files: inside the packaged program, or next to the source when run from the repository."""
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[2]))
    return str(base.joinpath(*p))


def pointer():
    """A small file that remembers which data folder the user chose."""
    root = Path(os.environ.get("APPDATA") or os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return root / "APEX" / "location.json"


def data_dir(given=None):
    d = given or os.environ.get("APEX_DATA")
    if not d and pointer().exists():
        d = json.loads(pointer().read_text(encoding="utf-8")).get("path")
    d = Path(d) if d else Path.home() / "PROJECT_APEX"
    for f in FOLDERS:
        (d / f).mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        os.chmod(d, 0o700)
    return d


def write_private(path, data):
    """Write a file whole or not at all, readable by this user only."""
    path = Path(path)
    tmp = path.with_name(path.name + ".part")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_BINARY", 0), 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data if isinstance(data, bytes) else data.encode("utf-8"))
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
