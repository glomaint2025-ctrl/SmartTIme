'use strict';
// Security: counted tries, the audit log, known devices and the alert emails.
// Nothing here may break the action it describes: writing the log and sending alerts never throw.
const crypto = require('node:crypto');
const { db, tx, getSettings } = require('./db');

const WINDOW = 15 * 60 * 1000; // tries are counted over 15 minutes
const HOUR = 60 * 60 * 1000;
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// ---------- what we show about a visitor ----------
// "Chrome on Windows" from the browser's own description of itself.
function deviceName(req) {
  const ua = String(req.headers['user-agent'] || '');
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /EdgA?\/|EdgiOS\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser && os ? `${browser} on ${os}` : browser || os || 'Unknown device';
}
// The town Vercel guesses from the internet address. Only an estimate, and only online (a visitor can fake it elsewhere).
function placeOf(req) {
  if (!process.env.VERCEL) return '';
  const one = (h) => { try { return decodeURIComponent(String(req.headers[h] || '')).replace(/[^\p{L}\p{N} .'()-]/gu, '').slice(0, 60); } catch { return ''; } };
  const city = one('x-vercel-ip-city');
  const cc = one('x-vercel-ip-country');
  let country = '';
  if (/^[A-Z]{2}$/.test(cc) && cc !== 'LK') { try { country = new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) || cc; } catch { country = cc; } }
  return [city, country].filter(Boolean).join(', ') || (cc === 'LK' ? 'Sri Lanka' : '');
}
// Long numbers (bank accounts, phones in bank details) are never kept in full: only the last 4 digits.
const mask = (s) => String(s || '').replace(/\d(?:[ -]?\d){5,}/g, (m) => `••••${m.replace(/\D/g, '').slice(-4)}`);

// ---------- counted tries (in the database, so every copy of the site shares them) ----------
// Saves this try first and counts after, so many tries at the same moment cannot slip past the limit.
// Returns the try's id, or null when the limit is reached.
async function countTry(kind, ip, { account = '', max, accountMax = 0 }) {
  const now = Date.now();
  const id = (await db.prepare('INSERT INTO tries (kind, ip, account, at) VALUES (?,?,?,?)').run(kind, ip, account, now)).lastInsertRowid;
  const c = await db.prepare(`SELECT COUNT(*) FILTER (WHERE ip = ?) AS ip_n, COUNT(*) FILTER (WHERE account = ? AND account <> '') AS acc_n
    FROM tries WHERE kind = ? AND at > ? AND (ip = ? OR (account = ? AND account <> ''))`).get(ip, account, kind, now - WINDOW, ip, account);
  if (c.ip_n > max || (accountMax && c.acc_n > accountMax)) { await dropTry(id); return null; }
  return { id, ip: c.ip_n, account: c.acc_n };
}
const dropTry = (id) => db.prepare('DELETE FROM tries WHERE id = ?').run(id);
const clearTries = (kind, ip, account) => db.prepare('DELETE FROM tries WHERE kind = ? AND ip = ? AND account = ?').run(kind, ip, account);
const tidyTries = () => db.prepare('DELETE FROM tries WHERE at < ?').run(Date.now() - 24 * HOUR);

// ---------- audit log ----------
// e: { user, kind, what, old, now, code, level, device_id }
async function writeLog(req, ip, e) {
  try {
    const u = e.user || null;
    const cut = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
    await db.prepare(`INSERT INTO audit_log (ms, user_id, who, kind, code, what, old_value, new_value, level, device, ip, place, device_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(Date.now(), u ? u.id : null, u ? u.name : (e.who || 'Not signed in'), e.kind, e.code || '', cut(e.what, 300),
      cut(e.old, 300), cut(e.now, 300), e.level || '', deviceName(req), ip, placeOf(req), e.device_id || '');
  } catch (err) { console.error('Audit log:', err.message); }
}

// Wrong passwords: one line per account and address for each 15 minutes, with a count, so nobody can flood the log.
// tx() lets one request at a time in, so tries at the same moment still share one line (and one alert, below).
async function logWrong(req, ip, target) {
  try {
    const code = `wrong:${target ? target.id : ''}`;
    await tx(async () => {
      const row = await db.prepare(`UPDATE audit_log SET n = n + 1, level = CASE WHEN n + 1 >= 5 THEN 'bad' ELSE level END
        WHERE id = (SELECT id FROM audit_log WHERE code = ? AND ip = ? AND ms > ? ORDER BY id DESC LIMIT 1) RETURNING id`).get(code, ip, Date.now() - WINDOW);
      if (!row) {
        await writeLog(req, ip, { kind: 'signin', code, what: target ? `Wrong password for ${target.name}` : 'Wrong password for an email that has no account' });
      }
    });
  } catch (err) { console.error('Audit log:', err.message); }
}

// ---------- alerts ----------
const alertOn = async (key) => (await getSettings())[key] !== '0';
// True the first time in an hour for this key (so an attack sends one email, not hundreds).
const oncePerHour = (key) => tx(async () => {
  const seen = await db.prepare("SELECT 1 FROM tries WHERE kind = 'alert' AND account = ? AND at > ? LIMIT 1").get(key, Date.now() - HOUR);
  if (seen) return false;
  await db.prepare("INSERT INTO tries (kind, ip, account, at) VALUES ('alert', '', ?, ?)").run(key, Date.now());
  return true;
});

// ---------- devices ----------
// A random, permanent cookie marks a browser, so "a new device" can be told from one used before.
const DEVICE_COOKIE = 'did';
const newDeviceKey = () => crypto.randomBytes(24).toString('hex');
const deviceId = (key) => (/^[a-f0-9]{48}$/.test(String(key || '')) ? hash(`device:${key}`).slice(0, 32) : '');
const knownDevice = async (userId, devId) => !!devId
  && !!(await db.prepare("SELECT 1 FROM audit_log WHERE user_id = ? AND code = 'signin' AND device_id = ? LIMIT 1").get(userId, devId));
// Session tokens never leave the server; the page gets this id instead.
const sessionId = (token) => hash(`session:${token}`).slice(0, 24);

module.exports = { hash, deviceName, placeOf, mask, countTry, dropTry, clearTries, tidyTries, writeLog, logWrong, alertOn, oncePerHour,
  DEVICE_COOKIE, newDeviceKey, deviceId, knownDevice, sessionId };
