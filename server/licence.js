// GST Helper: access codes, licences and usage log (Cloudflare Pages Functions + D1).
// Model copied from SendPilot (rocket-send-server): 6-character codes, N days from activation, one device,
// offer codes for many people. Added for GST Helper: per-code run limit and GSTIN limit, visit log, run log.
// Secrets (Pages secrets / .dev.vars): ADMIN_KEY, TOKEN_SECRET. Binding: DB (D1).

export const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L, 5/S look-alikes
export const DAY = 86400000;
export const COOKIE = 'gst_lic';
const USE_BY_DAYS = 15;            // an unused code must be activated within this many days
const MAX_FAILS = 10;              // wrong codes per device / IP per hour
const FAIL_WINDOW = 3600000;
const IST = 19800000;              // +05:30, for "per day" stats

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS codes (
     code TEXT PRIMARY KEY, client TEXT NOT NULL, phone TEXT, days INTEGER NOT NULL DEFAULT 30,
     max_runs INTEGER NOT NULL DEFAULT 0, max_gstins INTEGER NOT NULL DEFAULT 0, runs_used INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, use_by INTEGER NOT NULL, device_id TEXT, activated_at INTEGER, expires_at INTEGER,
     revoked INTEGER NOT NULL DEFAULT 0, note TEXT, last_seen INTEGER)`,
  `CREATE INDEX IF NOT EXISTS codes_device ON codes(device_id)`,
  `CREATE TABLE IF NOT EXISTS promos (
     code TEXT PRIMARY KEY, client TEXT NOT NULL, days INTEGER NOT NULL, max_uses INTEGER NOT NULL,
     uses INTEGER NOT NULL DEFAULT 0, max_runs INTEGER NOT NULL DEFAULT 0, max_gstins INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, use_by INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, note TEXT)`,
  `CREATE TABLE IF NOT EXISTS fails (key TEXT PRIMARY KEY, count INTEGER NOT NULL, since INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS code_gstins (code TEXT NOT NULL, gstin TEXT NOT NULL, first_seen INTEGER NOT NULL, PRIMARY KEY (code, gstin))`,
  `CREATE TABLE IF NOT EXISTS visits (
     id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, vid TEXT, code TEXT, page TEXT, ref TEXT,
     country TEXT, city TEXT, ua TEXT)`,
  `CREATE INDEX IF NOT EXISTS visits_ts ON visits(ts)`,
  `CREATE TABLE IF NOT EXISTS runs (
     id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, finished_at INTEGER, code TEXT, client TEXT,
     device_id TEXT, status TEXT NOT NULL DEFAULT 'started', period TEXT, gstin TEXT, files_count INTEGER,
     files TEXT, platforms TEXT, notes TEXT, taxable REAL, tax REAL, igst REAL, cgst_sgst REAL, cess REAL,
     errors INTEGER, warnings INTEGER, error_text TEXT, duration_ms INTEGER, country TEXT)`,
  `CREATE INDEX IF NOT EXISTS runs_ts ON runs(ts)`,
  `CREATE INDEX IF NOT EXISTS runs_code ON runs(code)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  // One-time user profile (name + email typed once in the app, not verified). Key = email in lower case.
  `CREATE TABLE IF NOT EXISTS profiles (
     email TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL,
     device_id TEXT, code TEXT, client TEXT, country TEXT, city TEXT)`,
];
// Columns added after the first release (SQLite has no ADD COLUMN IF NOT EXISTS).
const ADDED_COLUMNS = { runs: { user_name: 'TEXT', user_email: 'TEXT' } };
const SETTING_KEYS = ['contact_whatsapp', 'contact_text', 'price_text', 'default_days'];

let schemaReady = false;
export async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
  for (const [table, cols] of Object.entries(ADDED_COLUMNS)) {
    const have = new Set(((await env.DB.prepare(`PRAGMA table_info(${table})`).all()).results || []).map((r) => r.name));
    for (const [col, type] of Object.entries(cols)) {
      if (have.has(col)) continue;
      try { await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`).run(); }
      catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; } // another request added it first
    }
  }
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS runs_user ON runs(user_email)').run();
  schemaReady = true;
}

// ---------------------------------------------------------------------------
// Small helpers
export const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const int = (v, lo, hi, dflt) => {
  if (v == null || v === '') return dflt;
  const x = Math.round(+v);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : dflt;
};
const num = (v) => { const x = +v; return Number.isFinite(x) ? Math.round(x * 100) / 100 : null; };
export function normalizeCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function codeShapeOk(c) { return c.length === 6 && [...c].every((ch) => ALPHABET.includes(ch)); }
function newCode() {
  const limit = 256 - (256 % ALPHABET.length); // rejection sampling: every character equally likely
  let out = '';
  while (out.length < 6) {
    for (const b of crypto.getRandomValues(new Uint8Array(12))) if (b < limit && out.length < 6) out += ALPHABET[b % ALPHABET.length];
  }
  return out;
}
// Name + email the user typed once. No verification on purpose: it only tells the admin who used the app.
export function cleanProfile(p) {
  const name = str(p && p.name, 60).replace(/\s+/g, ' ');
  const email = str(p && p.email, 120).toLowerCase();
  if (name.length < 2) return { ok: false, error: 'Enter your name.' };
  if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email)) return { ok: false, error: 'Enter a valid email address.' };
  return { ok: true, name, email };
}
async function saveProfile(env, req, prof, row, deviceId, now) {
  const cf = req.cf || {};
  await env.DB.prepare(
    `INSERT INTO profiles (email, name, created_at, last_seen, device_id, code, client, country, city)
     VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT(email) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen, device_id = excluded.device_id,
       code = excluded.code, client = excluded.client, country = COALESCE(excluded.country, profiles.country),
       city = COALESCE(excluded.city, profiles.city)`,
  ).bind(prof.email, prof.name, now, deviceId, row.code, row.client, cf.country || null, cf.city || null).run();
}
const PROFILE_NEEDED = { ok: false, reason: 'profile_needed', error: 'Enter your name and email first (one time only).' };

const deviceOk = (d) => typeof d === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(d);
const gstinOk = (g) => /^[0-9]{2}[A-Z0-9]{13}$/.test(g);
async function body(req) { try { return await req.json(); } catch (e) { return {}; } }

const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

let hkCache = null, hkFor = null;
async function hmacKey(env) {
  if (!env.TOKEN_SECRET) throw new Error('TOKEN_SECRET secret is missing');
  if (hkFor !== env.TOKEN_SECRET) {
    hkCache = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TOKEN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    hkFor = env.TOKEN_SECRET;
  }
  return hkCache;
}
async function signToken(env, payload) {
  const part = b64u(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(part));
  return part + '.' + b64u(sig);
}
export async function readToken(env, token) {
  const [part, sig] = String(token || '').split('.');
  if (!part || !sig) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env), fromB64u(sig), new TextEncoder().encode(part));
    if (!ok) return null;
    return JSON.parse(new TextDecoder().decode(fromB64u(part)));
  } catch (e) { return null; }
}
export function cookieToken(req) {
  const m = (req.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  return m ? m[1] : '';
}
function setCookie(token, exp, now) {
  const maxAge = Math.max(0, Math.min(400 * 86400, Math.floor((exp - now) / 1000)));
  return { 'Set-Cookie': `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax` };
}
const clearCookie = { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` };

// A licence cookie that is signed and not past its end date (no database read). Used to guard /py/*.
export async function validCookie(req, env) {
  const p = await readToken(env, cookieToken(req));
  return p && p.exp > Date.now() ? p : null;
}

async function isAdmin(req, env) {
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const want = env.ADMIN_KEY || '';
  if (!want || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

async function tooMany(env, keys, max) {
  const now = Date.now();
  for (const k of keys) {
    const r = await env.DB.prepare('SELECT count, since FROM fails WHERE key = ?').bind(k).first();
    if (r && now - r.since < FAIL_WINDOW && r.count >= max) return true;
  }
  return false;
}
async function addFail(env, keys) {
  const now = Date.now();
  for (const k of keys) {
    await env.DB.prepare(
      `INSERT INTO fails (key, count, since) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN ?2 - since >= ${FAIL_WINDOW} THEN 1 ELSE count + 1 END,
         since = CASE WHEN ?2 - since >= ${FAIL_WINDOW} THEN ?2 ELSE since END`,
    ).bind(k, now).run();
  }
}

async function getSettings(env) {
  const r = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = { contact_whatsapp: '', contact_text: '', price_text: '', default_days: '30' };
  for (const row of r.results || []) if (SETTING_KEYS.includes(row.key)) s[row.key] = row.value || '';
  return s;
}
const publicSettings = (s) => ({ contactWhatsapp: s.contact_whatsapp, contactText: s.contact_text, priceText: s.price_text });

// What the app needs to know about a licence.
async function licenceInfo(env, row, now) {
  const g = await env.DB.prepare('SELECT gstin FROM code_gstins WHERE code = ? ORDER BY first_seen').bind(row.code).all();
  return {
    code: row.code, client: row.client, expiresAt: row.expires_at, serverTime: now,
    daysLeft: Math.max(0, Math.ceil((row.expires_at - now) / DAY)),
    maxRuns: row.max_runs || 0, runsUsed: row.runs_used || 0,
    runsLeft: row.max_runs ? Math.max(0, row.max_runs - (row.runs_used || 0)) : null,
    maxGstins: row.max_gstins || 0, gstins: (g.results || []).map((x) => x.gstin),
  };
}

// ---------------------------------------------------------------------------
// Router for /api/*
export async function handleApi(req, env, path) {
  try {
    if (!env.DB) return json({ ok: false, error: 'Database is not connected (DB binding missing).' }, 500);
    await ensureSchema(env);
    if (path.startsWith('/api/admin/')) {
      if (!(await isAdmin(req, env))) return json({ ok: false, error: 'Wrong admin key.' }, 401);
      const [obj, status] = await admin(req, env, path);
      return json(obj, status);
    }
    if (path === '/api/config' && req.method === 'GET') return json({ ok: true, ...publicSettings(await getSettings(env)) });
    if (req.method !== 'POST') return json({ ok: false, error: 'Use POST.' }, 405);
    if (path === '/api/visit') return json(...(await visit(req, env)));
    if (path === '/api/activate') return activate(req, env);
    if (path === '/api/check') return check(req, env);
    if (path === '/api/logout') return json({ ok: true }, 200, clearCookie);
    if (path === '/api/profile') return json(...(await profile(req, env)));
    if (path === '/api/run/start') return json(...(await runStart(req, env)));
    if (path === '/api/run/finish') return json(...(await runFinish(req, env)));
    return json({ ok: false, error: 'Not found.' }, 404);
  } catch (e) {
    console.error(e && e.stack || e);
    return json({ ok: false, error: 'Server error. Please try again.' }, 500);
  }
}

// ---------------------------------------------------------------------------
// App API
async function visit(req, env) {
  const now = Date.now();
  const b = await body(req);
  const vid = deviceOk(b.vid) ? b.vid : null;
  const page = str(b.page, 80) || '/';
  const ip = req.headers.get('CF-Connecting-IP') || 'local';
  // At most one row per visitor and page every 10 minutes, and 60 rows per IP per hour.
  if (vid) {
    const last = await env.DB.prepare('SELECT ts FROM visits WHERE vid = ? AND page = ? ORDER BY ts DESC LIMIT 1').bind(vid, page).first();
    if (last && now - last.ts < 600000) return [{ ok: true, counted: false }, 200];
  }
  if (await tooMany(env, ['v-ip:' + ip], 60)) return [{ ok: true, counted: false }, 200];
  await addFail(env, ['v-ip:' + ip]);
  const lic = await readToken(env, cookieToken(req));
  const cf = req.cf || {};
  await env.DB.prepare('INSERT INTO visits (ts, vid, code, page, ref, country, city, ua) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(now, vid, lic ? lic.c : null, page, str(b.ref, 200) || null, cf.country || null, cf.city || null,
      str(req.headers.get('User-Agent'), 200)).run();
  return [{ ok: true, counted: true }, 200];
}

async function activate(req, env) {
  const now = Date.now();
  const b = await body(req);
  const code = normalizeCode(b.code);
  const deviceId = b.deviceId;
  if (!deviceOk(deviceId)) return json({ ok: false, reason: 'bad_request', error: 'Please reload the page and try again.' }, 400);
  const ip = req.headers.get('CF-Connecting-IP') || 'local';
  const throttle = ['d:' + deviceId, 'ip:' + ip];
  if (await tooMany(env, throttle, MAX_FAILS)) return json({ ok: false, reason: 'too_many', error: 'Too many wrong codes. Try again in an hour.' }, 429);
  const wrong = async (reason, error) => { await addFail(env, throttle); return json({ ok: false, reason, error }); };
  if (!codeShapeOk(code)) return wrong('invalid', 'That code is not valid. Check the 6 characters and try again.');

  let row = await env.DB.prepare('SELECT * FROM codes WHERE code = ?').bind(code).first();
  if (!row) {
    const promo = await env.DB.prepare('SELECT * FROM promos WHERE code = ?').bind(code).first();
    if (!promo) return wrong('invalid', 'That code is not valid. Check the 6 characters and try again.');
    const res = await redeemPromo(env, promo, deviceId, now);
    if (!res.ok) return json(res);
    row = res.row;
  } else {
    if (row.revoked) return json({ ok: false, reason: 'revoked', error: 'This code has been blocked. Please contact the seller of this app.' });
    if (row.device_id && row.device_id !== deviceId) {
      return json({ ok: false, reason: 'other_device', error: 'This code is already used on another computer. Ask for it to be reset.' });
    }
    if (!row.device_id) {
      if (!row.expires_at) {
        if (now > row.use_by) return json({ ok: false, reason: 'unused_expired', error: 'This code was not used in time and has expired. Ask for a new one.' });
        const cur = await env.DB.prepare('SELECT MAX(expires_at) AS e FROM codes WHERE device_id = ? AND revoked = 0').bind(deviceId).first();
        const start = Math.max(now, (cur && cur.e) || 0); // a renewal bought early starts when the current access ends
        row.expires_at = start + row.days * DAY;
        row.activated_at = now;
        await env.DB.prepare('UPDATE codes SET device_id = ?, activated_at = ?, expires_at = ?, last_seen = ? WHERE code = ?')
          .bind(deviceId, now, row.expires_at, now, code).run();
      } else {
        await env.DB.prepare('UPDATE codes SET device_id = ?, last_seen = ? WHERE code = ?').bind(deviceId, now, code).run();
      }
      row.device_id = deviceId;
    }
  }
  if (!row.expires_at || row.expires_at <= now) return json({ ok: false, reason: 'expired', error: 'This code has expired. Ask for a new code.' });
  const token = await signToken(env, { v: 1, c: row.code, d: deviceId, exp: row.expires_at, iat: now });
  return json({ ok: true, token, ...(await licenceInfo(env, row, now)) }, 200, setCookie(token, row.expires_at, now));
}

async function redeemPromo(env, promo, deviceId, now) {
  const tag = 'promo:' + promo.code;
  const mine = await env.DB.prepare('SELECT * FROM codes WHERE note = ? AND device_id = ? ORDER BY created_at DESC LIMIT 1').bind(tag, deviceId).first();
  if (mine) {
    if (mine.revoked) return { ok: false, reason: 'revoked', error: 'This code has been blocked. Please contact the seller of this app.' };
    if (!mine.expires_at || mine.expires_at <= now) return { ok: false, reason: 'expired', error: 'Your free access from this offer has ended.' };
    return { ok: true, row: mine };
  }
  if (promo.revoked) return { ok: false, reason: 'revoked', error: 'This offer code has been stopped.' };
  if (now > promo.use_by) return { ok: false, reason: 'offer_ended', error: 'This offer has ended.' };
  const took = await env.DB.prepare('UPDATE promos SET uses = uses + 1 WHERE code = ? AND uses < max_uses AND revoked = 0').bind(promo.code).run();
  if (!took.meta || !took.meta.changes) return { ok: false, reason: 'offer_full', error: 'Sorry, all ' + promo.max_uses + ' places of this offer are taken.' };
  const cur = await env.DB.prepare('SELECT MAX(expires_at) AS e FROM codes WHERE device_id = ? AND revoked = 0').bind(deviceId).first();
  const expiresAt = Math.max(now, (cur && cur.e) || 0) + promo.days * DAY;
  for (let tries = 0; tries < 10; tries++) {
    const code = newCode();
    if (await env.DB.prepare('SELECT 1 FROM promos WHERE code = ?').bind(code).first()) continue;
    const r = await env.DB.prepare(
      `INSERT OR IGNORE INTO codes (code, client, days, max_runs, max_gstins, created_at, use_by, note, device_id, activated_at, expires_at, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(code, promo.client, promo.days, promo.max_runs || 0, promo.max_gstins || 0, now, now, tag, deviceId, now, expiresAt, now).run();
    if (r.meta && r.meta.changes) return { ok: true, row: await env.DB.prepare('SELECT * FROM codes WHERE code = ?').bind(code).first() };
  }
  await env.DB.prepare('UPDATE promos SET uses = uses - 1 WHERE code = ? AND uses > 0').bind(promo.code).run();
  return { ok: false, error: 'Server busy. Please try again.' };
}

// Find the licence row behind a token, or say why it is not usable.
async function licensed(env, token, deviceId, now) {
  const p = await readToken(env, token);
  if (!p || p.d !== deviceId) return { fail: { ok: false, reason: 'invalid', error: 'Please enter your access code again.' } };
  const row = await env.DB.prepare('SELECT * FROM codes WHERE code = ?').bind(p.c).first();
  if (!row) return { fail: { ok: false, reason: 'invalid', error: 'Please enter your access code again.' } };
  if (row.revoked) return { fail: { ok: false, reason: 'revoked', error: 'Your access was stopped. Please contact the seller of this app.' } };
  if (row.device_id !== p.d) return { fail: { ok: false, reason: 'other_device', error: 'This code is now used on another computer.' } };
  // Newest end date for this device (an early renewal may already be active).
  const cur = await env.DB.prepare('SELECT * FROM codes WHERE device_id = ? AND revoked = 0 ORDER BY expires_at DESC LIMIT 1').bind(p.d).first();
  const best = cur && cur.expires_at > row.expires_at ? cur : row;
  if (!best.expires_at || best.expires_at <= now) return { fail: { ok: false, reason: 'expired', error: 'Your access has ended. Enter a new code.', expiresAt: best.expires_at } };
  return { row: best };
}

async function check(req, env) {
  const now = Date.now();
  const b = await body(req);
  const token = b.token || cookieToken(req);
  const { row, fail } = await licensed(env, token, b.deviceId, now);
  if (fail) return json({ ...fail, serverTime: now }, 200, clearCookie);
  await env.DB.prepare('UPDATE codes SET last_seen = ? WHERE code = ?').bind(now, row.code).run();
  const t = await signToken(env, { v: 1, c: row.code, d: b.deviceId, exp: row.expires_at, iat: now });
  return json({ ok: true, token: t, ...(await licenceInfo(env, row, now)) }, 200, setCookie(t, row.expires_at, now));
}

async function profile(req, env) {
  const now = Date.now();
  const b = await body(req);
  const { row, fail } = await licensed(env, b.token || cookieToken(req), b.deviceId, now);
  if (fail) return [fail, 200];
  const prof = cleanProfile(b.profile);
  if (!prof.ok) return [{ ok: false, reason: 'bad_profile', error: prof.error }, 200];
  await saveProfile(env, req, prof, row, b.deviceId, now);
  return [{ ok: true, name: prof.name, email: prof.email }, 200];
}

async function runStart(req, env) {
  const now = Date.now();
  const b = await body(req);
  const { row, fail } = await licensed(env, b.token || cookieToken(req), b.deviceId, now);
  if (fail) return [fail, 200];
  const prof = cleanProfile(b.profile);
  if (!prof.ok) return [PROFILE_NEEDED, 200];
  if (row.max_runs && row.runs_used >= row.max_runs) {
    return [{ ok: false, reason: 'no_runs', error: 'All ' + row.max_runs + ' runs of this code are used. Ask for a new code.' }, 200];
  }
  // At most 30 started runs per code per hour (stops a stuck loop filling the log).
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM runs WHERE code = ? AND ts > ?').bind(row.code, now - 3600000).first();
  if (recent && recent.n >= 30) return [{ ok: false, reason: 'too_many', error: 'Too many runs in the last hour. Please wait a little.' }, 429];
  const r = await env.DB.prepare('INSERT INTO runs (ts, code, client, device_id, country, user_name, user_email) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(now, row.code, row.client, b.deviceId, (req.cf && req.cf.country) || null, prof.name, prof.email).run();
  await saveProfile(env, req, prof, row, b.deviceId, now);
  await env.DB.prepare('UPDATE codes SET last_seen = ? WHERE code = ?').bind(now, row.code).run();
  return [{ ok: true, runId: r.meta && r.meta.last_row_id, ...(await licenceInfo(env, row, now)) }, 200];
}

async function runFinish(req, env) {
  const now = Date.now();
  const b = await body(req);
  const { row, fail } = await licensed(env, b.token || cookieToken(req), b.deviceId, now);
  if (fail) return [fail, 200];
  const runId = Math.round(+b.runId || 0);
  const run = await env.DB.prepare('SELECT * FROM runs WHERE id = ?').bind(runId).first();
  if (!run || run.device_id !== b.deviceId || run.status !== 'started') return [{ ok: false, reason: 'bad_run', error: 'This run is not known. Please try again.' }, 200];
  const s = b.summary && typeof b.summary === 'object' ? b.summary : {};
  const gstin = str(s.gstin, 15).toUpperCase();
  const cut = (v, n) => { try { return JSON.stringify(Array.isArray(v) ? v.slice(0, 60) : []).slice(0, n); } catch (e) { return '[]'; } };
  let status = s.ok ? 'ok' : 'failed';
  let errorText = str(s.errorText, 500) || null;
  let result = { ok: true };

  // GSTIN limit: a code may be used for at most max_gstins different sellers.
  if (s.ok && gstinOk(gstin)) {
    const known = await env.DB.prepare('SELECT 1 FROM code_gstins WHERE code = ? AND gstin = ?').bind(row.code, gstin).first();
    if (!known) {
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM code_gstins WHERE code = ?').bind(row.code).first();
      if (row.max_gstins && n.n >= row.max_gstins) {
        status = 'blocked';
        errorText = 'GSTIN limit: this code allows ' + row.max_gstins + ' GSTIN(s).';
        result = { ok: false, reason: 'gstin_limit', error: 'This code can be used for ' + row.max_gstins + ' GSTIN' + (row.max_gstins === 1 ? '' : 's') + ' only, and ' + gstin + ' is a new one. Ask for a code for this seller.' };
      } else {
        await env.DB.prepare('INSERT OR IGNORE INTO code_gstins (code, gstin, first_seen) VALUES (?, ?, ?)').bind(row.code, gstin, now).run();
      }
    }
  }
  const t = s.totals || {};
  await env.DB.prepare(
    `UPDATE runs SET finished_at = ?, status = ?, period = ?, gstin = ?, files_count = ?, files = ?, platforms = ?, notes = ?,
       taxable = ?, tax = ?, igst = ?, cgst_sgst = ?, cess = ?, errors = ?, warnings = ?, error_text = ?, duration_ms = ? WHERE id = ?`,
  ).bind(now, status, str(s.period, 10) || null, gstin || null, int(s.filesCount, 0, 100000, 0), cut(s.files, 12000),
    cut(s.platforms, 4000), cut(s.notes, 4000), num(t.taxable), num(t.tax), num(t.igst), num(t.cgstSgst), num(t.cess),
    int(s.errors, 0, 100000, 0), int(s.warnings, 0, 100000, 0), errorText, int(s.durationMs, 0, 3600000, 0), runId).run();
  if (status === 'ok') await env.DB.prepare('UPDATE codes SET runs_used = runs_used + 1 WHERE code = ?').bind(row.code).run();
  const fresh = await env.DB.prepare('SELECT * FROM codes WHERE code = ?').bind(row.code).first();
  return [{ ...result, ...(await licenceInfo(env, fresh, now)) }, 200];
}

// ---------------------------------------------------------------------------
// Admin API
async function admin(req, env, path) {
  const now = Date.now();
  const url = new URL(req.url);
  const q = (k) => url.searchParams.get(k) || '';
  const all = async (sql, ...args) => ((await env.DB.prepare(sql).bind(...args).all()).results || []);
  const one = async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).first()) || {};

  if (req.method === 'GET') {
    if (path === '/api/admin/stats') {
      const t0 = Math.floor((now + IST) / DAY) * DAY - IST;           // start of today, India time
      const d7 = now - 7 * DAY, d30 = now - 30 * DAY;
      const v = await one(`SELECT SUM(ts >= ?1) AS today, SUM(ts >= ?2) AS d7, COUNT(*) AS d30,
          COUNT(DISTINCT CASE WHEN ts >= ?1 THEN vid END) AS uniqueToday, COUNT(DISTINCT vid) AS unique30 FROM visits WHERE ts >= ?3`, t0, d7, d30);
      const r = await one(`SELECT SUM(ts >= ?1) AS today, SUM(ts >= ?2) AS d7, COUNT(*) AS d30, SUM(status = 'ok') AS ok30,
          SUM(status IN ('failed', 'blocked')) AS failed30, SUM(status = 'started') AS unfinished30,
          COUNT(DISTINCT gstin) AS gstins30, SUM(CASE WHEN status = 'ok' THEN tax ELSE 0 END) AS tax30 FROM runs WHERE ts >= ?3`, t0, d7, d30);
      const c = await one(`SELECT COUNT(*) AS total, SUM(revoked = 0 AND expires_at > ?1) AS active,
          SUM(revoked = 0 AND expires_at IS NULL AND use_by > ?1) AS unused, SUM(revoked = 0 AND expires_at <= ?1) AS expired,
          SUM(revoked = 1) AS blocked, SUM(revoked = 0 AND expires_at > ?1 AND expires_at <= ?2) AS endingSoon FROM codes`, now, now + 7 * DAY);
      const vd = await all(`SELECT strftime('%Y-%m-%d', (ts + ${IST}) / 1000, 'unixepoch') AS day, COUNT(*) AS visits, COUNT(DISTINCT vid) AS visitors
          FROM visits WHERE ts >= ? GROUP BY day`, d30);
      const rd = await all(`SELECT strftime('%Y-%m-%d', (ts + ${IST}) / 1000, 'unixepoch') AS day, COUNT(*) AS runs, SUM(status = 'ok') AS ok
          FROM runs WHERE ts >= ? GROUP BY day`, d30);
      const daily = [];
      for (let i = 29; i >= 0; i--) {
        const day = new Date(t0 + IST - i * DAY).toISOString().slice(0, 10);
        const a = vd.find((x) => x.day === day) || {}, b2 = rd.find((x) => x.day === day) || {};
        daily.push({ day, visits: a.visits || 0, visitors: a.visitors || 0, runs: b2.runs || 0, ok: b2.ok || 0 });
      }
      const countries = await all('SELECT COALESCE(country, \'?\') AS country, COUNT(DISTINCT vid) AS n FROM visits WHERE ts >= ? GROUP BY country ORDER BY n DESC LIMIT 8', d30);
      const pages = await all('SELECT page, COUNT(*) AS n FROM visits WHERE ts >= ? GROUP BY page ORDER BY n DESC LIMIT 8', d30);
      const refs = await all('SELECT ref, COUNT(*) AS n FROM visits WHERE ts >= ? AND ref IS NOT NULL AND ref <> \'\' GROUP BY ref ORDER BY n DESC LIMIT 8', d30);
      const z = (o) => { for (const k in o) if (o[k] == null) o[k] = 0; return o; };
      return [{ ok: true, now, visits: z(v), runs: z(r), codes: z(c), daily, countries, pages, refs }, 200];
    }
    if (path === '/api/admin/codes') {
      const codes = await all(`SELECT c.*, (SELECT GROUP_CONCAT(gstin, ',') FROM code_gstins g WHERE g.code = c.code) AS gstins,
          (SELECT COUNT(*) FROM runs r WHERE r.code = c.code) AS runs_total FROM codes c ORDER BY created_at DESC LIMIT 2000`);
      return [{ ok: true, now, codes }, 200];
    }
    if (path === '/api/admin/promos') return [{ ok: true, now, promos: await all('SELECT * FROM promos ORDER BY created_at DESC LIMIT 500') }, 200];
    if (path === '/api/admin/runs') {
      const limit = int(q('limit'), 1, 1000, 300);
      const code = normalizeCode(q('code'));
      const email = str(q('email'), 120).toLowerCase();
      const runs = code
        ? await all('SELECT * FROM runs WHERE code = ? ORDER BY ts DESC LIMIT ?', code, limit)
        : email
          ? await all('SELECT * FROM runs WHERE user_email = ? ORDER BY ts DESC LIMIT ?', email, limit)
          : await all('SELECT * FROM runs ORDER BY ts DESC LIMIT ?', limit);
      return [{ ok: true, now, runs }, 200];
    }
    if (path === '/api/admin/visits') {
      const limit = int(q('limit'), 1, 2000, 500);
      return [{ ok: true, now, visits: await all('SELECT * FROM visits ORDER BY ts DESC LIMIT ?', limit) }, 200];
    }
    if (path === '/api/admin/users') {
      // Everyone who typed a name + email, with what they did (matched on the email stored on each run).
      const users = await all(`SELECT p.*, a.runs_total, a.runs_ok, a.runs_failed, a.first_run, a.last_run, a.gstins_n, a.gstins,
          a.codes, a.devices, a.periods, a.tax_ok
        FROM profiles p LEFT JOIN (
          SELECT user_email, COUNT(*) AS runs_total, SUM(status = 'ok') AS runs_ok, SUM(status IN ('failed', 'blocked')) AS runs_failed,
            MIN(ts) AS first_run, MAX(ts) AS last_run, COUNT(DISTINCT gstin) AS gstins_n, GROUP_CONCAT(DISTINCT gstin) AS gstins,
            GROUP_CONCAT(DISTINCT code) AS codes, COUNT(DISTINCT device_id) AS devices, COUNT(DISTINCT period) AS periods,
            SUM(CASE WHEN status = 'ok' THEN tax ELSE 0 END) AS tax_ok
          FROM runs WHERE user_email IS NOT NULL GROUP BY user_email) a ON a.user_email = p.email
        ORDER BY COALESCE(a.last_run, p.last_seen) DESC LIMIT 2000`);
      return [{ ok: true, now, users }, 200];
    }
    if (path === '/api/admin/settings') return [{ ok: true, settings: await getSettings(env) }, 200];
    return [{ ok: false, error: 'Not found.' }, 404];
  }

  const b = await body(req);
  if (path === '/api/admin/settings') {
    const stmts = [];
    for (const k of SETTING_KEYS) {
      if (b[k] == null) continue;
      let v = str(b[k], 300);
      if (k === 'contact_whatsapp') v = v.replace(/[^0-9]/g, '').slice(0, 15);
      if (k === 'default_days') v = String(int(v, 1, 3660, 30));
      stmts.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v));
    }
    if (stmts.length) await env.DB.batch(stmts);
    return [{ ok: true, settings: await getSettings(env) }, 200];
  }
  if (path === '/api/admin/codes') {
    const client = str(b.client, 60);
    if (!client) return [{ ok: false, error: 'Enter the client name.' }, 400];
    const days = int(b.days, 1, 3660, 30);
    const count = int(b.count, 1, 50, 1);
    const maxRuns = int(b.maxRuns, 0, 100000, 0), maxGstins = int(b.maxGstins, 0, 10000, 0);
    const made = [];
    for (let i = 0; i < count; i++) {
      for (let tries = 0; tries < 10; tries++) {
        const code = newCode();
        if (await env.DB.prepare('SELECT 1 FROM promos WHERE code = ?').bind(code).first()) continue;
        const r = await env.DB.prepare(
          'INSERT OR IGNORE INTO codes (code, client, phone, days, max_runs, max_gstins, created_at, use_by, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(code, client, str(b.phone, 20) || null, days, maxRuns, maxGstins, now, now + USE_BY_DAYS * DAY, str(b.note, 200) || null).run();
        if (r.meta && r.meta.changes) { made.push(code); break; }
      }
    }
    return [{ ok: true, codes: made, client, days, maxRuns, maxGstins, useBy: now + USE_BY_DAYS * DAY }, 200];
  }
  if (path === '/api/admin/promos') {
    const client = str(b.client, 60);
    if (!client) return [{ ok: false, error: 'Enter a name for the offer.' }, 400];
    const days = int(b.days, 1, 3660, 7);
    const maxUses = int(b.maxUses, 0, 100000, 0);
    if (maxUses < 1) return [{ ok: false, error: 'How many people: at least 1.' }, 400];
    const validDays = int(b.validDays, 1, 366, 30);
    const maxRuns = int(b.maxRuns, 0, 100000, 0), maxGstins = int(b.maxGstins, 0, 10000, 0);
    let code = normalizeCode(b.code);
    if (code) {
      if (!codeShapeOk(code)) return [{ ok: false, error: 'The code needs 6 characters from ' + ALPHABET + ' (no I, L, O, 0, 1, S, 5).' }, 400];
      const taken = (await env.DB.prepare('SELECT 1 FROM codes WHERE code = ?').bind(code).first()) ||
        (await env.DB.prepare('SELECT 1 FROM promos WHERE code = ?').bind(code).first());
      if (taken) return [{ ok: false, error: 'That code is already used. Pick another one.' }, 400];
    } else {
      for (let tries = 0; tries < 10 && !code; tries++) {
        const c = newCode();
        if (!(await env.DB.prepare('SELECT 1 FROM codes WHERE code = ?').bind(c).first())) code = c;
      }
    }
    const r = await env.DB.prepare(
      'INSERT OR IGNORE INTO promos (code, client, days, max_uses, max_runs, max_gstins, created_at, use_by, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(code, client, days, maxUses, maxRuns, maxGstins, now, now + validDays * DAY, str(b.note, 200) || null).run();
    if (!r.meta || !r.meta.changes) return [{ ok: false, error: 'That code is already used. Pick another one.' }, 400];
    return [{ ok: true, code, client, days, maxUses, maxRuns, maxGstins, useBy: now + validDays * DAY }, 200];
  }
  if (path === '/api/admin/promo-revoke') {
    const r = await env.DB.prepare('UPDATE promos SET revoked = ? WHERE code = ?').bind(b.undo ? 0 : 1, normalizeCode(b.code)).run();
    return r.meta && r.meta.changes ? [{ ok: true }, 200] : [{ ok: false, error: 'No such offer code.' }, 404];
  }
  if (path === '/api/admin/user-delete') {
    // Removes the profile only; past runs keep the name + email they were made with.
    const r = await env.DB.prepare('DELETE FROM profiles WHERE email = ?').bind(str(b.email, 120).toLowerCase()).run();
    return r.meta && r.meta.changes ? [{ ok: true }, 200] : [{ ok: false, error: 'No such user.' }, 404];
  }
  if (path === '/api/admin/promo-delete') {
    const r = await env.DB.prepare('DELETE FROM promos WHERE code = ?').bind(normalizeCode(b.code)).run();
    return r.meta && r.meta.changes ? [{ ok: true }, 200] : [{ ok: false, error: 'No such offer code.' }, 404];
  }

  const code = normalizeCode(b.code);
  const row = code ? await env.DB.prepare('SELECT * FROM codes WHERE code = ?').bind(code).first() : null;
  if (!row) return [{ ok: false, error: 'No such code.' }, 404];
  if (path === '/api/admin/code-update') {
    const sets = [], args = [];
    const put = (col, v) => { sets.push(col + ' = ?'); args.push(v); };
    if (b.client != null) { const c = str(b.client, 60); if (!c) return [{ ok: false, error: 'Client name cannot be empty.' }, 400]; put('client', c); }
    if (b.phone != null) put('phone', str(b.phone, 20) || null);
    if (b.note != null) put('note', str(b.note, 200) || null);
    if (b.maxRuns != null) put('max_runs', int(b.maxRuns, 0, 100000, 0));
    if (b.maxGstins != null) put('max_gstins', int(b.maxGstins, 0, 10000, 0));
    if (b.addDays != null) {
      const add = int(b.addDays, -3660, 3660, 0);
      if (row.expires_at) put('expires_at', Math.max(row.expires_at, add > 0 ? now : 0) + add * DAY);
      else put('days', Math.max(1, row.days + add));
    }
    if (b.resetRuns) put('runs_used', 0);
    if (b.clearGstins) await env.DB.prepare('DELETE FROM code_gstins WHERE code = ?').bind(code).run();
    if (sets.length) await env.DB.prepare('UPDATE codes SET ' + sets.join(', ') + ' WHERE code = ?').bind(...args, code).run();
    return [{ ok: true }, 200];
  }
  if (path === '/api/admin/reset') {
    await env.DB.prepare('UPDATE codes SET device_id = NULL WHERE code = ?').bind(code).run();
    return [{ ok: true }, 200];
  }
  if (path === '/api/admin/revoke') {
    await env.DB.prepare('UPDATE codes SET revoked = ? WHERE code = ?').bind(b.undo ? 0 : 1, code).run();
    return [{ ok: true }, 200];
  }
  if (path === '/api/admin/end') {
    await env.DB.prepare('UPDATE codes SET expires_at = CASE WHEN expires_at IS NULL THEN NULL ELSE ?1 END, use_by = MIN(use_by, ?1) WHERE code = ?2').bind(now, code).run();
    return [{ ok: true }, 200];
  }
  if (path === '/api/admin/delete') {
    if (!row.revoked && row.expires_at && row.expires_at > now) return [{ ok: false, error: 'Block or end this code first, it is still active.' }, 400];
    await env.DB.batch([
      env.DB.prepare('DELETE FROM codes WHERE code = ?').bind(code),
      env.DB.prepare('DELETE FROM code_gstins WHERE code = ?').bind(code),
    ]);
    return [{ ok: true }, 200];
  }
  return [{ ok: false, error: 'Not found.' }, 404];
}
