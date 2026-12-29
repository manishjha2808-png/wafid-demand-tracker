import { Portal } from './portal'
import { Component, StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/schibsted-grotesk'
import './style.css'
import { events, get, post, type D } from './api'
import { App, Dialog, Field, Mark, Pick, useApp, useView, type Ctx, type Meta } from './ui'
import { Approvals, Bill, Docs, Entries, Home, Import, Ledger, Ledgers, NewEntry, Voucher } from './entries'
import { Bank, Filing, Gst } from './recon'
import { Calendar, Close, Findings, Log, Rules, Tax } from './tax'
import { Ask, Assets, Group_, Orders, Planning, Reports, Settings, Team } from './more'

const PAGES: Record<string, () => React.ReactNode> = { home: Home, approvals: Approvals, entries: Entries, new: NewEntry, bill: Bill, docs: Docs, import: Import, ledgers: Ledgers, reports: Reports, planning: Planning, assets: Assets, orders: Orders, group: Group_, bank: Bank, gst: Gst, filing: Filing, portal: Portal, tax: Tax, calendar: Calendar, rules: Rules, findings: Findings, close: Close, log: Log, ask: Ask, team: Team, settings: Settings }
// [heading, [page, label, shown in the simple menu]]
const NAV: [string, [string, string, boolean][]][] = [
  ['', [['home', 'Today', true], ['approvals', 'Approvals', true], ['ask', 'Ask the books', true]]],
  ['Entries', [['bill', 'Purchase bills', true], ['new', 'New entry', true], ['entries', 'All entries', true], ['docs', 'Documents', true], ['import', 'Import', true], ['orders', 'Purchase orders', false]]],
  ['Accounts', [['bank', 'Bank reconciliation', true], ['reports', 'Statements', true], ['ledgers', 'Ledgers', true], ['assets', 'Fixed assets', false], ['planning', 'Planning', false], ['group', 'Group accounts', false]]],
  ['Tax and compliance', [['gst', 'GST reconciliation', true], ['filing', 'Before filing', true], ['portal', 'Fill on portals', true], ['tax', 'Income tax', false], ['calendar', 'Calendar', true], ['rules', 'Rules', false]]],
  ['Control', [['findings', 'Continuous audit', false], ['close', 'Month-end close', false], ['log', 'Audit trail', false], ['team', 'AI employees', true]]],
  ['', [['settings', 'Settings', true]]]
]
const Logo = () => <svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#171513" /><path d="M12 50 32 12l20 38h-9L32 28 21 50z" fill="#e7e4df" /><path d="M25 50h14v-7H25z" fill="#c8371e" /></svg>
const read = () => { const [p, s] = location.hash.replace(/^#\/?/, '').split('?'); return { page: p in PAGES ? p : 'home', q: Object.fromEntries(new URLSearchParams(s || '')) } }
const pref = (k: string, d: string) => localStorage.getItem('apex.' + k) || d

/** One page that fails must not take the rest of the program with it. */
class Guard extends Component<{ children: React.ReactNode }, { e: string }> {
  state = { e: '' }
  static getDerivedStateFromError(e: Error) { return { e: e.message } }
  render() { return this.state.e ? <div className="panel"><h1>This page could not be shown</h1><p style={{ margin: '10px 0' }}>Your books are not affected. Detail for support: {this.state.e}</p></div> : this.props.children }
}

// ---------- sign-in ----------
function Auth({ ready, done }: { ready: boolean; done: () => void }) {
  const [mode, set] = useState(ready ? 'login' : 'setup'), [d, setD] = useState<D>({ user: '', name: '', password: '', again: '', code: '' }), [err, setErr] = useState(''), [need, setNeed] = useState(false), [rec, setRec] = useState(''), [kept, setKept] = useState(false), [busy, setBusy] = useState(false)
  const f = (k: string) => ({ value: d[k], required: true, onChange: (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value }) })
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (mode !== 'login' && d.password !== d.again) { setErr('The two passwords are different.'); return }
    setBusy(true)
    try { const r = await post(`/api/${mode}`, d); if (r.recovery) setRec(r.recovery); else done() } catch (x) { const e = x as D; if (e.code === 428) setNeed(true); setErr(e.message) } finally { setBusy(false) }
  }
  if (rec) return <div className="auth"><div className="brand"><Logo />APEX</div><div className="panel"><h1 style={{ marginBottom: 10 }}>Write this down</h1><p>If you forget your password, only this recovery code can open your books. Nobody else holds a copy, and APEX will not show it again.</p><p className="code" style={{ margin: '16px 0' }}>{rec}</p><label className="check"><input type="checkbox" checked={kept} onChange={e => setKept(e.target.checked)} /><span>I have written it on paper and put it somewhere safe</span></label><div className="acts end"><button className="b1" disabled={!kept} onClick={done}>Continue</button></div></div></div>
  return <div className="auth"><div className="brand"><Logo />APEX</div><form className="panel" onSubmit={go}><h1>{mode === 'setup' ? 'Set up APEX' : mode === 'login' ? 'Sign in' : 'Reset your password'}</h1>{mode === 'setup' && <p>Your books stay on this computer, encrypted with your password.</p>}
    {mode === 'setup' && <Field label="Your name"><input autoFocus {...f('name')} /></Field>}<Field label="User ID"><input autoFocus={mode === 'login'} autoComplete="username" autoCapitalize="none" {...f('user')} /></Field>{mode === 'recover' && <Field label="Recovery code"><input {...f('code')} /></Field>}<Field label={mode === 'recover' ? 'New password' : 'Password'} hint={mode !== 'login' ? 'At least 10 characters. A short sentence works well.' : undefined}><input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} {...f('password')} /></Field>{mode !== 'login' && <Field label="Password again"><input type="password" autoComplete="new-password" {...f('again')} /></Field>}{mode === 'login' && need && <Field label="Code from your authenticator app"><input autoFocus inputMode="numeric" maxLength={6} {...f('code')} /></Field>}
    {err && <p className="bad" role="alert">{err}</p>}<div className="acts" style={{ justifyContent: 'space-between' }}>{ready ? <button type="button" className="tl" onClick={() => { set(mode === 'login' ? 'recover' : 'login'); setErr('') }}>{mode === 'login' ? 'Forgot password' : 'Back to sign in'}</button> : <span />}<button className="b1" disabled={busy}>{mode === 'setup' ? 'Set up' : mode === 'login' ? 'Sign in' : 'Reset and sign in'}</button></div></form></div>
}

function NewCompany({ close, done, first }: { close?: () => void; done: (id: string) => void; first?: boolean }) {
  const y = new Date().getMonth() < 3 ? new Date().getFullYear() - 1 : new Date().getFullYear(), [d, set] = useState<D>({ name: '', gstin: '', type: 'Private company', booksFrom: `${y}-04-01`, state: '27' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const run = async (body: D) => { setBusy(true); setErr(''); try { done((await post('/api/companies', body)).id) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  const form = <form onSubmit={e => { e.preventDefault(); const g = d.gstin.trim().toUpperCase(); run({ company: { ...d, gstin: g, pan: g.slice(2, 12), state: g.slice(0, 2) || d.state } }) }}><Field label="Company name"><input autoFocus required value={d.name} onChange={e => set({ ...d, name: e.target.value })} /></Field><Field label="GSTIN" hint="Leave empty if not registered"><input maxLength={15} value={d.gstin} onChange={e => set({ ...d, gstin: e.target.value })} /></Field><Field label="Type"><Pick v={d.type} set={v => set({ ...d, type: v })} list={['Private company', 'Public company', 'LLP', 'Partnership', 'Proprietorship', 'Trust'].map(x => [x, x])} /></Field><Field label="Books begin on"><input type="date" required value={d.booksFrom} onChange={e => set({ ...d, booksFrom: e.target.value })} /></Field>{err && <p className="bad" role="alert">{err}</p>}<div className="acts" style={{ justifyContent: 'space-between' }}><button type="button" className="b2" disabled={busy} onClick={() => run({ demo: true, which: first ? 'main' : 'sister' })}>{first ? 'Open a sample company' : 'Add the sample sister company'}</button><button className="b1" disabled={busy}>Create company</button></div></form>
  return first ? <div className="auth"><div className="brand"><Logo />APEX</div><div className="panel"><h1 style={{ marginBottom: 16 }}>Your first company</h1>{form}</div></div> : <Dialog title="Add a company" close={close!}><div className="auth" style={{ padding: 0 }}>{form}</div></Dialog>
}

function Search() {
  const { go, open, ledger } = useApp(), [q, set] = useState(''), s = useView<D[]>(q.length > 1 ? 'search' : null, { q }), ref = useRef<HTMLInputElement>(null)
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  const pages = q.length > 1 ? NAV.flatMap(([, l]) => l).filter(([, n]) => n.toLowerCase().includes(q.toLowerCase())).slice(0, 4) : [], end = (f: () => void) => { set(''); f() }
  return <div className="sr" onKeyDown={e => { if (e.key === 'Escape') set(''); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const b = [...e.currentTarget.querySelectorAll('button')] as HTMLElement[], i = b.indexOf(document.activeElement as HTMLElement); e.preventDefault(); (b[i + (e.key === 'ArrowDown' ? 1 : -1)] || ref.current)?.focus() } }}><input ref={ref} type="search" aria-label="Search" placeholder="Search entries, ledgers, documents (Ctrl K)" value={q} onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && q.trim()) end(() => go('ask', { q })) }} />
    {q.length > 1 && <div className="hits">{pages.map(([p, n]) => <button key={p} onClick={() => end(() => go(p))}>{n}<small>Page</small></button>)}{(s.data || []).map(h => <button key={h.kind + h.id} onClick={() => end(() => h.kind === 'Ledger' ? ledger(h.id) : h.kind === 'Entry' ? open(h.id) : go('docs'))}>{h.name}<small>{h.kind}, {h.sub}</small></button>)}<button onClick={() => end(() => go('ask', { q }))}>Ask: {q}<small>Look for a report that answers this</small></button></div>}</div>
}

function Shell({ user, out }: { user: D; out: () => void }) {
  const [list, setList] = useState<D[] | null>(null), [cid, setCid] = useState(pref('company', '')), [meta, setMeta] = useState<Meta | null>(null), [tick, setTick] = useState(0), [r, setR] = useState(read), [vid, open] = useState(''), [led, ledger] = useState(''), [msg, setMsg] = useState<{ m: string; bad?: boolean } | null>(null), [menu, setMenu] = useState(false), [add, setAdd] = useState(false), [full, setFull] = useState(pref('menu', 'simple') === 'full'), [theme, setTheme] = useState(pref('theme', 'light')), t = useRef(0), tref = useRef<HTMLDivElement>(null)
  const load = useCallback(() => get<D[]>('/api/companies').then(l => { setList(l); setCid(c => l.some(x => x.id === c && !x.damaged) ? c : l.find(x => !x.damaged)?.id || '') }), [])
  useEffect(() => { load() }, [load])
  useEffect(() => { const h = () => { setR(read()); setMenu(false); scrollTo(0, 0) }; addEventListener('hashchange', h); return () => removeEventListener('hashchange', h) }, [])
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('apex.theme', theme) }, [theme])
  useEffect(() => { if (!cid) return; localStorage.setItem('apex.company', cid); post<Meta>(`/api/c/${cid}/view/meta`).then(setMeta, () => 0) }, [cid, tick])
  const toast = useCallback((m: string, bad?: boolean) => { clearTimeout(t.current); setMsg(m ? { m, bad } : null); t.current = window.setTimeout(() => setMsg(null), bad ? 9000 : 4500) }, [])
  // The toast must sit above an open dialog, so it uses the browser's top layer.
  useEffect(() => { const e = tref.current as D; if (msg && e?.showPopover) { try { e.hidePopover() } catch { /* not open */ } e.showPopover() } }, [msg])
  const go = useCallback((page: string, q?: Record<string, string>) => { open(''); ledger(''); const h = `#/${page}${q ? '?' + new URLSearchParams(q) : ''}`; if (h === location.hash) dispatchEvent(new Event('hashchange')); else location.hash = h }, [])
  const ctx = useMemo<Ctx | null>(() => meta && { cid, meta, tick, refresh: () => setTick(x => x + 1), go, q: r.q, open, ledger, toast, user }, [cid, meta, tick, go, r, toast, user])
  if (!list) return null
  if (!cid) return list.length ? <div className="auth"><div className="panel"><h1>These books could not be opened</h1><p style={{ margin: '10px 0' }}>They were changed outside APEX or are damaged. Restore a backup, or add another company.</p><button className="b1" onClick={() => setAdd(true)}>Add a company</button></div>{add && <NewCompany close={() => setAdd(false)} done={id => { setAdd(false); setCid(id); load() }} />}</div> : <NewCompany first done={id => { setCid(id); load() }} />
  if (!ctx || !meta) return null
  const Page = PAGES[r.page], damaged = list.filter(c => c.damaged)
  return <App.Provider value={ctx}><div className="shell"><nav className={'rail' + (menu ? ' open' : '')} aria-label="Main"><div className="brand"><Logo />APEX<span style={{ flex: 1 }} /><button className="menu b2" onClick={() => setMenu(false)}>Close</button></div>
    <Pick className="co" aria-label="Company" v={cid} set={v => { if (v === '+') setAdd(true); else { setMeta(null); setCid(v); go('home') } }} list={[...list.filter(c => !c.damaged).map(c => [c.id, c.name] as [string, string]), ['+', 'Add a company']]} />
    {NAV.map(([h, l], i) => { const v = l.filter(x => full || x[2] || x[0] === r.page); return v.length > 0 && <div key={i}>{h ? <h3>{h}</h3> : i > 0 && <div style={{ height: 14 }} />}{v.map(([p, n]) => <button key={p} className="it" aria-current={p === r.page ? 'page' : undefined} onClick={() => go(p)}><span>{n}</span>{p === 'approvals' && meta.pending > 0 && <span>{meta.pending}</span>}</button>)}</div> })}
    <button className="it" onClick={() => { localStorage.setItem('apex.menu', full ? 'simple' : 'full'); setFull(!full) }}>{full ? 'Shorter menu' : 'Show everything'}</button></nav>
    <main><div className="top"><button className="menu b2" onClick={() => setMenu(true)}>Menu</button><Search /><span className="sp" /><span className="who muted">{user.name}, {meta.roles[meta.me?.role] || ''}</span><button className="b2" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light' : 'Dark'}</button><button className="b2" onClick={async () => { await post('/api/logout'); out() }}>Lock</button></div>
      {meta.company.demo && <p className="demo">Sample company with made-up figures and planted mistakes. Today is taken as {new Date(meta.at + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}.</p>}{damaged.length > 0 && <p className="demo"><Mark s="fail">{damaged.map(c => c.name).join(', ')} could not be opened</Mark> The books were changed outside APEX or are damaged. Restore a backup from Settings.</p>}
      <Guard key={r.page + cid + JSON.stringify(r.q)}><Page /></Guard></main></div>
    {led && <Guard key={'l' + led}><Ledger id={led} close={() => ledger('')} /></Guard>}{vid && <Guard key={vid}><Voucher id={vid} close={() => open('')} /></Guard>}{add && <NewCompany close={() => setAdd(false)} done={id => { setAdd(false); setMeta(null); setCid(id); load(); go('home') }} />}
    {msg && <div ref={tref} popover="manual" role="status" className={'toast' + (msg.bad ? ' err' : '')}>{msg.m}</div>}</App.Provider>
}

function Root() {
  const [s, set] = useState<D>(null), [err, setErr] = useState(''), load = useCallback(() => { get('/api/state').then(set, e => setErr(e.message)) }, [])
  useEffect(() => { document.documentElement.dataset.theme = pref('theme', 'light'); load(); events.addEventListener('signedout', load); return () => events.removeEventListener('signedout', load) }, [load])
  if (!s) return err ? <div className="auth"><p className="panel">{err}</p></div> : null
  return s.user ? <Shell user={s.user} out={load} /> : <Auth key={String(s.ready)} ready={s.ready} done={load} />
}
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
