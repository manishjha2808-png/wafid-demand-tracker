/* Document intake: read a bill, propose the voucher, then check it again from the source by a separate path.
   Nothing here posts. The result is a proposal with evidence, a confidence score and, when unsure, questions. */
(function (G) {
  'use strict';
  const C = G.Core, B = G.Books, L = G.Law, { num, r2, up } = C, { P, H } = B;

  // ---------- reading plain text (text PDFs, pasted bills) ----------
  // A GSTIN has a fixed shape and a check digit, so a common misreading (S for 5, O for 0) can be put right and proved.
  // It is used only when exactly one correction passes the check, and it is always shown as hard to read.
  const DIG = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', A: '4', S: '5', G: '6', T: '7', B: '8' }, LET = { 0: 'O', 1: 'I', 2: 'Z', 4: 'A', 5: 'S', 6: 'G', 8: 'B' };
  const mendGstin = s => {
    if (s.length !== 15) return ''; const ch = [...s].map((c, i) => i < 2 || (i > 6 && i < 11) ? DIG[c] || c : i < 7 || i === 11 ? LET[c] || c : i === 13 ? 'Z' : c), alt = c => [...new Set([c, DIG[c], LET[c]].filter(Boolean))], out = new Set();
    for (const e of alt(ch[12])) for (const k of alt(ch[14])) { const g = [...ch.slice(0, 12), e, 'Z', k].join(''); if (C.gstinOK(g)) out.add(g); } return out.size === 1 ? [...out][0] : '';
  };
  // Every GSTIN on the page, in order, with how it was read and whether a buyer's label stands before it.
  const gstins = t => {
    const T = t.toUpperCase(), seen = new Set(), out = [], put = (raw, at) => { const s = raw.replace(/\s/g, ''); if (s.length !== 15 || (s.match(/\d/g) || []).length < 4 || (s.match(/[A-Z]/g) || []).length < 4 || out.some(o => Math.abs(o.at - at) < 6)) return; const ok = C.gstinOK(s), g = ok ? s : mendGstin(s), near = T.slice(Math.max(0, at - 70), at).split('\n').slice(-2).join(' '); if (g && seen.has(g)) return; seen.add(g || s); out.push({ g, ok, at, buyer: /BILL(ED)?\s*TO|BUYER|CONSIGNEE|RECIPIENT|SHIP(PED)?\s*TO|CUSTOMER/.test(near) }); };
    for (const m of T.matchAll(/\b[0-9A-Z]{15}\b/g)) put(m[0], m.index);
    for (const m of T.matchAll(/GSTIN?\s*(?:NO|\/UIN)?[^0-9A-Z\n]{0,6}((?:[0-9A-Z][ ]?){14}[0-9A-Z])(?![0-9A-Z])/g)) put(m[1], m.index + m[0].indexOf(m[1]));
    return out.sort((a, b) => a.at - b.at);
  };
  const readText = t => {
    const x = { from: 'text', items: [], fc: {} }, all = gstins(t), gst = all.map(o => o.g).filter(Boolean), find = (re, k, c = 0.95) => { const m = t.match(re); if (m) { x[k] = m[1].trim(); x.fc[k] = c; } };
    x.gstins = gst; find(/(?:tax\s+)?invoice\s*(?:no|number|#)\s*[.:]*\s*([A-Z0-9][A-Z0-9/-]{0,15})/i, 'docNo'); if (!x.docNo) find(/(?:bill|note)\s*(?:no|number)\s*[.:]*\s*([A-Z0-9][A-Z0-9/-]{0,15})/i, 'docNo', 0.9);
    find(/(?:invoice\s*|bill\s*|note\s*)?dated?\s*[.:]*\s*(\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3,9})[-/. ]\d{2,4})/i, 'docDate'); x.docDate = C.toISO(x.docDate);
    find(/(?:grand\s*total|total\s*(?:invoice\s*)?(?:value|amount|payable)|amount\s*payable)\s*[.:]*\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i, 'total'); x.total = num(x.total);
    find(/place\s*of\s*supply\s*[.:]*\s*([A-Za-z &]+|\d{2})/i, 'pos'); x.pos = C.stateCode(x.pos || ''); find(/(?:a\/?c|account)\s*(?:no|number)?\s*[.:]*\s*(\d{9,18})/i, 'bankAc'); find(/\b([0-9a-f]{64})\b/i, 'irn'); find(/(?:p\.?o\.?|purchase\s*order)\s*(?:no|number|ref)?\s*[.:]+\s*([A-Z0-9][A-Z0-9/-]+)/i, 'po');
    x.docType = /credit\s*note/i.test(t.slice(0, 400)) ? 'Credit note' : /debit\s*note/i.test(t.slice(0, 400)) ? 'Debit note' : 'Invoice'; x.rcm = /reverse\s*charge\s*[.:(]*\s*(?:applicable\s*[.:]*\s*)?y/i.test(t);
    const amt = re => { const m = t.match(re); return m ? num(m[1]) : 0; }, A = '\\s*(?:@?\\s*[\\d.]+\\s*%)?\\s*[.:]*\\s*(?:rs\\.?|inr|₹)?\\s*([\\d,]+\\.\\d{2})';
    const tx = amt(new RegExp('taxable\\s*(?:value|amount)' + A, 'i')) || amt(new RegExp('sub\\s*-?total' + A, 'i')), ig = amt(new RegExp('\\bIGST' + A, 'i')), cg = amt(new RegExp('\\bCGST' + A, 'i')), sg = amt(new RegExp('\\b(?:SGST|UTGST)' + A, 'i')), hsn = (t.match(/(?:HSN|SAC)[^0-9]{0,20}(\d{4,8})/i) || [])[1] || '';
    if (tx) { const rate = r2((ig + cg + sg) / tx * 100); x.items = [{ desc: (t.match(/description\s*[.:]+\s*([^\n]+)/i) || [])[1] || '', hsn, taxable: tx, rate: G.GST.ratesOn(x.docDate || C.today()).reduce((a, b) => Math.abs(b - rate) < Math.abs(a - rate) ? b : a, 0), igst: ig, cgst: cg, sgst: sg }]; x.fc.items = x.total && Math.abs(tx + ig + cg + sg - x.total) <= 1 ? 0.97 : 0.9; } // the bill's own arithmetic proves the reading
    x.supplier = (t.split('\n').map(s => s.trim()).find(s => s && !/invoice|original|duplicate|gstin|credit note/i.test(s)) || '').slice(0, 80); 
    const sup = all.find(o => !o.buyer), buy = all.find(o => o.buyer) || all.find(o => o !== sup); x.gstin = sup ? sup.g : ''; x.buyerGstin = buy ? buy.g : ''; if (sup) x.fc.gstin = sup.ok ? 0.95 : sup.g ? 0.8 : 0.5; return x;
  };
  const S_ = v => typeof v === 'string' ? v.trim().slice(0, 200) : typeof v === 'number' ? String(v) : '';
  // Model output is untrusted input: every field is re-typed here.
  const clean = (j, from) => { j = j && typeof j === 'object' ? j : {}; const x = { from, docType: ['Credit note', 'Debit note'].includes(j.docType) ? j.docType : 'Invoice', supplier: S_(j.supplier), gstin: up(S_(j.gstin)).replace(/\s/g, ''), buyerGstin: up(S_(j.buyerGstin)).replace(/\s/g, ''), docNo: S_(j.docNo), docDate: C.toISO(S_(j.docDate)), pos: C.stateCode(S_(j.pos)), po: S_(j.po), rcm: j.rcm === true, irn: S_(j.irn), bankAc: S_(j.bankAc).replace(/\s/g, ''), origNo: S_(j.origNo), total: num(j.total), fc: {}, items: (Array.isArray(j.items) ? j.items : []).slice(0, 200).map(i => ({ desc: S_(i.desc), hsn: S_(i.hsn).replace(/\D/g, ''), qty: num(i.qty), uqc: up(S_(i.uqc)), taxable: num(i.taxable), rate: num(i.rate), igst: num(i.igst), cgst: num(i.cgst), sgst: num(i.sgst), cess: num(i.cess) })) }; for (const k in j.fc || {}) if (['docNo', 'docDate', 'gstin', 'items', 'total'].includes(k)) x.fc[k] = Math.max(0, Math.min(1, num(j.fc[k]))); return x; };

  // ---------- classification ----------
  // [pattern on description, HSN prefix, ledger name, group, credit type, TDS section, asset block]
  const RULES = [
    [/laptop|computer|server|printer|desktop/i, /^847[01]/, 'Computers', 'Fixed assets', 'Capital goods', '', 'Computers'], [/furniture|chair|desk\b|workstation/i, /^940[13]/, 'Furniture and fittings', 'Fixed assets', 'Capital goods', '', 'Furniture and fittings'], [/\bcar\b|motor vehicle|\bsuv\b/i, /^8703/, 'Motor car', 'Fixed assets', 'Blocked 17(5)', '', 'Motor car'], [/machine|lathe|compressor|generator/i, /^84(?!13|7[01])|^8501/, 'Plant and machinery', 'Fixed assets', 'Capital goods', '', 'Plant and machinery'],
    [/advocate|legal|law firm/i, /^9982[1]|^99821/, 'Legal and professional fees', 'Indirect expenses', 'Input services', '194J(b)'], [/audit|consult|professional|chartered/i, /^9982|^9983(?!1[3-9])/, 'Legal and professional fees', 'Indirect expenses', 'Input services', '194J(b)'], [/software|cloud|hosting|saas|subscription/i, /^99831/, 'Software and IT', 'Indirect expenses', 'Input services', '194J(a)'],
    [/cater|restaurant|food|meal|lunch/i, /^9963/, 'Staff welfare', 'Employee expenses', 'Blocked 17(5)', '194C'], [/freight|transport|logistic|lorry|cartage/i, /^996[5-8]/, 'Freight and cartage', 'Direct expenses', 'Input services', '194C'], [/\brent\b|lease of (?:office|premises)/i, /^9972/, 'Rent', 'Indirect expenses', 'Input services', '194I(b)'], [/security|guard/i, /^99852/, 'Security charges', 'Indirect expenses', 'Input services', '194C'],
    [/advert|marketing|campaign/i, /^99836/, 'Advertising', 'Indirect expenses', 'Input services', '194C'], [/repair|maintenance|amc\b/i, /^9987/, 'Repairs and maintenance', 'Indirect expenses', 'Input services', '194C'], [/electric/i, /^2716/, 'Electricity', 'Indirect expenses', 'No credit', ''], [/telephone|internet|broadband|mobile/i, /^9984/, 'Telephone and internet', 'Indirect expenses', 'Input services', ''], [/stationery|printing|paper/i, /^48|^49/, 'Printing and stationery', 'Indirect expenses', 'Inputs', ''],
    [/insurance.*(?:health|medical|life)|mediclaim/i, /^99713[23]/, 'Staff welfare', 'Employee expenses', 'Blocked 17(5)', ''], [/insurance/i, /^9971/, 'Insurance', 'Indirect expenses', 'Input services', ''], [/commission|brokerage/i, /^9961/, 'Commission', 'Indirect expenses', 'Input services', '194H'], [/hotel|lodging|travel|air ?fare/i, /^996[34]/, 'Travelling', 'Indirect expenses', 'Input services', ''], [/job ?work|labour|fabricat/i, /^9988/, 'Job work charges', 'Direct expenses', 'Input services', '194C']
  ];
  const classify = (S, party, it) => {
    const past = {}; let n = 0; if (party) for (const v of B.effective(S)) if (v.party === party && v.gst && v.gst.side === 'P') for (const i of v.gst.items) if (i.ledger && (!it.hsn || !i.hsn || i.hsn.slice(0, 4) === it.hsn.slice(0, 4))) { const k = i.ledger + '|' + (i.itc || 'Inputs'); past[k] = (past[k] || 0) + 1; n++; }
    const top = Object.entries(past).sort((a, b) => b[1] - a[1])[0];
    if (top && n >= 2 && top[1] / n >= 0.75) { const [ledger, itc] = top[0].split('|'); return { ledger, itc, conf: Math.min(0.99, 0.9 + n * 0.02), why: `Same supplier and HSN went to this ledger ${top[1]} of ${n} times.` }; }
    const r = RULES.find(r => it.hsn && r[1].test(it.hsn)) || RULES.find(r => r[0].test(it.desc || ''));
    if (r) return { name: r[2], group: r[3], itc: r[4], tds: r[5], block: r[6], conf: it.hsn && r[1].test(it.hsn) ? 0.93 : 0.8, why: it.hsn && r[1].test(it.hsn) ? `HSN/SAC ${it.hsn} belongs to ${r[2].toLowerCase()}.` : `The description mentions ${r[2].toLowerCase()}.` };
    if (it.hsn && !/^99/.test(it.hsn)) return { ledger: S.ledgers.purchases ? 'purchases' : '', name: 'Purchases', group: 'Purchase accounts', itc: 'Inputs', conf: 0.75, why: `HSN ${it.hsn} is goods and no special rule applies, so it is treated as a trading or raw-material purchase.` };
    return { name: '', conf: 0.3, why: 'Neither the HSN/SAC nor the description says what was bought.' };
  };
  const ledgerByName = (S, name) => Object.keys(S.ledgers).find(k => C.norm(S.ledgers[k].name) === C.norm(name)) || '';
  const findParty = (S, x) => { const sup = Object.keys(S.ledgers).filter(k => /Sundry/.test(S.ledgers[k].group)); return (x.gstin && sup.find(k => S.ledgers[k].gstin === x.gstin)) || sup.find(k => C.norm(S.ledgers[k].name) === C.norm(x.supplier) && (!x.gstin || !S.ledgers[k].gstin)) || ''; };

  // ---------- TDS on one bill, counting everything already deducted from the same person this year ----------
  const tdsFor = (S, party, code, base, date, extra) => {
    const l = extra || S.ledgers[party] || {}, pan = l.pan || (l.gstin || '').slice(2, 12), pt = l.ptype || ({ P: 'Individual', H: 'HUF', C: 'Company', F: 'Firm' })[pan[3]] || 'Company', k = G.TDS.toCode(code, pt); if (!k) return null;
    const db = { challans: [], deductions: [...B.reg(S).deductions.filter(d => d.pan === pan || C.up(d.party) === C.up(l.name)).map(d => ({ ...d, tax: '' })), Object.assign(C.make('deductions', { party: l.name, pan, ptype: pt, code: k, date, amount: base }), { _id: 'new' })] };
    const out = G.TDS.compute(db, C.fyOf(date)), rows = Array.isArray(out) ? out : out.rows, y = rows.find(r => r.src._id === 'new'), K = G.TDS.K[k];
    return { code: k, base, tax: y.t, rate: y.rt, on: y.base, sec: date >= '2026-04-01' ? K[1] : K[0], name: K[2], pan, nopan: !C.panOK(pan) };
  };

  // ---------- duplicates ----------
  // Bills and GSTR-2B lines grouped once per state of the books, so a check on one bill does not read every other bill.
  const dupKey = (side, gstin, party, g) => [side, gstin, party, C.fyOf(g.docDate), g.docType].join('|');
  const dupIndex = S => G.Books.cached(S, 'dupIndex', () => { const m = new Map(), put = (k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); }; for (const v of St.vouchers(S, v => v.gst && !v.reverses && !v.reversedBy && !['rejected', 'returned'].includes(v.status))) { if (v.gst.gstin) put(dupKey(v.gst.side, v.gst.gstin, '', v.gst), v); put(dupKey(v.gst.side, '', v.party, v.gst), v); } return m; });
  const twoBIndex = S => G.Books.cached(S, 'twoBIndex', () => { const m = new Map(); S.gstr2b.forEach(r => { const k = r.gstin + '|' + G.GST.normNo(r.docNo).k; if (!m.has(k)) m.set(k, r); }); return m; });
  const duplicates = (S, g, skip) => { const k = G.GST.normNo(g.docNo).k, out = []; for (const v of dupIndex(S).get(g.gstin ? dupKey(g.side, g.gstin, '', g) : dupKey(g.side, '', g.party, g)) || []) { if (v.id === skip) continue; if (G.GST.normNo(v.gst.docNo).k === k) out.push({ v, exact: true }); else if (Math.abs(v.gst.value - g.value) <= 100 && Math.abs(C.days(v.gst.docDate, g.docDate)) <= 3) out.push({ v, exact: false }); } return out; };
  const St = G.Store;

  // ---------- three-way match: order, receipt, bill ----------
  const threeWay = (S, g, party) => {
    const o = g.po && S.orders[g.po]; if (!g.po) return null; if (!o) return { ok: false, notes: [`Order ${g.po} is not in the system.`] };
    const n = []; if (o.party !== party) n.push('The order was placed with another supplier.'); if (g.docDate < o.date) n.push('The bill is dated before the order.');
    g.items.forEach(it => { const ix = o.items.findIndex(i => (i.hsn && i.hsn === it.hsn) || C.norm(i.desc) === C.norm(it.desc)); if (ix < 0) return n.push(`${it.desc || it.hsn} is not on the order.`); const oi = o.items[ix], got = o.received.flatMap(r => r.items).filter(r => r.ix === ix).reduce((t, r) => t + r.qty, 0), rate = num(it.qty) ? r2(num(it.taxable) / num(it.qty)) : 0; if (!num(it.qty) && num(it.taxable) > got * oi.rate * 1.001) n.push(`Billed ₹${it.taxable}. ${got} of ${oi.qty} were received, worth ₹${r2(got * oi.rate)}.`); if (num(it.qty) > got) n.push(`Billed ${it.qty}, received ${got}.`); if (rate > oi.rate * 1.001) n.push(`Billed at ₹${rate}, ordered at ₹${oi.rate}.`); });
    return { ok: !n.length, notes: n, order: o };
  };

  // ---------- propose ----------
  const propose = (S, x, o = {}) => {
    const me = S.company.gstin, q = [], date = x.docDate; let party = o.party || findParty(S, x), nl = null; const news = [];
    if (x.gstin === me && x.buyerGstin !== me) return { error: 'This is your own sales invoice. Enter it from Sales, or import the sales register.' };
    if (!party) { if (!x.supplier) q.push({ k: 'supplier', q: 'Who is the supplier?' }); nl = { id: St.slug(S, x.supplier || 'supplier'), name: x.supplier || 'New supplier', group: 'Sundry creditors', gstin: C.gstinOK(x.gstin) ? x.gstin : '', pan: C.gstinOK(x.gstin) ? x.gstin.slice(2, 12) : '', bankAc: x.bankAc || '' }; party = nl.id; news.push(nl); }
    if (!x.docNo) q.push({ k: 'docNo', q: 'What is the invoice number?' }); if (!date) q.push({ k: 'docDate', q: 'What is the invoice date?' }); if (!x.items.length || !x.items.some(i => i.taxable)) q.push({ k: 'taxable', q: 'What is the taxable value?' });
    const pos = x.pos || (me || '').slice(0, 2), why = []; let tds = null, cconf = 1, tcode = (S.ledgers[party] || {}).tdsCode || '';
    const items = x.items.map((it, i) => { const c = o.ledgers && o.ledgers[i] ? { ledger: o.ledgers[i], itc: o.itc && o.itc[i], conf: 1, why: 'Chosen by you.' } : classify(S, party, it); let id = c.ledger; if (!id && c.name) { id = ledgerByName(S, c.name); if (!id) { const ex = news.find(n => n.name === c.name); id = ex ? ex.id : St.slug(S, c.name); if (!ex) news.push({ id, name: c.name, group: c.group }); } } if (!id) q.push({ k: 'ledger' + i, q: `What was bought${it.desc ? ` (“${it.desc}”)` : ''}? Choose the ledger.` }); if (!tcode && c.tds) tcode = c.tds; cconf = Math.min(cconf, c.conf); why.push(c.why); return { ...it, ledger: id || 'suspense', itc: c.itc || it.itc || 'Inputs', block: c.block }; });
    const L2 = { ...S, ledgers: { ...S.ledgers } }; news.forEach(n => { L2.ledgers[n.id] = { open: 0, ...n }; });
    const foreign = x.foreign || false, gta = items.some(i => /^9965|^9967/.test(i.hsn)) && !items.some(i => i.igst || i.cgst), legal = items.some(i => /^99821/.test(i.hsn)) && !items.some(i => i.igst || i.cgst), rcm = x.rcm || gta || legal, base = r2(items.reduce((t, i) => t + num(i.taxable), 0));
    if (rcm) items.forEach(i => { if (!i.rate) i.rate = gta ? 5 : 18; });
    if (tcode && date && base) tds = tdsFor(S, party, tcode, base, date, L2.ledgers[party]);
    const d = { party, gstin: x.gstin, pos, docType: x.docType, docNo: x.docNo || '?', docDate: date || C.today(), date: o.date || date || C.today(), items, source: foreign ? 'Import of services' : rcm ? 'Reverse charge' : 'Domestic', value: x.total || undefined, origNo: x.origNo, po: x.po, doc: o.doc || '', tds };
    // Books already closed: the entry goes to the first open day and the invoice date stays on the GST record.
    if (S.lockedTo && d.date <= S.lockedTo) d.date = C.addDays(S.lockedTo, 1);
    const voucher = B.purchase(L2, d); voucher.gst.party = party;
    const ck = verify(L2, voucher, x, o.second), conf = r2(Math.min(ck.conf, cconf));
    voucher.checks = ck.checks; voucher.flags = ck.flags; voucher.conf = conf; voucher.prov = ck.prov; voucher.src = x.from === 'ai' ? 'AI reading' : 'Text reading';
    return { voucher, news, questions: q, conf, why, tds, checks: ck.checks, x };
  };

  // ---------- independent verification: works from the source reading and the finished voucher only ----------
  const verify = (S, v, x, second) => {
    const c = [], g = v.gst, d = g.docDate, me = S.company.gstin, add = (lv, name, st, note, topic, sev) => c.push({ lv, name, st, note: C.inr(note), prov: topic ? L.cite(topic, d) : '', sev: sev || (st === 'fail' ? 'high' : 'medium') });
    const N = (h, i) => num(i[h]), sum = f => r2(g.items.reduce((t, i) => t + f(i), 0)), tax = sum(i => H.reduce((t, h) => t + N(h, i), 0)), base = sum(i => num(i.taxable)), rcm = g.source !== 'Domestic';
    // Level 1: was the document read correctly?
    if (x) {
      const low = Object.entries(x.fc || {}).filter(([, n]) => n < 0.85).map(([k]) => ({ docNo: 'invoice number', docDate: 'date', gstin: 'GSTIN', items: 'item lines', total: 'total' })[k] || k); add(1, 'Print is legible', low.length ? 'warn' : 'pass', low.length ? `Hard to read: ${low.join(', ')}.` : 'All key fields read clearly.');
      if (x.total) add(1, 'Lines add up to the printed total', Math.abs(base + (rcm ? 0 : tax) - x.total) <= 1 ? 'pass' : 'fail', `Lines ₹${r2(base + (rcm ? 0 : tax))}, printed total ₹${x.total}.`); else add(1, 'Lines add up to the printed total', 'warn', 'No total was found on the document.');
      if (x.buyerGstin) add(1, 'Bill is addressed to this company', x.buyerGstin === me ? 'pass' : 'fail', x.buyerGstin === me ? 'Your GSTIN is on the bill.' : `The bill shows ${x.buyerGstin}, not your GSTIN. Credit is not available.`, 'itcCond');
      if (second) { const df = ['docNo', 'docDate', 'gstin', 'total'].filter(k => second[k] && x[k] && String(second[k]) !== String(x[k])); add(1, 'Second reading agrees', df.length ? 'fail' : 'pass', df.length ? `The two readings differ on ${df.map(k => `${k}: ${x[k]} or ${second[k]}`).join('; ')}.` : 'Two independent readings gave the same key fields.'); }
    }
    if (g.gstin) add(1, 'Supplier GSTIN check digit', C.gstinOK(g.gstin) ? 'pass' : 'fail', C.gstinOK(g.gstin) ? g.gstin : `${g.gstin} is not a valid GSTIN.`, 'invoice'); else if (tax) add(1, 'Supplier GSTIN check digit', 'fail', 'Tax is charged but no supplier GSTIN was found.', 'invoice');
    if (d > C.today()) add(1, 'Date is not in the future', 'fail', C.nice(d));
    // Level 2: is the accounting right?
    const net = v.lines.reduce((t, l) => t + l.a, 0), pl = v.lines.find(l => l.l === v.party); add(2, 'Debits equal credits', net === 0 ? 'pass' : 'fail', net === 0 ? 'Balanced.' : `Out by ₹${net / 100}.`);
    const want = P(g.value / 100) - P(v.tds ? v.tds.tax : 0); add(2, 'Supplier is credited with bill less TDS', pl && Math.abs(pl.a) === want ? 'pass' : 'fail', `₹${want / 100}.`); if (v.lines.some(l => l.l === 'suspense')) add(2, 'Ledger is known', 'fail', 'Part of this entry sits in Suspense until the ledger is chosen.'); const cap = g.items.filter(i => /Fixed/.test((S.ledgers[i.ledger] || {}).group)); if (cap.length) add(2, 'Capital item', 'warn', `₹${r2(cap.reduce((t, i) => t + num(i.taxable), 0))} goes to fixed assets. Add it to the asset register.`, 'depCo');
    // Level 3: is the tax right?
    for (const i of g.items) { if ((i.category && i.category !== 'Taxable') || /LUT/.test(g.supply || '')) continue; const ok = G.GST.ratesOn(d).includes(num(i.rate)); if (!ok) add(3, 'GST rate was in force', 'fail', `${i.rate}% was not a rate on ${C.nice(d)}.`, 'rates'); const t = H.slice(0, 3).reduce((s, h) => s + N(h, i), 0), w = r2(num(i.taxable) * num(i.rate) / 100); if (Math.abs(t - w) > Math.max(1, num(i.taxable) * 0.0001)) add(3, 'Tax equals value times rate', 'fail', `${i.rate}% of ₹${i.taxable} is ₹${w}; the bill has ₹${r2(t)}.`, 'invoice'); else add(3, 'Tax equals value times rate', 'pass', `${i.rate}% of ₹${i.taxable}.`); if (!i.hsn) add(3, 'HSN or SAC is present', 'warn', 'No code on the bill.', 'invoice'); }
    if (tax && g.gstin && g.source === 'Domestic') { const inter = g.gstin.slice(0, 2) !== (g.pos || me.slice(0, 2)), ig = sum(i => N('igst', i)) > 0; add(3, 'IGST or CGST/SGST matches place of supply', inter === ig ? 'pass' : 'fail', inter === ig ? (inter ? 'Between states: IGST.' : 'Within the state: CGST and SGST.') : `The supply is ${inter ? 'between states' : 'within the state'} but the bill charges ${ig ? 'IGST' : 'CGST and SGST'}.`, 'pos'); }
    const bl = g.items.filter(i => i.itc === 'Blocked 17(5)'); if (bl.length) add(3, 'Credit eligibility', 'warn', `Credit of ₹${r2(bl.reduce((t, i) => t + H.reduce((s, h) => s + N(h, i), 0), 0))} is blocked and added to the cost.`, 'blocked', 'low'); else if (tax) add(3, 'Credit eligibility', 'pass', 'Credit is eligible once the invoice is in GSTR-2B.', 'itcCond');
    if (tax && d) { const lim = `${C.fyOf(d) + 1}-11-30`; if (v.date > lim) add(3, 'Within the credit time limit', 'fail', `Credit ended on ${C.nice(lim)}.`, 'itcTime'); }
    if (rcm) add(3, 'Reverse charge', 'warn', `You pay ₹${tax} in cash and claim it as credit.`, g.source === 'Import of services' ? 'rcmImport' : 'rcm', 'low');
    if (v.tds) { const again = v.tds.on ? r2(Math.round(v.tds.on * v.tds.rate / 100)) : 0; add(3, 'TDS', v.tds.nopan && v.tds.tax ? 'warn' : Math.abs(again - v.tds.tax) <= 1 ? 'pass' : 'fail', v.tds.tax ? `${v.tds.name}: ${v.tds.rate}% of ₹${v.tds.on} = ₹${v.tds.tax} (${v.tds.sec}).${v.tds.nopan ? ' No valid PAN, so the higher rate applies.' : ''}` : `${v.tds.name}: below the yearly limit, so nothing to deduct yet (${v.tds.sec}).`, 'tds'); }
    // Level 4: does it agree with everything else we hold?
    const dup = duplicates(S, { ...g, party: v.party }, v.id); dup.filter(z => z.exact).forEach(z => add(4, 'Not a duplicate', 'fail', `${g.docNo} is already entered as ${z.v.no || 'a waiting entry'} dated ${C.nice(z.v.date)}.`)); if (!dup.length) add(4, 'Not a duplicate', 'pass', 'No other bill with this number, or this amount within 3 days.'); else if (!dup.some(z => z.exact)) add(4, 'Not a duplicate', 'warn', `Same supplier and amount as ${dup[0].v.gst.docNo} dated ${C.nice(dup[0].v.gst.docDate)}.`);
    const tw = threeWay(S, g, v.party); if (tw) add(4, 'Order, receipt and bill agree', tw.ok ? 'pass' : 'fail', tw.ok ? `Matches order ${g.po}.` : tw.notes.join(' '));
    const m = S.ledgers[v.party] || {}; if (x && x.bankAc && m.bankAc && x.bankAc !== m.bankAc) add(4, 'Supplier bank account', 'fail', `The bill asks for payment to an account ending ${x.bankAc.slice(-4)}; the supplier record has ${m.bankAc.slice(-4)}. Call the supplier on a known number before paying.`);
    const two = twoBIndex(S).get(g.gstin + '|' + G.GST.normNo(g.docNo).k); if (two) add(4, 'Found in GSTR-2B', Math.abs(num(two.taxable) - base) <= 1 ? 'pass' : 'warn', `Supplier reported ₹${two.taxable} in ${C.perLabel(two.period)}.`, 'itcCond');
    const w = { fail: 0.55, warn: 0.95 }, conf = c.reduce((t, k) => t * (k.sev === 'low' ? 1 : w[k.st] || 1), 1) * Math.min(1, ...Object.values((x && x.fc) || {}).filter(n => n > 0));
    return { checks: c, conf: r2(Math.max(0.01, conf)), flags: c.filter(k => k.st !== 'pass' && k.sev !== 'low').map(k => ({ sev: k.st === 'fail' ? 'high' : 'medium', msg: `${k.name}: ${k.note}` })), prov: [...new Set(c.map(k => k.prov).filter(Boolean))] };
  };
  G.Intake = { readText, clean, propose, verify, classify, tdsFor, duplicates, threeWay, findParty, RULES };
})(globalThis);
