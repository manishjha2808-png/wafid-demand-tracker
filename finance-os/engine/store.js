/* The books: an append-only, hash-chained log of commands and the state it replays into.
   Every change goes through Store.exec: permission check -> validation -> append -> apply.
   Nothing is ever edited in place, so the audit trail is the data, not a copy of it.
   Amounts on voucher lines are signed integers in paise: debit positive, credit negative. */
(function (G) {
  'use strict';
  const C = G.Core;

  // ---------- SHA-256 (synchronous, same result in browser and server) ----------
  const K = [], H0 = [];
  { let n = 2; const frac = x => ((x - Math.floor(x)) * 4294967296) | 0; while (K.length < 64) { let p = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) { p = false; break; } if (p) { if (H0.length < 8) H0.push(frac(Math.sqrt(n))); K.push(frac(Math.cbrt(n))); } n++; } }
  const sha256b = b => {
    const l = b.length, N = ((l + 8) >> 6) + 1, w = new Uint32Array(64), h = H0.slice(), m = new Uint8Array(N * 64); m.set(b); m[l] = 0x80;
    const dv = new DataView(m.buffer); dv.setUint32(N * 64 - 8, Math.floor(l / 536870912)); dv.setUint32(N * 64 - 4, (l << 3) >>> 0);
    const r = (x, n) => (x >>> n) | (x << (32 - n));
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < 16; j++) w[j] = dv.getUint32(i * 64 + j * 4);
      for (let j = 16; j < 64; j++) { const a = w[j - 15], e = w[j - 2]; w[j] = (w[j - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[j - 7] + (r(e, 17) ^ r(e, 19) ^ (e >>> 10))) | 0; }
      let [a, c, d, e, f, g, x, y] = h; // a b c d e f g h
      for (let j = 0; j < 64; j++) {
        const t1 = (y + (r(f, 6) ^ r(f, 11) ^ r(f, 25)) + ((f & g) ^ (~f & x)) + K[j] + w[j]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & c) ^ (a & d) ^ (c & d))) | 0;
        y = x; x = g; g = f; f = (e + t1) | 0; e = d; d = c; c = a; a = (t1 + t2) | 0;
      }
      [a, c, d, e, f, g, x, y].forEach((v, j) => { h[j] = (h[j] + v) | 0; });
    }
    return h.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
  };
  const sha256 = s => sha256b(typeof s === 'string' ? new TextEncoder().encode(s) : s);
  // Key order must not change the hash, so objects are written with sorted keys.
  const canon = v => v === undefined ? 'null' : v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';

  // ---------- people ----------
  const LEVEL = { auditor: 0, junior: 1, senior: 2, manager: 3, head: 4 };
  const ROLE = { junior: 'Junior accountant', senior: 'Senior accountant', manager: 'Accounts manager', head: 'Finance head', auditor: 'Auditor (read only)' };

  // ---------- chart of accounts: group -> [nature, statement line, parent for display] ----------
  const GROUPS = {
    'Capital account': ['L', 'Shareholders’ funds'], 'Reserves and surplus': ['L', 'Shareholders’ funds'], 'Secured loans': ['L', 'Borrowings'], 'Unsecured loans': ['L', 'Borrowings'],
    'Sundry creditors': ['L', 'Trade payables'], 'Duties and taxes': ['L', 'Other current liabilities'], 'Provisions': ['L', 'Short-term provisions'], 'Current liabilities': ['L', 'Other current liabilities'],
    'Fixed assets': ['A', 'Property, plant and equipment'], 'Investments': ['A', 'Investments'], 'Sundry debtors': ['A', 'Trade receivables'], 'Bank accounts': ['A', 'Cash and bank balances'], 'Cash in hand': ['A', 'Cash and bank balances'],
    'Stock in hand': ['A', 'Inventories'], 'Loans and advances': ['A', 'Loans and advances'], 'Tax credits': ['A', 'Other current assets'], 'Current assets': ['A', 'Other current assets'], 'Suspense': ['A', 'Suspense (must be nil)'],
    'Sales accounts': ['I', 'Revenue from operations'], 'Other income': ['I', 'Other income'], 'Purchase accounts': ['E', 'Purchases'], 'Direct expenses': ['E', 'Direct expenses'],
    'Employee expenses': ['E', 'Employee benefits expense'], 'Finance costs': ['E', 'Finance costs'], 'Depreciation': ['E', 'Depreciation and amortisation'], 'Indirect expenses': ['E', 'Other expenses'], 'Tax expense': ['E', 'Tax expense']
  };
  const VT = { Purchase: 'PUR', Sales: 'SAL', Payment: 'PAY', Receipt: 'REC', Contra: 'CON', Journal: 'JRN', 'Credit note': 'CRN', 'Debit note': 'DBN' };
  // System ledgers every company gets: id -> [name, group]
  const SYS = {
    igstIn: ['Input IGST', 'Tax credits'], cgstIn: ['Input CGST', 'Tax credits'], sgstIn: ['Input SGST', 'Tax credits'], cessIn: ['Input cess', 'Tax credits'], tdsRec: ['TDS receivable', 'Tax credits'], advTax: ['Advance income tax', 'Tax credits'],
    igstOut: ['Output IGST', 'Duties and taxes'], cgstOut: ['Output CGST', 'Duties and taxes'], sgstOut: ['Output SGST', 'Duties and taxes'], cessOut: ['Output cess', 'Duties and taxes'],
    igstRcm: ['RCM payable IGST', 'Duties and taxes'], cgstRcm: ['RCM payable CGST', 'Duties and taxes'], sgstRcm: ['RCM payable SGST', 'Duties and taxes'], tdsPay: ['TDS payable', 'Duties and taxes'],
    pl: ['Profit and loss account', 'Reserves and surplus'], suspense: ['Suspense account', 'Suspense'], roundOff: ['Round off', 'Indirect expenses'], cash: ['Cash', 'Cash in hand'], bankChg: ['Bank charges', 'Finance costs'], intRec: ['Interest received', 'Other income'], depn: ['Depreciation', 'Depreciation'], gstFee: ['GST interest and late fee', 'Indirect expenses']
  };

  const fresh = () => ({
    company: null, users: {}, ledgers: {}, vouchers: {}, order: [], docs: {}, bank: {}, stmt: {}, gstr2b: [], filed: {}, portal: {}, issues: {}, assets: {}, orders: {}, budgets: {}, signoffs: {}, inputs3b: {}, batches: {}, rules: [],
    lockedTo: '', seqNo: {}, settings: { tol: 1, l2: 1e7, l3: 1e8, auto: 0.95, segregation: true }, log: [], hash: '0'.repeat(64)
  });
  const die = m => { throw new Error(m); };
  const need = (v, m) => v || die(m);
  const iso = d => /^\d{4}-\d\d-\d\d$/.test(d || '') && C.toISO(d) === d;
  const live = v => v.status === 'posted';

  // ---------- approval policy ----------
  // Steps are the minimum level needed for each successive human approval.
  const steps = (S, v) => {
    const amt = v.lines.reduce((t, l) => t + Math.max(0, l.a), 0), flags = v.flags || [], hi = flags.some(f => f.sev === 'high'), med = flags.some(f => f.sev === 'medium');
    const conf = v.conf == null ? 1 : v.conf;
    if (hi || amt > S.settings.l3) return [2, 3, 4];
    if (med || amt > S.settings.l2 || conf < S.settings.auto) return [2, 3];
    return [2];
  };
  const nextStep = v => v.status === 'pending' ? v.steps[v.approvals.length] : null;
  const canApprove = (S, v, uid) => {
    const u = S.users[uid]; if (!u || v.status !== 'pending') return 'Not waiting for approval.';
    if (u.ai) return 'AI employees can prepare and verify, but a person must approve.';
    if (LEVEL[u.role] < nextStep(v)) return `Needs a ${ROLE[Object.keys(LEVEL).find(r => LEVEL[r] === nextStep(v))].toLowerCase()} or above.`;
    if (S.settings.segregation && (v.by === uid || v.approvals.some(a => a.by === uid))) return v.by === uid ? 'You prepared this entry, so someone else must approve it.' : 'You have approved this. It needs a second person. If one person keeps these books, change the approval rules in Settings.';
    return '';
  };

  // ---------- validation shared by submit, amend and import ----------
  const checkVoucher = (S, v) => {
    need(VT[v.type], `Voucher type "${v.type}" is not known.`); need(iso(v.date), `Date "${v.date}" is not valid.`);
    if (S.lockedTo && v.date <= S.lockedTo) die(`Books are locked up to ${C.nice(S.lockedTo)}. Use a later date or ask the finance head to unlock.`);
    need(Array.isArray(v.lines) && v.lines.length >= 2, 'A voucher needs at least two lines.');
    let t = 0; for (const l of v.lines) { need(S.ledgers[l.l], `Ledger "${l.l}" does not exist.`); need(Number.isInteger(l.a) && l.a !== 0, 'Every line needs a non-zero amount.'); t += l.a; }
    if (t !== 0) die(`Debits and credits differ by ₹${Math.abs(t) / 100}.`);
  };
  const setVoucher = (S, v, e) => { // shape kept in state
    const id = 'V' + e.seq + (v.ix != null ? '.' + v.ix : '');
    const o = { id, no: '', type: v.type, date: v.date, lines: v.lines, narr: v.narr || '', party: v.party || '', gst: v.gst || null, tds: v.tds || null, doc: v.doc || '', fx: v.fx || null, bankRef: v.bankRef || '', mode: v.mode || '', conf: v.conf == null ? null : v.conf, checks: v.checks || null, flags: v.flags || [], prov: v.prov || [], by: e.by, at: e.at, status: 'pending', approvals: [], history: [], reverses: v.reverses || '', src: v.src || '', key: v.key || '' };
    o.steps = steps(S, o); S.vouchers[id] = o; S.order.push(id); return o;
  };
  const post = (S, v) => { const fy = C.fyOf(v.date), k = VT[v.type] + fy; S.seqNo[k] = (S.seqNo[k] || 0) + 1; v.no = `${VT[v.type]}/${C.fyLabel(fy).slice(2)}/${String(S.seqNo[k]).padStart(4, '0')}`; v.status = 'posted'; if (v.reverses) S.vouchers[v.reverses].reversedBy = v.id; };

  // ---------- commands: min level (AI flag allows the AI role), check, apply ----------
  const CMD = {
    'company.create': { min: 0, first: true, check: (S, a) => { need(!S.company, 'The company already exists.'); need(a.company && a.company.name, 'Company name is needed.'); need(a.owner && a.owner.id && a.owner.name, 'The first user is needed.'); if (a.company.gstin) need(C.gstinOK(a.company.gstin), 'The GSTIN fails its check digit.'); },
      apply: (S, a) => { S.company = { type: 'Private company', aato: 0, ...a.company }; S.users[a.owner.id] = { name: a.owner.name, role: 'head' }; for (const k in SYS) S.ledgers[k] = { name: SYS[k][0], group: SYS[k][1], open: 0, sys: true }; Object.assign(S.settings, a.settings || {}); } },
    'company.update': { min: 4, check: (S, a) => { if (a.gstin) need(C.gstinOK(a.gstin), 'The GSTIN fails its check digit.'); }, apply: (S, a) => { Object.assign(S.company, a); } },
    'settings.set': { min: 4, check: (S, a) => { for (const k in a) need(k in S.settings, `Setting "${k}" is not known.`); }, apply: (S, a) => { Object.assign(S.settings, a); } },
    'user.add': { min: 4, check: (S, a) => { need(a.id && a.name, 'Name is needed.'); need(!S.users[a.id], 'That user already exists.'); need(a.role in LEVEL, 'Choose a role.'); }, apply: (S, a) => { S.users[a.id] = { name: a.name, role: a.role, ai: !!a.ai }; } },
    'user.role': { min: 4, check: (S, a, by) => { need(S.users[a.id], 'User not found.'); need(a.role in LEVEL, 'Choose a role.'); need(a.id !== by, 'You cannot change your own role.'); }, apply: (S, a) => { S.users[a.id].role = a.role; } },
    'user.off': { min: 4, check: (S, a, by) => { need(S.users[a.id], 'User not found.'); need(a.id !== by, 'You cannot switch off your own access.'); }, apply: (S, a) => { S.users[a.id].off = !!a.off; } },
    'ledger.add': { min: 1, ai: true, check: (S, a) => { need(a.id && !S.ledgers[a.id], `Ledger ${a.id || ''} already exists.`); need(a.name, 'Ledger name is needed.'); need(GROUPS[a.group], `Group "${a.group}" is not known.`); need(!Object.values(S.ledgers).some(l => C.norm(l.name) === C.norm(a.name)), `A ledger named "${a.name}" already exists.`); if (a.gstin) need(C.gstinOK(a.gstin), `GSTIN ${a.gstin} fails its check digit.`); need(!a.open || Number.isInteger(a.open), 'Opening balance is not valid.'); need(!a.open || !S.lockedTo, 'Books are locked, so an opening balance cannot be added.'); },
      apply: (S, a) => { const { id, ...x } = a; S.ledgers[id] = { open: 0, ...x }; } },
    'ledger.update': { min: 2, check: (S, a) => { need(S.ledgers[a.id], 'Ledger not found.'); const { id, ...x } = a; need(!('open' in x), 'Opening balances change only through a journal.'); if (x.group) need(GROUPS[x.group], 'Group is not known.'); if (S.ledgers[id].sys) need(!x.group && !x.name, 'System ledgers cannot be renamed or moved.'); if (x.gstin) need(C.gstinOK(x.gstin), 'The GSTIN fails its check digit.'); }, apply: (S, a, e) => { const { id, ...x } = a, l = S.ledgers[id]; if (x.bankAc && l.bankAc && x.bankAc !== l.bankAc) (l.bankChanges = l.bankChanges || []).push({ from: l.bankAc, to: x.bankAc, at: e.at, by: e.by }); Object.assign(l, x); } },
    'voucher.submit': { min: 1, ai: true, check: (S, a) => checkVoucher(S, a), apply: (S, a, e) => { setVoucher(S, a, e); } },
    'voucher.amend': { min: 1, check: (S, a) => { const v = need(S.vouchers[a.id], 'Voucher not found.'); need(v.status === 'pending' || v.status === 'returned', 'Only an entry that is not yet posted can be changed. Reverse a posted entry instead.'); checkVoucher(S, a.voucher); need(a.reason, 'Say why the entry is changing.'); },
      apply: (S, a, e) => { const v = S.vouchers[a.id]; v.history.push({ at: e.at, by: e.by, what: 'Changed', maker: v.by, reason: a.reason, before: { date: v.date, type: v.type, lines: v.lines, narr: v.narr, gst: v.gst, tds: v.tds } }); for (const k of ['type', 'date', 'lines', 'narr', 'party', 'gst', 'tds', 'flags', 'checks', 'conf', 'mode']) if (k in a.voucher) v[k] = a.voucher[k]; v.by = e.by; v.status = 'pending'; v.approvals = []; v.steps = steps(S, v); } },
    'voucher.approve': { min: 2, check: (S, a, by) => { const v = need(S.vouchers[a.id], 'Voucher not found.'); const why = canApprove(S, v, by); if (why) die(why); if (S.lockedTo && v.date <= S.lockedTo) die(`Books are locked up to ${C.nice(S.lockedTo)}.`); if (v.reverses) need(!S.vouchers[v.reverses].reversedBy, 'That entry has already been reversed.'); },
      apply: (S, a, e) => { const v = S.vouchers[a.id]; v.approvals.push({ by: e.by, at: e.at, note: a.note || '', step: v.steps[v.approvals.length] }); if (v.approvals.length === v.steps.length) post(S, v); } },
    'voucher.return': { min: 2, check: (S, a) => { const v = need(S.vouchers[a.id], 'Voucher not found.'); need(v.status === 'pending', 'Only a waiting entry can be sent back.'); need(a.reason, 'Say what needs fixing.'); }, apply: (S, a, e) => { const v = S.vouchers[a.id]; v.status = a.drop ? 'rejected' : 'returned'; v.history.push({ at: e.at, by: e.by, what: a.drop ? 'Rejected' : 'Sent back', reason: a.reason }); } },
    'voucher.reverse': { min: 2, check: (S, a) => { const v = need(S.vouchers[a.id], 'Voucher not found.'); need(live(v), 'Only a posted entry can be reversed.'); need(!v.reversedBy && !Object.values(S.vouchers).some(x => x.reverses === a.id && x.status === 'pending'), 'A reversal already exists for this entry.'); need(a.reason, 'Say why it is being reversed.'); need(iso(a.date), 'Reversal date is not valid.'); need(a.date >= v.date, 'The reversal cannot be dated before the original entry.'); if (S.lockedTo && a.date <= S.lockedTo) die(`Books are locked up to ${C.nice(S.lockedTo)}.`); },
      apply: (S, a, e) => { const v = S.vouchers[a.id]; setVoucher(S, { type: v.type, date: a.date, lines: v.lines.map(l => ({ ...l, a: -l.a })), narr: `Reversal of ${v.no}: ${a.reason}`, party: v.party, reverses: v.id, mode: v.mode, flags: [{ sev: 'medium', msg: `Reverses ${v.no}` }] }, e); } },
    // Migration: one approved batch, posted together. AI and juniors cannot run it.
    'import.batch': { min: 3, check: (S, a) => { need(a.name, 'Name the import.'); const T = { ...S, ledgers: { ...S.ledgers } }; for (const l of a.ledgers || []) { need(l.id && !T.ledgers[l.id], `Ledger ${l.name} already exists.`); need(GROUPS[l.group], `Group "${l.group}" is not known.`); need(Number.isInteger(l.open || 0), 'Opening balance is not valid.'); T.ledgers[l.id] = l; } for (const k in a.opens || {}) { need(S.ledgers[k], `Ledger ${k} does not exist.`); need(!S.ledgers[k].open, `${S.ledgers[k].name} already has an opening balance.`); need(Number.isInteger(a.opens[k]), 'Opening balance is not valid.'); } const ot = (a.ledgers || []).reduce((t, l) => t + (l.open || 0), 0) + Object.values(a.opens || {}).reduce((t, x) => t + x, 0); need(!ot, `Opening balances do not agree: debits and credits differ by ₹${Math.abs(ot) / 100}.`); need(!ot && (!S.lockedTo || !(a.ledgers || []).some(l => l.open)), 'Books are locked, so opening balances cannot be added.'); (a.vouchers || []).forEach((v, i) => { try { checkVoucher(T, v); if (v.undoes != null) { const o = a.vouchers[v.undoes], sg = (y, k) => y.lines.map(l => l.l + '|' + l.a * k).sort().join(); need(Number.isInteger(v.undoes) && o && o !== v && o.undoes == null && sg(o, 1) === sg(v, -1) && a.vouchers.filter(y => y.undoes === v.undoes).length === 1, 'It does not exactly undo the entry it names.'); } } catch (x) { die(`Row ${i + 1} (${v.date} ${v.party || v.narr || ''}): ${x.message}`); } }); },
      apply: (S, a, e) => { for (const l of a.ledgers || []) { const { id, ...x } = l; S.ledgers[id] = { open: 0, ...x }; } for (const k in a.opens || {}) S.ledgers[k].open = a.opens[k]; S.batches[e.seq] = { name: a.name, at: e.at, by: e.by, ledgers: (a.ledgers || []).map(l => l.id), opens: Object.keys(a.opens || {}), n: (a.vouchers || []).length, control: a.control || null }; (a.vouchers || []).forEach((v, ix) => { const o = setVoucher(S, { ...v, ix }, e); o.src = a.name; o.steps = []; o.approvals = [{ by: e.by, at: e.at, note: 'Approved with import ' + a.name, step: 3 }]; post(S, o); }); (a.vouchers || []).forEach((v, ix) => { if (v.undoes != null) { const x = `V${e.seq}.${ix}`, y = `V${e.seq}.${v.undoes}`; S.vouchers[x].reverses = y; S.vouchers[y].reversedBy = x; } }); } },
    // Migration rollback: allowed only while nothing else depends on the batch. The entries stay visible, marked as rolled back.
    'import.undo': { min: 4, check: (S, a) => { const b = need(S.batches[a.seq], 'Import not found.'); need(!b.undone, 'This import was already rolled back.'); need(a.reason, 'Say why the import is being rolled back.'); const mine = `V${a.seq}.`, led = new Set(b.ledgers), all = Object.values(S.vouchers); need(!all.some(v => v.id.startsWith(mine) && S.lockedTo && v.date <= S.lockedTo), 'The period is locked. Unlock it first.'); const u = all.find(v => !v.id.startsWith(mine) && !['rejected', 'rolled back'].includes(v.status) && (v.lines.some(l => led.has(l.l)) || (v.reverses || '').startsWith(mine))); if (u) die(`${u.no || 'A waiting entry'} already uses data from this import. Reverse it first.`); need(!Object.values(S.orders).some(o => led.has(o.party)) && !b.ledgers.some(l => S.stmt[l]), 'An order or a bank statement already uses a ledger from this import.'); },
      apply: (S, a, e) => { const b = S.batches[a.seq], mine = `V${a.seq}.`; for (const v of Object.values(S.vouchers)) if (v.id.startsWith(mine)) { v.status = 'rolled back'; v.history.push({ at: e.at, by: e.by, what: 'Rolled back with the import', reason: a.reason }); } b.ledgers.forEach(l => { delete S.ledgers[l]; }); b.opens.forEach(k => { S.ledgers[k].open = 0; }); b.undone = { at: e.at, by: e.by, reason: a.reason }; } },
    'period.lock': { min: 3, check: (S, a) => { need(iso(a.to), 'Lock date is not valid.'); need(a.to > S.lockedTo, 'Books are already locked beyond that date.'); const p = S.order.map(i => S.vouchers[i]).filter(v => v.status === 'pending' && v.date <= a.to).length; if (p) die(`${p} entries dated on or before ${C.nice(a.to)} still wait for approval.`); }, apply: (S, a) => { S.lockedTo = a.to; } },
    'period.unlock': { min: 4, check: (S, a) => { need(a.to === '' || iso(a.to), 'Date is not valid.'); need(a.to < S.lockedTo, 'Choose a date before the current lock.'); need(a.reason, 'Say why the period is being reopened.'); }, apply: (S, a) => { S.lockedTo = a.to; } },
    'doc.add': { min: 1, ai: true, check: (S, a) => { need(/^[0-9a-f]{64}$/.test(a.id), 'File fingerprint is missing.'); need(a.name, 'File name is missing.'); need(!S.docs[a.id], 'This exact file has already been uploaded.'); }, apply: (S, a, e) => { const { id, ...x } = a; S.docs[id] = { ...x, by: e.by, at: e.at }; } },
    'doc.link': { min: 1, ai: true, check: (S, a) => { need(S.docs[a.doc], 'File not found.'); const v = need(S.vouchers[a.voucher], 'Voucher not found.'); need(!v.doc, 'This entry already has a file.'); }, apply: (S, a) => { S.vouchers[a.voucher].doc = a.doc; } },
    'bank.import': { min: 1, ai: true, check: (S, a) => { const l = need(S.ledgers[a.ledger], 'Bank ledger not found.'); need(l.group === 'Bank accounts', 'Choose a bank ledger.'); need(a.lines && a.lines.length, 'The statement has no lines.'); const have = new Set((S.stmt[a.ledger] || []).map(x => x.id)); need(a.lines.some(x => !have.has(x.id)), 'Every line in this statement was already imported.'); a.lines.forEach(x => need(x.id && iso(x.date) && Number.isInteger(x.a), 'A statement line is not valid.')); },
      apply: (S, a) => { const t = S.stmt[a.ledger] = S.stmt[a.ledger] || [], have = new Set(t.map(x => x.id)); a.lines.forEach(x => { if (!have.has(x.id)) { t.push({ ...x }); have.add(x.id); } }); t.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : x.i - y.i); } },
    'bank.match': { min: 1, check: (S, a) => { need((S.stmt[a.ledger] || []).some(x => x.id === a.line), 'Statement line not found.'); a.vouchers.forEach(v => need(S.vouchers[v], 'Voucher not found.')); }, apply: (S, a) => { S.bank[a.line] = a.vouchers; } },
    'gstr2b.import': { min: 1, ai: true, check: (S, a) => { need(/^\d{6}$/.test(a.period), 'Period is not valid.'); need(Array.isArray(a.rows), 'No rows.'); }, apply: (S, a) => { S.gstr2b = S.gstr2b.filter(r => r.period !== a.period).concat(a.rows); } },
    // What was actually filed. A filed record is never overwritten: a second one is kept as the next version.
    'filed.record': { min: 2, check: (S, a) => { need(['GSTR-1', 'GSTR-3B'].includes(a.form), 'Form is not known.'); need(/^\d{6}$/.test(a.period), 'Period is not valid.'); need(a.data, 'No figures.'); }, apply: (S, a, e) => { const k = a.form + '|' + a.period; (S.filed[k] = S.filed[k] || []).push({ data: a.data, arn: a.arn || '', on: a.on || '', by: e.by, at: e.at }); } },
    'portal.ledger': { min: 1, ai: true, check: (S, a) => need(['cash', 'credit', 'liability', '26as', 'ais'].includes(a.kind), 'Ledger kind is not known.'), apply: (S, a) => { const yrs = new Set(a.kind === 'ais' ? a.rows.map(r => r.fy) : []); S.portal[a.kind] = a.kind === 'ais' ? (S.portal.ais || []).filter(r => !yrs.has(r.fy)).concat(a.rows) : a.rows; } },
    'inputs3b.set': { min: 2, check: (S, a) => need(/^\d{6}$/.test(a.period), 'Period is not valid.'), apply: (S, a) => { S.inputs3b[a.period] = { ...(S.inputs3b[a.period] || {}), ...a.data }; } },
    'issue.note': { min: 1, check: (S, a) => { need(a.key, 'Issue is missing.'); need(['open', 'explained', 'following up', 'fixed'].includes(a.status), 'Status is not known.'); need(a.status === 'open' || a.note, 'Add a note that explains the decision.'); }, apply: (S, a, e) => { (S.issues[a.key] = S.issues[a.key] || []).push({ status: a.status, note: a.note || '', by: e.by, at: e.at }); } },
    'signoff': { min: 3, check: (S, a) => { need(a.form && a.period, 'Return is missing.'); need(a.hash, 'Return figures are missing.'); if (a.criticals) need(a.reason, `${a.criticals} critical warnings are open. Give the reason for signing off anyway.`); }, apply: (S, a, e) => { (S.signoffs[a.form + '|' + a.period] = S.signoffs[a.form + '|' + a.period] || []).push({ ...a, by: e.by, at: e.at }); } },
    'asset.add': { min: 1, check: (S, a) => { need(a.id && !S.assets[a.id], 'Asset already exists.'); need(a.name && iso(a.date) && Number.isInteger(a.cost) && a.cost > 0, 'Asset needs a name, date and cost.'); }, apply: (S, a) => { const { id, ...x } = a; S.assets[id] = x; } },
    'order.add': { min: 1, check: (S, a) => { need(a.id && !S.orders[a.id], 'That order number already exists.'); need(S.ledgers[a.party], 'Supplier not found.'); need(iso(a.date), 'Order date is not valid.'); need(a.items && a.items.length && a.items.every(i => i.desc && i.qty > 0 && i.rate >= 0), 'Each item needs a description, quantity and rate.'); }, apply: (S, a, e) => { const { id, ...x } = a; S.orders[id] = { ...x, by: e.by, received: [] }; } },
    'order.receive': { min: 1, check: (S, a, by) => { const o = need(S.orders[a.id], 'Order not found.'); need(iso(a.date), 'Receipt date is not valid.'); need(!S.settings.segregation || o.by !== by, 'The person who raised the order cannot also record its receipt.'); a.items.forEach(i => need(o.items[i.ix] && i.qty > 0, 'Received quantity is not valid.')); }, apply: (S, a, e) => { S.orders[a.id].received.push({ date: a.date, items: a.items, note: a.note || '', by: e.by }); } },
    // A new version of a rule, added by a person with its source. Earlier versions stay; nothing is overwritten.
    'rule.add': { min: 4, check: (S, a) => { need(a.topic && a.text, 'Rule and wording are needed.'); need(iso(a.from), 'Effective date is not valid.'); need(a.prov, 'Give the provision.'); need(a.src, 'Give the notification or official source.'); need(['official', 'proposed', 'confirm'].includes(a.st), 'Say whether it is notified or proposed.'); }, apply: (S, a, e) => { S.rules.push({ ...a, by: e.by, at: e.at }); } },
    'budget.set': { min: 3, check: (S, a) => need(S.ledgers[a.ledger] && Number.isInteger(a.amount), 'Budget is not valid.'), apply: (S, a) => { S.budgets[a.fy + '|' + a.ledger] = a.amount; } }
  };

  const allowed = (S, cmd, by) => {
    const c = CMD[cmd]; if (!c) return `Unknown command ${cmd}.`; if (c.first) return '';
    const u = S.users[by]; if (!u || u.off) return 'You do not have access to this company.';
    if (u.ai) return c.ai ? '' : 'AI employees cannot do this. A person must.';
    return LEVEL[u.role] >= c.min ? '' : `Your role (${ROLE[u.role]}) cannot do this.`;
  };
  const seal = (e, prev) => sha256(prev + canon([e.seq, e.at, e.by, e.cmd, e.args]));
  const applyEvent = (S, e) => { CMD[e.cmd].apply(S, JSON.parse(JSON.stringify(e.args)), e); S.log.push(e); S.hash = e.hash; S.rev = e.seq; };
  // Validate and append. `at` is passed in so that server time, not the caller's clock, is recorded.
  const exec = (S, cmd, args, by, at) => {
    const no = allowed(S, cmd, by); if (no) die(no);
    args = JSON.parse(JSON.stringify(args || {})); CMD[cmd].check(S, args, by);
    const e = { seq: S.log.length + 1, at: at || new Date().toISOString(), by, cmd, args }; e.prev = S.hash; e.hash = seal(e, S.hash);
    applyEvent(S, e); return e;
  };
  // Rebuild from a stored log. Refuses a log whose chain does not hold.
  const replay = log => { const S = fresh(); let prev = S.hash; log.forEach((e, i) => { if (e.seq !== i + 1 || e.prev !== prev || seal(e, prev) !== e.hash) die(`The audit chain breaks at entry ${i + 1}. This log was changed outside the system.`); applyEvent(S, e); prev = e.hash; }); return S; };
  const verify = log => { let prev = '0'.repeat(64); for (let i = 0; i < log.length; i++) { const e = log[i]; if (e.seq !== i + 1 || e.prev !== prev || seal(e, prev) !== e.hash) return { ok: false, at: i + 1 }; prev = e.hash; } return { ok: true, n: log.length, hash: prev }; };

  const vouchers = (S, f) => { const o = []; for (const id of S.order) { const v = S.vouchers[id]; if (!f || f(v)) o.push(v); } return o; };
  const posted = S => vouchers(S, live);
  const slug = (S, name) => { const b = C.norm(name).replace(/%/g, '').slice(0, 24) || 'ledger'; let k = b, i = 2; while (S.ledgers[k]) k = b + i++; return k; };
  G.Store = { sha256, sha256b, canon, fresh, exec, replay, verify, allowed, canApprove, nextStep, steps, vouchers, posted, slug, live, LEVEL, ROLE, GROUPS, VT, SYS, CMD, iso };
})(globalThis);
