/* GST engine: line maths, validation, GSTR-1 (with portal JSON), GSTR-2B matching, GSTR-3B with set-off,
   GSTR-9 and GSTR-9C. Pure functions over register rows. */
(function (G) {
  'use strict';
  const C = G.Core, { r2, r0, num, sum, group } = C;
  const H = ['igst', 'cgst', 'sgst', 'cess'], Z = () => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 });
  const add = (a, b, s = 1) => { for (const k in b) if (typeof b[k] === 'number') a[k] = r2((a[k] || 0) + s * b[k]); return a; };
  const amt = x => ({ taxable: num(x.taxable), igst: num(x.igst), cgst: num(x.cgst), sgst: num(x.sgst), cess: num(x.cess) });
  const tax = x => r2(num(x.igst) + num(x.cgst) + num(x.sgst) + num(x.cess));
  const tot = a => a.reduce((t, x) => add(t, amt(x)), Z());

  const RATE_CUT = '2025-09-22', B2CL_CUT = '2024-08-01';
  const ratesOn = d => d >= RATE_CUT ? [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 18, 28, 40] : [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28];
  const UQC = 'BAG BAL BDL BKL BOU BOX BTL BUN CAN CBM CCM CMS CTN DOZ DRM GGK GMS GRS GYD KGS KLR KME LTR MLT MTR MTS NOS OTH PAC PCS PRS QTL ROL SET SQF SQM SQY TBS TGM THD TON TUB UGS UNT YDS NA'.split(' ');

  const periodOfRow = x => x.period || C.periodOf(x.docDate);
  const active = x => x.status !== 'Cancelled';

  // ---------- classify one sales row ----------
  const kind = (x, me) => { // -> {cls, inter}
    const s = x.supply, st = me.slice(0, 2), g = x.gstin;
    if (/^Export/.test(s)) return { cls: s === 'Export with tax' ? 'EXPWP' : 'EXPWOP', inter: true };
    if (/^SEZ/.test(s)) return { cls: s === 'SEZ with tax' ? 'SEZWP' : 'SEZWOP', inter: true };
    if (s === 'Auto' && (x.pos === '96' && !g)) return { cls: num(x.igst) ? 'EXPWP' : 'EXPWOP', inter: true };
    const inter = (x.pos || (g ? g.slice(0, 2) : st)) !== st;
    if (s === 'Deemed export') return { cls: 'DE', inter };
    if (s === 'B2B' || (s === 'Auto' && g)) return { cls: 'B2B', inter };
    return { cls: 'B2C', inter };
  };
  const isAdv = x => x.docType === 'Advance received' || x.docType === 'Advance adjusted';
  const sign = x => x.docType === 'Credit note' || x.docType === 'Advance adjusted' ? -1 : 1;

  // ---------- fill blanks (tax from rate, document totals) ----------
  const fillSales = (x, me) => {
    const y = { ...x }; const k = kind(y, me);
    if (y.pos === '' && k.cls !== 'EXPWP' && k.cls !== 'EXPWOP') y.pos = y.gstin ? y.gstin.slice(0, 2) : me.slice(0, 2);
    if (/^EXP/.test(k.cls)) y.pos = '96';
    const noTax = x.igst === '' && x.cgst === '' && x.sgst === '';
    if (y.category === 'Taxable' && noTax && y.rate !== '' && !/WOP$/.test(k.cls)) {
      const t = num(y.taxable) * num(y.rate) / 100;
      if (k.inter) { y.igst = r2(t); y.cgst = y.sgst = 0; } else { y.igst = 0; y.cgst = y.sgst = r2(t / 2); }
    }
    H.forEach(h => { y[h] = num(y[h]); }); y.taxable = num(y.taxable); y.qty = num(y.qty);
    if (y.rate === '' && y.taxable) { const p = (y.igst + y.cgst + y.sgst) / y.taxable * 100; y.rate = ratesOn(y.docDate || '2025-10-01').reduce((a, b) => Math.abs(b - p) < Math.abs(a - p) ? b : a, 0); }
    y.rate = num(y.rate); y.cls = k.cls; y.inter = k.inter; y.per = periodOfRow(y);
    return y;
  };
  const fillPur = (x, me) => {
    const y = { ...x };
    if (y.pos === '') y.pos = me.slice(0, 2);
    const inter = y.source === 'Import of goods' || y.source === 'Import from SEZ' || y.source === 'Import of services' || (y.gstin && y.gstin.slice(0, 2) !== y.pos);
    if (y.category === 'Taxable' && x.igst === '' && x.cgst === '' && x.sgst === '' && y.rate !== '') {
      const t = num(y.taxable) * num(y.rate) / 100;
      if (inter) { y.igst = r2(t); y.cgst = y.sgst = 0; } else { y.igst = 0; y.cgst = y.sgst = r2(t / 2); }
    }
    H.forEach(h => { y[h] = num(y[h]); }); y.taxable = num(y.taxable); y.rate = num(y.rate); y.inter = !!inter; y.per = periodOfRow(y);
    return y;
  };

  // ---------- validation ----------
  const validate = (db, now = C.today()) => {
    const me = db.profile.gstin || '', out = [], big = num(db.profile.aato) > 5e7;
    const push = (sev, reg, x, field, msg, fix) => out.push({ sev, reg, id: x && x._id, ref: x ? (x.docNo || x.party || '') : '', field, msg, fix: fix || '' });
    if (!C.gstinOK(me)) push('error', 'profile', null, 'gstin', 'Your own GSTIN is missing or fails its check digit.', 'Correct it in Company profile.');
    const chk = (reg, x, y) => {
      if (!x.docNo) push('error', reg, x, 'docNo', 'Document number is blank.');
      else if (!isAdv(x) && (reg === 'sales' ? !/^[A-Za-z0-9/-]{1,16}$/.test(x.docNo) : x.docNo.length > 50)) push('error', reg, x, 'docNo', 'Invoice number must be 16 characters or fewer, using only letters, digits, / and -.', 'Rule 46(b) and the portal reject anything else.');
      if (!/^\d{4}-\d\d-\d\d$/.test(x.docDate)) push('error', reg, x, 'docDate', `Date "${x.docDate}" could not be read.`, 'Use dd-mm-yyyy.');
      else if (x.docDate > now) push('error', reg, x, 'docDate', 'Document date is in the future.');
      else if (y.per && C.perKey(C.periodOf(x.docDate)) > C.perKey(y.per)) push('error', reg, x, 'period', `Dated ${C.nice(x.docDate)}, after the return period ${C.perLabel(y.per)}.`);
      if (x.gstin && !C.gstinOK(x.gstin)) push('error', reg, x, 'gstin', `GSTIN ${x.gstin} is not valid (format or check digit).`, 'Verify it with the party before filing.');
      if (x.gstin && x.gstin === me) push('error', reg, x, 'gstin', 'Party GSTIN is your own GSTIN.');
      for (const c of C.REG[reg].cols) if (Array.isArray(c.t) && !c.t.includes(x[c.k])) push('error', reg, x, c.k, `${c.label} "${x[c.k]}" is not recognised.`, 'Choose: ' + c.t.filter(Boolean).join(', '));
      if (num(x.taxable) < 0) push('error', reg, x, 'taxable', 'Negative value. Enter credit notes as positive amounts with type Credit note.');
      if (x.category === 'Taxable' && x.docDate && num(x.rate) && !ratesOn(x.docDate).includes(num(x.rate))) push('error', reg, x, 'rate', `${num(x.rate)}% is not a GST rate in force on ${C.nice(x.docDate)}.`, x.docDate >= RATE_CUT && num(x.rate) === 12 ? 'The 12% slab ended on 21 Sep 2025; most items moved to 5%.' : '');
      if (x.docDate >= RATE_CUT && num(x.rate) === 28) push('warn', reg, x, 'rate', '28% after 22 Sep 2025: most items moved to 18% or 40%.', 'Confirm the notification that keeps this item at 28%.');
      if (x.category === 'Taxable' && !(reg === 'sales' && /WOP$/.test(y.cls))) {
        const want = r2(y.taxable * y.rate / 100), got = r2(y.igst + y.cgst + y.sgst);
        if (Math.abs(want - got) > Math.max(1, y.taxable * 0.00005)) push('error', reg, x, 'rate', `Tax of ₹${got} does not equal ${y.rate}% of ₹${y.taxable} (₹${want}).`);
        if (Math.abs(y.cgst - y.sgst) > 0.011) push('error', reg, x, 'cgst', 'CGST and SGST are not equal.');
        if (y.igst && (y.cgst || y.sgst)) push('error', reg, x, 'igst', 'Both IGST and CGST/SGST are charged on one line.');
        else if (got && y.inter && !y.igst) push('error', reg, x, 'pos', 'Inter-state supply but CGST/SGST is charged.', 'Check place of supply; tax paid under the wrong head has to be paid again.');
        else if (got && !y.inter && y.igst) push('error', reg, x, 'pos', 'Intra-state supply but IGST is charged.', 'Check place of supply.');
      }
    };
    db.sales.filter(active).forEach(x => {
      const y = fillSales(x, me); chk('sales', x, y);
      if (isAdv(x)) return;
      if (/WOP$/.test(y.cls) && r2(y.igst + y.cgst + y.sgst)) push('error', 'sales', x, 'igst', 'Tax is charged on a supply marked "under LUT".', 'Change the supply type to "with tax", or remove the tax.');
      if (/^(SEZ|DE)/.test(y.cls) && !x.gstin) push('error', 'sales', x, 'gstin', 'SEZ and deemed-export supplies need the customer GSTIN.');
      if (x.supply === 'B2B' && !x.gstin) push('error', 'sales', x, 'gstin', 'Marked B2B but the customer GSTIN is blank.');
      if (x.supply === 'B2C' && x.gstin) push('warn', 'sales', x, 'supply', 'Marked B2C although a GSTIN is present. The customer will not get credit.');
      if (/^EXP/.test(y.cls) && x.docType === 'Invoice' && /^\d/.test(x.hsn) && !/^99/.test(x.hsn) && !x.sbNo) push('warn', 'sales', x, 'sbNo', 'Goods export without shipping bill details.', 'IGST refund stays pending until Table 6A carries the shipping bill.');
      const n = x.hsn.replace(/\D/g, '').length;
      if (!n) push(y.category === 'Non-GST' ? 'warn' : 'error', 'sales', x, 'hsn', 'HSN/SAC is blank. Table 12 cannot be completed.');
      else if (![4, 6, 8].includes(n) || (big && n < 6)) push('error', 'sales', x, 'hsn', `HSN ${x.hsn} has ${n} digits; ${big ? 'at least 6 are needed above ₹5 crore turnover' : 'use 4, 6 or 8'}.`);
      if (n && !/^99/.test(x.hsn)) { if (!UQC.includes(x.uqc)) push('warn', 'sales', x, 'uqc', `Unit "${x.uqc || 'blank'}" is not a GSTN unit code; OTH will be used.`); if (!num(x.qty)) push('warn', 'sales', x, 'qty', 'Quantity is blank for goods.'); }
      if (x.docType === 'Credit note' && x.docDate && now) { const lim = `${C.fyOf(x.origDate || x.docDate) + 1}-11-30`; if (C.perEnd(y.per) > lim && x.origDate) push('error', 'sales', x, 'docDate', 'Credit note is past the 30 November limit in section 34, so output tax cannot be reduced.', 'Issue a commercial credit note without GST.'); }
      if (x.eco && !C.gstinOK(x.eco)) push('error', 'sales', x, 'eco', 'E-commerce operator GSTIN is not valid.');
    });
    db.purchases.forEach(x => {
      const y = fillPur(x, me); chk('purchases', x, y);
      if (x.source === 'Domestic' && x.category === 'Taxable' && !x.gstin && tax(y)) push('error', 'purchases', x, 'gstin', 'Credit needs the supplier GSTIN.');
      if (x.docDate) { const lim = `${C.fyOf(x.docDate) + 1}-11-30`; if (C.perStart(y.per) > lim && x.docType !== 'Credit note' && !['Blocked 17(5)', 'No credit'].includes(x.itc)) push('error', 'purchases', x, 'period', `Credit is time-barred: the last date was ${C.nice(lim)} (section 16(4)).`); }
      if (!x.paidDate && x.docDate && x.source === 'Domestic' && x.docType === 'Invoice' && tax(y) && C.days(x.docDate, now) > 180 && !['Blocked 17(5)', 'No credit'].includes(x.itc)) push('warn', 'purchases', x, 'paidDate', `No payment recorded for ${C.days(x.docDate, now)} days.`, 'Rule 37: reverse the credit after 180 days, or enter the payment date.');
    });
    // duplicates: same number twice for one supplier / one financial year with different header data
    const dup = (reg, rows, key) => { for (const g of group(rows.filter(x => x.docNo), key).values()) { const heads = new Set(g.map(x => [x.docDate, x.gstin, C.up(x.party)].join('|'))); if (heads.size > 1) g.slice(1).forEach(x => push('error', reg, x, 'docNo', `${x.docNo} is used on more than one document in the same year.`)); else { const same = new Set(); g.forEach(x => { const s = [x.hsn, x.rate, x.taxable, x.desc].join('|'); if (same.has(s)) push('warn', reg, x, 'docNo', 'This line looks like an exact duplicate.', 'Delete it if it was imported twice.'); same.add(s); }); } } };
    dup('sales', db.sales.filter(x => active(x) && !isAdv(x)), x => C.up(x.docNo) + '|' + (x.docDate ? C.fyOf(x.docDate) : ''));
    dup('purchases', db.purchases, x => (x.gstin || C.up(x.party)) + '|' + normNo(x.docNo).k + '|' + x.docType + '|' + (x.docDate ? C.fyOf(x.docDate) : ''));
    return out;
  };

  // ---------- documents (several lines -> one) ----------
  const docs = rows => {
    const m = new Map();
    for (const y of rows) {
      const key = [y.docType, C.up(y.docNo), y.gstin, y.docDate, y.cls].join('|'); let d = m.get(key);
      if (!d) m.set(key, d = { ...y, lines: [], ...Z() });
      d.lines.push(y); add(d, amt(y));
    }
    for (const d of m.values()) { d.value = num(d.lines.find(l => num(l.docValue))?.docValue) || r2(d.taxable + tax(d)); }
    return [...m.values()];
  };

  // ---------- GSTR-1 ----------
  const gstr1 = (db, period) => {
    const me = db.profile.gstin, all = db.sales.filter(active).map(x => fillSales(x, me));
    const rows = all.filter(y => y.per === period);
    const big = {}; // B2C-large invoices anywhere in the data, for classifying their notes
    const T = { b2b: [], rcm: [], b2cl: [], exp: [], sez: [], de: [], b2cs: [], nil: [], cdnr: [], cdnur: [], at: [], atadj: [], hsnB: [], hsnC: [], docs: [], ecoT: [], eco9: [] };
    const taxable = rows.filter(y => y.category === 'Taxable' && !isAdv(y));
    const isLarge = d => d.cls === 'B2C' && d.inter && d.value > (d.docDate >= B2CL_CUT ? 1e5 : 2.5e5);
    docs(all.filter(y => y.category === 'Taxable' && y.docType === 'Invoice')).forEach(d => { if (isLarge(d)) big[C.up(d.docNo)] = 1; });
    const D = docs(taxable), small = [];
    for (const d of D) {
      if (d.docType !== 'Invoice') {
        if (d.cls === 'B2B' || d.cls === 'DE' || /^SEZ/.test(d.cls)) T.cdnr.push(d);
        else if (/^EXP/.test(d.cls)) T.cdnur.push(d);
        else if (d.inter && (d.origNo ? big[C.up(d.origNo)] : isLarge(d))) T.cdnur.push(d);
        else small.push(d);
      } else if (/^EXP/.test(d.cls)) T.exp.push(d);
      else if (/^SEZ/.test(d.cls)) T.sez.push(d);
      else if (d.cls === 'DE') T.de.push(d);
      else if (d.cls === 'B2B') (d.rcm === 'Y' ? T.rcm : T.b2b).push(d);
      else if (isLarge(d)) T.b2cl.push(d);
      else small.push(d);
    }
    const roll = (list, key, mkRow) => { const m = new Map(); list.forEach(y => { const k = key(y); let r = m.get(k); if (!r) m.set(k, r = { ...mkRow(y), ...Z(), qty: 0 }); add(r, amt(y), sign(y)); r.qty = r2(r.qty + sign(y) * num(y.qty)); }); return [...m.values()]; };
    T.b2cs = roll(small.flatMap(d => d.lines).filter(y => y.ecoType !== 'Sec 9(5)'), y => y.pos + '|' + y.rate, y => ({ pos: y.pos, rate: y.rate, inter: y.inter }));
    T.nil = ['INTRB2B', 'INTRAB2B', 'INTRB2C', 'INTRAB2C'].map(k => ({ k, nil: 0, exempt: 0, nongst: 0 }));
    rows.filter(y => y.category !== 'Taxable' && !isAdv(y)).forEach(y => { const r = T.nil.find(n => n.k === (y.inter ? 'INTR' : 'INTRA') + (y.gstin ? 'B2B' : 'B2C')); const f = y.category === 'Nil rated' ? 'nil' : y.category === 'Exempt' ? 'exempt' : 'nongst'; r[f] = r2(r[f] + sign(y) * y.taxable); });
    ['Advance received', 'Advance adjusted'].forEach((t, i) => { T[i ? 'atadj' : 'at'] = roll(rows.filter(y => y.docType === t).map(y => ({ ...y, docType: 'Invoice' })), y => y.pos + '|' + y.rate, y => ({ pos: y.pos, rate: y.rate, inter: y.inter })); });
    const reg = y => !!y.gstin && !/^EXP/.test(y.cls) && y.cls !== 'B2C';
    const six = num(db.profile.aato) > 5e7;
    const hsn = rows.filter(y => !isAdv(y) && y.hsn).map(y => ({ ...y, uq: /^99/.test(y.hsn) ? 'NA' : UQC.includes(y.uqc) ? y.uqc : 'OTH', rt: y.category === 'Taxable' ? y.rate : 0 }));
    const hs = f => roll(hsn.filter(f), y => [y.hsn, y.uq, y.rt].join('|'), y => ({ hsn: y.hsn, desc: y.desc, uqc: y.uq, rate: y.rt })).map(r => ({ ...r, qty: r.uqc === 'NA' ? 0 : r.qty })).sort((a, b) => a.hsn < b.hsn ? -1 : a.hsn > b.hsn ? 1 : a.rate - b.rate);
    T.hsnB = hs(reg); T.hsnC = hs(y => !reg(y));
    // document series, including cancelled numbers
    const series = db.sales.filter(x => !isAdv(x) && x.docNo && periodOfRow(x) === period);
    for (const [type, code] of [['Invoice', 1], ['Debit note', 4], ['Credit note', 5]]) {
      const m = new Map();
      for (const x of series.filter(x => x.docType === type)) { const p = x.docNo.match(/^(.*?)(\d+)$/); const pre = p ? p[1] : x.docNo, n = p ? +p[2] : 0; let s = m.get(pre); if (!s) m.set(pre, s = new Map()); const o = s.get(n); s.set(n, { no: x.docNo, off: x.status === 'Cancelled' && (!o || o.off) }); }
      for (const s of m.values()) { const k = [...s.keys()].sort((a, b) => a - b), span = k[k.length - 1] - k[0] + 1, off = [...s.values()].filter(v => v.off).length, ok = span <= 1e5; const miss = ok ? span - k.length : 0; T.docs.push({ code, type, from: s.get(k[0]).no, to: s.get(k[k.length - 1]).no, total: k.length + miss, cancelled: off + miss, net: k.length - off, missing: miss }); }
    }
    const ecoRoll = t => roll(rows.filter(y => y.ecoType === t && y.eco), y => y.eco, y => ({ eco: y.eco }));
    T.ecoT = ecoRoll('TCS (sec 52)'); T.eco9 = ecoRoll('Sec 9(5)');
    const S = {
      '4A': tot(T.b2b), '4B': tot(T.rcm), '5': tot(T.b2cl), '6A': tot(T.exp), '6B': tot(T.sez), '6C': tot(T.de), '7': tot(T.b2cs),
      '8': { taxable: r2(sum(T.nil, n => n.nil + n.exempt + n.nongst)), igst: 0, cgst: 0, sgst: 0, cess: 0 },
      '9B': add(T.cdnr.concat(T.cdnur).reduce((t, d) => add(t, amt(d), sign(d)), Z()), {}), '11': add(tot(T.at), tot(T.atadj), -1)
    };
    S.total = Object.values(S).reduce((t, x) => add(t, x), Z());
    return { period, T, S, rows, count: D.length };
  };

  const N = x => r2(num(x));
  const itm = d => { const m = new Map(); d.lines.forEach(l => { let r = m.get(l.rate); if (!r) m.set(l.rate, r = Z()); add(r, amt(l)); }); return [...m].sort((a, b) => a[0] - b[0]); };
  const gstr1JSON = (db, period, g = gstr1(db, period)) => {
    const { T } = g, o = { gstin: db.profile.gstin, fp: period, version: 'GST3.2.4', hash: 'hash' };
    const det = (d, inter) => itm(d).map(([rt, a]) => ({ num: Math.round(rt * 100) + 1, itm_det: { txval: N(a.taxable), rt, ...(inter ? { iamt: N(a.igst) } : { camt: N(a.cgst), samt: N(a.sgst) }), csamt: N(a.cess) } }));
    const by = (a, f) => [...group(a, f)];
    const typ = d => d.cls === 'SEZWP' ? 'SEWP' : d.cls === 'SEZWOP' ? 'SEWOP' : d.cls === 'DE' ? 'DE' : 'R';
    const b = [...T.b2b, ...T.rcm, ...T.sez, ...T.de];
    if (b.length) o.b2b = by(b, d => d.gstin).map(([ctin, l]) => ({ ctin, inv: l.map(d => ({ inum: d.docNo, idt: C.dmy(d.docDate), val: N(d.value), pos: d.pos, rchrg: d.rcm === 'Y' ? 'Y' : 'N', inv_typ: typ(d), itms: det(d, d.inter) })) }));
    if (T.b2cl.length) o.b2cl = by(T.b2cl, d => d.pos).map(([pos, l]) => ({ pos, inv: l.map(d => ({ inum: d.docNo, idt: C.dmy(d.docDate), val: N(d.value), itms: det(d, true) })) }));
    if (T.b2cs.length) o.b2cs = T.b2cs.map(r => ({ sply_ty: r.inter ? 'INTER' : 'INTRA', rt: r.rate, typ: 'OE', pos: r.pos, txval: N(r.taxable), ...(r.inter ? { iamt: N(r.igst) } : { camt: N(r.cgst), samt: N(r.sgst) }), csamt: N(r.cess) }));
    if (T.exp.length) o.exp = by(T.exp, d => d.cls === 'EXPWP' ? 'WPAY' : 'WOPAY').map(([exp_typ, l]) => ({ exp_typ, inv: l.map(d => ({ inum: d.docNo, idt: C.dmy(d.docDate), val: N(d.value), ...(d.port ? { sbpcode: d.port } : {}), ...(d.sbNo ? { sbnum: String(d.sbNo), sbdt: C.dmy(d.sbDate) } : {}), itms: itm(d).map(([rt, a]) => ({ txval: N(a.taxable), rt, iamt: N(a.igst), csamt: N(a.cess) })) })) }));
    if (T.cdnr.length) o.cdnr = by(T.cdnr, d => d.gstin).map(([ctin, l]) => ({ ctin, nt: l.map(d => ({ ntty: d.docType === 'Credit note' ? 'C' : 'D', nt_num: d.docNo, nt_dt: C.dmy(d.docDate), val: N(d.value), pos: d.pos, rchrg: d.rcm === 'Y' ? 'Y' : 'N', inv_typ: typ(d), itms: det(d, d.inter) })) }));
    if (T.cdnur.length) o.cdnur = T.cdnur.map(d => ({ typ: d.cls === 'EXPWP' ? 'EXPWP' : d.cls === 'EXPWOP' ? 'EXPWOP' : 'B2CL', ntty: d.docType === 'Credit note' ? 'C' : 'D', nt_num: d.docNo, nt_dt: C.dmy(d.docDate), val: N(d.value), ...(d.cls === 'B2C' ? { pos: d.pos } : {}), itms: det(d, true) }));
    const nil = T.nil.filter(n => n.nil || n.exempt || n.nongst);
    if (nil.length) o.nil = { inv: nil.map(n => ({ sply_ty: n.k, nil_amt: N(n.nil), expt_amt: N(n.exempt), ngsup_amt: N(n.nongst) })) };
    const adv = a => by(a, r => r.pos).map(([pos, l]) => ({ pos, sply_ty: l[0].inter ? 'INTER' : 'INTRA', itms: l.map(r => ({ rt: r.rate, ad_amt: N(r.taxable), ...(r.inter ? { iamt: N(r.igst) } : { camt: N(r.cgst), samt: N(r.sgst) }), csamt: N(r.cess) })) }));
    if (T.at.length) o.at = adv(T.at); if (T.atadj.length) o.txpd = adv(T.atadj);
    const hs = a => a.map((r, i) => ({ num: i + 1, hsn_sc: r.hsn, desc: '', user_desc: String(r.desc || '').slice(0, 30), uqc: r.uqc, qty: N(r.qty), rt: r.rate, txval: N(r.taxable), iamt: N(r.igst), camt: N(r.cgst), samt: N(r.sgst), csamt: N(r.cess) }));
    if (T.hsnB.length || T.hsnC.length) o.hsn = { ...(T.hsnB.length ? { hsn_b2b: hs(T.hsnB) } : {}), ...(T.hsnC.length ? { hsn_b2c: hs(T.hsnC) } : {}) };
    if (T.docs.length) o.doc_issue = { doc_det: by(T.docs, d => d.code).map(([doc_num, l]) => ({ doc_num, docs: l.map((d, i) => ({ num: i + 1, from: d.from, to: d.to, totnum: d.total, cancel: d.cancelled, net_issue: d.net })) })) };
    const ec = a => a.map(r => ({ etin: r.eco, suppval: N(r.taxable), igst: N(r.igst), cgst: N(r.cgst), sgst: N(r.sgst), cess: N(r.cess) }));
    if (T.ecoT.length || T.eco9.length) o.supeco = { ...(T.ecoT.length ? { clttx: ec(T.ecoT) } : {}), ...(T.eco9.length ? { paytx: ec(T.eco9) } : {}) };
    return o;
  };

  // ---------- GSTR-2B JSON -> flat rows ----------
  const parse2B = j => {
    const d = j.data && j.data.docdata ? j.data : j.data && j.data.data ? j.data.data : j;
    if (!d || !d.docdata || !d.rtnprd) throw new Error('This file has no GSTR-2B document data. Download the JSON (not the summary) from Returns → GSTR-2B.');
    const out = [], dd = d.docdata, per = d.rtnprd;
    const val = x => { const it = x.items || x.itms; return x.txval == null && it ? it.reduce((t, i) => add(t, { taxable: num(i.txval), igst: num(i.igst), cgst: num(i.cgst), sgst: num(i.sgst), cess: num(i.cess) }), Z()) : { taxable: num(x.txval), igst: num(x.igst), cgst: num(x.cgst), sgst: num(x.sgst), cess: num(x.cess) }; };
    const put = (sec, p, x, o) => out.push({ _id: `2B${per}-${out.length}`, period: per, sec, gstin: C.up(p.ctin || p.sgstin || p.stin || ''), party: p.trdnm || p.trdNm || p.tdname || '', docDate: C.toISO(x.dt || x.idt || x.docdt || x.boedt), value: num(x.val), pos: x.pos || '', rev: x.rev === 'Y' ? 'Y' : 'N', avl: (x.itcavl || x.itcelg || 'Y') === 'Y' ? 'Y' : 'N', rsn: x.rsn || '', ims: x.imsStatus || '', ...val(x), ...o });
    const each = (k, f) => { const s = dd[k]; if (Array.isArray(s)) s.forEach(f); };
    for (const k of ['b2b', 'b2ba', 'ecom', 'ecoma']) each(k, p => (p.inv || []).forEach(x => put(k, p, x, { src: 'OTH', docType: x.typ === 'D' ? 'Debit note' : 'Invoice', docNo: x.inum, orig: /a$/.test(k) ? x.oinum || '' : '' })));
    for (const k of ['cdnr', 'cdnra']) each(k, p => (p.nt || []).forEach(x => put(k, p, x, { src: 'OTH', docType: x.typ === 'D' ? 'Debit note' : 'Credit note', docNo: x.ntnum, orig: k === 'cdnra' ? x.ontnum || x.ont_num || '' : '' })));
    for (const k of ['isd', 'isda']) each(k, p => (p.doclist || []).forEach(x => put(k, p, x, { src: 'ISD', docType: /C/.test(String(x.doctyp).replace('ISD', '')) ? 'Credit note' : 'Invoice', docNo: x.docnum, orig: '' })));
    for (const k of ['impg', 'impga']) each(k, x => (x.inv ? x.inv : [x]).forEach(b => put(k, x.inv ? x : {}, b, { src: 'IMPG', docType: 'Invoice', gstin: 'IMPG', party: 'Customs bill of entry', docNo: String(b.boenum || b.inum || ''), port: b.portcode || '', orig: '' })));
    for (const k of ['impgsez', 'impgasez', 'impgseza']) each(k, p => (p.boe || p.inv || []).forEach(b => put(k, p, b, { src: 'IMPG', docType: 'Invoice', docNo: String(b.boenum || b.inum || ''), port: b.portcode || '', orig: '' })));
    // an amendment replaces the original document when both are in the same file
    const gone = new Set(out.filter(x => x.orig).map(x => x.gstin + '|' + normNo(x.orig).k));
    const list = out.filter(x => x.orig || !gone.has(x.gstin + '|' + normNo(x.docNo).k) || !['b2b', 'cdnr', 'ecom'].includes(x.sec));
    const S = d.itcsumm && d.itcsumm.itcavl, want = S && S.nonrevsup ? { igst: num(S.nonrevsup.igst), cgst: num(S.nonrevsup.cgst), sgst: num(S.nonrevsup.sgst), cess: num(S.nonrevsup.cess) } : null;
    return { period: per, gstin: d.gstin, rows: list, portal: want, generated: d.gendt || '' };
  };

  // ---------- matching ----------
  const normNo = s => {
    let t = C.up(s).replace(/(^|[^0-9])(?:20)?(\d\d)\s*[-/]\s*(?:20)?(\d\d)(?=$|[^0-9])/g, (m, p, a, b) => (+b === (+a + 1) % 100 ? p : m));
    t = t.replace(/(^|[^0-9])(20\d\d|\d\d)(\d\d)(?=[^0-9])/g, (m, p, a, b) => (+b === (+a.slice(-2) + 1) % 100 ? p : m));
    const k = t.replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').map(w => w.replace(/(^|[A-Z])0+(?=\d)/g, '$1')).join('');
    const n = k.match(/(\d+)(?!.*\d)/);
    return { k, n: n ? String(+n[1]) : k };
  };
  const near = (a, b) => { // edit distance <= 1, or one swapped pair
    if (a === b) return true; const la = a.length, lb = b.length; if (Math.abs(la - lb) > 1) return false;
    let i = 0; while (i < la && i < lb && a[i] === b[i]) i++;
    if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
    return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  };
  const srcOf = s => s === 'ISD' ? 'ISD' : /^Import (of goods|from SEZ)/.test(s) ? 'IMPG' : 'OTH';
  const bookDocs = db => {
    const rows = db.purchases.map(x => fillPur(x, db.profile.gstin)).filter(y => y.category === 'Taxable' && y.source !== 'Import of services' && (y.source !== 'Reverse charge' || y.gstin));
    const m = new Map();
    for (const y of rows) {
      const g = y.source === 'Import of goods' ? 'IMPG' : y.gstin; const key = [y.docType, C.up(y.docNo), g || C.up(y.party), y.docDate].join('|'); let d = m.get(key);
      if (!d) m.set(key, d = { _id: 'B' + y._id, key, docType: y.docType, docNo: y.docNo, docDate: y.docDate, gstin: g, party: y.party, per: y.per, src: srcOf(y.source), rcm: y.source === 'Reverse charge' ? 'Y' : 'N', lines: [], ...Z(), blocked: Z(), classes: {} });
      d.lines.push(y); add(d, amt(y));
      if (y.itc === 'Blocked 17(5)' || y.itc === 'No credit') add(d.blocked, amt(y)); else { const c = d.classes[y.itc] = d.classes[y.itc] || Z(); add(c, amt(y)); }
    }
    return [...m.values()];
  };
  const reconcile = (db, opt = {}) => {
    const tol = num(opt.tol ?? db.settings?.tol ?? 1), B = bookDocs(db), P = db.gstr2b.map(x => ({ ...x })), links = db.links || {};
    B.forEach(b => { b.n = normNo(b.docNo); }); P.forEach(p => { p.n = normNo(p.docNo); });
    const res = [], usedB = new Set(), usedP = new Set();
    const same = (a, b) => a.docType === b.docType || (a.docType !== 'Credit note' && b.docType !== 'Credit note');
    const okAmt = (p, b) => ['taxable', ...H].every(h => Math.abs(num(p[h]) - num(b[h])) <= tol);
    const why = (p, b) => {
      const w = []; if (Math.abs(p.taxable - b.taxable) > tol) w.push('taxable value');
      if (Math.abs(tax(p) - tax(b)) > tol) w.push('tax amount'); else if (H.some(h => Math.abs(p[h] - b[h]) > tol)) w.push('tax head (IGST vs CGST/SGST)');
      if (p.docDate !== b.docDate) w.push('date'); if (p.rev !== b.rcm && p.src === 'OTH') w.push('reverse-charge flag'); return w;
    };
    const pair = (p, b, st, note) => { usedP.add(p._id); usedB.add(b._id); res.push({ st, p, b, note: note || why(p, b).join(', ') }); };
    const pById = new Map(P.map(p => [p._id, p])), bKey = new Map(B.map(b => [b.key, b]));
    for (const id in links) { const p = pById.get(id), b = bKey.get(links[id]); if (p && b && !usedB.has(b._id)) pair(p, b, okAmt(p, b) ? 'Matched' : 'Mismatch', 'Linked by you' + (why(p, b).length ? '; differs in ' + why(p, b).join(', ') : '')); }
    const idx = f => { const m = new Map(); B.forEach(b => { if (usedB.has(b._id)) return; const k = f(b); let a = m.get(k); if (!a) m.set(k, a = []); a.push(b); }); return m; };
    const pass = (kB, kP, test, st, note) => { const m = idx(kB); for (const p of P) { if (usedP.has(p._id)) continue; const c = (m.get(kP(p)) || []).filter(b => !usedB.has(b._id) && same(p, b) && test(p, b)); if (c.length) { c.sort((x, y) => Math.abs(tax(x) - tax(p)) - Math.abs(tax(y) - tax(p)) || Math.abs(C.days(x.docDate || p.docDate, p.docDate)) - Math.abs(C.days(y.docDate || p.docDate, p.docDate))); pair(p, c[0], st, typeof note === 'function' ? note(p, c[0]) : note); } } };
    const kg = x => x.gstin + '|' + x.n.k, kn = x => x.gstin + '|' + x.n.n, within = d => (p, b) => p.docDate && b.docDate && Math.abs(C.days(p.docDate, b.docDate)) <= d, fy = (p, b) => !p.docDate || !b.docDate || C.fyOf(p.docDate) === C.fyOf(b.docDate);
    pass(kg, kg, (p, b) => fy(p, b) && okAmt(p, b), 'Matched');
    pass(kg, kg, (p, b) => fy(p, b), 'Mismatch');
    const diffNo = (p, b) => `Number differs: ${b.docNo || 'blank'} in books, ${p.docNo} in 2B`;
    pass(kn, kn, (p, b) => okAmt(p, b) && within(60)(p, b), 'Probable', diffNo);
    pass(x => x.gstin, x => x.gstin, (p, b) => p.n.k.length > 2 && near(p.n.k, b.n.k) && okAmt(p, b) && within(60)(p, b), 'Probable', diffNo);
    pass(x => x.gstin + '|' + x.docDate, x => x.gstin + '|' + x.docDate, okAmt, 'Probable', diffNo);
    pass(x => x.gstin.slice(2, 12) + '|' + x.n.k, x => x.gstin.slice(2, 12) + '|' + x.n.k, (p, b) => p.src === 'OTH' && b.gstin.length === 15 && okAmt(p, b) && fy(p, b), 'Probable', (p, b) => `Same PAN, different GSTIN: ${b.gstin} in books, ${p.gstin} in 2B`);
    P.forEach(p => { if (!usedP.has(p._id)) res.push({ st: 'Only in 2B', p, b: null, note: p.rev === 'Y' ? 'Reverse charge: liability may be missing from books' : '' }); });
    B.forEach(b => { if (!usedB.has(b._id)) res.push({ st: 'Only in books', p: null, b, note: b.gstin ? 'Supplier has not reported it, or a wrong GSTIN was used' : 'Supplier GSTIN is blank' }); });
    return res;
  };

  // ---------- GSTR-3B ----------
  const setOff = (liab, rcm, credit, cashBal) => { // whole rupees, as in Table 6.1
    const L = { i: r0(liab.igst), c: r0(liab.cgst), s: r0(liab.sgst), x: r0(liab.cess) };
    const K = { i: Math.max(0, Math.floor(credit.igst + 1e-6)), c: Math.max(0, Math.floor(credit.cgst + 1e-6)), s: Math.max(0, Math.floor(credit.sgst + 1e-6)), x: Math.max(0, Math.floor(credit.cess + 1e-6)) };
    const u = { ii: 0, ic: 0, is: 0, cc: 0, ci: 0, ss: 0, si: 0, xx: 0 };
    const use = (k, cr, li, max = Infinity) => { const v = Math.max(0, Math.min(K[cr], L[li], max)); K[cr] -= v; L[li] -= v; u[k] += v; };
    use('ii', 'i', 'i');                                   // s.49(5)(a): IGST credit first against IGST
    const shortC = Math.max(0, L.c - K.c), shortS = Math.max(0, L.s - K.s);
    use('ic', 'i', 'c', shortC); use('is', 'i', 's', shortS); // rule 88A: any order, so cover the cash gaps first
    const half = Math.floor(K.i / 2); use('ic', 'i', 'c', half); use('is', 'i', 's'); use('ic', 'i', 'c'); // s.49A: exhaust IGST credit before using CGST/SGST credit
    use('cc', 'c', 'c'); use('ss', 's', 's'); use('ci', 'c', 'i'); use('si', 's', 'i'); use('xx', 'x', 'x');
    const R = { i: r0(rcm.igst), c: r0(rcm.cgst), s: r0(rcm.sgst), x: r0(rcm.cess) };
    const cash = { igst: L.i + R.i, cgst: L.c + R.c, sgst: L.s + R.s, cess: L.x + R.x };
    const bal = cashBal || {}; const need = {}; H.forEach(h => { need[h] = Math.max(0, cash[h] - Math.floor(num(bal[h]))); });
    return { use: u, cash, need, totalCash: H.reduce((t, h) => t + cash[h], 0), closing: { igst: K.i, cgst: K.c, sgst: K.s, cess: K.x } };
  };
  const heads = o => ({ taxable: num(o.taxable), igst: num(o.igst), cgst: num(o.cgst), sgst: num(o.sgst), cess: num(o.cess) });
  const minH = (a, b) => { const o = Z(); H.forEach(h => { o[h] = r2(Math.min(a[h], b[h])); }); return o; };

  const gstr3b = (db, period, rec = reconcile(db)) => {
    const me = db.profile.gstin, st = me.slice(0, 2), inp = (db.inputs3b && db.inputs3b[period]) || {}, notes = [];
    const g1 = gstr1(db, period), { T } = g1;
    const o = { a: Z(), b: Z(), c: Z(), d: Z(), e: Z() };
    const eco = g1.rows.filter(y => y.ecoType === 'Sec 9(5)' && y.category === 'Taxable');
    g1.rows.forEach(y => {
      const s = sign(y), v = amt(y);
      if (y.ecoType === 'Sec 9(5)' && y.category === 'Taxable') return;
      if (isAdv(y)) return void add(o.a, v, s);
      if (y.category === 'Non-GST') return void add(o.e, { taxable: v.taxable }, s);
      if (y.category !== 'Taxable') return void add(o.c, { taxable: v.taxable }, s);
      if (/^(EXP|SEZ)/.test(y.cls)) return void add(o.b, v, s);
      add(o.a, y.rcm === 'Y' ? { taxable: v.taxable } : v, s); // Table 4B: value only, the recipient pays the tax
    });
    const pur = db.purchases.map(x => fillPur(x, me)).filter(y => y.per === period);
    const rcmRows = pur.filter(y => y.category === 'Taxable' && (y.source === 'Reverse charge' || y.source === 'Import of services'));
    rcmRows.forEach(y => add(o.d, amt(y), sign(y)));
    const adjNeg = ['a', 'b', 'c', 'd', 'e'].filter(k => ['taxable', ...H].some(h => o[k][h] < 0));
    const carry = {}; adjNeg.forEach(k => { carry[k] = { ...o[k] }; ['taxable', ...H].forEach(h => { if (o[k][h] < 0) o[k][h] = 0; }); });
    if (adjNeg.length) notes.push(`Table 3.1(${adjNeg.join(', ')}) is negative because credit notes exceed supplies. The portal shows zero; adjust the balance in the next month.`);
    const pos = roll32(g1.rows.filter(y => y.cls === 'B2C' && y.inter && y.category === 'Taxable' && !isAdv(y) && y.ecoType !== 'Sec 9(5)'));

    // --- credit ---
    const itc = { IMPG: Z(), IMPS: Z(), ISRC: Z(), ISD: Z(), OTH: Z() }, rev = { RUL: Z(), OTH: Z() }, d1 = Z(), d2 = Z(), list = [];
    const put = (bucket, cls, h, x) => { add(itc[bucket], h); list.push({ bucket, cls, h, doc: x, reclaim: !!x.reclaim }); };
    rcmRows.forEach(y => { const s = sign(y), v = amt(y); const h = Object.fromEntries(Object.entries(v).map(([k, n]) => [k, s * n])); const b = y.source === 'Import of services' ? 'IMPS' : 'ISRC'; put(b, y.itc, h, y); if (y.itc === 'Blocked 17(5)' || y.itc === 'No credit') { add(rev.RUL, h); list.push({ bucket: 'REV175', h, doc: y }); } });
    const has2B = db.gstr2b.some(p => p.period === period), k = C.perKey(period);
    const cls = b => { if (!b) return 'Inputs'; const e = Object.entries(b.classes).sort((x, y) => tax(y[1]) - tax(x[1]))[0]; return e ? e[0] : 'Blocked 17(5)'; };
    const deferred = [], early = [];
    if (has2B) {
      for (const r of rec) {
        const { p, b } = r; if (!p) { if (b && b.per === period && b.rcm !== 'Y' && tax(b)) early.push(r); continue; }
        const s = p.docType === 'Credit note' ? -1 : 1, pk = C.perKey(p.period), good = b && r.st !== 'Probable', bk = b ? C.perKey(b.per) : Infinity;
        if (p.rev === 'Y') continue;
        const v = Object.fromEntries(Object.entries(heads(p)).map(([h, n]) => [h, s * n]));
        if (p.avl !== 'Y') { if (pk === k) add(d2, v); continue; }
        const elig = good ? (s < 0 ? heads(p) : minH(heads(p), heads(b))) : Z(); // credit limited to the lower of 2B and books
        if (pk === k) {
          put(p.src, cls(b), v, p);
          if (s < 0) continue; // supplier credit notes always reduce credit
          const nowOK = good && bk <= k, blk = nowOK ? minH(b.blocked, elig) : Z(), hold = Z();
          H.forEach(h => { hold[h] = r2(p[h] - (nowOK ? elig[h] : 0)); });
          if (tax(blk)) { add(rev.RUL, { ...blk, taxable: 0 }); list.push({ bucket: 'REV175', h: blk, doc: p }); }
          if (H.some(h => Math.abs(hold[h]) > 0.005)) { add(rev.OTH, hold); list.push({ bucket: 'REVOTH', h: hold, doc: p }); deferred.push({ ...r, hold }); }
        } else if (pk < k && good && bk === k && s > 0 && db.gstr2b.length) { // reversed earlier as not received; goods now booked
          put(p.src, cls(b), { ...elig }, { ...p, reclaim: true }); add(d1, elig);
          const blk = minH(b.blocked, elig); if (tax(blk)) { add(rev.RUL, { ...blk, taxable: 0 }); list.push({ bucket: 'REV175', h: blk, doc: p }); }
        } else if (pk > k && b && b.per === period) early.push(r);
      }
      if (early.length) notes.push(`${early.length} purchase document(s) in your books are not in GSTR-2B up to this month. Their credit is held back (section 16(2)(aa)).`);
    } else {
      pur.filter(y => y.category === 'Taxable' && !['Reverse charge', 'Import of services'].includes(y.source)).forEach(y => { const s = sign(y), h = Object.fromEntries(Object.entries(amt(y)).map(([a, n]) => [a, s * n])); put(srcOf(y.source), y.itc, h, y); if (y.itc === 'Blocked 17(5)' || y.itc === 'No credit') { add(rev.RUL, h); list.push({ bucket: 'REV175', h, doc: y }); } });
      notes.push('GSTR-2B for this month is not loaded, so credit is taken from your books. Import the 2B JSON before filing.');
    }
    const man = key => heads(inp[key] || {});
    add(rev.RUL, man('rule42')); add(rev.RUL, man('rule43')); add(rev.OTH, man('rule37')); add(rev.OTH, man('otherRev'));
    const rc = man('reclaim'); if (tax(rc)) { add(itc.OTH, rc); add(d1, rc); list.push({ bucket: 'OTH', cls: 'Inputs', h: rc, doc: {}, reclaim: true }); }
    const gross = Object.values(itc).reduce((t, x) => add(t, x), Z()), net = add(add({ ...gross }, rev.RUL, -1), rev.OTH, -1);
    const exIn = { inter: 0, intra: 0 }, nonIn = { inter: 0, intra: 0 };
    pur.filter(y => y.category !== 'Taxable').forEach(y => { const t = y.category === 'Non-GST' ? nonIn : exIn, w = y.gstin && y.gstin.slice(0, 2) !== st ? 'inter' : 'intra'; t[w] = r2(t[w] + sign(y) * y.taxable); });

    const open = man('opening'), avail = add({ ...open }, net), liab = add({ ...o.a }, o.b);
    const neg = H.filter(h => avail[h] < -0.5); if (neg.length) { neg.forEach(h => { liab[h] = r2(liab[h] - avail[h]); avail[h] = 0; }); notes.push('Net credit is negative after reversals, so the shortfall is added to tax payable.'); }
    const pay = setOff(liab, o.d, avail, inp.cash);
    // --- interest and late fee ---
    const due = due3B(db.profile, period), filed = C.toISO(inp.filedOn) || '', late = filed && filed > due ? C.days(due, filed) : 0;
    const intr = Z(), minCash = inp.minCash || {}; H.forEach(h => { intr[h] = r0(Math.max(0, pay.cash[h] - num(minCash[h])) * 0.18 * late / 365); });
    const nil = !tax(liab) && !tax(o.d) && !sum(['a', 'b', 'c', 'e'], q => o[q].taxable) && !tax(gross), to = num(db.profile.aato);
    const cap = nil ? 500 : to <= 1.5e7 ? 2000 : to <= 5e7 ? 5000 : 10000, fee = Math.min(cap, late * (nil ? 20 : 50));
    const missRcm = rec.filter(r => r.p && !r.b && r.p.rev === 'Y' && r.p.period === period).length;
    if (missRcm) notes.push(`${missRcm} reverse-charge invoice(s) in GSTR-2B are missing from your books. Pay the tax in Table 3.1(d).`);
    if (g1.T.rcm.length) notes.push('Supplies under reverse charge (Table 4B) add value to 3.1(a) but no tax, because the customer pays it.');
    return { period, o, pos, eco: tot(eco), itc, rev, d1, d2, gross, net, exIn, nonIn, open, avail, liab, pay, due, late, intr, fee, notes, has2B, list, deferred, early, g1, carry };
  };
  const roll32 = rows => { const m = new Map(); rows.forEach(y => { let r = m.get(y.pos); if (!r) m.set(y.pos, r = { pos: y.pos, ...Z() }); add(r, amt(y), sign(y)); }); return [...m.values()].sort((a, b) => a.pos < b.pos ? -1 : 1); };
  const QA = ['22', '23', '24', '26', '27', '30', '29', '31', '32', '33', '34', '35', '36', '37']; // category-X states: 22nd
  const due3B = (p, period) => { const n = C.perAdd(period, 1), q = p.filing === 'QRMP'; return `${n.slice(2)}-${n.slice(0, 2)}-${q ? (QA.includes((p.gstin || '').slice(0, 2)) ? '22' : '24') : '20'}`; };

  const gstr3bJSON = (db, g) => {
    const m = x => ({ iamt: N(x.igst), camt: N(x.cgst), samt: N(x.sgst), csamt: N(x.cess) }), t = x => ({ txval: N(x.taxable), ...m(x) });
    return {
      gstin: db.profile.gstin, ret_period: g.period,
      sup_details: { osup_det: t(g.o.a), osup_zero: { txval: N(g.o.b.taxable), iamt: N(g.o.b.igst), csamt: N(g.o.b.cess) }, osup_nil_exmp: { txval: N(g.o.c.taxable) }, isup_rev: t(g.o.d), osup_nongst: { txval: N(g.o.e.taxable) } },
      eco_dtls: { eco_sup: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 }, eco_reg_sup: { txval: N(g.eco.taxable) } },
      inter_sup: { unreg_details: g.pos.filter(r => r.taxable > 0).map(r => ({ pos: r.pos, txval: N(r.taxable), iamt: N(r.igst) })), comp_details: [], uin_details: [] },
      itc_elg: { itc_avl: ['IMPG', 'IMPS', 'ISRC', 'ISD', 'OTH'].map(ty => ({ ty, ...m(g.itc[ty]) })), itc_rev: ['RUL', 'OTH'].map(ty => ({ ty, ...m(g.rev[ty]) })), itc_net: m(g.net), itc_inelg: [{ ty: 'RUL', ...m(g.d1) }, { ty: 'OTH', ...m(g.d2) }] },
      inward_sup: { isup_details: [{ ty: 'GST', inter: N(g.exIn.inter), intra: N(g.exIn.intra) }, { ty: 'NONGST', inter: N(g.nonIn.inter), intra: N(g.nonIn.intra) }] },
      intr_ltfee: { intr_details: m(g.intr) }
    };
  };

  // ---------- GSTR-9 ----------
  const gstr9 = (db, fy, rec = reconcile(db)) => {
    const me = db.profile.gstin, P = C.fyPeriods(fy), pset = new Set(P), inp = (db.inputs9 && db.inputs9[fy]) || {}, o = {}, ins = k => heads(inp[k] || {});
    const inFY = d => d && C.fyOf(d) === fy, nextOK = p => C.perKey(p) >= C.perKey('04' + (fy + 1)) && C.perKey(p) <= C.perKey('11' + (fy + 1));
    const S = db.sales.filter(active).map(x => fillSales(x, me)), cur = S.filter(y => pset.has(y.per) && inFY(y.docDate));
    const f = (rows, q) => rows.filter(q).reduce((t, y) => add(t, amt(y), 1), Z());
    const T = y => y.category === 'Taxable', Inv = y => y.docType === 'Invoice', eco9 = y => y.ecoType === 'Sec 9(5)', big4 = y => T(y) && y.rcm !== 'Y' && !eco9(y) && (['B2B', 'SEZWP', 'EXPWP', 'DE'].includes(y.cls));
    const net = (rows, q) => rows.filter(q).reduce((t, y) => add(t, amt(y), sign(y)), Z());
    const m3 = P.map(p => gstr3b(db, p, rec)); const L = m3.flatMap(m => m.list);
    o['4A'] = net(cur, y => T(y) && y.cls === 'B2C' && !eco9(y) && !isAdv(y));
    o['4B'] = f(cur, y => T(y) && y.cls === 'B2B' && Inv(y) && y.rcm !== 'Y' && !eco9(y));
    o['4C'] = f(cur, y => T(y) && y.cls === 'EXPWP' && Inv(y)); o['4D'] = f(cur, y => T(y) && y.cls === 'SEZWP' && Inv(y)); o['4E'] = f(cur, y => T(y) && y.cls === 'DE' && Inv(y));
    o['4F'] = net(cur, isAdv); o['4G'] = m3.reduce((t, m) => add(t, m.o.d), Z()); o['4G1'] = ins('4G1');
    const S_ = ks => ks.reduce((t, k) => add(t, o[k]), Z()), sub = (a, b) => add({ ...a }, b, -1);
    o['4H'] = S_(['4A', '4B', '4C', '4D', '4E', '4F', '4G', '4G1']);
    o['4I'] = f(cur, y => big4(y) && y.docType === 'Credit note'); o['4J'] = f(cur, y => big4(y) && y.docType === 'Debit note'); o['4K'] = ins('4K'); o['4L'] = ins('4L');
    o['4M'] = sub(sub(add({ ...o['4J'] }, o['4K']), o['4I']), o['4L']); o['4N'] = S_(['4H', '4M']);
    const five = y => ({ taxable: y.taxable }), f5 = q => cur.filter(q).reduce((t, y) => add(t, five(y)), Z());
    o['5A'] = f5(y => T(y) && y.cls === 'EXPWOP' && Inv(y)); o['5B'] = f5(y => T(y) && y.cls === 'SEZWOP' && Inv(y)); o['5C'] = f5(y => T(y) && y.rcm === 'Y' && y.cls === 'B2B' && Inv(y)); o['5C1'] = f5(y => T(y) && eco9(y) && Inv(y));
    o['5D'] = f5(y => y.category === 'Exempt' && Inv(y)); o['5E'] = f5(y => y.category === 'Nil rated' && Inv(y)); o['5F'] = f5(y => y.category === 'Non-GST' && Inv(y)); o['5G'] = S_(['5A', '5B', '5C', '5C1', '5D', '5E', '5F']);
    const is5 = y => !isAdv(y) && (!T(y) || eco9(y) || y.rcm === 'Y' || /WOP$/.test(y.cls));
    o['5H'] = f5(y => is5(y) && y.docType === 'Credit note'); o['5I'] = f5(y => is5(y) && y.docType === 'Debit note'); o['5J'] = ins('5J'); o['5K'] = ins('5K');
    o['5L'] = sub(sub(add({ ...o['5I'] }, o['5J']), o['5H']), o['5K']); o['5M'] = S_(['5G', '5L']); o['5N'] = sub(sub(add({ ...o['4N'] }, o['5M']), o['4G']), o['4G1']);

    const li = q => L.filter(q).reduce((t, x) => add(t, x.h), Z()), old = x => x.doc && x.doc.docDate && C.fyOf(x.doc.docDate) < fy, prior = x => !x.reclaim && old(x);
    const inB = b => x => x.bucket === b && !x.reclaim && !old(x);
    o['6A'] = m3.reduce((t, m) => add(t, m.gross), Z()); o['6A1'] = li(x => !/^REV/.test(x.bucket) && prior(x)); o['6A2'] = sub(o['6A'], o['6A1']);
    const cap = x => x.cls === 'Capital goods', svc = x => x.cls === 'Input services';
    o['6B inputs'] = li(x => inB('OTH')(x) && !cap(x) && !svc(x)); o['6B capital'] = li(x => inB('OTH')(x) && cap(x)); o['6B services'] = li(x => inB('OTH')(x) && svc(x));
    o['6C'] = li(x => inB('ISRC')(x) && !x.doc.gstin); o['6D'] = li(x => inB('ISRC')(x) && !!x.doc.gstin);
    o['6E inputs'] = li(x => inB('IMPG')(x) && !cap(x)); o['6E capital'] = li(x => inB('IMPG')(x) && cap(x)); o['6F'] = li(inB('IMPS')); o['6G'] = li(inB('ISD')); o['6H'] = li(x => x.reclaim);
    o['6I'] = S_(['6B inputs', '6B capital', '6B services', '6C', '6D', '6E inputs', '6E capital', '6F', '6G', '6H']); o['6J'] = sub(o['6I'], o['6A2']); o['6K'] = ins('6K'); o['6L'] = ins('6L'); o['6M'] = ins('6M'); o['6N'] = S_(['6K', '6L', '6M']); o['6O'] = S_(['6I', '6N']);
    const m3in = k => P.reduce((t, p) => add(t, heads(((db.inputs3b || {})[p] || {})[k] || {})), Z());
    o['7A'] = m3in('rule37'); o['7A1'] = ins('7A1'); o['7A2'] = ins('7A2'); o['7B'] = ins('7B'); o['7C'] = m3in('rule42'); o['7D'] = m3in('rule43'); o['7E'] = li(x => x.bucket === 'REV175'); o['7F'] = ins('7F'); o['7G'] = ins('7G'); o['7H'] = add(li(x => x.bucket === 'REVOTH'), m3in('otherRev'));
    o['7I'] = S_(['7A', '7A1', '7A2', '7B', '7C', '7D', '7E', '7F', '7G', '7H']); o['7J'] = sub(o['6O'], o['7I']);
    const b2 = db.gstr2b.filter(p => p.src === 'OTH' && p.rev !== 'Y' && p.avl === 'Y' && inFY(p.docDate) && (pset.has(p.period) || nextOK(p.period)));
    o['8A'] = b2.reduce((t, p) => add(t, heads(p), p.docType === 'Credit note' ? -1 : 1), Z()); o['8B'] = S_(['6B inputs', '6B capital', '6B services']);
    const nxt = db.purchases.map(x => fillPur(x, me)).filter(y => inFY(y.docDate) && nextOK(y.per) && y.category === 'Taxable' && !['Blocked 17(5)', 'No credit'].includes(y.itc));
    // credit first reversed inside the year as "not received" is already in 8B, so only documents first claimed next year count in 8C
    const inYr = new Set(rec.filter(r => r.p && r.b && pset.has(r.p.period)).map(r => r.b.key)); const keyOf = y => [y.docType, C.up(y.docNo), (y.source === 'Import of goods' ? 'IMPG' : y.gstin) || C.up(y.party), y.docDate].join('|');
    const later = nxt.filter(y => !inYr.has(keyOf(y)));
    o['8C'] = net(later, y => y.source === 'Domestic'); o['8D'] = sub(o['8A'], S_(['8B', '8C'])); o['8F'] = ins('8F'); o['8E'] = sub(o['8D'], o['8F']); H.forEach(h => { o['8E'][h] = Math.max(0, o['8E'][h]); });
    o['8H'] = S_(['6E inputs', '6E capital']); o['8H1'] = net(later, y => srcOf(y.source) === 'IMPG'); o['8G'] = inp['8G'] ? ins('8G') : S_(['8H', '8H1']); o['8I'] = sub(sub(o['8G'], o['8H']), o['8H1']); o['8J'] = { ...o['8I'] }; o['8K'] = S_(['8E', '8F', '8J']);
    ['8A', '8B', '8C', '8D', '8E', '8F', '8G', '8H', '8H1', '8I', '8J', '8K'].forEach(k => { o[k].taxable = 0; });
    const paid = { payable: Z(), cash: Z(), itcI: 0, itcC: 0, itcS: 0, itcX: 0, use: {}, intr: Z(), fee: 0 };
    m3.forEach(m => { add(paid.payable, m.liab); add(paid.payable, m.o.d); H.forEach(h => { paid.cash[h] += m.pay.cash[h]; }); Object.entries(m.pay.use).forEach(([a, n]) => { paid.use[a] = (paid.use[a] || 0) + n; }); add(paid.intr, m.intr); paid.fee += m.fee; });
    const late = S.filter(y => inFY(y.docDate) && nextOK(y.per) && !isAdv(y));
    o['10'] = net(late, y => y.docType !== 'Credit note'); o['11'] = f(late, y => y.docType === 'Credit note'); o['12'] = ins('12'); o['13'] = net(nxt, () => true); o['13'].taxable = 0;
    o['14'] = sub(o['10'], o['11']); o['14'].taxable = 0;
    const g1s = P.map(p => gstr1(db, p)); const hs = new Map();
    g1s.forEach(g => [...g.T.hsnB.map(r => ({ ...r, tab: 'B2B' })), ...g.T.hsnC.map(r => ({ ...r, tab: 'B2C' }))].forEach(r => { const k = [r.hsn, r.uqc, r.rate].join('|'); let q = hs.get(k); if (!q) hs.set(k, q = { hsn: r.hsn, desc: r.desc, uqc: r.uqc, rate: r.rate, qty: 0, ...Z() }); q.qty = r2(q.qty + r.qty); add(q, amt(r)); }));
    const notes = [], turnover = o['5N'].taxable, aato = Math.max(num(db.profile.aatoFY?.[fy]) || 0, turnover), miss = P.filter(p => !db.gstr2b.some(x => x.period === p));
    if (miss.length) notes.push(`GSTR-2B is not loaded for ${miss.map(C.perLabel).join(', ')}. Tables 6 and 8 use your books for those months.`);
    if (Math.abs(tax(o['6J'])) > 1) notes.push('Table 6J is not zero: the credit split does not equal credit taken in GSTR-3B.');
    if (H.some(h => o['8D'][h] < -1)) notes.push('Table 8D is negative: credit taken exceeds GSTR-2B. This usually draws a notice, so clear it first.');
    if (tax(o['14'])) notes.push('Tables 10 and 11 changed this year’s tax. Confirm it was paid in next year’s GSTR-3B.');
    const due = `${fy + 1}-12-31`, filed = C.toISO(inp.filedOn), d = filed && filed > due ? C.days(due, filed) : 0, per = aato <= 5e7 ? 50 : aato <= 2e8 ? 100 : 200, pc = aato <= 2e8 ? 0.0004 : 0.005;
    return { fy, o, paid, hsn: [...hs.values()].sort((a, b) => a.hsn < b.hsn ? -1 : 1), notes, m3, due, lateDays: d, fee: Math.min(d * per, r0(aato * pc)), need9: aato > 2e7, need9C: aato > 5e7, aato };
  };

  // ---------- GSTR-9C ----------
  const gstr9c = (db, fy, n = gstr9(db, fy)) => {
    const I = (db.inputs9c && db.inputs9c[fy]) || {}, v = k => num(I[k]), o = n.o, r = {};
    r['5A'] = v('5A'); ['5B', '5C', '5D', '5E', '5F', '5G', '5H', '5I', '5J', '5K', '5L', '5M', '5N', '5O'].forEach(k => { r[k] = v(k); });
    r['5P'] = r2(r['5A'] + r['5B'] + r['5C'] + r['5D'] - r['5E'] - r['5F'] + r['5G'] - r['5H'] - r['5I'] + r['5J'] - r['5K'] + r['5L'] + r['5M'] + r['5N'] + r['5O']);
    r['5Q'] = r2(o['5N'].taxable + o['10'].taxable - o['11'].taxable); r['5R'] = r2(r['5Q'] - r['5P']);
    r['7A'] = r['5P']; const nn = k => o[k].taxable;
    const cn = q => sum(db.sales.filter(active).map(x => fillSales(x, db.profile.gstin)).filter(y => y.docDate && C.fyOf(y.docDate) === fy && !isAdv(y) && q(y)), y => sign(y) * y.taxable);
    r['7B'] = r2(cn(y => y.category !== 'Taxable')); r['7C'] = r2(cn(y => y.category === 'Taxable' && /WOP$/.test(y.cls))); r['7D'] = r2(cn(y => y.category === 'Taxable' && y.rcm === 'Y')); r['7D1'] = r2(cn(y => y.category === 'Taxable' && y.ecoType === 'Sec 9(5)'));
    r['7E'] = r2(r['7A'] - r['7B'] - r['7C'] - r['7D'] - r['7D1']); r['7F'] = r2(nn('4N') - nn('4G') - nn('4G1') + (o['10'].taxable - o['11'].taxable) - r2(cn(y => { const p = periodOfRow(y); return C.fyOf(C.perStart(p)) !== fy && !(y.category === 'Taxable' && !/WOP$/.test(y.cls) && y.rcm !== 'Y' && y.ecoType !== 'Sec 9(5)'); }))); r['7G'] = r2(r['7F'] - r['7E']);
    // rate-wise liability from supplies, plus reverse charge
    const rate = new Map(), R = (k, a, s) => { let q = rate.get(k); if (!q) rate.set(k, q = { label: k, ...Z() }); add(q, a, s); };
    db.sales.filter(active).map(x => fillSales(x, db.profile.gstin)).filter(y => y.docDate && C.fyOf(y.docDate) === fy && y.category === 'Taxable' && y.rcm !== 'Y' && y.ecoType !== 'Sec 9(5)' && !/WOP$/.test(y.cls)).forEach(y => R(y.rate + '%', amt(y), sign(y)));
    db.purchases.map(x => fillPur(x, db.profile.gstin)).filter(y => C.fyOf(C.perStart(y.per || '042000')) === fy && y.category === 'Taxable' && ['Reverse charge', 'Import of services'].includes(y.source)).forEach(y => R(y.rate + '% (reverse charge)', amt(y), sign(y)));
    const rates = [...rate.values()].sort((a, b) => /rev/.test(a.label) - /rev/.test(b.label) || parseFloat(a.label) - parseFloat(b.label)), nine = rates.reduce((t, x) => add(t, amt(x)), Z());
    r['9P'] = tax(nine); r['9Q'] = r2(tax(n.paid.payable) + tax(o['14'])); r['9R'] = r2(r['9Q'] - r['9P']);
    r['12A'] = v('12A'); r['12B'] = v('12B'); r['12C'] = v('12C'); r['12D'] = r2(r['12A'] + r['12B'] - r['12C']); r['12E'] = tax(o['7J']); r['12F'] = r2(r['12E'] - r['12D']);
    const ex = (I.expenses || []).map(e => ({ head: e.head, value: num(e.value), itc: num(e.itc), elig: num(e.elig) }));
    r['14R'] = r2(sum(ex, e => e.elig)); r['14S'] = tax(o['7J']); r['14T'] = r2(r['14S'] - r['14R']);
    return { fy, r, rates, nine, ex, need: n.need9C, n };
  };

  G.GST = { fillSales, fillPur, validate, gstr1, gstr1JSON, gstr3b, gstr3bJSON, setOff, parse2B, reconcile, normNo, near, gstr9, gstr9c, tax, tot, add, amt, Z, H, sign, ratesOn, UQC, due3B, docs, bookDocs };
})(globalThis);
