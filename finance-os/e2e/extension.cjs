// Runs the real extension in Chromium with the real native helper and backend, against a stand-in for the GST portal.
// Two things differ from daily use, because a test cannot click the toolbar button: the popup is opened as a page,
// and this copy of the manifest is given access to the stand-in portal (a real click grants that for one page).
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert'), { chromium } = require('playwright')
const root = path.resolve(__dirname, '..'), out = process.argv[2] || os.tmpdir(), home = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-ext-')), py = process.env.APEX_PYTHON || 'python3', wait = ms => new Promise(r => setTimeout(r, ms))
const until = async (f, what, ms = process.platform === 'win32' ? 25000 : 9000) => { const t = Date.now(); for (;;) { const r = await f().catch(() => 0); if (r) return r; if (Date.now() - t > ms) throw new Error('timed out: ' + what); await wait(80) } }
const twoB = JSON.stringify({ data: { rtnprd: '122026', docdata: { b2b: [] } } })
const site = http.createServer((q, r) => { if (q.url === '/2b') { r.setHeader('Content-Disposition', 'attachment; filename="returns_122026_GSTR2B.json"'); r.end(twoB) } else { r.setHeader('content-type', 'text/html'); r.end('<title>Ledger</title><h2>Electronic credit ledger</h2><input type=password value=TOPSECRET><table><tr><th>Date</th><th>IGST</th></tr><tr><td>01/12/2026</td><td>1,200.00</td></tr><tr><td><input value=TOPSECRET></td><td>5</td></tr><tr style="display:none"><td>hidden</td><td>9</td></tr></table>') } })
;(async () => {
  await new Promise(r => site.listen(0, '127.0.0.1', r)); const kids = []; let code = 1
  try {
    const ext = path.join(home, 'ext'); fs.cpSync(path.join(root, 'extension'), ext, { recursive: true }); const man = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'))); assert.ok(!man.host_permissions && !man.content_scripts, 'no standing access to any site'); man.host_permissions = ['http://*.gst.gov.in/*']; fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(man))
    const dl = path.join(home, 'Downloads'), prof = path.join(home, '.config', 'chromium'); fs.mkdirSync(path.join(prof, 'Default'), { recursive: true }); fs.writeFileSync(path.join(prof, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: dl, prompt_for_download: false } }))
    const srv = spawn(process.env.APEX_EXE || py, [...(process.env.APEX_EXE ? [] : ['-m', 'apex']), 'serve', '--data', path.join(home, 'PROJECT_APEX'), '--port', '0'], { cwd: path.join(root, 'backend'), env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'inherit'] }); kids.push(srv)
    const port = await new Promise(ok => srv.stdout.on('data', d => { const m = /READY (\d+)/.exec(d); if (m) ok(m[1]) }))
    let jar = ''; const api = async (p, d) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: d ? 'POST' : 'GET', headers: { 'x-apex': '1', cookie: jar, 'content-type': 'application/json' }, body: d && JSON.stringify(d) }); jar = (r.headers.get('set-cookie') || jar).split(';')[0]; return r.json() }
    // Chromium is started by hand and spoken to directly, because Playwright renames downloads.
    const br = spawn(chromium.executablePath(), ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${prof}`, `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, '--disable-features=DisableLoadExtensionCommandLineSwitch', '--no-proxy-server', '--no-first-run', `--host-resolver-rules=MAP *.gst.gov.in 127.0.0.1`, 'about:blank'], { env: { ...process.env, HOME: home }, stdio: 'ignore' }); kids.push(br)
    const dbg = await until(async () => fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n'), 'browser start'), ws = new WebSocket(`ws://127.0.0.1:${dbg[0]}${dbg[1]}`); await new Promise(r => { ws.onopen = r })
    let n = 0; const calls = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const [ok, no] = calls.get(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result) } }
    const cdp = (method, params = {}, sessionId) => new Promise((ok, no) => { calls.set(++n, [ok, no]); ws.send(JSON.stringify({ id: n, method, params, sessionId })) })
    const page = async url => { const { targetId } = await cdp('Target.createTarget', { url }), { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }); const ev = async x => { const r = await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value }; return { id: sessionId, ev, shot: async f => fs.writeFileSync(path.join(out, f), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, sessionId)).data, 'base64')), size: (w, h) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false }, sessionId) } }
    const id = /EXT_ID = "(\w+)"/.exec(fs.readFileSync(path.join(root, 'backend/apex/connect.py'), 'utf8'))[1]
    await until(async () => (await cdp('Target.getTargets')).targetInfos.some(t => t.url === `chrome-extension://${id}/worker.js`), 'the extension to load with the ID the helper expects')
    // download from the portal while APEX is locked
    const portal = await page(`http://return.gst.gov.in:${site.address().port}/ledger`); await until(() => portal.ev('document.querySelectorAll("table").length'), 'portal page').catch(async e => { const again = await cdp('Page.navigate', { url: `http://return.gst.gov.in:${site.address().port}/ledger` }, portal.id); throw new Error(`${e.message}; it shows ${await portal.ev('location.href + " " + document.body.innerText.slice(0, 300)')} ${again.errorText || ''}`) })
    await portal.ev('location.href = "/2b"')
    const pop0 = await page(`chrome-extension://${id}/popup.html`); const log = () => pop0.ev('chrome.storage.local.get("log").then(x => x.log || [])')
    await until(async () => (await log())[0]?.st === 'found', 'the download to be noticed'); assert.equal((await log())[0].portal, 'GST portal')
    assert.ok(!fs.existsSync(path.join(home, 'PROJECT_APEX', 'Companies', '_tray')), 'nothing is sent without a click')
    const tab = await pop0.ev('chrome.tabs.query({}).then(t => t.filter(x => /gst\\.gov\\.in/.test(x.url))).then(t => t[0].id)'), pop = await page(`chrome-extension://${id}/popup.html?tab=${tab}`); await pop.size(380, 640)
    const click = t => pop.ev(`[...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(t)}).click()`), text = () => pop.ev('document.body.innerText')
    await until(async () => /APEX is locked/.test(await text()), 'locked message'); await click('Send to APEX'); await until(async () => (await log())[0].st === 'waiting', 'waiting state')
    // unlock and send again
    await api('/api/setup', { user: 'owner', name: 'Owner', password: 'correct horse 42' }); await click('Send to APEX'); await until(async () => (await log())[0].st === 'sent', 'file sent')
    let t = await api('/api/tray'); assert.equal(t.length, 1); assert.deepEqual([t[0].name, t[0].kind, t[0].host], ['returns_122026_GSTR2B.json', 'gstr2b', 'return.gst.gov.in'])
    // the same file again
    const again = await page(`http://return.gst.gov.in:${site.address().port}/ledger`); await until(() => again.ev('document.querySelectorAll("table").length'), 'portal page again'); await again.ev('location.href = "/2b"'); await until(async () => (await log()).length === 2, 'second download'); await click('Send to APEX').catch(() => 0); await until(async () => { await click('Send to APEX').catch(() => 0); return (await log())[0].st === 'duplicate' }, 'duplicate noticed'); assert.equal((await api('/api/tray')).length, 1)
    // a table on the page, without any form field
    await click('Read the tables on this page'); await until(async () => /3 rows/.test(await text()), 'table found'); await pop.shot('extension.png'); await click('Send'); t = await until(async () => { const l = await api('/api/tray'); return l.length === 2 && l }, 'table arrives')
    const blob = Buffer.from(await (await fetch(`http://127.0.0.1:${port}/api/activity?kind=import`, { headers: { cookie: jar } })).arrayBuffer()).toString(); assert.match(blob, /return\.gst\.gov\.in/)
    const got = require('child_process').execFileSync(py, ['-c', `
import json, sqlite3, sys
sys.path.insert(0, ${JSON.stringify(path.join(root, 'backend'))})
from apex import files, vault
x = sqlite3.connect(sys.argv[1] + '/Database/apex.db')
dek = vault.unwrap(x.execute('SELECT wrapped FROM logins').fetchone()[0], 'correct horse 42')
i, p = x.execute('SELECT id, path FROM files WHERE id = ?', (sys.argv[2],)).fetchone()
print(json.dumps(files.load(sys.argv[1], dek, p, i).decode()))`, path.join(home, 'PROJECT_APEX'), t.find(x => /csv$/.test(x.name)).id]).toString()
    assert.equal(JSON.parse(got), 'Date,IGST\r\n01/12/2026,"1,200.00"\r\n,5\r\n', 'only visible text may be sent, but APEX received ' + got)
    // switched off in APEX
    await api('/api/config', { extension: false }); await pop.ev('location.reload()'); await until(async () => /switched this extension off/.test(await text()), 'off switch')
    console.log('Extension test passed'); code = 0
  } catch (e) { console.log('PROBLEM', e.message) } finally { kids.reverse().forEach(k => k.kill('SIGKILL')); site.close(); await wait(300); fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); process.exit(code) }
})()
