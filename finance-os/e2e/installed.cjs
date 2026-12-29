// Tests the installed Windows program: the real window (through WebView2's own debugging port), OCR, downloads, the Chrome helper,
// a normal close, a forced kill and a restart with the same data. Usage: node e2e/installed.cjs <APEX.exe> <folder for screenshots>
const { chromium } = require('playwright'), { spawn, execFileSync, execSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert')
const [exe, out] = process.argv.slice(2), dir = path.dirname(exe), data = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-inst-')), root = path.join(data, 'PROJECT_APEX'), PW = 'correct horse 42', wait = ms => new Promise(r => setTimeout(r, ms)), py = process.env.APEX_PYTHON || 'python'
const until = async (f, what, ms = 60000) => { const t = Date.now(); for (;;) { const r = await Promise.resolve().then(f).catch(() => 0); if (r) return r; if (Date.now() - t > ms) throw new Error('timed out: ' + what); await wait(250) } }
const port = () => JSON.parse(fs.readFileSync(path.join(root, 'Database', 'runtime.json'), 'utf8')).port
const up = () => fetch(`http://127.0.0.1:${port()}/api/state`).then(r => r.ok, () => false)
const count = n => (execSync(`tasklist /FI "IMAGENAME eq ${n}" /NH`).toString().match(new RegExp(n.replace('.', '\\.'), 'gi')) || []).length
// The test drives the window through WebView2's debugging port. Newer runtimes read the setting from policy, not from the environment.
const policy = on => { for (const h of ['HKCU', 'HKLM']) try { execSync(on ? `reg add "${h}\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments" /v "${path.basename(exe)}" /t REG_SZ /d "--remote-debugging-port=9333" /f` : `reg delete "${h}\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments" /f`, { stdio: 'ignore' }) } catch { /* not allowed on this machine */ } }
const check = () => { const r = JSON.parse(execFileSync(path.join(dir, 'backend', 'apex-backend.exe'), ['check', '--data', root]).toString()); assert.ok(r.ok); return r.events }
const start = async () => {
  const t = Date.now(); spawn(exe, [], { env: { ...process.env, APEX_DATA: root, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9333' }, stdio: 'ignore', detached: true }).unref()
  await until(up, 'the backend to answer'); await until(() => fetch('http://127.0.0.1:9333/json/version').then(r => r.ok), 'the window engine to start', 90000); const br = await until(() => chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 15000, noDefaults: true }), 'the window', 60000), p = await until(() => br.contexts()[0].pages().find(x => x.url().startsWith(`http://127.0.0.1:${port()}/`)), 'the window to show APEX'); p.setDefaultTimeout(15000); console.log(`window ready after ${((Date.now() - t) / 1000).toFixed(1)} s`); return { br, p }
}
;(async () => {
  let code = 1
  try {
    policy(true); let { br, p } = await start(); await p.screenshot({ path: path.join(out, 'win-1-setup.png') })
    await p.getByLabel('Your name').fill('Owner'); await p.getByLabel('User ID').fill('owner'); await p.getByLabel('Password', { exact: false }).first().fill(PW); await p.getByLabel('Password again').fill(PW); await p.getByRole('button', { name: 'Set up' }).click()
    await p.getByRole('checkbox').check(); await p.getByRole('button', { name: 'Continue' }).click(); await p.getByRole('button', { name: 'Open a sample company' }).click(); await p.getByRole('heading', { name: /Position on/ }).waitFor(); await p.screenshot({ path: path.join(out, 'win-2-home.png') })
    // a scanned bill, read by the bundled Tesseract
    const pdf = path.join(data, 'bill.pdf'), png = path.join(data, 'scan.png'); execFileSync(py, [path.join(__dirname, 'bill.py'), pdf]); execFileSync(py, ['-c', 'import sys, pypdfium2; pypdfium2.PdfDocument(sys.argv[1])[0].render(scale=3).to_pil().save(sys.argv[2])', pdf, png])
    const go = async n => { await p.evaluate(h => { location.hash = '#/' + h }, n); await p.locator('main h1').waitFor() }
    await go('bill'); await p.locator('input[type=file]').setInputFiles(png); await p.getByRole('heading', { name: 'Checks' }).waitFor({ timeout: 40000 }); assert.equal(await p.getByLabel('Invoice number').inputValue(), 'SY/777'); assert.match(await p.locator('main').innerText(), /Read from the scan/); await p.waitForTimeout(800); await p.screenshot({ path: path.join(out, 'win-3-scan.png') })
    // a report saved from the window lands in Downloads and opens as a workbook
    const dl = execSync('powershell -NoProfile -Command "(New-Object -ComObject Shell.Application).NameSpace(\'shell:Downloads\').Self.Path"').toString().trim(), before = new Set(fs.existsSync(dl) ? fs.readdirSync(dl) : [])
    await go('reports'); await p.getByRole('button', { name: 'Excel' }).first().click(); const f = await until(() => fs.readdirSync(dl).find(x => !before.has(x) && /\.xlsx$/.test(x)), 'the Excel file', 20000); assert.match(execFileSync(py, ['-c', 'import sys, openpyxl; print(openpyxl.load_workbook(sys.argv[1]).active.max_row)', path.join(dl, f)]).toString(), /\d+/)
    // the Chrome helper, found the way Chrome finds it
    for (const b of ['Google\\Chrome', 'Microsoft\\Edge']) { const man = /REG_SZ\s+(.+\.json)/.exec(execSync(`reg query "HKCU\\Software\\${b}\\NativeMessagingHosts\\com.apex.connect" /ve`).toString())[1].trim(), host = JSON.parse(fs.readFileSync(man, 'utf8')); const m = Buffer.from('{"type":"status"}'), n = Buffer.alloc(4); n.writeUInt32LE(m.length); const r = execFileSync(host.path, [host.allowed_origins[0]], { input: Buffer.concat([n, m]) }); const a = JSON.parse(r.subarray(4)); assert.equal(r.readUInt32LE(0), r.length - 4); assert.ok(a.ok && !a.locked, 'helper talks to the running program') }
    // nothing readable on disk
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]); for (const x of walk(root)) { const b = fs.readFileSync(x); assert.ok(!b.includes('Steel Yard'), 'readable text in ' + x) }
    // one copy only
    spawn(exe, [], { env: { ...process.env, APEX_DATA: root }, stdio: 'ignore', detached: true }).unref(); await wait(3000); assert.equal(count('apex-backend.exe'), 1, 'a second start must not open a second backend')
    const name = path.basename(exe); await br.close().catch(() => 0); execSync(`taskkill /IM "${name}"`); await until(async () => count('apex-backend.exe') === 0 && count(name) === 0, 'a clean stop', 15000); const saved = check(); assert.ok(saved > 100, 'saved events')
    ;({ br, p } = await start()); await p.getByLabel('Password').fill(PW); if (await p.getByLabel('User ID').inputValue() === '') await p.getByLabel('User ID').fill('owner'); await p.getByRole('button', { name: 'Sign in' }).click(); await p.getByRole('heading', { name: /Position on/ }).waitFor()
    await br.close().catch(() => 0); execSync(`taskkill /F /IM "${name}"`); await until(async () => count('apex-backend.exe') === 0, 'the backend to stop after the window is killed', 15000)
    assert.equal(check(), saved, 'every saved entry survived the kill')
    console.log('Installed program test passed,', saved, 'events intact'); code = 0
  } catch (e) { console.log('PROBLEM', e.stack)
    // what state the program was in
    for (const c of ["Get-Process apex*,msedgewebview2 -ErrorAction SilentlyContinue | Format-Table Id,ProcessName,Responding,MainWindowTitle,StartTime -AutoSize", "Get-NetTCPConnection -State Listen | Where-Object LocalPort -in 9333,17817 | Format-Table LocalAddress,LocalPort,OwningProcess", "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Select-Object -First 1 -ExpandProperty CommandLine | ForEach-Object { $_.Substring(0, [Math]::Min(700, $_.Length)) }", "Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\*','HKCU:\\Software\\Microsoft\\EdgeUpdate\\Clients\\*' -ErrorAction SilentlyContinue | Format-Table name,pv", "Get-WinEvent -FilterHashtable @{LogName='Application';Level=1,2;StartTime=(Get-Date).AddMinutes(-10)} -MaxEvents 5 -ErrorAction SilentlyContinue | Format-List TimeCreated,ProviderName,Message"]) try { console.log(execFileSync('powershell', ['-NoProfile', '-Command', c]).toString().trim().slice(0, 1800)) } catch (x) { console.log('(', x.message.slice(0, 120), ')') }
    console.log('targets', await fetch('http://127.0.0.1:9333/json').then(r => r.text(), x => x.message))
    try { execSync('powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save(\'' + path.join(out, 'win-failed.png') + '\')"') } catch { /* no desktop */ } } finally { policy(false); process.exit(code) }
})()
