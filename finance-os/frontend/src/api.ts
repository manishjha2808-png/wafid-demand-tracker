// Talks only to the local backend that served this page.
export type D = any // eslint-disable-line
export class ApiError extends Error { constructor(m: string, public code: number) { super(m) } }

export const events = new EventTarget()
async function done(r: Response) {
  if (r.status === 401) events.dispatchEvent(new Event('signedout'))
  if (!r.ok) throw new ApiError((await r.json().catch(() => ({}))).error || 'APEX did not answer. Start it again.', r.status)
  return r
}
const go = (p: string, o: RequestInit) => fetch(p, { ...o, headers: { 'x-apex': '1', ...(o.headers || {}) } }).catch(() => { throw new ApiError('APEX is not running. Start it again.', 0) }).then(done)
export const get = <T = D>(p: string): Promise<T> => go(p, {}).then(r => r.json())
export const post = <T = D>(p: string, d: unknown = {}): Promise<T> => go(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }).then(r => r.json())
export const upload = <T = D>(p: string, file: File | null, form: Record<string, string> = {}): Promise<T> => {
  const f = new FormData()
  if (file) f.append('file', file)
  Object.entries(form).forEach(([k, v]) => f.append(k, v))
  return go(p, { method: 'POST', body: f }).then(r => r.json())
}
export const blob = (p: string, d?: unknown) => go(p, d === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }).then(r => r.blob())
export function save(b: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(b)
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

// ---------- money and dates. The books count whole paise; GST and tax engines give rupees. ----------
const F = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const F0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
export const rs = (r: number | null | undefined) => r == null ? '' : r < 0 ? `(${F.format(-r)})` : F.format(r)
export const ps = (p: number | null | undefined) => p == null ? '' : rs(p / 100)
export const drcr = (p: number) => p === 0 ? '0.00' : `${F.format(Math.abs(p) / 100)} ${p > 0 ? 'Dr' : 'Cr'}`
export const n0 = (x: number) => F0.format(x)
/** Short form for key figures: ₹68.51 lakh, ₹1.24 crore. */
export const short = (p: number) => {
  const r = Math.abs(p / 100), s = p < 0 ? '−' : ''
  return r >= 1e7 ? `${s}₹${(r / 1e7).toFixed(2)} crore` : r >= 1e5 ? `${s}₹${(r / 1e5).toFixed(2)} lakh` : `${s}₹${F0.format(r)}`
}
export const nice = (d?: string) => { if (!d) return ''; const [y, m, x] = d.slice(0, 10).split('-'); return `${+x} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[+m - 1]} ${y}` }
export const stamp = (d?: string) => { if (!d) return ''; const x = new Date(d); return isNaN(+x) ? d : x.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) }
export const paise = (s: string | number) => Math.round(Number(String(s).replace(/,/g, '')) * 100) || 0
export const fyName = (y: number) => `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`
export const tax4 = (x: D) => x ? (x.igst || 0) + (x.cgst || 0) + (x.sgst || 0) + (x.cess || 0) : 0
