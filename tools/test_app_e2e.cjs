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
    const lic2 = await page.$eval('#licLeft', (e) => e.textContent);
    ok(/4 runs left/.test(lic2), 'runs left goes down to 4', lic2);

    // Reload: the saved licence is checked and the engine starts without typing the code again
    await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => !document.getElementById('accessOn').hidden, { timeout: 20000 });
    ok(true, 'licence remembered after reload');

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
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
