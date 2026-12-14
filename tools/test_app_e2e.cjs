// Browser end-to-end test of the paid app: locked -> access code -> run with the synthetic files -> run logged.
// Run:  node tools\test_app_e2e.cjs http://127.0.0.1:8788 [screenshotFolder]
// Needs: puppeteer-core (in marketing/reel/node_modules), Edge, ADMIN_KEY in .dev.vars. Creates a "TEST e2e" code, then ends + deletes it.
const path = require('path');
const fs = require('fs');
const root = path.join(__dirname, '..');
const puppeteer = require(path.join(root, 'marketing/reel/node_modules/puppeteer-core'));
const BASE = (process.argv[2] || 'http://127.0.0.1:8788').replace(/\/$/, '');
const OUT = process.argv[3] || require('os').tmpdir();
const ADMIN = fs.readFileSync(path.join(root, '.dev.vars'), 'utf8').match(/ADMIN_KEY=(.+)/)[1].trim();
const SYN = path.join(root, 'samples/synthetic');
const files = ['amazon_MTR_B2C_June-2026.csv', 'flipkart_Sales_Report_June-2026.xlsx', 'GSTR2B_062026.json', 'gst_9999999_6_2026.zip'].map((f) => path.join(SYN, f));
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('PASS', n); } else { fail++; console.log('FAIL', n, x === undefined ? '' : JSON.stringify(x).slice(0, 400)); } };
const adminCall = async (p, body) => (await fetch(BASE + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + ADMIN, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();

(async () => {
  const made = await adminCall('/api/admin/codes', { client: 'TEST e2e Traders', days: 30, count: 1, maxRuns: 5, maxGstins: 1 });
  const code = made.codes[0];
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/403/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  try {
    await page.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 90000 });
    const locked = await page.evaluate(() => ({ form: !document.getElementById('accessForm').hidden, on: !document.getElementById('accessOn').hidden }));
    ok(locked.form && !locked.on, 'app starts locked (code box shown)', locked);
    await page.screenshot({ path: path.join(OUT, 'e2e_1_locked.png') });

    const input = await page.$('#filesInput');
    await input.uploadFile(...files);
    await page.click('#runBtn');
    const msg = await page.$eval('#accessMsg', (e) => e.textContent);
    ok(/access code/i.test(msg), 'Make return files without a code asks for the code', msg);

    await page.type('#accessCode', 'zzzzzz');
    await page.click('#accessBtn');
    await page.waitForFunction(() => /not valid/i.test(document.getElementById('accessMsg').textContent), { timeout: 15000 }).catch(() => {});
    ok(/not valid/i.test(await page.$eval('#accessMsg', (e) => e.textContent)), 'wrong code shows an error');

    await page.click('#accessCode', { clickCount: 3 });
    await page.type('#accessCode', code);
    await page.click('#accessBtn');
    await page.waitForFunction(() => !document.getElementById('accessOn').hidden, { timeout: 15000 });
    const lic = await page.evaluate(() => document.getElementById('licClient').textContent + ' | ' + document.getElementById('licLeft').textContent);
    ok(/TEST e2e Traders/.test(lic) && /30 days left/.test(lic) && /5 runs left/.test(lic), 'code unlocks and shows days and runs left', lic);

    // One-time profile: asked right after unlocking; a bad email is refused in the box
    await page.waitForFunction(() => document.getElementById('profileDlg').open, { timeout: 10000 });
    ok(true, 'name + email box opens after unlocking');
    await page.screenshot({ path: path.join(OUT, 'e2e_2b_profile.png') });
    await page.type('#pfName', 'TEST e2e Person');
    await page.type('#pfEmail', 'not-an-email');
    await page.click('#pfSave');
    const bad = await page.$eval('#pfMsg', (e) => e.textContent);
    ok(/valid email/i.test(bad), 'bad email refused in the box', bad);
    await page.click('#pfEmail', { clickCount: 3 });
    await page.type('#pfEmail', 'Test.E2E@example.com');
    await page.click('#pfSave');
    await page.waitForFunction(() => !document.getElementById('profileDlg').open, { timeout: 15000 });
    const who = await page.$eval('#licUserText', (e) => e.textContent);
    ok(who === 'TEST e2e Person · test.e2e@example.com', 'details saved and shown on the access card', who);
    await page.waitForFunction(() => document.getElementById('engineCard').classList.contains('is-ready'), { timeout: 180000 });
    ok(true, 'engine loads after unlocking');
    await page.screenshot({ path: path.join(OUT, 'e2e_2_unlocked.png') });

    await page.click('#runBtn');
    await page.waitForFunction(() => !document.getElementById('viewResults').hidden, { timeout: 120000 });
    const tax = await page.$eval('#totTax', (e) => e.textContent);
    ok(tax === '₹3,983.00', 'results shown with the right total tax', tax);
    await page.screenshot({ path: path.join(OUT, 'e2e_3_results.png') });

    const runs = await adminCall('/api/admin/runs?code=' + code);
    const r = runs.runs && runs.runs[0];
    ok(r && r.status === 'ok' && r.gstin === '27AAPFU0939F1ZV' && r.period === '062026' && Math.abs(r.tax - 3983) < 0.01 && r.files_count === 5,
      'run summary saved on the server', r && { status: r.status, gstin: r.gstin, period: r.period, tax: r.tax, files: r.files_count });
    ok(r && JSON.parse(r.files).length === 5 && JSON.parse(r.platforms).length === 4, 'files and platforms listed in the log', r && r.files);
    ok(r && r.user_name === 'TEST e2e Person' && r.user_email === 'test.e2e@example.com', 'run saved with the user name + email', r && { n: r.user_name, e: r.user_email });
    const lic2 = await page.$eval('#licLeft', (e) => e.textContent);
    ok(/4 runs left/.test(lic2), 'runs left goes down to 4', lic2);

    // Reload: the saved licence is checked and the engine starts without typing the code again
    await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => !document.getElementById('accessOn').hidden, { timeout: 20000 });
    ok(true, 'licence remembered after reload');

    // Quarterly (QRMP): switch to Quarter, pick Apr-Jun 2026, run the synthetic quarter
    await page.click('.freq [data-freq="quarterly"]');
    await page.click('#periodQ');
    await page.waitForSelector('#ppGrid.is-q .pp-month[data-m="6"]', { timeout: 5000 });
    while ((await page.$eval('#ppYear', (e) => e.textContent)) !== '2026') {
      const y = +(await page.$eval('#ppYear', (e) => e.textContent));
      await page.click(y > 2026 ? '#ppPrev' : '#ppNext');
    }
    await page.click('#ppGrid .pp-month[data-m="6"]');
    const qText = await page.$eval('#periodQ', (e) => e.textContent);
    ok(/Apr–Jun 2026/.test(qText), 'quarter picker sets Apr–Jun 2026', qText);
    await page.screenshot({ path: path.join(OUT, 'e2e_4_quarter_pick.png') });
    const QSYN = path.join(root, 'samples/synthetic_quarter');
    const qFiles = fs.readdirSync(QSYN).map((f) => path.join(QSYN, f));
    await (await page.$('#filesInput')).uploadFile(...qFiles);
    await page.click('#runBtn');
    await page.waitForFunction(() => !document.getElementById('viewResults').hidden, { timeout: 120000 });
    const q = await page.evaluate(() => ({
      tax: document.getElementById('totTax').textContent,
      period: document.getElementById('resPeriod').textContent,
      cards: [].map.call(document.querySelectorAll('.tcard .tcard-no'), (e) => e.textContent),
    }));
    ok(q.tax === '₹11,949.00' && /Apr–Jun 2026/.test(q.period) && q.cards.indexOf('PMT-06') >= 0,
      'quarterly results: 3 months of tax, quarter label, month-wise card', q);
    await page.screenshot({ path: path.join(OUT, 'e2e_5_quarter_results.png'), fullPage: true });
    const qr = (await adminCall('/api/admin/runs?code=' + code)).runs[0];
    ok(qr && qr.status === 'ok' && qr.period === 'Q062026' && Math.abs(qr.tax - 11949) < 0.01,
      'quarterly run logged with period Q062026', qr && { status: qr.status, period: qr.period, tax: qr.tax });
    await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => !document.getElementById('accessOn').hidden, { timeout: 20000 });
    const remembered = await page.evaluate(() => document.getElementById('periodLabel').textContent);
    ok(/Quarter/.test(remembered), 'quarter mode remembered after reload', remembered);
    const users = (await adminCall('/api/admin/users')).users || [];
    const me = users.find((x) => x.email === 'test.e2e@example.com');
    ok(me && me.runs_total === 2 && me.runs_ok === 2 && me.codes === code, 'admin Users list counts this person\'s 2 runs', me);
    const asked = await page.evaluate(() => document.getElementById('profileDlg').open);
    ok(!asked, 'details not asked again after reload (one time only)');

    // Block the code in admin -> the next run is refused and the app locks
    await adminCall('/api/admin/revoke', { code });
    const input2 = await page.$('#filesInput');
    await input2.uploadFile(...files);
    await page.click('#runBtn');
    await page.waitForFunction(() => !document.getElementById('accessForm').hidden, { timeout: 20000 });
    const err = await page.$eval('#uploadError', (e) => e.textContent);
    ok(/stopped|blocked/i.test(err), 'blocked code: run refused and app locked', err);

    const visits = await adminCall('/api/admin/visits?limit=20');
    ok(visits.visits && visits.visits.length > 0, 'visits recorded', visits.visits && visits.visits.length);
  } catch (e) {
    fail++; console.log('FAIL crashed:', e.message);
    await page.screenshot({ path: path.join(OUT, 'e2e_crash.png') }).catch(() => {});
  }
  ok(errors.length === 0, 'no console errors', errors);
  await browser.close();
  await adminCall('/api/admin/end', { code });
  await adminCall('/api/admin/delete', { code });
  await adminCall('/api/admin/user-delete', { email: 'test.e2e@example.com' });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
