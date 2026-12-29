/* Reading the books: balances, statements, registers for the GST and TDS engines, stock, assets, consolidation,
   and builders that turn a purchase or sale into a balanced voucher. */
(function (G) {
  'use strict';
  const C = G.Core, St = G.Store, { r2, num } = C;
  const P = r => Math.round(r2(num(r)) * 100), R = p => p / 100; // rupees <-> paise
  const memo = new WeakMap();
  const cached = (S, k, f) => { let m = memo.get(S.log); if (!m || m.rev !== S.rev) memo.set(S.log, m = { rev: S.rev, d: {} }); return k in m.d ? m.d[k] : (m.d[k] = f()); };
  const posted = S => cached(S, 'posted', () => St.posted(S));
  // Reversed entries and their reversals cancel in the ledgers but must not appear in GST or TDS registers.
  const effective = S => cached(S, 'eff', () => posted(S).filter(v => !v.reverses && !v.reversedBy));

  // ---------- balances ----------
  const movements = (S, from, to) => cached(S, `mv${from}|${to}`, () => { const m = {}; for (const v of posted(S)) if ((!from || v.date >= from) && (!to || v.date <= to)) for (const l of v.lines) { const x = m[l.l] = m[l.l] || { dr: 0, cr: 0 }; if (l.a > 0) x.dr += l.a; else x.cr -= l.a; } return m; });
  const balance = (S, id, to) => { const m = movements(S, '', to)[id]; return (S.ledgers[id].open || 0) + (m ? m.dr - m.cr : 0); };
  const nature = (S, id) => St.GROUPS[S.ledgers[id].group][0];
  const trial = (S, from, to) => {
    const b = from ? movements(S, '', C.addDays(from, -1)) : {}, m = movements(S, from, to);
    const rows = Object.keys(S.ledgers).map(id => { const l = S.ledgers[id], o = (l.open || 0) + (b[id] ? b[id].dr - b[id].cr : 0), x = m[id] || { dr: 0, cr: 0 }; return { id, name: l.name, group: l.group, open: o, dr: x.dr, cr: x.cr, close: o + x.dr - x.cr }; }).filter(r => r.open || r.dr || r.cr);
    const s = f => rows.reduce((t, r) => t + f(r), 0);
    return { rows, open: s(r => r.open), dr: s(r => r.dr), cr: s(r => r.cr), close: s(r => r.close), ok: s(r => r.open) === 0 && s(r => r.dr) === s(r => r.cr) && s(r => r.close) === 0 };
  };
  const ledger = (S, id, from, to) => {
    let bal = from ? balance(S, id, C.addDays(from, -1)) : (S.ledgers[id].open || 0); const open = bal, rows = [];
    for (const v of posted(S).filter(v => (!from || v.date >= from) && (!to || v.date <= to) && v.lines.some(l => l.l === id)).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0)) for (const l of v.lines) if (l.l === id) { bal += l.a; rows.push({ v, a: l.a, bal, cc: l.cc, against: v.lines.filter(x => x.l !== id && Math.sign(x.a) !== Math.sign(l.a)).map(x => S.ledgers[x.l].name).slice(0, 2).join(', ') }); }
    return { open, rows, close: bal };
  };

  // ---------- statements ----------
  const fyRange = fy => [`${fy}-04-01`, `${fy + 1}-03-31`];
  const pl = (S, from, to, f) => { // f: optional line filter (cost centre, branch)
    const out = {}; const src = f ? (() => { const m = {}; for (const v of posted(S)) if (v.date >= from && v.date <= to) for (const l of v.lines) if (f(l, v)) { const x = m[l.l] = m[l.l] || { dr: 0, cr: 0 }; if (l.a > 0) x.dr += l.a; else x.cr -= l.a; } return m; })() : movements(S, from, to);
    let inc = 0, exp = 0, tax = 0;
    for (const id in src) { const g = S.ledgers[id].group, [n, line] = St.GROUPS[g]; if (n !== 'I' && n !== 'E') continue; const a = src[id].dr - src[id].cr, v = n === 'I' ? -a : a; if (!v) continue; const o = out[line] = out[line] || { line, n, total: 0, items: [] }; o.total += v; o.items.push({ id, name: S.ledgers[id].name, v }); if (n === 'I') inc += v; else if (line === 'Tax expense') tax += v; else exp += v; }
    const order = [...new Set(Object.values(St.GROUPS).map(g => g[1]))];
    return { lines: Object.values(out).sort((a, b) => order.indexOf(a.line) - order.indexOf(b.line)), inc, exp, tax, pbt: inc - exp, pat: inc - exp - tax };
  };
  const bs = (S, to) => {
    const out = {}; let A = 0, L = 0, earn = 0;
    for (const id in S.ledgers) { const [n, line] = St.GROUPS[S.ledgers[id].group], b = balance(S, id, to); if (!b) continue; if (n === 'I' || n === 'E') { earn -= b; continue; } const v = n === 'A' ? b : -b, k = n + line, o = out[k] = out[k] || { line, n, total: 0, items: [] }; o.total += v; o.items.push({ id, name: S.ledgers[id].name, v }); if (n === 'A') A += v; else L += v; }
    if (earn) { const k = 'LShareholders’ funds', o = out[k] = out[k] || { line: 'Shareholders’ funds', n: 'L', total: 0, items: [] }; o.total += earn; o.items.push({ id: '', name: 'Profit not yet transferred to reserves', v: earn }); L += earn; }
    const order = Object.values(St.GROUPS).map(g => g[1]);
    return { lines: Object.values(out).sort((a, b) => order.indexOf(a.line) - order.indexOf(b.line)), assets: A, liabilities: L, diff: A - L };
  };
  // Indirect method. Every balance-sheet movement lands in one bucket, so the total must equal the change in cash.
  const cashflow = (S, from, to) => {
    const p = pl(S, from, to), d0 = C.addDays(from, -1), dep = (p.lines.find(l => l.line === 'Depreciation and amortisation') || {}).total || 0, fin = (p.lines.find(l => l.line === 'Finance costs') || {}).total || 0;
    const op = [['Profit before tax', p.pbt], ['Add: depreciation', dep], ['Add: finance costs', fin]], inv = [], fi = [['Finance costs paid', -fin]]; let cash = 0; const by = {};
    for (const id in S.ledgers) { const g = S.ledgers[id].group, [n] = St.GROUPS[g]; if (n === 'I' || n === 'E') continue; const ch = balance(S, id, to) - balance(S, id, d0); if (!ch) continue; if (g === 'Bank accounts' || g === 'Cash in hand') { cash += ch; continue; } by[g] = (by[g] || 0) - ch; }
    for (const g in by) { if (g === 'Fixed assets') inv.push(['Purchase of fixed assets (net)', by[g] - dep]); else if (g === 'Investments') inv.push([g, by[g]]); else if (/Capital|loans|Reserves/i.test(g) && g !== 'Loans and advances') fi.push([g, by[g]]); else op.push(['Change in ' + g.toLowerCase(), by[g]]); }
    if (p.tax) op.push(['Income tax expense', -p.tax]);
    const s = a => a.reduce((t, x) => t + x[1], 0);
    return { op, inv, fi, opT: s(op), invT: s(inv), fiT: s(fi), net: s(op) + s(inv) + s(fi), cash, ok: s(op) + s(inv) + s(fi) === cash };
  };
  const ratios = (S, from, to) => {
    const b = bs(S, to), p = pl(S, from, to), g = (n, ...l) => b.lines.filter(x => x.n === n && l.includes(x.line)).reduce((t, x) => t + x.total, 0), rev = (p.lines.find(l => l.line === 'Revenue from operations') || {}).total || 0;
    const ca = g('A', 'Inventories', 'Trade receivables', 'Cash and bank balances', 'Other current assets', 'Loans and advances'), cl = g('L', 'Trade payables', 'Other current liabilities', 'Short-term provisions'), eq = g('L', 'Shareholders’ funds'), debt = g('L', 'Borrowings'), rec = g('A', 'Trade receivables'), pay = g('L', 'Trade payables'), dys = C.days(from, to) + 1, pur = p.lines.filter(l => l.line === 'Purchases').reduce((t, l) => t + l.total, 0), dv = (a, x) => x ? a / x : null;
    return [['Current ratio', dv(ca, cl), 'x', 'Current assets ÷ current liabilities'], ['Debt to equity', dv(debt, eq), 'x', 'Borrowings ÷ shareholders’ funds'], ['Net profit margin', dv(p.pat * 100, rev), '%', 'Profit after tax ÷ revenue'], ['Debtor days', dv(rec * dys, rev), 'days', 'Receivables ÷ revenue × days'], ['Creditor days', dv(pay * dys, pur), 'days', 'Payables ÷ purchases × days'], ['Working capital', (ca - cl) / 100, '₹', 'Current assets less current liabilities']];
  };
  // Bills outstanding, oldest settled first.
  const ageing = (S, group, to) => {
    const sgn = group === 'Sundry debtors' ? 1 : -1, out = [], mine = {};
    for (const id in S.ledgers) if (S.ledgers[id].group === group) mine[id] = [];
    for (const v of posted(S).filter(v => v.date <= to).sort((a, b) => a.date < b.date ? -1 : 1)) for (const l of v.lines) if (mine[l.l]) mine[l.l].push([v, l]);
    for (const id in S.ledgers) if (S.ledgers[id].group === group) {
      const inv = []; let paid = 0; const o = (S.ledgers[id].open || 0) * sgn; if (o > 0) inv.push({ no: 'Opening balance', date: S.company.booksFrom || '2025-04-01', a: o }); else paid -= o;
      for (const [v, l] of mine[id]) { const a = l.a * sgn; if (a > 0) inv.push({ no: v.gst ? v.gst.docNo : v.no, date: v.gst ? v.gst.docDate : v.date, a, v }); else paid -= a; }
      const left = []; for (const i of inv) { const u = Math.min(paid, i.a); paid -= u; if (i.a - u > 0) left.push({ ...i, a: i.a - u, days: C.days(i.date, to) }); }
      const b = [0, 0, 0, 0]; left.forEach(i => { b[i.days <= 30 ? 0 : i.days <= 60 ? 1 : i.days <= 90 ? 2 : 3] += i.a; }); const tot = left.reduce((t, i) => t + i.a, 0) - paid;
      if (tot) out.push({ id, name: S.ledgers[id].name, msme: S.ledgers[id].msme, bills: left, b, tot, adv: paid });
    }
    return out.sort((a, b) => b.tot - a.tot);
  };

  // ---------- registers in the shape the GST and TDS engines read ----------
  const reg = S => cached(S, 'reg', () => {
    const sales = [], purchases = [], deductions = [];
    for (const v of effective(S)) {
      const g = v.gst; if (g) { const L = S.ledgers[v.party] || {}; g.items.forEach((it, i) => { const o = { docType: g.docType || 'Invoice', docNo: g.docNo, docDate: g.docDate, period: g.period || '', party: L.name || g.party || '', gstin: g.gstin || '', pos: g.pos || '', category: it.category || 'Taxable', docValue: g.value ? R(g.value) : '', origNo: g.origNo || '', origDate: g.origDate || '', ...it }; if (g.side === 'S') sales.push(Object.assign(C.make('sales', { supply: g.supply || 'Auto', rcm: g.rcm ? 'Y' : 'N', port: g.port, sbNo: g.sbNo, sbDate: g.sbDate, ...o }), { _id: v.id + '-' + i, _v: v.id })); else purchases.push(Object.assign(C.make('purchases', { source: g.source || 'Domestic', paidDate: v.paid || '', ...o }), { _id: v.id + '-' + i, _v: v.id })); }); }
      if (v.tds) { const L = S.ledgers[v.party] || {}; deductions.push(Object.assign(C.make('deductions', { party: L.name || '', pan: L.pan || (L.gstin || '').slice(2, 12), ptype: L.ptype || 'Company', code: v.tds.code, date: v.date, amount: v.tds.base, tax: v.tds.tax, country: L.country || '' }), { _id: v.id + '-t', _v: v.id })); }
    }
    return { v: 1, profile: { ...S.company }, settings: { tol: S.settings.tol }, links: {}, sales, purchases, gstr2b: S.gstr2b, deductions, challans: [], inputs3b: S.inputs3b, inputs9: {}, inputs9c: {} };
  });
  const recon = S => cached(S, 'recon', () => G.GST.reconcile(reg(S)));
  const g1 = (S, p) => cached(S, 'g1' + p, () => G.GST.gstr1(reg(S), p));
  const g3 = (S, p) => cached(S, 'g3' + p, () => G.GST.gstr3b(reg(S), p, recon(S)));

  // ---------- voucher builders ----------
  const H = ['igst', 'cgst', 'sgst', 'cess'];
  const taxOf = (S, d) => { const st = (S.company.gstin || '').slice(0, 2), inter = /^(Import)/.test(d.source || '') || (d.pos || st) !== (d.side === 'S' ? st : (d.gstin || st).slice(0, 2)); return it => { if (H.some(h => num(it[h]))) return it; const t = num(it.taxable) * num(it.rate) / 100; return inter ? { ...it, igst: r2(t), cgst: 0, sgst: 0 } : { ...it, igst: 0, cgst: r2(t / 2), sgst: r2(t / 2) }; }; };
  // d: {party, gstin, pos, docNo, docDate, date, items:[{taxable,rate,hsn,desc,ledger,itc,...}], source, tds:{code,base,tax}, value}
  const purchase = (S, d) => {
    const cn = d.docType === 'Credit note', s = cn ? -1 : 1, rcm = d.source === 'Reverse charge' || d.source === 'Import of services', items = d.items.map(taxOf(S, d)), m = {}, add = (l, a, cc) => { if (a) { const k = l + '|' + (cc || ''); m[k] = m[k] || { l, a: 0, ...(cc ? { cc } : {}) }; m[k].a += a; } }; let party = 0;
    for (const it of items) { const no = /Blocked|No credit/.test(it.itc || ''); let cost = P(it.taxable); party += P(it.taxable); for (const h of H) { const t = P(it[h]); if (!t) continue; if (no) cost += t; else add(h + 'In', s * t); if (rcm) add(h + 'Rcm', -s * t); else party += t; } add(it.ledger, s * cost, it.cc); }
    let val = party; if (d.value != null && Math.abs(P(d.value) - party) <= 100 && !rcm) { add('roundOff', s * (P(d.value) - party)); val = P(d.value); }
    const tds = d.tds && d.tds.tax ? P(d.tds.tax) : 0; add(d.party, -s * (val - tds)); add('tdsPay', -s * tds);
    return { type: cn ? 'Debit note' : 'Purchase', date: d.date || d.docDate, party: d.party, lines: Object.values(m).filter(l => l.a), narr: d.narr || `${cn ? 'Credit note' : 'Bill'} ${d.docNo} from ${S.ledgers[d.party]?.name || ''}`, doc: d.doc || '', tds: d.tds || null,
      gst: { side: 'P', docType: d.docType || 'Invoice', docNo: d.docNo, docDate: d.docDate, gstin: d.gstin || '', pos: d.pos || '', source: d.source || 'Domestic', value: val, origNo: d.origNo || '', origDate: d.origDate || '', period: d.period || '', po: d.po || '', items } };
  };
  const sale = (S, d) => {
    const cn = d.docType === 'Credit note', s = cn ? -1 : 1, lut = /LUT/.test(d.supply || ''), items = d.items.map(lut ? it => ({ ...it, igst: 0, cgst: 0, sgst: 0 }) : taxOf(S, { ...d, side: 'S' })), m = {}, add = (l, a, cc) => { if (a) { const k = l + '|' + (cc || ''); m[k] = m[k] || { l, a: 0, ...(cc ? { cc } : {}) }; m[k].a += a; } }; let t = 0;
    for (const it of items) { add(it.ledger || 'sales', -s * P(it.taxable), it.cc); t += P(it.taxable); for (const h of H) { add(h + 'Out', -s * P(it[h])); t += P(it[h]); } }
    add(d.party, s * t);
    return { type: cn ? 'Credit note' : 'Sales', date: d.date || d.docDate, party: d.party, lines: Object.values(m).filter(l => l.a), narr: d.narr || `${cn ? 'Credit note' : 'Invoice'} ${d.docNo} to ${S.ledgers[d.party]?.name || ''}`, doc: d.doc || '', fx: d.fx || null,
      gst: { side: 'S', docType: d.docType || 'Invoice', docNo: d.docNo, docDate: d.docDate, gstin: d.gstin || '', pos: d.pos || '', supply: d.supply || 'Auto', value: t, origNo: d.origNo || '', origDate: d.origDate || '', port: d.port || '', sbNo: d.sbNo || '', sbDate: d.sbDate || '', items } };
  };
  const simple = (type, date, dr, cr, amt, narr, x = {}) => ({ type, date, lines: [{ l: dr, a: amt }, { l: cr, a: -amt }], narr, ...x });

  // ---------- fixed assets ----------
  const BLOCK = { Building: [10, 30], 'Furniture and fittings': [10, 10], 'Plant and machinery': [15, 15], 'Motor car': [15, 8], Computers: [40, 3], Intangible: [25, 10] }; // [income-tax WDV %, Schedule II life in years]
  const depCo = (a, from, to) => { // straight line, 5% residual, by days
    const life = a.life || BLOCK[a.block][1], end = C.addDays(a.date, Math.round(life * 365.25) - 1), s = a.date > from ? a.date : from, e = [to, end, a.sold || '9999'].sort()[0]; return s > e ? 0 : Math.round(a.cost * 0.95 / (life * 365.25) * (C.days(s, e) + 1)); };
  const depIT = (S, fy) => { // block-wise, from first asset year to fy
    const [, end] = fyRange(fy), out = {}; for (const b in BLOCK) { const as = Object.values(S.assets).filter(a => a.block === b && a.date <= end); if (!as.length) continue; const y0 = Math.min(...as.map(a => C.fyOf(a.date))); let w = 0, row;
      for (let y = y0; y <= fy; y++) { const [f, t] = fyRange(y), add = as.filter(a => a.date >= f && a.date <= t && !a.itWdv), full = add.filter(a => C.days(a.date, t) + 1 >= 180).reduce((s, a) => s + a.cost, 0), half = add.reduce((s, a) => s + a.cost, 0) - full, br = as.filter(a => a.itWdv && C.fyOf(a.date) === y).reduce((s, a) => s + a.itWdv, 0), sold = as.filter(a => a.sold && a.sold >= f && a.sold <= t).reduce((s, a) => s + (a.soldFor || 0), 0), open = w + br, base = Math.max(0, open + full + half - sold), hb = Math.min(half, base), dep = Math.round((base - hb) * BLOCK[b][0] / 100 + hb * BLOCK[b][0] / 200); row = { block: b, rate: BLOCK[b][0], open, full, half, sold, dep, close: base - dep }; w = row.close; }
      out[b] = row; } return Object.values(out); };
  const assetReg = (S, to) => Object.entries(S.assets).map(([id, a]) => { const d = depCo(a, a.date, to); return { id, ...a, dep: d, wdv: a.cost - d }; });

  // ---------- stock from bills: weighted average ----------
  const stock = (S, to) => { const m = {}; for (const v of effective(S)) { const g = v.gst; if (!g || v.date > to) continue; for (const it of g.items) { if (!it.stock) continue; const x = m[it.stock] = m[it.stock] || { item: it.stock, uqc: it.uqc || '', inQ: 0, inV: 0, outQ: 0 }, s = g.docType === 'Credit note' ? -1 : 1; if (g.side === 'P') { x.inQ += s * num(it.qty); x.inV += s * num(it.taxable); } else x.outQ += s * num(it.qty); } } return Object.values(m).map(x => { const avg = x.inQ ? x.inV / x.inQ : 0, q = x.inQ - x.outQ; return { ...x, avg: r2(avg), qty: r2(q), value: r2(Math.max(0, q) * avg) }; }); };

  // ---------- group accounts ----------
  const consolidate = (list, to) => { // list: [{key, S}] ; ledgers marked ic:'<other key>' are intra-group
    const rows = {}, ic = {}; for (const { key, S } of list) for (const id in S.ledgers) { const L = S.ledgers[id], b = balance(S, id, to); if (!b) continue; const [n, line] = St.GROUPS[L.group]; if (L.ic) { const k = [key, L.ic].sort().join(' and ') + (n === 'I' || n === 'E' ? '|Trading' : '|Balances'); (ic[k] = ic[k] || { pair: k.split('|')[0], what: k.split('|')[1], t: 0, items: [] }).t += b; ic[k].items.push({ key, name: L.name, b }); } const r = rows[n + line] = rows[n + line] || { line, n, by: {}, elim: 0, total: 0 }; r.by[key] = (r.by[key] || 0) + b; if (L.ic) r.elim -= b; r.total += L.ic ? 0 : b; }
    const order = Object.values(St.GROUPS).map(g => g[1]), a = Object.values(rows).sort((x, y) => order.indexOf(x.line) - order.indexOf(y.line)), un = Object.values(ic).reduce((t, x) => t + x.t, 0);
    return { rows: a, ic: Object.values(ic), unmatched: un, diff: a.reduce((t, r) => t + r.total, 0) + un };
  };
  // Money totals by month for trend and period comparison.
  const monthly = (S, periods) => periods.map(p => { const x = pl(S, C.perStart(p), C.perEnd(p)), g = g1(S, p).S.total, pu = reg(S).purchases.filter(r => (r.period || C.periodOf(r.docDate)) === p); return { p, sales: (x.lines.find(l => l.line === 'Revenue from operations') || {}).total || 0, exp: x.exp, profit: x.pbt, outTax: P(g.igst + g.cgst + g.sgst), purchases: pu.reduce((t, r) => t + P(r.taxable), 0), itc: pu.filter(r => !/Blocked|No/.test(r.itc)).reduce((t, r) => t + P(num(r.igst) + num(r.cgst) + num(r.sgst)), 0) }; });
  G.Books = { P, R, cached, posted, effective, movements, balance, nature, trial, ledger, pl, bs, cashflow, ratios, ageing, reg, recon, g1, g3, purchase, sale, simple, BLOCK, depCo, depIT, assetReg, stock, consolidate, monthly, fyRange, H };
})(globalThis);
