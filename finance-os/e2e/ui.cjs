// Drives the real interface against the real backend in Chromium. Usage: node e2e/ui.cjs [folder for screenshots] [pages|tabs|flows|phone]; no part runs all four.
const { chromium } = require('playwright'), { spawn, execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert')
const root = path.resolve(__dirname, '..'), out = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'apex-shots-')), data = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-e2e-')), py = process.env.APEX_PYTHON || 'python3', PW = 'correct horse 42', part = process.argv[3], has = x => !part || part === x
fs.mkdirSync(out, { recursive: true })
const PAGES = ['home', 'approvals', 'ask', 'bill', 'new', 'entries', 'docs', 'import', 'orders', 'bank', 'reports', 'ledgers', 'assets', 'planning', 'group', 'gst', 'filing', 'tax', 'calendar', 'rules', 'findings', 'close', 'log', 'team', 'settings']
;(async () => {
  const srv = spawn(process.env.APEX_EXE || py, [...(process.env.APEX_EXE ? [] : ['-m', 'apex']), 'serve', '--data', path.join(data, 'PROJECT_APEX'), '--port', '0'], { cwd: path.join(root, 'backend'), env: { ...process.env, HOME: data }, stdio: ['ignore', 'pipe', 'inherit'] })
  const port = await new Promise((ok, no) => { srv.stdout.on('data', d => { const m = /READY (\d+)/.exec(d); if (m) ok(m[1]) }); srv.on('exit', no) }), url = `http://127.0.0.1:${port}/`
  const br = await chromium.launch(), bad = [], notes = []
  try {
    const cx = await br.newContext({ viewport: { width: 1360, height: 860 }, locale: 'en-IN', timezoneId: 'Asia/Kolkata', acceptDownloads: true }), p = await cx.newPage(); p.setDefaultTimeout(7000)
    p.on('pageerror', e => bad.push('page error: ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) bad.push('console: ' + m.text()) })
    p.on('request', r => { if (!r.url().startsWith(url) && !/^(blob|data|chrome-extension):/.test(r.url())) bad.push('outside request: ' + r.url()) })
    const shot = n => p.screenshot({ path: path.join(out, n + '.png'), fullPage: true }), toast = t => p.locator('.toast', { hasText: t }).waitFor({ timeout: 8000 })
    await p.goto(url); await shot('00-setup')
    await p.getByLabel('Your name').fill('Owner'); await p.getByLabel('User ID').fill('owner'); await p.getByLabel('Password', { exact: false }).first().fill(PW); await p.getByLabel('Password again').fill(PW); await p.getByRole('button', { name: 'Set up' }).click()
    assert.match(await p.locator('.code').innerText(), /[A-Z0-9-]{20,}/); await p.getByRole('checkbox').check(); await p.getByRole('button', { name: 'Continue' }).click()
    await p.getByRole('button', { name: 'Open a sample company' }).click(); await p.getByRole('heading', { name: /Position on/ }).waitFor()
    await p.getByRole('button', { name: 'Show everything' }).click()
    const visit = async (n, tag) => { await p.goto(url + '#/' + n); await p.waitForFunction(() => !/Working…/.test(document.querySelector('main')?.innerText || 'Working…') && !!document.querySelector('main h1'), null, { timeout: 10000 }); await p.waitForTimeout(120); const w = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (w > 0) bad.push(`${tag} ${n} is ${w}px too wide`); const e = await p.locator('.empty.bad').allInnerTexts(); if (e.length) bad.push(`${n}: ${e}`); if (await p.getByText('This page could not be shown').count()) bad.push(`${n} crashed`); await shot(`${tag}-${n}`) }
    if (has('pages')) for (const n of PAGES) await visit(n, 'desk')
    // tabs inside pages
    if (has('tabs')) for (const [n, tabs] of [['gst', ['Returns and books', 'Whole year', 'Portal ledgers and Form 26AS']], ['filing', ['GSTR-1 figures', 'GSTR-3B figures', 'Sign-off']], ['reports', ['Balance sheet', 'Cash flow', 'Trial balance', 'Receivables', 'Payables', 'Ratios', 'Stock']], ['tax', ['Advance tax', 'TDS not deducted', 'Tax audit papers']], ['settings', ['People', 'Your sign-in', 'Backup', 'Internet and extension', 'Local AI', 'Activity']]]) { await p.goto(url + '#/' + n); for (const t of tabs) { await p.getByRole('tab', { name: t, exact: true }).click(); await p.waitForTimeout(350); const e = await p.locator('.empty.bad').allInnerTexts(); if (e.length) bad.push(`${n} ${t}: ${e}`); if (await p.getByText('This page could not be shown').count()) bad.push(`${n} ${t} crashed`); await shot(`tab-${n}-${t.replace(/\W+/g, '_')}`) } }
    if (has('flows')) {
    // a bill: upload, review, submit, approve, look at the original
    const bill = path.join(data, 'bill.pdf'); execFileSync(py, [path.join(root, 'e2e', 'bill.py'), bill], { cwd: path.join(root, 'backend') })
    await p.goto(url + '#/bill'); await p.locator('input[type=file]').setInputFiles(bill); await p.getByRole('heading', { name: 'Checks' }).waitFor({ timeout: 15000 }); await p.waitForTimeout(600); await shot('flow-1-bill')
    await p.getByRole('button', { name: 'Send for approval' }).click(); await toast('Sent for approval'); await p.getByRole('heading', { name: 'Approvals' }).waitFor()
    const card = p.locator('.panel', { hasText: 'SY/777' }); await card.getByRole('button', { name: 'Review' }).click(); await p.getByRole('tab', { name: 'Checks' }).click(); await p.waitForTimeout(200); await shot('flow-2-checks'); await p.getByRole('button', { name: 'Approve', exact: true }).click(); await toast('Approved and posted')
    await p.locator('input[type=search]').first().fill('SY/777'); await p.locator('.hits button', { hasText: 'Entry,' }).first().click(); await p.getByRole('tab', { name: 'Document' }).click(); await p.locator('dialog .doc img').waitFor(); await p.waitForFunction(() => document.querySelector('dialog .doc img').naturalWidth > 500); assert.match(await p.locator('dialog .dh h2').innerText(), /PUR\/26-27\//); await p.getByRole('tab', { name: 'Audit trail' }).click(); await shot('flow-3-trail'); await p.locator('dialog').getByRole('button', { name: 'Close' }).click()
    // the same file again
    // unknown ledgers: one choice for all of them, then a different choice for one, and both must hold
    const day = path.join(data, 'day.csv'); fs.writeFileSync(day, 'Date,Voucher Type,Voucher No,Ledger,Debit,Credit\n05/12/2026,Journal,Z1,Zeta Repairs,100,\n05/12/2026,Journal,Z1,Zeta Traders,,100\n06/12/2026,Journal,Z2,Zeta Repairs,50,\n06/12/2026,Journal,Z2,Zeta Stores,,50\n')
    await p.goto(url + '#/import'); await p.getByLabel('File type').selectOption('daybook'); await p.locator('input[type=file]').setInputFiles(day); await p.getByText('3 ledgers have no group yet').waitFor(); assert.ok(await p.locator('main').getByRole('button', { name: 'Import', exact: true }).isDisabled())
    await p.getByLabel('Group for all remaining ledgers').selectOption('Sundry creditors'); await p.getByText('ledgers have no group yet').waitFor({ state: 'detached' }); await p.locator('tr', { hasText: 'Zeta Repairs' }).locator('select').selectOption('Indirect expenses'); await p.waitForFunction(() => [...document.querySelectorAll('main tr')].filter(r => /Zeta/.test(r.innerText)).map(r => r.querySelector('select').value).sort().join() === 'Indirect expenses,Sundry creditors,Sundry creditors'); await shot('flow-import-groups')
    await p.locator('main').getByRole('button', { name: 'Import', exact: true }).click(); await p.getByText('All 3 ledger balances were added up again').waitFor()
    await p.goto(url + '#/bill'); await p.locator('input[type=file]').setInputFiles(bill); await p.getByText('already been uploaded').waitFor()
    // journal typed by the owner cannot be approved by the owner
    await p.goto(url + '#/new'); await p.getByRole('tab', { name: 'Journal' }).click(); await p.getByLabel('Narration').fill('Test journal by owner'); await p.getByLabel('Ledger').nth(0).selectOption({ label: 'Rent' }); await p.getByLabel('Debit').nth(0).fill('1,250.50'); await p.getByLabel('Ledger').nth(1).selectOption({ label: 'Cash' }); await p.getByLabel('Credit').nth(1).fill('1250.5'); await p.getByText('Balanced at ₹1,250.50').waitFor(); await p.getByRole('button', { name: 'Send for approval' }).click(); await p.locator('.panel', { hasText: 'Test journal by owner' }).getByText('You prepared this entry').waitFor()
    // questions, keyboard search, export
    await p.keyboard.press('Control+k'); await p.keyboard.type('who owes us money'); await p.keyboard.press('Enter'); await p.getByRole('heading', { name: /Money due from customers/ }).waitFor(); const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Excel' }).click()]); assert.ok(fs.statSync(await dl.path()).size > 3000); await shot('flow-4-ask')
    // group accounts
    await p.getByLabel('Company', { exact: true }).selectOption('+'); await p.getByRole('button', { name: 'Add the sample sister company' }).click(); await p.getByRole('heading', { name: /Position on/ }).waitFor(); await p.goto(url + '#/group'); const c = p.locator('main .check input'); await c.nth(0).check(); await c.nth(1).check(); await p.getByRole('button', { name: 'Consolidate' }).click(); await p.getByText('Job work income from group').waitFor(); await shot('flow-5-group')
    await p.getByLabel('Company', { exact: true }).selectOption({ index: 0 }); await p.waitForTimeout(500)
    }
    if (has('phone')) { // phone and dark
    await p.getByRole('button', { name: 'Dark' }).click(); for (const n of ['home', 'filing', 'approvals']) await visit(n, 'dark')
    await p.getByRole('button', { name: 'Light' }).click(); await p.setViewportSize({ width: 390, height: 844 }); for (const n of PAGES) await visit(n, 'phone')
    await p.getByRole('button', { name: 'Menu' }).click(); await p.waitForTimeout(150); await p.screenshot({ path: path.join(out, 'phone-menu.png') })
    // lock and unlock
    await p.getByRole('button', { name: 'Close', exact: true }).click(); await p.getByRole('button', { name: 'Lock' }).click(); await p.getByRole('heading', { name: 'Sign in' }).waitFor(); await p.getByLabel('User ID').fill('owner'); await p.getByLabel('Password').fill(PW); await p.getByRole('button', { name: 'Sign in' }).click(); await p.locator('main h1').waitFor()
    }
    notes.push((part || 'all parts') + ' done')
  } catch (e) { bad.push('stopped: ' + e.message.slice(0, 900)); for (const x of br.contexts()) for (const q of x.pages()) await q.screenshot({ path: path.join(out, 'zz-failed.png') }).catch(() => 0) } finally { await br.close(); srv.kill(); await new Promise(r => { if (srv.exitCode !== null || srv.signalCode) r(); else srv.on('exit', r) }); fs.rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) }
  console.log(bad.length ? 'PROBLEMS\n' + bad.join('\n') : 'UI test passed', notes.join(), 'screenshots in', out); process.exit(bad.length ? 1 : 0)
})()
