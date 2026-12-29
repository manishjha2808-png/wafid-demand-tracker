/* Bank statements: read, prove complete, classify, match to the books, and propose entries for what is missing. */
(function (G) {
  'use strict';
  const C = G.Core, B = G.Books, St = G.Store, { P } = B;
  const AL = { date: 'date|txn date|transaction date|value date|tran date|posting date', narr: 'narration|description|particulars|remarks|transaction remarks|details|transaction details', ref: 'chq/ref no|ref no|cheque no|reference|chq no|chq/ref number|utr|instrument no|ref no/cheque no', dr: 'withdrawal|withdrawal amt|debit|debit amount|withdrawals|withdrawal amount|withdrawal amount inr|dr', cr: 'deposit|deposit amt|credit|credit amount|deposits|deposit amount|deposit amount inr|cr', amt: 'amount|transaction amount', side: 'dr/cr|cr/dr|type', bal: 'balance|closing balance|running balance|balance inr' };
  const KIND = [
    [/\b(chrg|chgs|charges?|sms chg|amc fee|commission on|annual fee)\b/i, 'Bank charges', 'bankChg'], [/\bint(erest)?\.?\s*(pd|paid|cr|credit)|credit interest/i, 'Interest received', 'intRec'], [/\b(emi|loan recovery|int(erest)? (debit|coll|recovery))\b/i, 'Loan or interest', ''], [/\b(gst|cbic|gstn)\b.*(pymt|payment|challan)|\bgst pmt/i, 'GST payment', ''], [/\b(cbdt|itns|income ?tax|tds)\b/i, 'Income tax or TDS payment', 'tdsPay'], [/\bsalar(y|ies)\b/i, 'Salary', ''], [/\b(self|own a\/?c|trf to own|fund transfer own)\b/i, 'Transfer between own accounts', ''], [/\b(chq|cheque|clg|ctr)\b/i, 'Cheque', ''], [/\b(atm|cash (wdl|withdrawal|dep))/i, 'Cash', 'cash'], [/\b(neft|rtgs|imps|upi|ach|nach)\b/i, 'Electronic transfer', '']];
  const kindOf = n => { const k = KIND.find(k => k[0].test(n)); return k ? { kind: k[1], ledger: k[2] } : { kind: 'Other', ledger: '' }; };
  const utr = s => (String(s).toUpperCase().match(/\b([A-Z]{4}[RNH0-9]\d{9,17}|\d{12}|[A-Z]{4}\d{10,18})\b/) || [])[1] || '';
  const read = rows => {
    const ix = {}; for (const k in AL) [k, ...AL[k].split('|')].forEach(a => { ix[C.norm(a)] = k; }); let best = -1, hits = 0; rows.slice(0, 40).forEach((r, i) => { const h = new Set(r.map(x => ix[C.norm(String(x).replace(/\(.*?\)|\.$/g, ''))]).filter(Boolean)).size; if (h > hits) { hits = h; best = i; } });
    if (hits < 3) throw new Error('No statement table was found. The file needs columns for date, narration, and debit and credit (or amount).');
    const col = {}; rows[best].forEach((x, i) => { const k = ix[C.norm(String(x).replace(/\(.*?\)|\.$/g, ''))]; if (k && !(k in col)) col[k] = i; }); const lines = [], bad = [];
    rows.slice(best + 1).forEach((r, n) => { const g = k => k in col ? r[col[k]] : '', date = C.toISO(g('date')); if (!date) { if (lines.length && !g('date') && String(g('narr') || '').trim()) lines[lines.length - 1].narr += ' ' + String(g('narr')).trim(); return; } const nm = v => Math.round(Math.abs(C.num(v)) * 100); let a = nm(g('cr')) - nm(g('dr')); if (!a && 'amt' in col) a = /d/i.test(String(g('side'))) ? -nm(g('amt')) : 'side' in col ? nm(g('amt')) : Math.round(C.num(g('amt')) * 100); if (!a) return; const bal = 'bal' in col && String(g('bal')).trim() !== '' ? Math.round((/dr/i.test(String(g('bal'))) ? -Math.abs(C.num(g('bal'))) : C.num(g('bal'))) * 100) : null; lines.push({ i: lines.length, date, narr: String(g('narr') || '').trim(), ref: String(g('ref') || '').trim(), a, bal }); });
    if (!lines.length) throw new Error('The statement has no transactions.');
    // Newest-first statements are turned round before the balance test.
    if (lines[0].date > lines[lines.length - 1].date) { lines.reverse(); lines.forEach((l, i) => { l.i = i; }); }
    const seen = {}; lines.forEach((l, i) => { if (i && l.bal != null && lines[i - 1].bal != null && lines[i - 1].bal + l.a !== l.bal) bad.push({ i, date: l.date, gap: l.bal - lines[i - 1].bal - l.a }); const k = [l.date, l.a, l.narr, l.ref, l.bal].join('|'); seen[k] = (seen[k] || 0) + 1; l.id = St.sha256(k + '#' + seen[k]).slice(0, 20); l.utr = utr(l.ref) || utr(l.narr); l.kind = kindOf(l.narr).kind; });
    return { lines, gaps: bad, open: lines[0].bal != null ? lines[0].bal - lines[0].a : null, close: lines[lines.length - 1].bal };
  };

  // Book side: each posted voucher's net effect on the bank ledger.
  const bookSide = (S, id) => B.posted(S).map(v => ({ v, a: v.lines.filter(l => l.l === id).reduce((t, l) => t + l.a, 0) })).filter(x => x.a && !x.v.reverses && !x.v.reversedBy);
  const words = s => C.norm(String(s).replace(/\b(pvt|private|ltd|limited|llp|india|and|co|the)\b/gi, ' '));
  const reconcile = (S, id) => {
    const lines = (S.stmt[id] || []).map(l => ({ ...l })), books = bookSide(S, id), res = [], uB = new Set(), uL = new Set(), byId = new Map(books.map(b => [b.v.id, b]));
    const hit = (l, bs, st, how, conf) => { uL.add(l.id); bs.forEach(b => uB.add(b.v.id)); res.push({ st, l, bs, how, conf, diff: l.a - bs.reduce((t, b) => t + b.a, 0) }); };
    const from = lines.length ? lines[0].date : '', to = lines.length ? lines[lines.length - 1].date : '';
    for (const l of lines) if (S.bank[l.id]) { const bs = S.bank[l.id].map(v => byId.get(v)).filter(Boolean); if (bs.length) hit(l, bs, 'Matched', 'Linked by you', 1); }
    const ref = b => C.up(b.v.bankRef), P_ = b => words((S.ledgers[b.v.party] || {}).name || ''), day = (l, b) => Math.abs(C.days(b.v.date, l.date)), free = b => !uB.has(b.v.id);
    const pass = f => { for (const l of lines) if (!uL.has(l.id)) f(l); }, idx = new Map(); books.forEach(b => { let a = idx.get(b.a); if (!a) idx.set(b.a, a = []); a.push(b); });
    const same = l => (idx.get(l.a) || []).filter(free), nar = l => words(l.narr + ' ' + l.ref);
    pass(l => { const b = same(l).find(b => ref(b) && (C.up(l.ref + ' ' + l.narr)).includes(ref(b))); if (b) hit(l, [b], day(l, b) > 3 ? 'Timing difference' : 'Matched', 'Amount and bank reference', 0.99); });
    pass(l => { const b = same(l).filter(b => P_(b).length > 3 && nar(l).includes(P_(b).slice(0, 10)) && day(l, b) <= 30).sort((x, y) => day(l, x) - day(l, y))[0]; if (b) hit(l, [b], day(l, b) > 3 ? 'Timing difference' : 'Matched', 'Amount and party name', 0.96); });
    pass(l => { const c = same(l).filter(b => day(l, b) <= 3); if (c.length === 1) hit(l, c, 'Probable', 'Same amount within 3 days', 0.8); });
    pass(l => { const b = books.find(b => free(b) && ref(b) && C.up(l.ref + ' ' + l.narr).includes(ref(b))); if (b) hit(l, [b], 'Wrong amount', 'Same reference, different amount', 0.9); });
    // One bank line settling several vouchers of the same party.
    pass(l => { const c = books.filter(b => free(b) && Math.sign(b.a) === Math.sign(l.a) && P_(b).length > 3 && nar(l).includes(P_(b).slice(0, 10)) && day(l, b) <= 45).slice(0, 12); for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) { if (c[i].a + c[j].a === l.a) return hit(l, [c[i], c[j]], 'Matched', 'Two entries make up this amount', 0.92); for (let k = j + 1; k < c.length; k++) if (c[i].a + c[j].a + c[k].a === l.a) return hit(l, [c[i], c[j], c[k]], 'Matched', 'Three entries make up this amount', 0.9); } });
    pass(l => { res.push({ st: 'Not in books', l, bs: [], how: l.kind, conf: 0, diff: l.a }); });
    books.filter(b => free(b) && (!to || b.v.date <= to) && (!from || b.v.date >= from)).forEach(b => { const twin = books.find(o => o !== b && uB.has(o.v.id) && o.a === b.a && o.v.party === b.v.party && b.v.party && Math.abs(C.days(o.v.date, b.v.date)) <= 7); res.push({ st: twin ? 'Duplicate in books' : 'Not in bank', l: null, bs: [b], how: twin ? `Looks like a copy of ${twin.v.no}` : /chq|cheque/i.test(b.v.mode + b.v.narr) ? 'Cheque not yet presented' : 'Not on the statement', conf: 0, diff: -b.a }); });
    // Reconciliation statement: books +/- open items must equal the bank balance.
    const last = lines.length ? lines[lines.length - 1].bal : null, bookBal = to ? B.balance(S, id, to) : B.balance(S, id), notBooks = res.filter(r => r.st === 'Not in books').reduce((t, r) => t + r.l.a, 0), notBank = res.filter(r => !r.l).reduce((t, r) => t + r.bs[0].a, 0), wrong = res.filter(r => r.l && r.bs.length).reduce((t, r) => t + r.diff, 0);
    const openDiff = lines.length && lines[0].bal != null ? (lines[0].bal - lines[0].a) - B.balance(S, id, C.addDays(from, -1)) : 0;
    const calc = bookBal + notBooks - notBank + wrong + openDiff;
    return { res, from, to, bookBal, bankBal: last, notBooks, notBank, wrong, openDiff, calc, unexplained: last == null ? null : last - calc };
  };

  // A proposed entry for a bank line that the books do not have. Unknown items go to a person, not to a guess.
  const propose = (S, id, l) => {
    const k = kindOf(l.narr), out = l.a < 0, amt = Math.abs(l.a), n = words(l.narr + ' ' + l.ref); let led = k.ledger, why = `The narration says “${k.kind.toLowerCase()}”.`, conf = 0.9, type = out ? 'Payment' : 'Receipt', party = '';
    const p = Object.keys(S.ledgers).filter(x => /Sundry/.test(S.ledgers[x].group)).map(x => [x, words(S.ledgers[x].name)]).filter(([, w]) => w.length > 3 && n.includes(w.slice(0, 10))).sort((a, b) => b[1].length - a[1].length)[0];
    if (!led && p) { led = party = p[0]; const g = S.ledgers[led].group, right = (g === 'Sundry creditors') === out; why = `${S.ledgers[led].name} is named in the narration.`; conf = right ? 0.88 : 0.6; const bill = B.ageing(S, g, l.date).find(a => a.id === led); if (bill && bill.bills.some(b => b.a === amt)) { conf = 0.95; why += ' The amount equals an open bill.'; } }
    if (k.kind === 'Transfer between own accounts') { const o = Object.keys(S.ledgers).find(x => x !== id && S.ledgers[x].group === 'Bank accounts'); if (o) { led = o; type = 'Contra'; conf = 0.8; } }
    if (k.ledger === 'cash') type = 'Contra';
    if (!led || !S.ledgers[led]) return { voucher: null, ask: `Who was this ${out ? 'payment to' : 'receipt from'}? The narration does not name a known party.`, kind: k.kind };
    return { voucher: B.simple(type, l.date, out ? led : id, out ? id : led, amt, l.narr.slice(0, 140), { party, bankRef: l.utr || l.ref, conf, flags: conf < 0.85 ? [{ sev: 'medium', msg: 'The party was identified from the narration only.' }] : [], src: 'Bank statement' }), why, conf, kind: k.kind };
  };
  G.Bank = { read, reconcile, propose, kindOf, utr };
})(globalThis);
