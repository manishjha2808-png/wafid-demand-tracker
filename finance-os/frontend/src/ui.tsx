import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, blob, post, save, type D } from './api'

// ---------- app context ----------
export type Meta = { company: D; me: D; users: D[]; settings: D; lockedTo: string; at: string; period: string; fy: number; periods: [string, string][]; pending: number; roles: Record<string, string>; groups: string[]; vtypes: string[]; states: Record<string, string>; hash: string; events: number }
export type Ctx = { cid: string; meta: Meta; tick: number; refresh: () => void; go: (page: string, q?: Record<string, string>) => void; q: Record<string, string>; open: (vid: string) => void; ledger: (id: string) => void; toast: (m: string, bad?: boolean) => void; user: D }
export const App = createContext<Ctx>(null as unknown as Ctx)
export const useApp = () => useContext(App)

export function useView<T = D>(name: string | null, args: Record<string, unknown> = {}) {
  const { cid, tick } = useApp(), key = JSON.stringify(args)
  const [s, set] = useState<{ data?: T; error?: string; busy: boolean; for?: string }>({ busy: true })
  useEffect(() => {
    if (!name) return
    let live = true
    set(o => ({ ...o, busy: true }))
    post<T>(`/api/c/${cid}/view/${name}`, JSON.parse(key)).then(data => live && set({ data, busy: false, for: name + key }), e => live && set({ error: e.message, busy: false }))
    return () => { live = false }
  }, [cid, name, key, tick])
  return s
}
/** Runs a change, reports the result, and refreshes every open view. */
export function useExec() {
  const { cid, refresh, toast } = useApp()
  return useCallback(async (cmd: string, args: D, ok?: string) => {
    try { const r = await post(`/api/c/${cid}/exec`, { cmd, args }); refresh(); if (ok) toast(ok); return r } catch (e) { toast((e as Error).message, true); return null }
  }, [cid, refresh, toast])
}
export function useAct() {
  const { toast } = useApp()
  const [busy, set] = useState(false)
  const run = useCallback(async (f: () => Promise<unknown>) => { set(true); try { await f() } catch (e) { toast((e as ApiError).message, true) } finally { set(false) } }, [toast])
  return [run, busy] as const
}

// ---------- pieces ----------
export const Head = ({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) => <header className="head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children && <div className="acts">{children}</div>}</header>
export const Panel = ({ title, sub, act, children, flush }: { title?: ReactNode; sub?: ReactNode; act?: ReactNode; children: ReactNode; flush?: boolean }) => <section className={'panel' + (flush ? ' flush' : '')}>{(title || act) && <div className="ph"><div>{title && <h2>{title}</h2>}{sub && <p>{sub}</p>}</div>{act && <div className="acts">{act}</div>}</div>}{children}</section>
const MARK: Record<string, [string, string]> = {
  critical: ['bad', 'Critical'], high: ['bad', 'High'], fail: ['bad', 'Failed'], medium: ['warn', 'Medium'], warn: ['warn', 'Check'], todo: ['warn', 'To do'], pending: ['warn', 'Waiting'], returned: ['warn', 'Sent back'], wait: ['warn', 'Waiting'], info: ['note', 'For information'], low: ['note', 'Low'],
  pass: ['good', 'Passed'], done: ['good', 'Done'], posted: ['good', 'Posted'], rejected: ['note', 'Rejected'], 'rolled back': ['note', 'Rolled back'], reversed: ['note', 'Reversed']
}
export const Mark = ({ s, children }: { s: string; children?: ReactNode }) => { const [c, t] = MARK[s] || ['note', s]; return <span className={'mark ' + c}><svg viewBox="0 0 10 10" aria-hidden="true">{c === 'good' ? <path d="M1.5 5.2 4 7.7l4.5-5.4" fill="none" stroke="currentColor" strokeWidth="1.8" /> : c === 'bad' ? <path d="M5 .8 9.4 9H.6z" fill="currentColor" /> : c === 'warn' ? <circle cx="5" cy="5" r="4" fill="currentColor" /> : <circle cx="5" cy="5" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.4" />}</svg>{children || t}</span> }
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>
export const Wait = ({ s }: { s: { error?: string } }) => s.error ? <p className="empty bad">{s.error}</p> : <p className="empty">Working…</p>
export const Tabs = ({ v, set, list }: { v: string; set: (k: string) => void; list: [string, ReactNode][] }) => <div className="tabs" role="tablist">{list.map(([k, t]) => <button key={k} role="tab" aria-selected={k === v} onClick={() => set(k)}>{t}</button>)}</div>
export const Field = ({ label, hint, children, wide }: { label: string; hint?: ReactNode; children: ReactNode; wide?: boolean }) => <label className={'field' + (wide ? ' wide' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
export const Pick = ({ v, set, list, ...x }: { v: string; set: (v: string) => void; list: [string, string][]; [k: string]: unknown }) => <select value={v} onChange={e => set(e.target.value)} {...x}>{list.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
export const Rows = ({ list }: { list: [ReactNode, ReactNode, ('sum' | 'sub' | '')?][] }) => <dl className="rows">{list.map(([a, b, c], i) => <div key={i} className={c || ''}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>

export type Col<T> = { h: ReactNode; v: (r: T) => ReactNode; n?: boolean; s?: (r: T) => string | number; w?: string }
export function Table<T>({ cols, rows, onRow, empty, id, max = 200, foot, sel }: { cols: Col<T>[]; rows: T[]; onRow?: (r: T) => void; empty?: ReactNode; id?: (r: T, i: number) => string | number; max?: number; foot?: ReactNode; sel?: (r: T) => boolean }) {
  const [sort, setSort] = useState<[number, number] | null>(null), [n, more] = useState(max)
  if (!rows.length) return <Empty>{empty || 'Nothing to show.'}</Empty>
  const s = sort && cols[sort[0]].s, l = s ? rows.slice().sort((a, b) => { const x = s(a), y = s(b); return (x < y ? -1 : x > y ? 1 : 0) * sort![1] }) : rows
  return <><div className="tw"><table><thead><tr>{cols.map((c, i) => <th key={i} className={c.n ? 'n' : ''} style={c.w ? { width: c.w } : undefined} aria-sort={sort?.[0] === i ? (sort[1] > 0 ? 'ascending' : 'descending') : undefined}>{c.s ? <button onClick={() => setSort(sort?.[0] === i ? [i, -sort[1]] : [i, c.n ? -1 : 1])}>{c.h}</button> : c.h}</th>)}</tr></thead>
    <tbody>{l.slice(0, n).map((r, i) => <tr key={id ? id(r, i) : i} className={(onRow ? 'go' : '') + (sel?.(r) ? ' sel' : '')} onClick={onRow && (e => { if (!(e.target as HTMLElement).closest('button,a,input,select') && !getSelection()?.toString()) onRow(r) })} tabIndex={onRow ? 0 : undefined} onKeyDown={onRow && (e => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r) })}>{cols.map((c, j) => <td key={j} className={c.n ? 'n' : ''}>{c.v(r)}</td>)}</tr>)}</tbody>{foot && <tfoot>{foot}</tfoot>}</table></div>
    {rows.length > n && <button className="more" onClick={() => more(n + 300)}>Show more ({rows.length - n} left)</button>}</>
}

/** A plain grid of values from the report engine, with export. */
export type Sheet = { name: string; head: string[]; rows: (string | number | null)[][]; note?: string }
export function Export({ title, sheets, folder }: { title: string; sheets: () => Sheet[]; folder?: string }) {
  const { cid } = useApp(), [run, busy] = useAct()
  const go = (fmt: string) => run(async () => save(await blob(`/api/c/${cid}/export`, { title, fmt, sheets: sheets(), folder }), `${title.replace(/[^\w .-]+/g, ' ')}.${fmt}`))
  return <><button className="b2" disabled={busy} onClick={() => go('xlsx')}>Excel</button><button className="b2" disabled={busy} onClick={() => go('pdf')}>PDF</button></>
}

export function Dialog({ title, close, children, side }: { title: ReactNode; close: () => void; children: ReactNode; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { const d = ref.current!; if (!d.open) d.showModal() }, [])
  return <dialog ref={ref} className={side ? 'side' : ''} onCancel={e => { e.preventDefault(); close() }} onMouseDown={e => { if (e.target === ref.current) close() }}><div className="dh"><h2>{title}</h2><button className="x" aria-label="Close" onClick={close}><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13" stroke="currentColor" strokeWidth="1.6" /></svg></button></div><div className="db">{children}</div></dialog>
}
/** Ask for one line of text, used wherever the law or the audit trail needs a reason. */
export function Reason({ title, label, ok, close, go, children }: { title: string; label: string; ok: string; close: () => void; go: (t: string) => Promise<unknown>; children?: ReactNode }) {
  const [t, set] = useState(''), [run, busy] = useAct()
  return <Dialog title={title} close={close}><form onSubmit={e => { e.preventDefault(); run(async () => { if (await go(t.trim()) !== null) close() }) }}>{children}<Field label={label} wide><textarea rows={3} autoFocus required value={t} onChange={e => set(e.target.value)} /></Field><div className="acts end"><button type="button" className="b2" onClick={close}>Cancel</button><button className="b1" disabled={busy || !t.trim()}>{ok}</button></div></form></Dialog>
}
export function Drop({ onFiles, label, hint, multiple, busy }: { onFiles: (f: File[]) => void; label: string; hint?: string; multiple?: boolean; busy?: boolean }) {
  const [over, set] = useState(false), ref = useRef<HTMLInputElement>(null)
  return <div className={'drop' + (over ? ' over' : '')} onDragOver={e => { e.preventDefault(); set(true) }} onDragLeave={() => set(false)} onDrop={e => { e.preventDefault(); set(false); if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]) }}>
    <button className="b1" disabled={busy} onClick={() => ref.current!.click()}>{busy ? 'Reading…' : label}</button><p>{hint}</p>
    <input ref={ref} type="file" hidden multiple={multiple} onChange={e => { const f = [...(e.target.files || [])]; e.target.value = ''; if (f.length) onFiles(f) }} /></div>
}

// ---------- charts ----------
const useWidth = () => { const ref = useRef<HTMLDivElement>(null), [w, set] = useState(640); useLayoutEffect(() => { const o = new ResizeObserver(e => set(Math.max(260, e[0].contentRect.width))); o.observe(ref.current!); return () => o.disconnect() }, []); return [ref, w] as const }
const ticks = (lo: number, hi: number) => { const span = hi - lo || 1, raw = span / 4, m = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].map(k => k * m).find(k => k >= raw)!; const out = []; for (let t = Math.floor(lo / s) * s; t <= hi + s * 0.999; t += s) out.push(t); return out }
export type Series = { name: string; c: 'c1' | 'c2'; v: number[] }
export function Chart({ kind, labels, series, fmt, axis, note }: { kind: 'bars' | 'line'; labels: string[]; series: Series[]; fmt: (x: number) => string; axis: (x: number) => string; note?: (i: number) => string }) {
  const [ref, w] = useWidth(), [at, set] = useState<number | null>(null), [tab, setTab] = useState(false)
  const H = 230, L = 58, B = 26, T = 10, W = w - L - 6, all = series.flatMap(s => s.v), tk = ticks(Math.min(0, ...all), Math.max(1, ...all)), lo = tk[0], hi = tk[tk.length - 1], y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo)), step = W / labels.length, bw = Math.min(16, (step - 8) / series.length - 1), x = (i: number) => L + step * (i + 0.5), every = Math.ceil(labels.length / Math.max(2, Math.floor(W / 66)))
  return <div className="chart"><div className="ct">{series.length > 1 && <span className="lg">{series.map(s => <i key={s.name}><b className={s.c} />{s.name}</i>)}</span>}<button className="tl" onClick={() => setTab(!tab)}>{tab ? 'Show chart' : 'Show table'}</button></div>
    <div ref={ref} style={{ position: 'relative' }}>{tab ? <Table rows={labels.map((l, i) => ({ l, i }))} cols={[{ h: 'Period', v: r => r.l }, ...series.map(s => ({ h: s.name, n: true, v: (r: { i: number }) => fmt(s.v[r.i]) }))]} /> : <>
      <svg width={w} height={H} role="img" aria-label={series.map(s => s.name).join(' and ')} onMouseLeave={() => set(null)}>
        {tk.map(t => <g key={t}><line x1={L} x2={w - 6} y1={y(t)} y2={y(t)} className={t === 0 ? 'base' : 'grid'} /><text x={L - 8} y={y(t) + 4} textAnchor="end">{axis(t)}</text></g>)}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={H - 7} textAnchor="middle">{l}</text>)}
        {at != null && kind === 'line' && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="cross" />}
        {kind === 'bars' ? series.map((s, k) => s.v.map((v, i) => { const h = Math.abs(y(v) - y(0)), left = x(i) - (bw + 2) * series.length / 2 + k * (bw + 2) + 1, r = Math.min(4, bw / 2, h), up = v >= 0; return h > 0 && <path key={k + '-' + i} className={s.c + (at != null && at !== i ? ' dim' : '')} d={up ? `M${left} ${y(0)}V${y(v) + r}q0-${r} ${r}-${r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${y(0)}z` : `M${left} ${y(0)}V${y(v) - r}q0 ${r} ${r} ${r}h${bw - 2 * r}q${r} 0 ${r}-${r}V${y(0)}z`} /> })) : series.map(s => <g key={s.name}><polyline className={s.c} points={s.v.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />{at != null && <circle className={s.c} cx={x(at)} cy={y(s.v[at])} r="5" />}</g>)}
        {labels.map((l, i) => <rect key={l + i} x={x(i) - step / 2} y={0} width={step} height={H} fill="transparent" tabIndex={0} aria-label={`${l}: ${series.map(s => `${s.name} ${fmt(s.v[i])}`).join(', ')}`} onMouseEnter={() => set(i)} onFocus={() => set(i)} onBlur={() => set(null)} onClick={() => set(i)} />)}
      </svg>{at != null && <div className="tip" style={{ left: Math.min(Math.max(x(at) - 90, 0), w - 190) }}><strong>{labels[at]}</strong>{series.map(s => <span key={s.name}><b className={s.c} />{s.name}<em>{fmt(s.v[at])}</em></span>)}{note && <small>{note(at)}</small>}</div>}</>}</div></div>
}
