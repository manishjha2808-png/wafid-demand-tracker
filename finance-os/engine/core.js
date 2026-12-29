/* Shared helpers: money, dates, identity-number checks, CSV, register definitions.
   Plain script: defines globalThis.Core. Loaded by the page and by the Node tests. */
(function (G) {
  'use strict';
  const num = v => {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    if (v == null) return 0;
    let s = String(v).trim(); if (!s) return 0;
    const neg = /^\(.*\)$/.test(s) || /-$/.test(s) || /^-/.test(s);
    s = s.replace(/[^0-9.]/g, '');
    const n = parseFloat(s); return isFinite(n) ? (neg ? -n : n) : 0;
  };
  // Half-up rounding that survives binary drift (1.005 -> 1.01); symmetric for negatives.
  const r2 = n => { const s = n < 0 ? -1 : 1; return s * Math.round((Math.abs(n) + 1e-9) * 100) / 100 || 0; };
  const r0 = n => { const s = n < 0 ? -1 : 1; return s * Math.round(Math.abs(n) + 1e-9) || 0; };
  const up = s => String(s == null ? '' : s).trim().toUpperCase();

  // ---------- dates: stored as ISO yyyy-mm-dd strings ----------
  const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
  const pad = n => String(n).padStart(2, '0');
  const mk = (y, m, d) => {
    if (y < 100) y += 2000;
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : '';
  };
  const toISO = v => {
    if (v == null || v === '') return '';
    if (v instanceof Date) return isNaN(v) ? '' : mk(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
    if (typeof v === 'number') { // Excel serial
      if (v > 20000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5); return d.toISOString().slice(0, 10); }
      return '';
    }
    const s = String(v).trim(); let m;
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return mk(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})$/))) return mk(+m[3], +m[2], +m[1]); // Indian order: day first
    if ((m = s.match(/^(\d{1,2})[-/. ]?([A-Za-z]{3})[a-z]*[-/. ,]*(\d{2,4})$/)) && MON[up(m[2])]) return mk(+m[3], MON[up(m[2])], +m[1]);
    if (/^\d{5}$/.test(s)) return toISO(+s);
    return '';
  };
  const dmy = iso => iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : '';
  const ddmmyyyy = iso => iso ? iso.slice(8, 10) + iso.slice(5, 7) + iso.slice(0, 4) : '';
  const D = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  const days = (a, b) => Math.round((D(b) - D(a)) / 864e5);
  const addDays = (iso, n) => new Date(D(iso) + n * 864e5).toISOString().slice(0, 10);
  const monthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  // GST period "MMYYYY"
  const periodOf = iso => iso ? iso.slice(5, 7) + iso.slice(0, 4) : '';
  const perKey = p => +(p.slice(2) + p.slice(0, 2));
  const perAdd = (p, n) => { const t = +p.slice(2) * 12 + (+p.slice(0, 2) - 1) + n; return pad(t % 12 + 1) + Math.floor(t / 12); };
  const perStart = p => `${p.slice(2)}-${p.slice(0, 2)}-01`;
  const perEnd = p => monthEnd(+p.slice(2), +p.slice(0, 2));
  const fyOf = iso => { const y = +iso.slice(0, 4), m = +iso.slice(5, 7); return m >= 4 ? y : y - 1; }; // starting year
  const fyLabel = y => `${y}-${pad((y + 1) % 100)}`;
  const fyPeriods = y => Array.from({ length: 12 }, (_, i) => perAdd('04' + y, i));
  const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const perLabel = p => MN[+p.slice(0, 2) - 1] + ' ' + p.slice(2);
  const nice = iso => iso ? `${+iso.slice(8, 10)} ${MN[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}` : '';

  // ---------- identity numbers ----------
  const C36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const gstinCheck = s14 => { // mod-36 Luhn used by GSTN
    let sum = 0;
    for (let i = 0; i < 14; i++) { const p = C36.indexOf(s14[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + p % 36; }
    return C36[(36 - sum % 36) % 36];
  };
  const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z][0-9A-Z][0-9A-Z]$/;
  const gstinOK = g => GSTIN_RE.test(g) && !!STATES[g.slice(0, 2)] && gstinCheck(g.slice(0, 14)) === g[14];
  const PAN_RE = /^[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]$/;
  const TAN_RE = /^[A-Z]{4}\d{5}[A-Z]$/;
  const panOK = p => PAN_RE.test(p);
  const STATES = { '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '96': 'Other Country', '97': 'Other Territory' };
  const stateCode = v => {
    let s = up(v); if (!s) return '';
    const m = s.match(/^(\d{1,2})(?!\d)/); if (m) { const c = pad(+m[1]); return STATES[c] ? c : ''; }
    s = s.replace(/[^A-Z]/g, '').replace('AND', '');
    for (const k in STATES) if (STATES[k].toUpperCase().replace(/[^A-Z]/g, '').replace('AND', '') === s) return k;
    return '';
  };

  // ---------- CSV ----------
  const parseCSV = text => {
    text = text.replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/, 1)[0];
    const sep = [',', '\t', ';', '|'].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && cell === '') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(x => String(x).trim() !== ''));
  };
  // Leading = + - @ in text cells are neutralised so an exported party name cannot run as a formula.
  const csvCell = v => { let s = v == null ? '' : String(v); if (typeof v !== 'number' && /^[=+\-@\t]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const toCSV = rows => rows.map(r => r.map(csvCell).join(',')).join('\r\n');

  // ---------- registers ----------
  // t: text | up (upper-case) | num | date | state | yn | period | a list of choices. a: header aliases.
  const F = (k, label, t, a = '', hint = '') => ({ k, label, t: t || 'text', a: a ? a.split('|') : [], hint });
  const REG = {
    sales: { name: 'Sales register', keyCols: ['docNo', 'docDate', 'party', 'taxable'], cols: [
      F('docType', 'Document type', ['Invoice', 'Credit note', 'Debit note', 'Advance received', 'Advance adjusted'], 'type|voucher type|doc type'),
      F('docNo', 'Document no.', 'text', 'invoice no|invoice number|bill no|voucher no|note number|inv no|document number'),
      F('docDate', 'Document date', 'date', 'invoice date|date|note date|inv date|bill date'),
      F('period', 'Return period', 'period', 'tax period|filing period', 'Leave blank to use the document month'),
      F('party', 'Customer', 'text', 'party name|customer name|receiver name|buyer|name of recipient'),
      F('gstin', 'Customer GSTIN', 'up', 'gstin/uin|gstin|gstin/uin of recipient|party gstin|gst no|gstin no'),
      F('supply', 'Supply type', ['Auto', 'B2B', 'SEZ with tax', 'SEZ under LUT', 'Deemed export', 'Export with tax', 'Export under LUT', 'B2C'], 'invoice type|sale type'),
      F('category', 'Tax category', ['Taxable', 'Nil rated', 'Exempt', 'Non-GST'], 'taxability'),
      F('rcm', 'Reverse charge', 'yn', 'rcm|reverse charge applicable'),
      F('pos', 'Place of supply', 'state', 'pos|place of supply (state)|state'),
      F('hsn', 'HSN / SAC', 'text', 'hsn|sac|hsn code|hsn/sac|hsn/sac code'), F('desc', 'Description', 'text', 'item|item name|product|particulars'),
      F('uqc', 'Unit (UQC)', 'up', 'uom|unit|uqc'), F('qty', 'Quantity', 'num', 'qty|total quantity'),
      F('taxable', 'Taxable value', 'num', 'taxable amount|taxable|assessable value|basic amount'), F('rate', 'GST rate %', 'num', 'rate|gst rate|tax rate|gst%'),
      F('igst', 'IGST', 'num', 'integrated tax|igst amount|integrated tax amount'), F('cgst', 'CGST', 'num', 'central tax|cgst amount|central tax amount'),
      F('sgst', 'SGST / UTGST', 'num', 'sgst|state tax|sgst amount|state/ut tax amount|utgst'), F('cess', 'Cess', 'num', 'cess amount'),
      F('docValue', 'Document value', 'num', 'invoice value|total|invoice amount|gross total|note value'),
      F('origNo', 'Original invoice no.', 'text', 'original invoice|against invoice'), F('origDate', 'Original invoice date', 'date', ''),
      F('port', 'Port code', 'up', ''), F('sbNo', 'Shipping bill no.', 'text', 'shipping bill number'), F('sbDate', 'Shipping bill date', 'date', ''),
      F('eco', 'E-commerce GSTIN', 'up', 'e-commerce gstin|ecommerce gstin'), F('ecoType', 'E-commerce type', ['', 'TCS (sec 52)', 'Sec 9(5)'], ''),
      F('status', 'Status', ['Active', 'Cancelled'], '')] },
    purchases: { name: 'Purchase register', keyCols: ['docNo', 'docDate', 'party', 'taxable'], cols: [
      F('docType', 'Document type', ['Invoice', 'Credit note', 'Debit note'], 'type|voucher type|doc type'),
      F('docNo', 'Document no.', 'text', 'invoice no|supplier invoice no|bill no|invoice number|inv no|supplier invoice number|document number|boe no'),
      F('docDate', 'Document date', 'date', 'invoice date|date|supplier invoice date|bill date|boe date'),
      F('period', 'Return period', 'period', 'tax period|itc period', 'Month in which you claim the credit'),
      F('party', 'Supplier', 'text', 'party name|supplier name|vendor|vendor name'), F('gstin', 'Supplier GSTIN', 'up', 'gstin|gstin of supplier|vendor gstin|gstin/uin|party gstin'),
      F('source', 'Source', ['Domestic', 'Reverse charge', 'Import of goods', 'Import from SEZ', 'Import of services', 'ISD'], 'purchase type'),
      F('category', 'Tax category', ['Taxable', 'Nil / exempt / composition', 'Non-GST'], 'taxability'),
      F('pos', 'Place of supply', 'state', 'pos|state'), F('hsn', 'HSN / SAC', 'text', 'hsn|sac|hsn/sac'), F('desc', 'Description', 'text', 'item|particulars'),
      F('taxable', 'Taxable value', 'num', 'taxable amount|taxable|basic amount'), F('rate', 'GST rate %', 'num', 'rate|gst rate|tax rate'),
      F('igst', 'IGST', 'num', 'integrated tax|igst amount'), F('cgst', 'CGST', 'num', 'central tax|cgst amount'), F('sgst', 'SGST / UTGST', 'num', 'sgst|state tax|sgst amount'), F('cess', 'Cess', 'num', 'cess amount'),
      F('docValue', 'Document value', 'num', 'invoice value|total|invoice amount'),
      F('itc', 'Credit type', ['Inputs', 'Input services', 'Capital goods', 'Blocked 17(5)', 'No credit'], 'itc|itc eligibility|eligibility'),
      F('paidDate', 'Paid on', 'date', 'payment date')] },
    deductions: { name: 'TDS / TCS register', keyCols: ['party', 'pan', 'code', 'amount'], cols: [
      F('party', 'Deductee / collectee', 'text', 'name|vendor|employee|party name|deductee name'), F('pan', 'PAN', 'up', 'pan no|pan of deductee|pan number'),
      F('code', 'Payment code', 'text', 'section code|nature of payment|section', 'New 4-digit code; old sections such as 194C are converted'),
      F('ptype', 'Party type', ['Company', 'Individual', 'HUF', 'Firm', 'AOP', 'Co-operative society', 'Body of individuals', 'Artificial person', 'Others'], 'status|deductee type'),
      F('date', 'Paid / credited on', 'date', 'date|payment date|date of payment|credit date'), F('amount', 'Amount', 'num', 'amount paid|gross amount|amount paid/credited|payment'),
      F('rate', 'Rate % override', 'num', 'rate|tds rate', 'Leave blank to use the chart'), F('tax', 'Tax deducted', 'num', 'tds|tds amount|tax|tcs amount', 'Leave blank to compute'),
      F('dedDate', 'Deducted on', 'date', 'date of deduction'), F('challan', 'Challan ref.', 'text', 'challan no|challan', 'Matches the ref in the challan register'),
      F('flag', 'Reason code', ['', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'K', 'N', 'O', 'P', 'Q', 'S', 'T', 'Y', 'Z'], 'remark|reason'), F('cert', 'Certificate no.', 'text', 'ldc no'),
      F('country', 'Country code', 'text', 'country'), F('remit', 'Nature of remittance', 'text', ''), F('grossUp', 'Grossed up', 'yn', ''), F('dtaa', 'DTAA rate', 'yn', 'treaty'),
      F('tin', 'Foreign tax ID', 'text', 'tin'), F('address', 'Foreign address', 'text', 'address'), F('email', 'E-mail', 'text', ''), F('phone', 'Phone', 'text', ''),
      F('nonRes', 'Non-resident (TCS)', 'yn', ''), F('pe', 'PE in India (TCS)', 'yn', ''), F('oldRegime', 'Opted out of new regime', 'yn', '')] },
    challans: { name: 'Tax challans', keyCols: ['ref', 'date', 'tax'], cols: [
      F('ref', 'Challan ref.', 'text', 'reference|challan ref'), F('form', 'For form', ['140', '138', '144', '143'], 'form|return'), F('bsr', 'BSR code', 'text', 'bsr'), F('date', 'Deposit date', 'date', 'date|challan date'),
      F('serial', 'Challan serial', 'text', 'serial|challan no|challan serial no'), F('tax', 'Tax', 'num', 'income tax|tds'), F('interest', 'Interest', 'num', ''), F('fee', 'Fee', 'num', 'late fee'), F('other', 'Penalty / other', 'num', 'other|penalty'),
      F('minor', 'Minor head', ['200', '400', '100'], '')] },
    gulf: { name: 'Gulf VAT register', keyCols: ['country', 'docNo', 'docDate', 'net'], cols: [
      F('country', 'Country', ['UAE', 'Saudi Arabia', 'Bahrain', 'Oman'], ''), F('kind', 'Entry', ['Sale', 'Sale credit note', 'Purchase', 'Purchase credit note'], 'type|document type'),
      F('docNo', 'Document no.', 'text', 'invoice no|invoice number'), F('docDate', 'Document date', 'date', 'invoice date|date'), F('party', 'Party', 'text', 'customer|supplier|party name'), F('trn', 'Party TRN / VAT no.', 'text', 'trn|vat no|vat number'),
      F('treatment', 'VAT treatment', ['Standard', 'Zero rated', 'Export', 'Exempt', 'Reverse charge', 'Import paid at customs', 'Import deferred', 'Citizens (KSA)', 'Tourist refund (UAE)', 'Intra-GCC', 'Domestic reverse charge', 'Out of scope'], 'tax treatment|treatment|tax code'),
      F('emirate', 'Emirate (UAE)', ['', 'Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah'], 'emirate'),
      F('net', 'Net amount', 'num', 'amount|taxable amount|taxable value'), F('vat', 'VAT', 'num', 'vat amount|tax', 'Leave blank to compute at the standard rate'),
      F('claim', 'Input VAT recoverable', 'yn', 'recoverable', 'Purchases only; blank means yes'), F('capital', 'Fixed asset', 'yn', 'capital')] }
  };
  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9%]/g, '');
  const clean = (col, v) => {
    if (Array.isArray(col.t)) {
      const s = String(v == null ? '' : v).trim(); if (!s) return col.t[0];
      const n = norm(s), hit = col.t.find(o => norm(o) === n); if (hit != null) return hit;
      const a = ALIAS[col.k] && ALIAS[col.k][n]; if (a) return a;
      return s; // keep the unknown text; validation reports it
    }
    if (col.t === 'num') return v === '' || v == null ? '' : num(v);
    if (col.t === 'date') { const d = toISO(v); return d || (v ? String(v).trim() : ''); }
    if (col.t === 'state') return stateCode(v) || (v ? String(v).trim() : '');
    if (col.t === 'yn') return v === true || /^(y|yes|true|1)$/i.test(String(v == null ? '' : v).trim()) ? 'Y' : (v === '' || v == null ? '' : 'N');
    if (col.t === 'period') { const s = String(v == null ? '' : v).trim(); if (/^\d{6}$/.test(s)) return s; if (/^\d{5}$/.test(s)) return '0' + s; const d = toISO(v) || toISO('01-' + s); return d ? periodOf(d) : ''; }
    if (col.t === 'up') return up(v).replace(/\s+/g, '');
    return v == null ? '' : String(v).trim();
  };
  const ALIAS = {
    docType: { inv: 'Invoice', sales: 'Invoice', sale: 'Invoice', purchase: 'Invoice', taxinvoice: 'Invoice', c: 'Credit note', cn: 'Credit note', cdn: 'Credit note', crn: 'Credit note', d: 'Debit note', dn: 'Debit note', dbn: 'Debit note', advance: 'Advance received' },
    supply: { r: 'Auto', regular: 'Auto', regularb2b: 'B2B', sezsupplieswithpayment: 'SEZ with tax', sezsupplieswithoutpayment: 'SEZ under LUT', sezwp: 'SEZ with tax', sezwop: 'SEZ under LUT', deemedexp: 'Deemed export', wpay: 'Export with tax', wopay: 'Export under LUT', expwp: 'Export with tax', expwop: 'Export under LUT' },
    category: { nil: 'Nil rated', nongst: 'Non-GST', exempted: 'Exempt', composition: 'Nil / exempt / composition' },
    source: { rcm: 'Reverse charge', import: 'Import of goods', importservices: 'Import of services', sez: 'Import from SEZ', local: 'Domestic', interstate: 'Domestic' },
    itc: { yes: 'Inputs', eligible: 'Inputs', input: 'Inputs', inputservice: 'Input services', capital: 'Capital goods', ineligible: 'Blocked 17(5)', blocked: 'Blocked 17(5)', no: 'No credit' },
    country: { ae: 'UAE', unitedarabemirates: 'UAE', ksa: 'Saudi Arabia', saudi: 'Saudi Arabia', sa: 'Saudi Arabia', bh: 'Bahrain', om: 'Oman' }
  };
  // rows: 2-D array whose header may sit below a title block. Returns {records, unmapped, headerRow}.
  const readTable = (reg, rows) => {
    const cols = REG[reg].cols, idx = {};
    cols.forEach(c => { [c.label, c.k, ...c.a].forEach(x => { const n = norm(x); if (n && !(n in idx)) idx[n] = c; }); });
    let best = -1, hits = 0;
    rows.slice(0, 15).forEach((r, i) => { const h = new Set(r.map(x => idx[norm(x)]).filter(Boolean)).size; if (h > hits) { hits = h; best = i; } });
    if (hits < 3) return { records: [], unmapped: [], headerRow: -1 };
    const used = new Set(), map = rows[best].map(x => { const c = idx[norm(x)]; if (c && !used.has(c.k)) { used.add(c.k); return c; } return null; });
    const unmapped = rows[best].filter((x, i) => !map[i] && String(x || '').trim());
    const records = [];
    for (const r of rows.slice(best + 1)) {
      if (/^(grand )?total/i.test(String(r.find(x => String(x == null ? '' : x).trim()) || '').trim())) continue;
      const o = {}; cols.forEach(c => { o[c.k] = clean(c, ''); });
      let any = false;
      map.forEach((c, i) => { if (c && r[i] != null && String(r[i]).trim() !== '') { o[c.k] = clean(c, r[i]); any = true; } });
      if (any) records.push(o);
    }
    return { records, unmapped, headerRow: best };
  };
  const blank = reg => Object.fromEntries(REG[reg].cols.map(c => [c.k, clean(c, '')]));
  const make = (reg, o) => { const b = blank(reg); REG[reg].cols.forEach(c => { if (c.k in o) b[c.k] = clean(c, o[c.k]); }); return b; };
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const group = (a, f) => { const m = new Map(); for (const x of a) { const k = f(x); let g = m.get(k); if (!g) m.set(k, g = []); g.push(x); } return m; };

  // Lakh and crore grouping for amounts inside sentences: ₹184000 becomes ₹1,84,000. Text that is already grouped is left alone.
  const inr = s => s.replace(/₹(-?)(\d{4,})(?=(\.\d{1,2})?(?!\d|,\d))/g, (m, g, d) => '₹' + g + d.slice(0, -3).replace(/\B(?=(\d\d)+$)/g, ',') + ',' + d.slice(-3));
  // Lower-case the first letter only, and never of an abbreviation such as GST or RCM.
  const low = s => /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s, cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
  G.Core = { inr, low, cap, num, r2, r0, up, toISO, dmy, ddmmyyyy, days, addDays, monthEnd, today, periodOf, perKey, perAdd, perStart, perEnd, perLabel, fyOf, fyLabel, fyPeriods, nice, pad, gstinOK, gstinCheck, panOK, PAN_RE, TAN_RE, STATES, stateCode, parseCSV, toCSV, REG, readTable, blank, make, clean, norm, sum, group };
})(globalThis);
