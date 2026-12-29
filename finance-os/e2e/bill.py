"""Makes a small made-up tax invoice addressed to the sample company."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from reportlab.pdfgen import canvas  # noqa: E402

from apex.engine import Engine  # noqa: E402

e = Engine()
g = lambda st, pan: json.loads(e.js.eval(f"JSON.stringify(Sample.gst('{st}','{pan}'))"))
c = canvas.Canvas(sys.argv[1])
for i, t in enumerate(["Steel Yard Private Limited", "TAX INVOICE", f"GSTIN: {g('27', 'AAACS9981S')}", "Invoice No: SY/777", "Invoice Date: 18/12/2026", f"Bill to GSTIN {g('27', 'AAACD0000D')}", "Place of Supply: 27", "Description: MS plate", "HSN 72085100", "Taxable Value: 10000.00", "CGST 9%: 900.00", "SGST 9%: 900.00", "Total Amount: 11800.00"]):
    c.setFont("Helvetica-Bold" if i < 2 else "Helvetica", 16 if i < 1 else 12)
    c.drawString(60, 780 - i * 24, t)
c.save()
e.close()
