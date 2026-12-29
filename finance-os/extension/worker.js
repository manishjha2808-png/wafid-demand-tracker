// Notices finished downloads from supported portals and hands them to APEX only when the person says so,
// and fetches the return figures a person has released in APEX.
import { TYPES, hostOf, portalFor } from './portals.js'
const HOST = 'com.apex.connect'
const store = async () => ({ log: [], own: [], ...(await chrome.storage.local.get(['log', 'own'])) })
let chain = Promise.resolve()
/** Changes to the log run one after another, so two downloads finishing together cannot overwrite each other. */
const edit = f => (chain = chain.then(async () => { const s = await store(), r = await f(s.log); await chrome.storage.local.set({ log: s.log.slice(0, 200) }); const n = s.log.filter(x => x.st === 'found' || x.st === 'waiting').length; await chrome.action.setBadgeText({ text: n ? String(n) : '' }); await chrome.action.setBadgeBackgroundColor({ color: '#c8371e' }); return r }, () => 0))

export function native(m) {
  return new Promise(ok => chrome.runtime.sendNativeMessage(HOST, m, r => {
    const e = chrome.runtime.lastError
    ok(r || { ok: false, missing: /not found|forbidden/i.test(e?.message || ''), error: /not found/i.test(e?.message || '') ? 'APEX is not set up on this computer. Install it and open it once.' : 'APEX did not answer.' })
  }))
}

chrome.downloads.onChanged.addListener(async d => {
  if (d.state?.current !== 'complete') return
  const [x] = await chrome.downloads.search({ id: d.id }), { own } = await store()
  if (!x || !TYPES.test(x.filename)) return
  const host = [x.referrer, x.finalUrl, x.url].map(hostOf).find(h => h && portalFor(h, own))
  if (!host) return
  const name = x.filename.split(/[\\/]/).pop()
  await edit(log => { if (!log.some(l => l.dl === x.id && l.path === x.filename)) log.unshift({ id: crypto.randomUUID(), dl: x.id, path: x.filename, name, size: x.fileSize, host, portal: portalFor(host, own).name, at: new Date().toISOString(), st: 'found' }) })
})

async function send(id) {
  const { log } = await store(), x = log.find(l => l.id === id)
  if (!x) return { ok: false, error: 'That file is no longer in the list.' }
  const r = await native({ type: 'file', path: x.path, host: x.host })
  await edit(l => { const y = l.find(z => z.id === id); if (y) { y.st = r.ok ? (r.duplicate ? 'duplicate' : 'sent') : r.locked || r.closed ? 'waiting' : 'failed'; y.note = r.ok ? '' : r.error; y.sent = new Date().toISOString() } })
  return r
}

chrome.runtime.onMessage.addListener((m, from, reply) => {
  if (from.id !== chrome.runtime.id || from.tab?.url && !from.url?.startsWith(chrome.runtime.getURL(''))) return
  const go = { status: () => native({ type: 'status' }), packs: () => native({ type: 'packs', host: m.host }), result: () => native({ ...m.r, type: 'result' }), send: () => send(m.id), forget: () => edit(l => { const i = l.findIndex(x => x.id === m.id); if (i >= 0) l.splice(i, 1) }), table: async () => {
    const r = await native({ type: 'table', name: m.name, rows: m.rows, host: m.host })
    await edit(l => { l.unshift({ id: crypto.randomUUID(), name: m.name + ' (page table)', host: m.host, portal: m.portal, at: new Date().toISOString(), st: r.ok ? (r.duplicate ? 'duplicate' : 'sent') : 'failed', note: r.ok ? '' : r.error }) })
    return r
  } }[m.do]
  if (!go) return
  go().then(r => reply(r ?? { ok: true }))
  return true
})
