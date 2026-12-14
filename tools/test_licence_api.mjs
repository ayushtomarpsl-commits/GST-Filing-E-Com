// Tests the licence + usage API against a running server (local `wrangler pages dev` or live).
// Run:  node tools\test_licence_api.mjs http://127.0.0.1:8788
// Reads ADMIN_KEY from .dev.vars. Creates test codes named "TEST ..." (delete them in the admin panel afterwards on live).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = (process.argv[2] || 'http://127.0.0.1:8788').replace(/\/$/, '');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN = (readFileSync(path.join(root, '.dev.vars'), 'utf8').match(/ADMIN_KEY=(.+)/) || [])[1].trim();
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); } };
const dev = (n) => ('testdevice' + n + 'x'.repeat(20)).slice(0, 24);

async function call(p, { method = 'POST', body, admin, cookie } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (admin) headers.Authorization = 'Bearer ' + admin;
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  return { status: r.status, j, setCookie: r.headers.get('set-cookie') || '' };
}

const ME = { name: 'TEST Asha  Verma', email: 'Test.Asha@Example.com' };   // stored as "TEST Asha Verma" / lower-case email
const summary = (gstin, okRun = true) => ({ ok: okRun, period: '062026', gstin, filesCount: 5, files: [{ name: 'a.csv', size: 10, platform: 'Amazon', status: 'used' }],
  platforms: [{ name: 'Amazon', status: 'ok', records: 4, taxable: 100, tax: 18 }], notes: ['x'], totals: { taxable: 27200, tax: 3983, igst: 2788, cgstSgst: 1195, cess: 0 },
  errors: 0, warnings: 2, durationMs: 600 });

(async () => {
  let r = await call('/api/config', { method: 'GET' });
  ok(r.status === 200 && r.j.ok, 'config is public', r);
  r = await call('/api/admin/codes', { method: 'GET', admin: 'wrong' });
  ok(r.status === 401, 'admin rejects a wrong key', r.status);
  r = await call('/api/admin/settings', { admin: ADMIN, body: { contact_whatsapp: '+91 70000 00000', price_text: 'Rs 499 / month', contact_text: 'WhatsApp us for a code' } });
  ok(r.j && r.j.settings.contact_whatsapp === '917000000000' && r.j.settings.price_text === 'Rs 499 / month', 'settings save (number cleaned)', r.j);

  r = await call('/py/manifest.json', { method: 'GET' });
  ok(r.status === 403, 'engine files blocked without a licence', r.status);

  r = await call('/api/admin/codes', { admin: ADMIN, body: { client: 'TEST Sharma Traders', phone: '9800000000', days: 30, count: 1, maxRuns: 2, maxGstins: 1, note: 'api test' } });
  ok(r.j && r.j.ok && r.j.codes.length === 1, 'admin creates a code', r.j);
  const code = r.j.codes[0];

  r = await call('/api/activate', { body: { code: 'ZZZZZZ', deviceId: dev(1) } });
  ok(r.j && !r.j.ok && r.j.reason === 'invalid', 'wrong code refused', r.j);
  r = await call('/api/activate', { body: { code: code.toLowerCase().slice(0, 3) + '-' + code.slice(3), deviceId: dev(1) } });
  ok(r.j && r.j.ok && r.j.daysLeft === 30 && r.j.runsLeft === 2 && r.j.maxGstins === 1, 'code activates (lower case, dash ok)', r.j);
  ok(/gst_lic=/.test(r.setCookie) && /HttpOnly/i.test(r.setCookie), 'licence cookie set (HttpOnly)', r.setCookie);
  const token = r.j.token;
  const cookie = r.setCookie.split(';')[0];

  r = await call('/py/manifest.json', { method: 'GET', cookie });
  ok(r.status === 200 && r.j && r.j.files, 'engine files served with a licence', r.status);
  r = await call('/api/activate', { body: { code, deviceId: dev(2) } });
  ok(r.j && r.j.reason === 'other_device', 'same code refused on a second computer', r.j);
  r = await call('/api/check', { body: { token, deviceId: dev(1) } });
  ok(r.j && r.j.ok && r.j.code === code, 'check refreshes the licence', r.j);
  r = await call('/api/check', { body: { token, deviceId: dev(2) } });
  ok(r.j && !r.j.ok, 'token from another device refused', r.j);

  // One-time profile (name + email, no verification)
  r = await call('/api/run/start', { body: { token, deviceId: dev(1) } });
  ok(r.j && !r.j.ok && r.j.reason === 'profile_needed', 'run without a name + email is refused', r.j);
  r = await call('/api/profile', { body: { token, deviceId: dev(1), profile: { name: 'A', email: 'not-an-email' } } });
  ok(r.j && !r.j.ok && r.j.reason === 'bad_profile', 'bad name / email refused', r.j);
  r = await call('/api/profile', { body: { token: 'bad', deviceId: dev(1), profile: ME } });
  ok(r.j && !r.j.ok && r.j.reason === 'invalid', 'profile needs a valid licence', r.j);
  r = await call('/api/profile', { body: { token, deviceId: dev(1), profile: ME } });
  ok(r.j && r.j.ok && r.j.name === 'TEST Asha Verma' && r.j.email === 'test.asha@example.com', 'profile saved (spaces and case cleaned)', r.j);

  // Run 1: ok, GSTIN A
  r = await call('/api/run/start', { body: { token, deviceId: dev(1), profile: ME } });
  ok(r.j && r.j.ok && r.j.runId, 'run 1 starts', r.j);
  let runId = r.j.runId;
  r = await call('/api/run/finish', { body: { token, deviceId: dev(1), runId, summary: summary('27AAPFU0939F1ZV') } });
  ok(r.j && r.j.ok && r.j.runsLeft === 1 && r.j.gstins.length === 1, 'run 1 recorded, 1 run left', r.j);
  r = await call('/api/run/finish', { body: { token, deviceId: dev(1), runId, summary: summary('27AAPFU0939F1ZV') } });
  ok(r.j && !r.j.ok && r.j.reason === 'bad_run', 'a run cannot be finished twice', r.j);

  // Run 2: different GSTIN -> blocked by the GSTIN limit, does not use a run
  r = await call('/api/run/start', { body: { token, deviceId: dev(1), profile: ME } });
  runId = r.j.runId;
  r = await call('/api/run/finish', { body: { token, deviceId: dev(1), runId, summary: summary('29ABCDE1234F1Z5') } });
  ok(r.j && !r.j.ok && r.j.reason === 'gstin_limit' && r.j.runsLeft === 1, 'second GSTIN blocked, run not counted', r.j);

  // Run 3: same GSTIN ok -> 0 left; run 4 refused
  r = await call('/api/run/start', { body: { token, deviceId: dev(1), profile: ME } });
  runId = r.j.runId;
  r = await call('/api/run/finish', { body: { token, deviceId: dev(1), runId, summary: summary('27AAPFU0939F1ZV') } });
  ok(r.j && r.j.ok && r.j.runsLeft === 0, 'run 3 recorded, 0 runs left', r.j);
  r = await call('/api/run/start', { body: { token, deviceId: dev(1), profile: ME } });
  ok(r.j && !r.j.ok && r.j.reason === 'no_runs', 'no runs left -> refused', r.j);

  // Admin changes limits and days
  r = await call('/api/admin/code-update', { admin: ADMIN, body: { code, maxRuns: 0, maxGstins: 0, addDays: 10, note: 'renewed' } });
  ok(r.j && r.j.ok, 'admin updates the code', r.j);
  r = await call('/api/check', { body: { token, deviceId: dev(1) } });
  ok(r.j && r.j.ok && r.j.runsLeft === null && r.j.daysLeft === 40, 'unlimited runs and 40 days after update', r.j);

  // Block -> refused; unblock -> ok; reset -> other device can use it
  await call('/api/admin/revoke', { admin: ADMIN, body: { code } });
  r = await call('/api/run/start', { body: { token, deviceId: dev(1), profile: ME } });
  ok(r.j && r.j.reason === 'revoked', 'blocked code cannot run', r.j);
  await call('/api/admin/revoke', { admin: ADMIN, body: { code, undo: true } });
  await call('/api/admin/reset', { admin: ADMIN, body: { code } });
  r = await call('/api/activate', { body: { code, deviceId: dev(2) } });
  ok(r.j && r.j.ok && r.j.daysLeft === 40, 'after reset the code moves to a new computer (keeps end date)', r.j);

  // Offer code
  r = await call('/api/admin/promos', { admin: ADMIN, body: { client: 'TEST offer', days: 3, maxUses: 1, validDays: 10, maxRuns: 1 } });
  ok(r.j && r.j.ok && r.j.code, 'admin creates an offer code', r.j);
  const promo = r.j.code;
  r = await call('/api/activate', { body: { code: promo, deviceId: dev(3) } });
  ok(r.j && r.j.ok && r.j.daysLeft === 3 && r.j.runsLeft === 1, 'offer code gives its own access', r.j);
  r = await call('/api/activate', { body: { code: promo, deviceId: dev(4) } });
  ok(r.j && r.j.reason === 'offer_full', 'offer full for the next computer', r.j);

  // Visits + stats + logs
  r = await call('/api/visit', { body: { vid: dev(1), page: '/', ref: 'instagram.com' } });
  ok(r.j && r.j.ok, 'visit recorded', r.j);
  r = await call('/api/admin/stats', { method: 'GET', admin: ADMIN });
  ok(r.j && r.j.ok && r.j.visits.d30 >= 1 && r.j.runs.ok30 >= 2 && r.j.daily.length === 30, 'stats', r.j && { v: r.j.visits, r: r.j.runs, c: r.j.codes });
  r = await call('/api/admin/runs?code=' + code, { method: 'GET', admin: ADMIN });
  ok(r.j && r.j.runs.length === 3 && r.j.runs.some((x) => x.status === 'blocked'), 'run log for the code', r.j && r.j.runs.map((x) => x.status));
  ok(r.j && r.j.runs.every((x) => x.user_email === 'test.asha@example.com' && x.user_name === 'TEST Asha Verma'), 'every run carries the user', r.j && r.j.runs.map((x) => x.user_email));
  r = await call('/api/admin/users', { method: 'GET', admin: ADMIN });
  const u = r.j && r.j.users.find((x) => x.email === 'test.asha@example.com');
  ok(u && u.name === 'TEST Asha Verma' && u.runs_total === 3 && u.runs_ok === 2 && u.runs_failed === 1 && u.gstins_n === 2 && u.codes === code && u.devices === 1 && u.client === 'TEST Sharma Traders',
    'users list shows the person and what they did', u);
  r = await call('/api/admin/runs?email=TEST.asha@example.com', { method: 'GET', admin: ADMIN });
  ok(r.j && r.j.runs.length === 3, 'run log for one user', r.j && r.j.runs.length);
  r = await call('/api/admin/codes', { method: 'GET', admin: ADMIN });
  const c = r.j && r.j.codes.find((x) => x.code === code);
  ok(c && c.gstins === '27AAPFU0939F1ZV' && c.runs_total === 3, 'code list shows GSTINs and runs', c);

  // Clean up: end + delete the test codes
  for (const cc of r.j.codes.filter((x) => /^TEST /.test(x.client))) {
    await call('/api/admin/end', { admin: ADMIN, body: { code: cc.code } });
    await call('/api/admin/delete', { admin: ADMIN, body: { code: cc.code } });
  }
  await call('/api/admin/promo-delete', { admin: ADMIN, body: { code: promo } });
  r = await call('/api/admin/user-delete', { admin: ADMIN, body: { email: 'test.asha@example.com' } });
  ok(r.j && r.j.ok, 'admin deletes the test user', r.j);
  r = await call('/api/admin/users', { method: 'GET', admin: ADMIN });
  ok(r.j && !r.j.users.some((x) => /^test\./.test(x.email)), 'test user gone from the list');
  r = await call('/api/admin/codes', { method: 'GET', admin: ADMIN });
  ok(r.j && !r.j.codes.some((x) => /^TEST /.test(x.client)), 'test codes deleted');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASHED', e); process.exit(1); });
