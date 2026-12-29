// Runs inside the portal page, only after a click in the APEX CONNECT window.
// It finds boxes by the words printed beside them. It never reads or writes a password, OTP, CAPTCHA or PIN box,
// and it never presses anything that files, submits, signs or pays.
globalThis.__apex ??= (() => {
  const norm = s => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9%]+/g, ''), clean = s => String(s ?? '').replace(/\s+/g, ' ').trim()
  const SECRET = /pass(word|code)?\b|pwd|\botp\b|one.?time|captcha|\bm?pin\b|cvv|security code|verification code|characters shown|\bdsc\b|aadhaar|secret/i
  const NEVER = /submit|file|proceed|pay|sign|evc|dsc|offset|declar|delete|reset|clear|cancel|logout|e-?verify/i, SAVE = /^(save( draft| as draft| gstr-?\s?\w{1,3}| details| changes)?|save & continue)$/i
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' }
  const say = e => { const ids = (e.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map(i => document.getElementById(i)?.innerText), lab = [...(e.labels || [])].map(l => l.innerText); return [...lab, ...ids, e.getAttribute('aria-label'), e.placeholder, e.title].map(clean).filter(Boolean) }
  const holds = c => !!c.querySelector('input:not([type=hidden]),textarea,select')
  const place = e => { // the row heading and column heading of a box inside a table
    const cell = e.closest('td,th'), tr = cell?.closest('tr'), t = tr?.closest('table'); if (!t) return { row: '', col: '' }
    const at = c => { let n = 0; for (const x of c.parentElement.cells) { if (x === c) return n; n += x.colSpan || 1 } return n }, i = at(cell)
    const row = [...tr.cells].filter(c => c !== cell && !holds(c)).map(c => clean(c.innerText)).filter(Boolean).join(' ')
    const col = []; for (const r of t.rows) { if (r === tr) break; for (const c of r.cells) { const a = at(c); if (!holds(c) && i >= a && i < a + (c.colSpan || 1) && ((c.colSpan || 1) < r.cells.length || c.tagName === 'TH')) col.push(clean(c.innerText)) } }
    return { row, col: col.filter(Boolean).join(' ') }
  }
  const locate = e => { if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) return '#' + CSS.escape(e.id); const p = []; for (let x = e; x && x !== document.documentElement; x = x.parentElement) { if (x.id && x !== e && document.querySelectorAll('#' + CSS.escape(x.id)).length === 1) { p.unshift('#' + CSS.escape(x.id)); break } p.unshift(x.tagName.toLowerCase() + ':nth-child(' + ([...x.parentElement.children].indexOf(x) + 1) + ')') } return p.join('>') }
  const allowed = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && (e.tagName !== 'INPUT' || /^(text|number|tel|date|search|)$/.test(e.getAttribute('type') || '')) && !e.disabled && !e.readOnly && !SECRET.test([e.name, e.id, e.autocomplete, ...say(e), place(e).row].join(' '))
  const boxes = () => [...document.querySelectorAll('input,textarea,select')].filter(e => allowed(e) && seen(e)).map(e => ({ e, says: say(e).map(norm), near: say(e).length ? '' : norm(e.closest('div,td,li')?.innerText).slice(0, 200), ...(p => ({ row: norm(p.row), col: norm(p.col) }))(place(e)) }))
  const now = e => e.tagName === 'SELECT' ? clean(e.selectedOptions[0]?.text) : e.value
  const has = (text, list) => list.some(w => { const n = norm(w); return n.length > 8 ? text.includes(n) : text === n || text === n + 'rs' || text === n + 'inr' || text === n + 'amount' })
  const fits = (b, f) => { const rows = b.row ? [b.row, b.row.replace(/^\(?[0-9a-z]{1,2}\)?(?=[a-z]{4})/, '')] : []; if (f.not?.some(w => [b.row, ...b.says].some(t => t.includes(norm(w))))) return false; if (f.col?.length) return rows.some(t => has(t, f.row)) && f.col.some(c => b.col.includes(norm(c)) || b.says.some(s => s.includes(norm(c)))); return b.says.some(s => has(s, f.row)) || rows.some(t => has(t, f.row)) || (!b.says.length && has(b.near, f.row)) }
  const text = (e, f) => { if (f.kind === 'amount') return Number(f.v).toFixed(2); if (f.kind === 'rupee') return String(Math.round(f.v)); const v = String(f.v ?? ''), d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v); return d && e.type !== 'date' ? `${d[3]}/${d[2]}/${d[1]}` : v }
  const same = (a, b, f) => f.kind === 'text' ? norm(a) === norm(b) : (n => a.trim() !== '' && Math.abs(n(a) - n(b)) < 0.005)(x => Number(String(x).replace(/[,₹\s]/g, '')))
  const mark = e => { const p = place(e); return norm([...say(e), p.row, p.col, e.name].join(' ')).slice(0, 300) }
  const find = (all, f, learnt) => { const l = learnt?.[f.k]; if (l) { const e = document.querySelector(l.at); return e && allowed(e) && seen(e) && mark(e) === l.mark ? [e] : [] } return all.filter(b => fits(b, f)).map(b => b.e) }
  const words = e => clean(e.innerText || e.value || e.getAttribute('aria-label'))
  const saves = () => [...document.querySelectorAll('button,input[type=button],input[type=submit],a[role=button]')].filter(b => seen(b) && !b.disabled && SAVE.test(words(b)) && !NEVER.test(words(b)))
  return {
    /** Looks only. Says which box each figure belongs in and what is there now. */
    scan(fields, learnt) {
      const all = boxes(), t = document.body.innerText, up = t.toUpperCase(), uniq = re => [...new Set(up.match(re) || [])]
      return { ids: { gstin: uniq(/\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/g), pan: uniq(/\b[A-Z]{5}\d{4}[A-Z]\b/g), cin: uniq(/\b[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b/g) }, month: (/(?:return|tax)?\s*period\s*[-:–]?\s*(January|February|March|April|May|June|July|August|September|October|November|December)/i.exec(t) || [])[1] || '', fy: (/(?:financial\s*year|\bF\.?Y\.?)\s*[-:–]?\s*(20\d\d-\d\d)/i.exec(t) || [])[1] || '', boxes: all.length, saves: saves().map(words), files: [...document.querySelectorAll('input[type=file]')].filter(e => !e.disabled).length, found: fields.map(f => { const m = find(all, f, learnt), e = m[0]; return { k: f.k, n: m.length, at: m.length === 1 ? locate(e) : '', now: m.length === 1 ? clean(now(e)) : '', same: m.length === 1 && same(now(e), text(e, f), f) } }) }
    },
    /** Writes the agreed values, then reads every box back. A box whose place changed since the check is left alone. */
    async fill(fields, at, learnt) {
      const all = boxes(), put = []
      for (const f of fields) {
        const m = find(all, f, learnt), e = m[0]; if (m.length !== 1 || locate(e) !== at[f.k]) { put.push({ f }); continue }
        const v = text(e, f); e.focus()
        if (e.tagName === 'SELECT') { const o = [...e.options].find(o => norm(o.text) === norm(v) || norm(o.value) === norm(v)); if (o) e.value = o.value }
        else Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, v)
        for (const x of ['input', 'change']) e.dispatchEvent(new Event(x, { bubbles: true })); e.blur(); put.push({ f, e, v })
      }
      await new Promise(r => setTimeout(r, 350))
      return put.map(({ f, e, v }) => { const ok = !!e && same(now(e), v, f); if (e) e.style.outline = ok ? '2px solid #28703f' : '2px solid #b83019'; return { k: f.k, ok, now: e ? clean(now(e)) : '' } })
    },
    save(label) { const b = saves().filter(x => words(x) === label); if (b.length !== 1) return false; b[0].click(); return true },
    attach(name, body) { const l = [...document.querySelectorAll('input[type=file]')].filter(e => !e.disabled); if (l.length !== 1) return false; const d = new DataTransfer(); d.items.add(new File([body], name, { type: 'application/json' })); l[0].files = d.files; l[0].dispatchEvent(new Event('change', { bubbles: true })); return l[0].files.length === 1 || !l[0].isConnected },
    /** The person clicks the right box once; its place is remembered in this browser for this form. */
    teach(key, k, name) {
      document.getElementById('apex-teach')?.remove(); const n = document.createElement('div'); n.id = 'apex-teach'; n.setAttribute('role', 'status'); n.textContent = `APEX: click the box for “${name}”. Press Esc to stop.`; n.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:16px;transform:translateX(-50%);background:#171513;color:#fff;font:600 15px/1.4 system-ui;padding:12px 18px;border-radius:8px;max-width:90vw'; document.body.append(n)
      const stop = m => { document.removeEventListener('click', pick, true); document.removeEventListener('keydown', esc, true); n.textContent = m; setTimeout(() => n.remove(), 4000) }
      const pick = async v => { const e = v.target.closest?.('input,textarea,select'); if (!e) return; v.preventDefault(); if (!allowed(e)) { n.textContent = 'APEX does not touch that box. Choose another, or press Esc.'; return } const all = (await chrome.storage.local.get('learnt')).learnt || {}; all[key] = { ...all[key], [k]: { at: locate(e), mark: mark(e) } }; await chrome.storage.local.set({ learnt: all }); stop('Saved. Open APEX CONNECT again and check the page.') }, esc = v => { if (v.key === 'Escape') stop('Stopped.') }
      document.addEventListener('click', pick, true); document.addEventListener('keydown', esc, true)
    }
  }
})()
