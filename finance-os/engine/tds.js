/* TDS and TCS engine for the Income-tax Act 2025 (tax year 2026-27 onwards):
   payment codes, thresholds, interest, late fee and the Form 138 / 140 / 144 / 143 statement text file. */
(function (G) {
  'use strict';
  const C = G.Core, { num, r2, r0, sum, group, up } = C;
  // code: [old section, new section, name, rate individual/HUF, rate others, threshold type, single, aggregate]
  // threshold types: none | agg (whole amount once crossed) | month | either (single or aggregate) | excess (only the excess) | single
  const K = {
    1001: ['192', '392', 'Salary: State and other government', null, null, 'none'], 1002: ['192', '392', 'Salary: private employees', null, null, 'none'], 1003: ['192', '392', 'Salary: Union Government', null, null, 'none'],
    1004: ['192A', '392(7)', 'Provident fund balance', 10, 10, 'agg', 0, 50000], 1005: ['194D', '393(1) Sl. 1(i)', 'Insurance commission', 2, 10, 'agg', 0, 20000], 1006: ['194H', '393(1) Sl. 1(ii)', 'Commission or brokerage', 2, 2, 'agg', 0, 20000],
    1008: ['194I(a)', '393(1) Sl. 2(ii)(a)', 'Rent: plant and machinery', 2, 2, 'month', 0, 50000], 1009: ['194I(b)', '393(1) Sl. 2(ii)(b)', 'Rent: land, building, furniture', 10, 10, 'month', 0, 50000], 1011: ['194IC', '393(1) Sl. 3(ii)', 'Joint development agreement', 10, 10, 'none'],
    1012: ['194LA', '393(1) Sl. 3(iii)', 'Compulsory acquisition of property', 10, 10, 'agg', 0, 500000], 1013: ['194K', '393(1) Sl. 4(i)', 'Mutual fund income', 10, 10, 'agg', 0, 10000], 1014: ['194LBA', '393(1) Sl. 4(ii)', 'Business trust: interest', 10, 10, 'none'], 1015: ['194LBA', '393(1) Sl. 4(ii)', 'Business trust: dividend', 10, 10, 'none'], 1016: ['194LBA', '393(1) Sl. 4(ii)', 'Business trust: rent', 10, 10, 'none'],
    1017: ['194LBB', '393(1) Sl. 4(iii)', 'Investment fund income', 10, 10, 'none'], 1018: ['194LBC', '393(1) Sl. 4(iv)', 'Securitisation trust income', 10, 10, 'none'], 1019: ['193', '393(1) Sl. 5(i)', 'Interest on securities', 10, 10, 'agg', 0, 10000],
    1020: ['194A', '393(1) Sl. 5(ii)(a)', 'Bank interest: senior citizen', 10, 10, 'agg', 0, 100000], 1021: ['194A', '393(1) Sl. 5(ii)(b)', 'Bank interest: others', 10, 10, 'agg', 0, 50000], 1022: ['194A', '393(1) Sl. 5(iii)', 'Other interest', 10, 10, 'agg', 0, 10000],
    1023: ['194C', '393(1) Sl. 6(i)(a)', 'Contractor: individual or HUF', 1, 1, 'either', 30000, 100000], 1024: ['194C', '393(1) Sl. 6(i)(b)', 'Contractor: others', 2, 2, 'either', 30000, 100000], 1026: ['194J(a)', '393(1) Sl. 6(iii)(a)', 'Technical fees, call centre, film royalty', 2, 2, 'agg', 0, 50000], 1027: ['194J(b)', '393(1) Sl. 6(iii)(b)', 'Professional fees, royalty', 10, 10, 'agg', 0, 50000], 1028: ['194J(b)', '393(1) Sl. 6(iii)(b)', 'Director fees', 10, 10, 'none'],
    1029: ['194', '393(1) Sl. 7', 'Dividend', 10, 10, 'agg', 0, 10000], 1030: ['194DA', '393(1) Sl. 8(i)', 'Life insurance pay-out', 2, 2, 'agg', 0, 100000], 1031: ['194Q', '393(1) Sl. 8(ii)', 'Purchase of goods', 0.1, 0.1, 'excess', 0, 5000000], 1032: ['194P', '393(1) Sl. 8(iii)', 'Specified senior citizen', null, null, 'none'],
    1033: ['194R', '393(1) Sl. 8(iv)', 'Business benefit or perquisite', 10, 10, 'agg', 0, 20000], 1034: ['194R', '393(1) Sl. 8(iv) Note 6', 'Benefit in kind, tax paid by recipient', 0, 0, 'none'], 1035: ['194O', '393(1) Sl. 8(v)', 'E-commerce operator', 0.1, 0.1, 'agg', 0, 500000], 1037: ['194S', '393(1) Sl. 8(vi)', 'Virtual digital asset', 1, 1, 'agg', 0, 10000], 1038: ['194S', '393(1) Sl. 8(vi) Note 6', 'Virtual digital asset in kind', 0, 0, 'none'],
    1039: ['194E', '393(2) Sl. 1', 'Non-resident sportsperson or entertainer', 20, 20, 'none'], 1040: ['194LC', '393(2) Sl. 2', 'Foreign-currency loan interest (pre July 2023)', 5, 5, 'none'], 1041: ['194LC', '393(2) Sl. 3', 'Rupee bond interest (pre July 2023)', 5, 5, 'none'], 1042: ['194LC', '393(2) Sl. 4(a)', 'IFSC bond interest (Apr 2020 to Jun 2023)', 4, 4, 'none'], 1043: ['194LC', '393(2) Sl. 4(b)', 'IFSC bond interest (from July 2023)', 9, 9, 'none'], 1044: ['194LB', '393(2) Sl. 5', 'Infrastructure debt fund interest', 5, 5, 'none'],
    1045: ['194LBA', '393(2) Sl. 6(a)', 'Business trust: interest', 5, 5, 'none'], 1046: ['194LBA', '393(2) Sl. 6(b)', 'Business trust: dividend', 10, 10, 'none'], 1047: ['194LBA', '393(2) Sl. 7', 'Business trust: rent', 30, 35, 'none'], 1048: ['194LBB', '393(2) Sl. 8', 'Investment fund income', 30, 35, 'none'], 1049: ['194LBC', '393(2) Sl. 9', 'Securitisation trust income', 30, 35, 'none'], 1050: ['196A', '393(2) Sl. 10', 'Mutual fund units', 20, 20, 'none'],
    1051: ['196B', '393(2) Sl. 11', 'Offshore fund units', 10, 10, 'none'], 1052: ['196B', '393(2) Sl. 12', 'Offshore fund: long-term gains', 12.5, 12.5, 'none'], 1053: ['196C', '393(2) Sl. 13', 'Bonds and GDR income', 10, 10, 'none'], 1054: ['196C', '393(2) Sl. 14', 'Bonds and GDR: long-term gains', 12.5, 12.5, 'none'], 1055: ['196D', '393(2) Sl. 15', 'Foreign portfolio investor income', 20, 20, 'none'], 1056: ['196D', '393(2) Sl. 16', 'Specified fund income', 10, 10, 'none'], 1057: ['195', '393(2) Sl. 17', 'Other sums to non-residents (royalty, fees, interest)', null, null, 'none'],
    1058: ['194B', '393(3) Sl. 1', 'Lottery and game winnings', 30, 30, 'single', 10000, 0], 1059: ['194B', '393(3) Sl. 1 Note 2', 'Winnings in kind, tax paid first', 0, 0, 'none'], 1060: ['194BA', '393(3) Sl. 2', 'Online game winnings', 30, 30, 'none'], 1061: ['194BA', '393(3) Sl. 2 Note 2', 'Online winnings in kind', 0, 0, 'none'], 1062: ['194BB', '393(3) Sl. 3', 'Horse race winnings', 30, 30, 'single', 10000, 0], 1063: ['194G', '393(3) Sl. 4', 'Lottery ticket commission', 2, 2, 'agg', 0, 20000],
    1064: ['194N', '393(3) Sl. 5(a)', 'Cash withdrawal: co-operative society', 2, 2, 'excess', 0, 30000000], 1065: ['194N', '393(3) Sl. 5(b)', 'Cash withdrawal: others', 2, 2, 'excess', 0, 10000000], 1066: ['194EE', '393(3) Sl. 6', 'National savings scheme', 10, 10, 'agg', 0, 2500], 1067: ['194T', '393(3) Sl. 7', 'Payment to partners', 10, 10, 'agg', 0, 20000],
    1068: ['206C(1)', '394(1) Sl. 1', 'Alcoholic liquor', 2, 2, 'none'], 1069: ['206C(1)', '394(1) Sl. 2', 'Tendu leaves', 2, 2, 'none'], 1070: ['206C(1)', '394(1) Sl. 3', 'Timber: forest lease', 2, 2, 'none'], 1071: ['206C(1)', '394(1) Sl. 3', 'Timber: other', 2, 2, 'none'], 1072: ['206C(1)', '394(1) Sl. 3', 'Other forest produce', 2, 2, 'none'], 1073: ['206C(1)', '394(1) Sl. 4', 'Scrap', 2, 2, 'none'], 1074: ['206C(1)', '394(1) Sl. 5', 'Coal, lignite, iron ore', 2, 2, 'none'],
    1075: ['206C(1F)', '394(1) Sl. 6(a)', 'Motor vehicle above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1076: ['206C(1F)', '394(1) Sl. 6(b)', 'Wrist watch above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1077: ['206C(1F)', '394(1) Sl. 6(b)', 'Art piece above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1078: ['206C(1F)', '394(1) Sl. 6(b)', 'Collectibles above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1079: ['206C(1F)', '394(1) Sl. 6(b)', 'Yacht or helicopter above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1080: ['206C(1F)', '394(1) Sl. 6(b)', 'Sunglasses above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1081: ['206C(1F)', '394(1) Sl. 6(b)', 'Handbag above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1082: ['206C(1F)', '394(1) Sl. 6(b)', 'Shoes above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1083: ['206C(1F)', '394(1) Sl. 6(b)', 'Sportswear and kit above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1084: ['206C(1F)', '394(1) Sl. 6(b)', 'Home theatre above ₹10 lakh', 1, 1, 'single', 1000000, 0], 1085: ['206C(1F)', '394(1) Sl. 6(b)', 'Race or polo horse above ₹10 lakh', 1, 1, 'single', 1000000, 0],
    1086: ['206C(1G)', '394(1) Sl. 7(a)', 'LRS: education or medical', 2, 2, 'excess', 0, 1000000], 1087: ['206C(1G)', '394(1) Sl. 7(b)', 'LRS: other purposes', 20, 20, 'excess', 0, 1000000], 1088: ['206C(1G)', '394(1) Sl. 8(a)', 'Overseas tour up to ₹10 lakh', 2, 2, 'none'], 1089: ['206C(1G)', '394(1) Sl. 8(b)', 'Overseas tour above ₹10 lakh', 2, 2, 'none'], 1090: ['206C(1C)', '394(1) Sl. 9', 'Parking lot lease', 2, 2, 'none'], 1091: ['206C(1C)', '394(1) Sl. 9', 'Toll plaza lease', 2, 2, 'none'], 1092: ['206C(1C)', '394(1) Sl. 9', 'Mine or quarry lease', 2, 2, 'none']
  };
  const FORMS = { 138: 'Salary TDS (old 24Q)', 140: 'Resident TDS (old 26Q)', 144: 'Non-resident TDS (old 27Q)', 143: 'TCS (old 27EQ)' };
  const isTCS = c => +c >= 1068, isSal = c => [1001, 1002, 1003, 1032].includes(+c), isNR = c => +c >= 1039 && +c <= 1057;
  const formOf = x => isSal(x.code) ? '138' : isTCS(x.code) ? '143' : isNR(x.code) || (x.country && String(x.country) !== '113' && !/^india$/i.test(x.country)) ? '144' : '140';
  const small = t => t === 'Individual' || t === 'HUF';
  // Old section typed by the user -> new code. Sections that split into several codes use the party type.
  const toCode = (v, ptype) => {
    const s = up(v).replace(/[\s.-]/g, '').replace(/^(SEC(TION)?|US|U\/S)/, ''); if (/^\d{4}$/.test(s) && K[s]) return s;
    const m = { '192': '1002', '192A': '1004', '194D': '1005', '194H': '1006', '194I(A)': '1008', '194IA': '', '194I(B)': '1009', '194I': '1009', '194IC': '1011', '194LA': '1012', '194K': '1013', '193': '1019', '194A': '1022', '194C': small(ptype) ? '1023' : '1024', '194J(A)': '1026', '194JA': '1026', '194J(B)': '1027', '194JB': '1027', '194J': '1027', '194': '1029', '194DA': '1030', '194Q': '1031', '194R': '1033', '194O': '1035', '194S': '1037', '194E': '1039', '195': '1057', '194B': '1058', '194BA': '1060', '194BB': '1062', '194G': '1063', '194N': '1065', '194EE': '1066', '194T': '1067' };
    return m[s] || '';
  };
  // Last letter of a TAN is its five digits mod 7 (A to G); checked against the official validator.
  const tanLetter = t => 'ABCDEFG'[+t.slice(4, 9) % 7], tanOK = t => C.TAN_RE.test(t || '') && t[9] === tanLetter(t);
  const quarterOf = iso => { const m = +iso.slice(5, 7); return m >= 4 ? Math.floor((m - 4) / 3) + 1 : 4; };
  const qRange = (ty, q) => { const m = 4 + (q - 1) * 3, y = q === 4 ? ty + 1 : ty, mm = q === 4 ? 1 : m; return [`${y}-${C.pad(mm)}-01`, C.monthEnd(y, mm + 2)]; };
  const dueReturn = (ty, q) => [`${ty}-07-31`, `${ty}-10-31`, `${ty + 1}-01-31`, `${ty + 1}-05-31`][q - 1];
  const dueDeposit = (iso, tcs) => { const p = C.periodOf(iso); if (!tcs && p.slice(0, 2) === '03') return `${p.slice(2)}-04-30`; const n = C.perAdd(p, 1); return `${n.slice(2)}-${n.slice(0, 2)}-07`; };
  const months = (a, b) => b < a ? 0 : (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7)) + 1; // part of a calendar month counts as a full month, as TRACES does

  // ---------- compute every row for a tax year ----------
  const compute = (db, ty) => {
    const ch = new Map(db.challans.map(c => [up(c.ref), c]));
    const rows = db.deductions.map(x => ({ ...x, src: x, code: toCode(x.code, x.ptype) || x.code })).filter(x => /^\d{4}-/.test(x.date) && C.fyOf(x.date) === ty);
    const out = [];
    for (const g of group(rows, x => (C.panOK(x.pan) ? x.pan : up(x.party)) + '|' + x.code).values()) {
      g.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
      let cum = 0, untaxed = 0, crossed = false; const mon = {};
      if (K[g[0].code] && K[g[0].code][5] === 'month') g.forEach(x => { const p = C.periodOf(x.date); mon[p] = (mon[p] || 0) + num(x.amount); });
      for (const x of g) {
        const k = K[x.code], a = num(x.amount), y = { ...x, issues: [], form: k ? formOf(x) : '', q: quarterOf(x.date) }; out.push(y);
        if (!k) { y.issues.push(['error', `Code "${x.src.code}" is not a valid payment code.`]); y.calc = y.t = num(x.tax); y.base = a; y.rt = 0; continue; }
        const pan = C.panOK(x.pan), co = !small(x.ptype); let rate = co ? k[4] : k[3], base = a; const type = (x.code === '1029' || x.code === '1035') && co ? 'none' : k[5];
        if (type === 'agg' || type === 'either') {
          cum += a; const now = cum > k[7] || (type === 'either' && a > k[6]);
          if (cum > k[7]) { base = crossed ? a : a + untaxed; crossed = true; untaxed = 0; } else if (now) base = a; else { base = 0; untaxed += a; }
        } else if (type === 'month') base = mon[C.periodOf(x.date)] > k[7] ? a : 0;
        else if (type === 'excess') { const before = cum; cum += a; base = Math.max(0, cum - Math.max(k[7], before)); }
        else if (type === 'single') base = a > k[6] ? a : 0;
        if (x.rate !== '' && x.rate != null) rate = num(x.rate);
        else if (!pan && rate != null && rate > 0) { rate = isTCS(x.code) ? Math.min(20, Math.max(2 * rate, 5)) : x.code === '1031' || x.code === '1035' ? 5 : Math.max(20, rate); y.auto = 'C'; }
        const free = ['B', 'D', 'E', 'F', 'G', 'H', 'K', 'N', 'O', 'P', 'Q', 'S', 'T'].includes(x.flag); if (free && !(x.rate > 0)) base = 0;
        y.base = r2(base); y.rt = rate == null ? 0 : rate;
        if (rate == null && x.tax === '') y.issues.push(['error', isSal(x.code) ? 'Enter the salary tax deducted. Use the salary calculator.' : 'Enter the rate: it depends on the Act or treaty, surcharge and cess.']);
        y.calc = rate == null ? num(x.tax) : r0(base * rate / 100);
        y.t = x.tax === '' || x.tax == null ? y.calc : num(x.tax);
        if (rate == null && a) y.rt = r2(y.t / a * 100);
        y.short = rate == null ? 0 : Math.max(0, r2(y.calc - y.t));
        if (y.short > 1) y.issues.push(['error', `Short deduction of ₹${y.short}: ${rate}% of ₹${y.base} is ₹${y.calc}.`]);
        else if (rate != null && y.t - y.calc > 1) y.issues.push(['warn', `Deducted ₹${r2(y.t - y.calc)} more than the chart rate.`]);
        y.fl = x.flag || (y.t && !pan ? 'C' : '') || (!y.t && !isTCS(x.code) && !base && k[5] !== 'none' ? 'Y' : !y.t && ['1086', '1087'].includes(x.code) ? 'Y' : '');
        if (!x.pan) y.issues.push(['warn', 'PAN is missing, so the higher rate applies.']); else if (!pan) y.issues.push(['error', `PAN ${x.pan} is not in a valid format.`]);
        else { const w = { P: ['Individual'], H: ['HUF'], C: ['Company'], F: ['Firm'], A: ['AOP', 'Co-operative society'], B: ['Body of individuals'], J: ['Artificial person'] }[x.pan[3]]; if (w && !w.includes(x.ptype) && x.ptype !== 'Others') y.issues.push(['warn', `PAN type "${x.pan[3]}" does not match party type ${x.ptype}.`]); }
        if (x.flag === 'A' && !/^[A-Z0-9]{10}([A-Z0-9]{5})?$/i.test(x.cert)) y.issues.push(['error', 'Reason A needs a 10 or 15 character certificate number.']);
        if ((x.code === '1023' && co) || (x.code === '1024' && !co)) y.issues.push(['error', `Code ${x.code} does not fit a ${x.ptype.toLowerCase()} contractor. Use ${co ? 1024 : 1023}.`]);
        y.ded = y.t ? (x.dedDate || x.date) : ''; const c = y.ch = ch.get(up(x.challan)) || null;
        if (x.challan && !c) y.issues.push(['error', `Challan "${x.challan}" is not in the challan register.`]);
        y.due = y.t ? dueDeposit(y.ded, isTCS(x.code)) : '';
        y.i1 = y.ded && y.ded > x.date ? r0(y.t * 0.01 * months(x.date, y.ded)) : 0;
        y.i2 = c && y.t && c.date > y.due ? r0(y.t * (isTCS(x.code) ? 0.01 : 0.015) * months(y.ded, c.date)) : 0;
        if (y.t && !c && !x.challan) y.issues.push(['error', `Tax is not linked to a challan. Deposit was due ${C.nice(y.due)}.`]);
        else if (y.i2) y.issues.push(['warn', `Deposited after ${C.nice(y.due)}: interest ₹${y.i2}.`]);
        if (y.i1) y.issues.push(['warn', `Deducted late: interest ₹${y.i1}.`]);
      }
    }
    return out.sort((a, b) => a.date < b.date ? -1 : 1);
  };
  const summary = (db, ty, q, form, filedOn, all = compute(db, ty)) => {
    const rows = all.filter(y => y.form === form && y.q === q), used = new Set(rows.map(y => y.ch).filter(Boolean));
    const chs = [...used].map(c => { const r = rows.filter(y => y.ch === c), t = r2(sum(r, y => y.t)), need = r0(sum(r, y => y.i1 + y.i2)); return { c, rows: r, used: t, left: r2(num(c.tax) - t), needInt: need, intShort: Math.max(0, r2(need - num(c.interest))) }; });
    const tax = r2(sum(rows, y => y.t)), due = dueReturn(ty, q), late = filedOn && filedOn > due ? C.days(due, filedOn) : 0;
    return { rows, chs, tax, amount: r2(sum(rows, y => num(y.amount))), interest: r2(sum(rows, y => y.i1 + y.i2)), unlinked: r2(sum(rows.filter(y => !y.ch), y => y.t)), due, late, fee: Math.min(late * 200, tax), errors: rows.flatMap(y => y.issues.filter(i => i[0] === 'error').map(i => ({ y, msg: i[1] }))) };
  };

  // ---------- statement text file, official format version 1.2 ----------
  const ST = { 'Andaman & Nicobar': 1, 'Andhra Pradesh': 2, 'Arunachal Pradesh': 3, Assam: 4, Bihar: 5, Chandigarh: 6, 'Dadra & Nagar Haveli and Daman & Diu': 7, Delhi: 9, Goa: 10, Gujarat: 11, Haryana: 12, 'Himachal Pradesh': 13, 'Jammu & Kashmir': 14, Karnataka: 15, Kerala: 16, Lakshadweep: 17, 'Madhya Pradesh': 18, Maharashtra: 19, Manipur: 20, Meghalaya: 21, Mizoram: 22, Nagaland: 23, Odisha: 24, Puducherry: 25, Punjab: 26, Rajasthan: 27, Sikkim: 28, 'Tamil Nadu': 29, Tripura: 30, 'Uttar Pradesh': 31, 'West Bengal': 32, Chhattisgarh: 33, Uttarakhand: 34, Jharkhand: 35, Telangana: 36, Ladakh: 37 };
  const DTYPE = { Company: 'K', 'Branch of company': 'M', Firm: 'F', 'Individual / HUF': 'Q', AOP: 'P', Trust: 'T', 'Body of individuals': 'B', 'Artificial juridical person': 'J', 'Central Government': 'A', 'State Government': 'S' };
  const PT = { Company: 1, Individual: 2, HUF: 3, AOP: 4, 'Co-operative society': 6, Firm: 7, 'Body of individuals': 8, 'Artificial person': 9, Others: 10 };
  // Annexure 9: which remittance natures each non-resident code accepts. 1039 and 1047 must stay blank.
  const GAIN = ['66', '67', '68', '69', '70'], FUND = ['27', '16', '73', ...GAIN];
  const RN = { 1040: ['27'], 1041: ['27'], 1042: ['27'], 1043: ['27'], 1044: ['27'], 1045: ['27'], 1046: ['16', '73'], 1048: FUND, 1049: FUND, 1050: FUND, 1051: ['27', '16', '73'], 1052: ['71'], 1053: ['27', '16', '73'], 1054: ['72'], 1055: FUND, 1056: FUND, 1057: ['21', '49', '27', '16', '73', '28', '74', '75', '99', ...GAIN] };
  const RNAME = { 16: 'Dividend (s.207(1) Sl. 2)', 73: 'Dividend (s.207(1) Sl. 1)', 21: 'Fees for technical services', 74: 'Technical services, 1964 to 1976 agreement', 27: 'Interest', 28: 'Investment income', 49: 'Royalty', 75: 'Royalty, 1961 to 1976 agreement', 66: 'Long-term gains, s.214', 67: 'Long-term gains, s.197(1)', 68: 'Long-term gains, others', 69: 'Long-term gains, s.198', 70: 'Short-term gains, s.196', 71: 'Long-term gains on units, s.208', 72: 'Long-term gains on bonds or GDR, s.209', 99: 'Other income' };
  const remitOf = y => { const a = RN[y.code]; if (!a) return ''; return a.length === 1 ? a[0] : String(y.remit || ''); };
  const asc = (s, n) => String(s == null ? '' : s).normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/\^/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  const f2 = n => num(n).toFixed(2), i2 = n => Math.round(num(n)).toFixed(2);
  // The official validator takes the payee's foreign contact details only for flag C, nature 16 and a rate below 20%.
  const contact = y => y.fl === 'C' && remitOf(y) === '16' && y.rt < 20;
  const buildFile = (db, ty, q, form, opt = {}) => {
    const p = db.profile, d = p.tds || {}, s = summary(db, ty, q, form), err = [], [qs, qe] = qRange(ty, q);
    const need = (v, m) => { if (!v) err.push(m); };
    need(C.TAN_RE.test(d.tan || ''), 'TAN is missing or not in the format ABCD12345E.'); if (C.TAN_RE.test(d.tan || '') && !tanOK(d.tan)) err.push(`TAN ${d.tan} fails its check letter. The last letter should be ${tanLetter(d.tan)}.`);
    if ((opt.today || C.today()) <= qe) err.push(`This quarter ends on ${C.nice(qe)}. The statement can be prepared only after that.`);
    need(C.panOK(d.pan || ''), 'Deductor PAN is missing or invalid.'); need(asc(p.name), 'Company name is blank.');
    need(asc(d.addr), 'Deductor address is blank.'); need(ST[d.state], 'Deductor state is not chosen.'); need(/^\d{6}$/.test(d.pin || ''), 'Deductor PIN code must have 6 digits.'); need(/^\S+@\S+\.\S+$/.test(d.email || ''), 'Deductor e-mail is missing.'); need(/^\d{8,10}$/.test(d.phone || ''), 'Deductor phone must have 8 to 10 digits.');
    need(asc(d.rName), 'Name of the responsible person is blank.'); need(asc(d.rDesig), 'Designation of the responsible person is blank.'); need(C.panOK(d.rPan || ''), 'PAN of the responsible person is missing or invalid.'); need(/^\d{10}$/.test(d.rPhone || ''), 'Phone of the responsible person must have 10 digits.');
    if (d.prevToken) need(/^\d{15}$/.test(d.prevToken), 'Previous token number must have 15 digits.');
    if (!s.rows.length) err.push('There are no entries for this form and quarter.');
    if (form === '138' && q === 4) err.push('Form 138 for Q4 cannot be produced: the department has not released its file format yet.');
    s.errors.forEach(e => err.push(`${e.y.party}, ${C.nice(e.y.date)}: ${e.msg}`));
    const zero = s.rows.filter(y => !y.ch), cs = s.chs.map(x => ({ c: x.c, rows: x.rows.slice(), nil: false }));
    if (zero.length) { if (cs.length) cs[0].rows.push(...zero); else cs.push({ c: null, rows: zero, nil: true }); }
    cs.forEach(({ c, rows, nil }) => { if (nil) return; const t = sum(rows, y => y.t); if (t > num(c.tax) + 0.5) err.push(`Challan ${c.ref}: ₹${r2(t)} is linked but only ₹${num(c.tax)} of tax was deposited.`); if (!/^\d{7}$/.test(c.bsr)) err.push(`Challan ${c.ref}: BSR code must have 7 digits.`); if (!/^\d{1,5}$/.test(c.serial)) err.push(`Challan ${c.ref}: serial must have up to 5 digits.`); if (!c.date) err.push(`Challan ${c.ref}: date is missing.`); });
    if (form === '144') s.rows.forEach(y => { const who = `${y.party}, ${C.nice(y.date)}`; if (!ctry(y.country)) err.push(`${who}: country is missing or not recognised.`); const rn = RN[y.code]; if (rn && !rn.includes(remitOf(y))) err.push(`${who}: nature of remittance ${y.remit || 'is blank'}. Use ${rn.join(', ')} for code ${y.code}.`); if (contact(y) && (!y.address || !y.email || !y.phone || !y.tin)) err.push(`${who}: address, e-mail, phone and foreign tax ID are needed for a dividend at the no-PAN rate.`); });
    const L = []; const line = (n, o) => { const a = new Array(n).fill(''); for (const k in o) a[k - 1] = o[k]; a[0] = L.length + 1; L.push(a.join('^')); };
    const dep = c => num(c.tax) + num(c.interest) + num(c.fee) + num(c.other);
    line(18, { 2: 'FH', 3: form === '138' ? 'SL1' : form === '143' ? 'TC1' : 'NS1', 4: 'R', 5: C.ddmmyyyy(opt.today || C.today()), 6: 1, 7: 'D', 8: d.tan, 9: 1, 10: 'Return Desk 1.0' });
    const addr = o => ({ 0: asc(o.addr, 25), 1: asc(o.addr2, 25), 2: asc(o.addr3, 25), 3: asc(o.addr4, 25), 4: asc(o.addr5, 25) }), A = addr(d), st = C.pad(ST[d.state] || 0);
    line(72, { 2: 'BH', 3: 1, 4: cs.length, 5: form, 9: d.prevToken && d.prevForm === form ? d.prevToken : '', 13: d.tan, 15: d.pan, 16: `${ty + 1}${C.pad((ty + 2) % 100)}`, 17: `${ty}${C.pad((ty + 1) % 100)}`, 18: 'Q' + q, 19: asc(p.name, 75), 20: 'INDIA', 21: A[0], 22: A[1], 23: A[2], 24: A[3], 25: A[4], 26: st, 27: d.pin, 28: asc(d.email, 75), 29: '91', 30: d.phone, 32: DTYPE[d.type] || 'K', 33: asc(d.rName, 75), 34: asc(d.rDesig, 20), 35: A[0], 36: A[1], 37: A[2], 38: A[3], 39: A[4], 40: st, 41: d.pin, 42: asc(d.email, 75), 43: 'INDIA', 44: '91', 45: d.rPhone, 47: i2(sum(cs, x => x.c ? dep(x.c) : 0)), 49: form === '138' ? '0' : '', 52: d.prevToken && d.prevForm === form ? 'Y' : 'N', 59: d.rPan, 69: C.gstinOK(p.gstin || '') ? p.gstin : '' });
    cs.forEach(({ c, rows, nil }, i) => {
      const t = r2(sum(rows, y => y.t)), cc = c || {};
      line(30, { 2: 'CD', 3: 1, 4: i + 1, 5: rows.length, 6: nil ? 'Y' : 'N', 8: i2(cc.tax), 9: i2(cc.interest), 10: i2(cc.fee), 11: i2(cc.other), 12: i2(c ? dep(c) : 0), 13: nil ? '' : 'C', 15: nil ? '' : cc.bsr, 17: nil ? '' : String(cc.serial).padStart(5, '0'), 19: C.ddmmyyyy(nil ? qe : cc.date), 21: f2(t), 22: f2(t), 23: nil ? '' : cc.minor || '200', 24: i2(cc.interest), 25: i2(cc.other) });
      rows.forEach((y, j) => {
        const pan = C.panOK(y.pan) ? y.pan : 'PANNOTAVBL', paid = y.t > 0;
        const o = { 2: 'DD', 3: 1, 4: j + 1, 5: i + 1, 6: 'O', 8: pan, 9: asc(y.party, 75), 15: y.code, 18: paid ? 'Y' : 'N', 19: C.ddmmyyyy(y.date), 20: f2(y.amount), 24: f2(y.t), 25: f2(y.t), 27: paid ? C.ddmmyyyy(y.ded) : '', 28: (paid ? y.rt : 0).toFixed(4), 32: y.fl, 33: y.fl === 'A' ? up(y.cert) : '' };
        if (form === '140') { if (y.code === '1065') o[22] = f2(y.base); if (y.code === '1064') o[23] = f2(y.base); }
        if (form === '138') { o[28] = ''; o[29] = paid && y.ch ? C.ddmmyyyy(y.ch.date) : ''; if (y.fl !== 'A' && y.fl !== 'C') o[32] = ''; }
        if (form === '144') Object.assign(o, { 12: PT[y.ptype] || 10, 14: y.oldRegime === 'Y' ? 'Y' : 'N', 16: remitOf(y), 17: ctry(y.country), 21: y.grossUp === 'Y' ? 'Y' : 'N', 30: y.dtaa === 'Y' ? 'B' : 'A', ...(contact(y) ? { 37: asc(y.address, 150), 38: asc(y.email, 75), 39: String(y.phone || '').replace(/\D/g, '').slice(0, 15), 41: asc(y.tin, 25) } : {}) });
        if (form === '143') Object.assign(o, { 11: y.nonRes === 'Y' ? 'Y' : 'N', 12: PT[y.ptype] || 10, 13: y.nonRes === 'Y' ? (y.pe === 'Y' ? 'Y' : 'N') : '', 14: y.oldRegime === 'Y' ? 'Y' : 'N' });
        line(45, o);
      });
    });
    return { text: L.join('\r\n') + '\r\n', errors: [...new Set(err)], summary: s, name: `${form}RQ${q}_${ty}-${C.pad((ty + 1) % 100)}.txt`, records: L.length };
  };
  const CN = G.COUNTRY = { BAHRAIN: 18, 'SAUDI ARABIA': 216, KSA: 216, UAE: 264, 'UNITED ARAB EMIRATES': 264, OMAN: 186, QATAR: 201, KUWAIT: 135, GERMANY: 91, SINGAPORE: 221, NETHERLANDS: 175, SWITZERLAND: 237, UK: 265, 'UNITED KINGDOM': 265, USA: 267, 'UNITED STATES OF AMERICA': 267, INDIA: 113 };
  for (const n in G.COUNTRIES || {}) if (!(up(n) in CN)) CN[up(n)] = G.COUNTRIES[n];
  const ctry = v => { const s = up(v); return /^\d{1,3}$/.test(s) ? s.padStart(2, '0') : CN[s] ? String(CN[s]).padStart(2, '0') : ''; };

  // ---------- salary tax for the year (tax year 2026-27) ----------
  const slab = (inc, S) => { let t = 0, lo = 0; for (const [hi, r] of S) { if (inc > lo) t += (Math.min(inc, hi) - lo) * r / 100; lo = hi; } return t; };
  const NEW = [[4e5, 0], [8e5, 5], [12e5, 10], [16e5, 15], [20e5, 20], [24e5, 25], [Infinity, 30]];
  const OLD = age => [[age >= 80 ? 5e5 : age >= 60 ? 3e5 : 2.5e5, 0], ...(age >= 80 ? [] : [[5e5, 5]]), [10e5, 20], [Infinity, 30]];
  const salaryTax = ({ gross = 0, regime = 'new', deductions = 0, age = 30, otherIncome = 0 }) => {
    const isNew = regime === 'new', std = Math.min(num(gross), isNew ? 75000 : 50000), inc = Math.max(0, Math.round((num(gross) - std + num(otherIncome) - (isNew ? 0 : num(deductions))) / 10) * 10), S = isNew ? NEW : OLD(age);
    const raw = slab(inc, S), lim = isNew ? 12e5 : 5e5; let rebate = inc <= lim ? Math.min(raw, isNew ? 60000 : 12500) : 0;
    if (isNew && inc > lim) rebate = Math.max(0, raw - (inc - lim)); // marginal relief just above 12 lakh
    let base = raw - rebate; const sr = i => i > 5e7 && !isNew ? 37 : i > 2e7 ? 25 : i > 1e7 ? 15 : i > 5e6 ? 10 : 0; let sur = base * sr(inc) / 100;
    for (const c of [5e6, 1e7, 2e7, 5e7]) if (inc > c && sr(inc) !== sr(c)) { const at = slab(c, S) * (1 + sr(c) / 100); sur = Math.min(sur, Math.max(0, at + (inc - c) - base)); }
    const cess = (base + sur) * 0.04; return { income: inc, std, slab: r0(raw), rebate: r0(rebate), surcharge: r0(sur), cess: r0(cess), tax: Math.round((base + sur + cess) / 10) * 10 };
  };
  const regimeCompare = o => { const n = salaryTax({ ...o, regime: 'new' }), old = salaryTax({ ...o, regime: 'old' }); return { new: n, old, better: n.tax <= old.tax ? 'new' : 'old' }; };

  G.TDS = { K, RN, RNAME, tanOK, FORMS, compute, summary, buildFile, formOf, toCode, quarterOf, qRange, dueReturn, dueDeposit, months, salaryTax, regimeCompare, ST, DTYPE, ctry, isTCS };
})(globalThis);
