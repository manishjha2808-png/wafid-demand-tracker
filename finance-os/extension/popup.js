import { hostOf, portalFor } from './portals.js'
const $ = q => document.querySelector(q), ask = m => chrome.runtime.sendMessage(m)
const el = (t, x = {}, ...k) => { const e = Object.assign(document.createElement(t), x); e.append(...k.filter(Boolean)); return e }
const row = (title, sub, act, cls) => el('div', { className: 'row' }, el('span', {}, el('strong', { textContent: title }), sub && el('small', { textContent: sub, className: cls || '' })), act)

/** Runs in the page, only after a click. Takes the visible text of table cells. Cells that hold a form field are left empty. */
function tables() {
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' }
  return [...document.querySelectorAll('table')].filter(t => seen(t) && !t.querySelector('table')).map(t => ({
    name: (t.caption?.innerText || t.closest('section,div')?.querySelector('h1,h2,h3,h4')?.innerText || document.title || 'Table').trim().slice(0, 60),
    rows: [...t.rows].filter(seen).slice(0, 20000).map(r => [...r.cells].map(c => c.querySelector('input,textarea,select') ? '' : c.innerText.replace(/\s+/g, ' ').trim()))
  })).filter(t => t.rows.length > 1).slice(0, 12)
}

let state = {}
async function status() {
  state = await ask({ do: 'status' })
  const s = $('#state')
  s.className = state.ok && !state.locked && state.on ? 'good' : 'bad'
  s.textContent = !state.ok ? state.error : !state.on ? 'APEX has switched this extension off. Turn it on in Settings.' : state.locked ? 'APEX is locked. Sign in to it, then send your files.' : 'APEX is open on this computer.'
}
const theTab = async () => { const id = +new URLSearchParams(location.search).get('tab'); return id ? chrome.tabs.get(id) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0] }
async function here() {
  const tab = await theTab(), host = hostOf(tab?.url), { own = [] } = await chrome.storage.local.get('own'), p = portalFor(host, own), box = $('#here')
  box.replaceChildren()
  if (!host) return
  if (!p) {
    const b = $('#add'); b.hidden = false; b.textContent = `Watch downloads from ${host.replace(/^www\./, '')} too`
    b.onclick = async () => { await chrome.storage.local.set({ own: [...own, host.replace(/^www\./, '')] }); b.hidden = true; here() }
    return
  }
  box.append(el('h2', { textContent: p.name }), ...p.get.map(([n, how]) => row(n, how)))
  const out = el('div'), b = el('button', { className: 'link', textContent: 'Read the tables on this page' })
  b.onclick = async () => {
    b.disabled = true
    let l = []
    try { l = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: tables }))[0].result || [] } catch { /* the page does not allow it */ }
    b.disabled = false
    out.replaceChildren(...(l.length ? l.map(t => { const go = el('button', { textContent: 'Send' }); go.onclick = async () => { go.disabled = true; const r = await ask({ do: 'table', name: t.name, rows: t.rows, host, portal: p.name }); go.textContent = r.ok ? (r.duplicate ? 'Already sent' : 'Sent') : 'Try again'; go.disabled = r.ok; if (!r.ok) go.after(el('small', { className: 'bad', textContent: r.error })); files() }; return row(t.name, `${t.rows.length} rows`, go) }) : [el('p', { textContent: 'No table was found on this page.' })]))
  }
  box.append(b, out)
}
const ST = { found: ['Ready to send'], waiting: ['Waiting for APEX', 'bad'], sent: ['Sent to APEX. Import it from the Import page.', 'good'], duplicate: ['APEX already has this file', 'good'], failed: ['Not sent', 'bad'] }
async function files() {
  const { log = [] } = await chrome.storage.local.get('log'), box = $('#files'), open = log.filter(x => ['found', 'waiting', 'failed'].includes(x.st) && x.path)
  box.replaceChildren()
  if (!log.length) return
  const all = el('button', { textContent: `Send ${open.length} files` })
  all.onclick = async () => { all.disabled = true; for (const x of open) await ask({ do: 'send', id: x.id }); await status(); files() }
  box.append(el('div', { className: 'row' }, el('h2', { textContent: 'Downloads from portals' }), open.length > 1 && all), ...log.slice(0, 15).map(x => {
    const b = open.includes(x) && el('button', { textContent: 'Send to APEX' })
    if (b) b.onclick = async () => { b.disabled = true; await ask({ do: 'send', id: x.id }); await status(); files() }
    const f = !b && el('button', { className: 'link', textContent: 'Clear' })
    if (f) f.onclick = async () => { await ask({ do: 'forget', id: x.id }); files() }
    const r = row(x.name, `${x.portal}, ${new Date(x.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`, b || f)
    r.firstChild.append(el('small', { className: ST[x.st][1] || '', textContent: x.st === 'failed' || x.st === 'waiting' ? x.note || ST[x.st][0] : ST[x.st][0] }))
    return r
  }))
}
// ---------- filling a form with released figures ----------
const money = v => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), shown = f => f.kind === 'text' ? f.v || '(empty)' : f.kind === 'rupee' ? Number(f.v).toLocaleString('en-IN') : money(f.v)
const run = async (tab, func, args) => (await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func, args })).filter(r => r.result)
const load = tab => chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['page.js'] })
/** Is this page for the right company and month? "other" stops everything; "" means the page does not say. */
function match(p, frames) {
  const all = k => [...new Set(frames.flatMap(f => f.ids[k]))], id = ['gstin', 'cin', 'pan'].map(k => [k, p.who[k], all(k)]).filter(([, mine, there]) => mine && there.length), ok = id.some(([, mine, there]) => there.includes(mine)), month = frames.map(f => f.month).find(Boolean) || '', fy = frames.map(f => f.fy).find(Boolean) || ''
  if (id.length && !ok) return { stop: `This page shows ${id[0][2].slice(0, 2).join(', ')}, but these figures are for ${p.company} (${id[0][1]}). Nothing can be filled.` }
  if (p.period.month && month && month.toLowerCase() !== p.period.month.toLowerCase()) return { stop: `This page is for ${month}, but these figures are for ${p.label}. Nothing can be filled.` }
  if (p.period.fy && fy && fy !== p.period.fy) return { stop: `This page is for year ${fy}, but these figures are for ${p.label}. Nothing can be filled.` }
  return { sure: ok && (!p.period.month || !!month) }
}
async function packs() {
  const box = $('#fill'), tab = await theTab(), host = hostOf(tab?.url); box.replaceChildren()
  if (!state.ok || !state.on || state.locked || !host) return
  const r = await ask({ do: 'packs', host }); if (!r?.ok || !(r.packs.length || r.needs.length)) return
  if (r.needs.length) box.append(el('h2', { textContent: 'APEX is waiting for' }), ...r.needs.map(n => row(n.what, n.list.join(', '))))
  if (r.packs.length) box.append(el('h2', { textContent: 'Ready to fill' }), ...r.packs.map(p => { const b = el('button', { textContent: p.file ? 'Attach file' : 'Check this page' }), out = el('div'), w = el('div', {}, row(p.name, `${p.company}, ${p.label}. ${p.where}`, b), out); b.onclick = () => (p.file ? attach : check)(p, tab, host, out, b); return w }))
}
const tell = (out, t, cls) => out.replaceChildren(el('p', { textContent: t, className: cls || '' }))
async function check(p, tab, host, out, b) {
  b.disabled = true; const key = `${host}|${p.form}`, learnt = (await chrome.storage.local.get('learnt')).learnt?.[key]
  let fr = []; try { await load(tab); fr = await run(tab, (f, l) => globalThis.__apex?.scan(f, l), [p.fields, learnt || null]) } catch { /* the page does not allow it */ }
  b.disabled = false; b.textContent = 'Check again'
  if (!fr.length) return tell(out, 'Chrome does not allow this page to be read. Open the form itself and try again.', 'bad')
  const id = match(p, fr.map(x => x.result)); if (id.stop) return tell(out, id.stop, 'bad')
  const at = new Map(); p.fields.forEach((f, i) => { const hit = fr.map(x => ({ x, r: x.result.found[i] })).filter(h => h.r.n); if (hit.length === 1 && hit[0].r.n === 1) at.set(f.k, { frame: hit[0].x.frameId, ...hit[0].r }); else at.set(f.k, { n: hit.reduce((t, h) => t + h.r.n, 0) }) })
  const put = p.fields.filter(f => at.get(f.k).at && !at.get(f.k).same), done = p.fields.filter(f => at.get(f.k).same), miss = p.fields.filter(f => !at.get(f.k).at), saves = fr.flatMap(x => x.result.saves.map(s => ({ frame: x.frameId, s })))
  const list = el('div', { className: 'plan' }, ...put.map(f => el('div', { className: 'line' }, el('span', {}, el('strong', { textContent: f.name }), el('small', { textContent: at.get(f.k).now ? `Now ${at.get(f.k).now}` : 'Now empty' })), el('b', { textContent: shown(f) }))))
  out.replaceChildren(el('p', { textContent: put.length ? `${put.length} ${put.length === 1 ? 'box' : 'boxes'} will change on this page.${done.length ? ` ${done.length} already agree.` : ''}` : done.length ? `All ${done.length} boxes on this page already agree with APEX.` : 'No matching box is on this page. Open the right section, or point to a box below.', className: put.length || !done.length ? '' : 'good' }), list)
  if (put.length) {
    const tick = el('input', { type: 'checkbox' }), go = el('button', { textContent: `Fill ${put.length} ${put.length === 1 ? 'box' : 'boxes'}`, disabled: !id.sure }), ask2 = el('div', { className: 'ask' }); tick.onchange = () => { go.disabled = !tick.checked }
    if (!id.sure) out.append(el('label', { className: 'tick' }, tick, el('span', { textContent: `The page does not show whose form this is. I have checked that it is for ${p.company}, ${p.label}.` })))
    go.onclick = () => { go.hidden = true; const y = el('button', { textContent: 'Yes, fill them' }), n = el('button', { className: 'link', textContent: 'No' }); n.onclick = () => { ask2.replaceChildren(); go.hidden = false }; y.onclick = () => { y.disabled = true; fill(p, tab, host, out, put, at, learnt, done, miss) }; ask2.replaceChildren(el('p', { textContent: `Fill ${put.length} ${put.length === 1 ? 'box' : 'boxes'} for ${p.company}, ${p.label}? Nothing is submitted.` }), y, n); y.focus() }
    out.append(go, ask2)
  } else if (done.length) saveBar(p, tab, host, out, saves)
  if (miss.length) { const d = el('details', {}, el('summary', { textContent: `${miss.length} figures are not on this page` })); d.append(...miss.map(f => { const t = el('button', { className: 'link', textContent: 'Point to its box' }); t.onclick = async () => { await run(tab, (a, k, n) => globalThis.__apex?.teach(a, k, n), [key, f.k, f.name]); window.close() }; return el('div', { className: 'line' }, el('span', {}, el('strong', { textContent: f.name }), el('small', { textContent: at.get(f.k).n > 1 ? `${shown(f)}. ${at.get(f.k).n} boxes look alike, so none was chosen.` : shown(f) })), t) })); out.append(d) }
}
async function fill(p, tab, host, out, put, at, learnt, done, miss) {
  const res = []; for (const fr of new Set(put.map(f => at.get(f.k).frame))) { const mine = put.filter(f => at.get(f.k).frame === fr), r = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [fr] }, func: (f, a, l) => globalThis.__apex.fill(f, a, l), args: [mine, Object.fromEntries(mine.map(f => [f.k, at.get(f.k).at])), learnt || null] }); res.push(...(r[0].result || [])) }
  const bad = res.filter(r => !r.ok), good = res.length - bad.length; await ask({ do: 'result', r: { id: p.id, host, filled: good, same: done.length, wrong: bad.length, left: miss.length, did: 'filled' } })
  tell(out, bad.length ? `${good} boxes were filled. ${bad.length} did not keep the value, and are outlined in red: ${bad.slice(0, 4).map(b => p.fields.find(f => f.k === b.k).name).join('; ')}.` : `${good} ${good === 1 ? 'box was' : 'boxes were'} filled, and each was read back and agrees.`, bad.length ? 'bad' : 'good')
  if (!bad.length) { const fr = await run(tab, () => globalThis.__apex?.scan([], null), []); saveBar(p, tab, host, out, fr.flatMap(x => x.result.saves.map(s => ({ frame: x.frameId, s })))) }
}
function saveBar(p, tab, host, out, saves) {
  if (saves.length === 1) { const { frame, s } = saves[0], b = el('button', { textContent: `Press “${s}” on the page` }); b.onclick = async () => { b.disabled = true; const r = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frame] }, func: l => globalThis.__apex.save(l), args: [s] }); if (r[0].result) await ask({ do: 'result', r: { id: p.id, host, did: 'saved' } }); b.textContent = r[0].result ? `“${s}” was pressed` : 'The button moved. Press it yourself.' }; out.append(b) }
  out.append(el('p', { className: 'soft', textContent: (saves.length === 1 ? '' : 'Save or confirm this section on the page yourself. ') + 'Check the figures on the portal. Submitting, OTP and signature are yours.' }))
}
async function attach(p, tab, host, out, b) {
  if (p.file.big) return tell(out, 'This file is too large to hand over here. Save it from APEX, then choose it on the portal.')
  await load(tab).catch(() => 0); const fr = await run(tab, () => globalThis.__apex?.scan([], null), []).catch(() => []), id = fr.length ? match(p, fr.map(x => x.result)) : {}, one = fr.filter(x => x.result.files === 1)
  if (id.stop) return tell(out, id.stop, 'bad'); if (one.length !== 1) return tell(out, 'The upload box is not on this page. ' + p.where)
  const y = el('button', { textContent: 'Yes, attach it' }); y.onclick = async () => { y.disabled = true; const r = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [one[0].frameId] }, func: (n, t) => globalThis.__apex.attach(n, t), args: [p.file.name, p.file.text] }); if (r[0].result) await ask({ do: 'result', r: { id: p.id, host, did: 'attached' } }); tell(out, r[0].result ? 'The file is attached. Check what the portal says about it before you go on.' : 'The page did not take the file. Save it from APEX and choose it yourself.', r[0].result ? 'good' : 'bad') }
  out.replaceChildren(el('p', { textContent: `Attach ${p.file.name} for ${p.company}, ${p.label}?${id.sure ? '' : ' The page does not show whose return this is, so check that first.'}` }), y)
}
chrome.storage.onChanged.addListener(files)
await Promise.all([status(), here(), files()])
await packs()
