"""Excel and PDF copies of what the screen shows."""
import io

BAD = ("=", "+", "-", "@", "\t")


def _v(v):
    return "'" + v if isinstance(v, str) and v.startswith(BAD) and not v.lstrip("-").replace(".", "", 1).replace(",", "").isdigit() else v


def xlsx(title, sheets, note=""):
    """sheets: [{name, head, rows, note}]"""
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    used = set()
    for s in sheets:
        n = "".join(c for c in str(s.get("name") or "Report") if c not in "[]:*?/\\")[:28] or "Report"
        while n.lower() in used:
            n += "."
        used.add(n.lower())
        ws = wb.create_sheet(n)
        ws.append([title])
        ws["A1"].font = Font(bold=True, size=14)
        ws.append([s.get("note") or note])
        ws.append([])
        ws.append([_v(h) for h in s["head"]])
        for c in ws[4]:
            c.font = Font(bold=True)
            c.fill = PatternFill("solid", fgColor="E7E4DF")
            c.alignment = Alignment(wrap_text=True, vertical="top")
        for r in s["rows"]:
            ws.append([_v(x) if isinstance(x, (str, int, float)) or x is None else str(x) for x in r])
        for i in range(1, len(s["head"]) + 1):
            w = max([len(str(s["head"][i - 1]))] + [len(str(r[i - 1])) for r in s["rows"][:200] if len(r) >= i and r[i - 1] is not None])
            ws.column_dimensions[get_column_letter(i)].width = min(60, max(10, w + 2))
        for row in ws.iter_rows(min_row=5):
            for c in row:
                if isinstance(c.value, (int, float)):
                    c.number_format = "#,##0.00"
        ws.freeze_panes = "A5"
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def pdf(title, sheets, company=""):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    from xml.sax.saxutils import escape
    base = ParagraphStyle("b", fontName="Helvetica", fontSize=7.5, leading=9.5)
    right = ParagraphStyle("r", parent=base, alignment=2)
    f = lambda v: f"{v:,.2f}" if isinstance(v, float) else f"{v:,}" if isinstance(v, int) else "" if v is None else str(v).replace("₹", "Rs ")
    b, el = io.BytesIO(), [Paragraph(escape(company), base), Paragraph(escape(title.replace("₹", "Rs ")), ParagraphStyle("t", parent=base, fontName="Helvetica-Bold", fontSize=14, leading=18)), Spacer(1, 8)]
    doc = SimpleDocTemplate(b, pagesize=landscape(A4) if max(len(s["head"]) for s in sheets) > 5 else A4, leftMargin=36, rightMargin=36, topMargin=36, bottomMargin=36, title=title)
    for s in sheets:
        if len(sheets) > 1:
            el.append(Paragraph(escape(str(s.get("name", ""))), ParagraphStyle("h", parent=base, fontName="Helvetica-Bold", fontSize=10, leading=14, spaceBefore=8)))
        if s.get("note"):
            el.append(Paragraph(escape(s["note"].replace("₹", "Rs ")), base))
        n = len(s["head"])
        wide = [max([len(str(s["head"][i]))] + [min(48, len(f(r[i]))) for r in s["rows"][:80] if len(r) > i]) + 2 for i in range(n)]
        t = Table([[Paragraph(f"<b>{escape(str(h))}</b>", base) for h in s["head"]]] + [[Paragraph(escape(f(r[i] if i < len(r) else "")), right if i < len(r) and isinstance(r[i], (int, float)) else base) for i in range(n)] for r in s["rows"]],
                  colWidths=[doc.width * w / sum(wide) for w in wide], repeatRows=1)
        t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.black), ("LINEBELOW", (0, 1), (-1, -1), 0.25, colors.HexColor("#cccccc")), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
        el += [t, Spacer(1, 10)]
    doc.build(el)
    return b.getvalue()
