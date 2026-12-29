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
async function here() {
  const id = +new URLSearchParams(location.search).get('tab'), tab = id ? await chrome.tabs.get(id) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0], host = hostOf(tab?.url), { own = [] } = await chrome.storage.local.get('own'), p = portalFor(host, own), box = $('#here')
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
chrome.storage.onChanged.addListener(files)
await Promise.all([status(), here(), files()])
