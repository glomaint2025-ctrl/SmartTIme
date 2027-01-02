'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { db, tx, markSale, init, sqlTime, hashPassword, verifyPassword, newAgentCode, agentCodePrefix, getSettings, ALL_TABLES, ROOT } = require('./src/db');
const { listFiles, saveFile, removeFile, createSignedUpload, FILE_BASE, fileInfo, fileChunk, UPLOAD_DIR, storageWhere } = require('./src/storage');
const { DISTRICTS, cleanDistrict, districtFromCity } = require('./src/districts');
const gloma = require('./src/gloma');
const ledger = require('./src/ledger');
const subs = require('./src/subs');
const extEvents = require('./src/events');
const remind = require('./src/remind');
const reports = require('./src/reports');
const backup = require('./src/backup');
const problems = require('./src/problems');
const balance = require('./src/balance');
const makeShopTeam = require('./src/shop-team');
const { payee, codeOf: payeeCode, openAsks } = makeShopTeam;
const testSite = require('./src/test-site');
const mail = require('./src/mail');
const { readCard } = require('./src/idcard');
const sms = require('./src/sms');
const robot = require('./src/robot');
const sec = require('./src/security');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(ROOT, 'frontend');
// Shop-time SQL snippets (Postgres): NOW = 'YYYY-MM-DD HH:MM:SS', TODAY = 'YYYY-MM-DD', MONTH = 'YYYY-MM'.
const { NOW, TODAY, MONTH, daysAgo, monthsAgo } = sqlTime;

const SESSION_DAYS = 14;
const OPEN_STATUSES = ['awaiting_payment', 'paid', 'in_progress'];
const PALETTES = ['forest', 'indigo', 'ocean', 'sunset', 'berry', 'royal'];
const TYPES = ['software', 'website', 'digital'];

// ---------------------------------------------------------------- helpers
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);

function str(v, { min = 0, max = 500, name = 'Field' } = {}) {
  const s = (v == null ? '' : String(v)).trim();
  if (s.length < min) throw bad(min <= 1 ? `${name} is required` : `${name} must be at least ${min} characters`);
  if (s.length > max) throw bad(`${name} is too long`);
  return s;
}
function int(v, { min = 0, max = 1e9, name = 'Value', allowNull = false } = {}) {
  if (allowNull && (v === null || v === undefined || v === '')) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || Math.round(n) !== n) throw bad(`${name} must be a whole number`);
  if (n < min || n > max) throw bad(`${name} must be between ${min} and ${max}`);
  return n;
}
function num(v, { min = 0, max = 1e9, name = 'Value', allowNull = false } = {}) {
  if (allowNull && (v === null || v === undefined || v === '')) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`${name} must be between ${min} and ${max}`);
  return n;
}
// "YYYY-MM-DD HH:MM:SS" in the shop's time zone (Sri Lanka by default), the same format the database's NOW writes.
// A host's clock is usually UTC, so the zone is set explicitly.
const LOCAL_FMT = new Intl.DateTimeFormat('sv-SE', { timeZone: process.env.SHOP_TIMEZONE || 'Asia/Colombo',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function localNow() { return LOCAL_FMT.format(new Date()).replace('T', ' '); }
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const normPhone = (s) => String(s || '').replace(/\D/g, '').slice(-9);
const pj = (s, def) => { try { const v = JSON.parse(s); return v == null ? def : v; } catch { return def; } };

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'File or request is too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
}

// Save a data-URL image (PNG/JPG/WebP) and return its URL (local /uploads or Supabase Storage).
async function saveImage(dataUrl, maxBytes = 5 * 1024 * 1024, prefix = '') {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw bad('Please upload a PNG, JPG or WebP image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > maxBytes) throw bad('Image is too large (max 5 MB)');
  const ok = (m[1] === 'png' && buf[0] === 0x89 && buf[1] === 0x50)
    || (m[1] === 'jpeg' && buf[0] === 0xff && buf[1] === 0xd8)
    || (m[1] === 'webp' && buf.toString('ascii', 8, 12) === 'WEBP');
  if (!ok) throw bad('That file does not look like a valid image');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  return saveFile(`${prefix}${crypto.randomBytes(10).toString('hex')}.${ext}`, buf, `image/${m[1]}`);
}

// Save either an image (PNG/JPG/WebP) or a PDF (for payment slips and payout receipts).
async function saveImageOrPdf(dataUrl, maxBytes = 5 * 1024 * 1024, prefix = '') {
  const s = String(dataUrl || '');
  const pdf = /^data:application\/pdf;base64,([A-Za-z0-9+/=]+)$/.exec(s);
  if (pdf) {
    const buf = Buffer.from(pdf[1], 'base64');
    if (buf.length > maxBytes) throw bad(`PDF is too large (max ${Math.round(maxBytes / (1024 * 1024))} MB)`);
    if (buf.toString('ascii', 0, 5) !== '%PDF-') throw bad('That file does not look like a valid PDF');
    return saveFile(`${prefix}${crypto.randomBytes(10).toString('hex')}.pdf`, buf, 'application/pdf');
  }
  return saveImage(dataUrl, maxBytes, prefix);
}

// ---------------------------------------------------------------- router
const routes = [];
function route(method, pattern, opts, handler) {
  if (typeof opts === 'function') { handler = opts; opts = {}; }
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, pattern, re, keys, handler, role: opts.role, finance: opts.finance === true, raw: opts.raw, bodyLimit: opts.bodyLimit || 64 * 1024 });
}

// ---------------------------------------------------------------- auth
async function getUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const u = await db.prepare(`SELECT u.*, s.last_at AS session_last FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token = ? AND s.expires_at > ?`).get(token, Date.now());
  if (!u) return null;
  // Remember when and where this device was last used (at most every 5 minutes).
  if (Date.now() - u.session_last > 5 * 60000) {
    try {
      await db.prepare('UPDATE sessions SET last_at=?, device=?, ip=?, place=? WHERE token=?').run(Date.now(), sec.deviceName(req), clientIp(req), sec.placeOf(req), token);
    } catch (e) { console.error(e.message); }
  }
  delete u.session_last;
  return u;
}
// The people of the office. An agent or a dealer shop is not one of them.
const isOffice = (u) => u.role === 'admin' || u.role === 'finance';
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, role: u.role, name: u.name, email: u.email, phone: u.phone, city: u.city,
    status: u.status, agent_code: u.agent_code, bank_details: u.bank_details, created_at: u.created_at,
    parent_id: u.parent_id || null, level: u.level || 1, district: u.district || '', photo: u.photo || '',
    must_change_password: !!u.must_change_password,
  };
}
// Behind a host's proxy (Render, Railway...) the visitor's IP and https arrive in X-Forwarded-* headers.
const BEHIND_PROXY = !!(process.env.TRUST_PROXY || process.env.RENDER || process.env.VERCEL);
// The proxy adds the real visitor IP as the last entry; earlier entries can be faked by the visitor.
function clientIp(req) {
  const fwd = BEHIND_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean) : [];
  return fwd.length ? fwd[fwd.length - 1] : (req.socket.remoteAddress || '');
}
// Secure cookies are only sent over https (the hosted site); plain http on this PC keeps working.
const COOKIE_SECURE = BEHIND_PROXY || process.env.COOKIE_SECURE === '1';
function sessionCookie(token, maxAgeSec) {
  return `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${COOKIE_SECURE ? '; Secure' : ''}`;
}
// Signs the person in on this device, writes it in the audit log, and emails the admins when an admin uses a new device.
async function startSession(u, req, how = '') {
  const token = crypto.randomBytes(32).toString('hex');
  let key = parseCookies(req)[sec.DEVICE_COOKIE];
  if (!sec.deviceId(key)) key = sec.newDeviceKey();
  const devId = sec.deviceId(key);
  const known = await sec.knownDevice(u.id, devId);
  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  await db.prepare('INSERT INTO sessions (token, user_id, expires_at, last_at, device, ip, place) VALUES (?,?,?,?,?,?,?)')
    .run(token, u.id, Date.now() + SESSION_DAYS * 86400000, Date.now(), sec.deviceName(req), clientIp(req), sec.placeOf(req));
  await sec.tidyTries();
  await sec.writeLog(req, clientIp(req), { user: u, kind: 'signin', code: 'signin', device_id: devId, level: !known && isOffice(u) ? 'warn' : '',
    what: `Signed in${how ? ` ${how}` : ''}${known ? '' : ' from a new device'}` });
  if (!known && isOffice(u)) {
    await alertAdmins('alert_device', req, `${u.name} signed in from a new device`, [['Account', `${u.name} (${u.email})`]],
      'If this was not you or your team, open Security, sign that device out and change the password.');
  }
  const device = `${sec.DEVICE_COOKIE}=${key}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${400 * 86400}${COOKIE_SECURE ? '; Secure' : ''}`;
  return { $headers: { 'Set-Cookie': [sessionCookie(token, SESSION_DAYS * 86400), device] }, user: publicUser(u) };
}

// Signs a person out everywhere, or everywhere except the device making this request.
async function endSessions(userId, keepReq = null) {
  const keep = keepReq ? parseCookies(keepReq).sid || '' : '';
  await db.prepare('DELETE FROM signin_steps WHERE user_id = ?').run(userId);
  return (await db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(userId, keep)).changes;
}
// Saves a new password. Every other device of that person is signed out, and old set-password links stop working.
async function changePassword(userId, pw, { temporary = false, keepReq = null } = {}) {
  await db.prepare('UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?').run(hashPassword(pw), temporary ? 1 : 0, userId);
  await db.prepare('DELETE FROM password_tokens WHERE user_id = ?').run(userId);
  return endSessions(userId, keepReq);
}

// Security emails to the admins. Never throws, so it can't stop the action it reports.
async function alertAdmins(setting, req, title, rows, advice) {
  try {
    if (!mail.mailStatus().configured || (setting && !(await sec.alertOn(setting)))) return;
    const link = `${mail.siteUrl()}/admin#security`;
    const all = [...rows, ['When', localNow()], ['Device', sec.deviceName(req)], ['Place', sec.placeOf(req) ? `About ${sec.placeOf(req)}` : ''], ['Internet address', clientIp(req)]].filter(([, v]) => v);
    await emailAdmins(title, title, `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 12px">${all
      .map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#6b7280;vertical-align:top">${mail.esc(k)}</td><td style="padding:3px 0"><b>${mail.esc(v)}</b></td></tr>`).join('')}</table>`
      + mail.p(mail.esc(advice)) + mail.button(link, 'Open Security'),
    `${title}\n\n${all.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${advice}\n${link}`);
  } catch (e) { console.error('Security email:', e.message); }
}

// Sign-in limits, over 15 minutes: 10 wrong tries from one address, and 30 for one account from everywhere.
// The second one does not apply to a device that person has used before, so a stranger can't lock them out.
const TOO_MANY = 'Too many attempts. Please wait 15 minutes and try again.';
const accountKey = (email) => sec.hash(`account:${String(email).trim().toLowerCase()}`).slice(0, 32);
async function startTry(req, email, u) {
  const known = !!u && await sec.knownDevice(u.id, sec.deviceId(parseCookies(req)[sec.DEVICE_COOKIE]));
  const t = await sec.countTry('login', clientIp(req), { account: accountKey(email), max: 10, accountMax: known ? 0 : 30 });
  if (!t) throw new HttpError(429, TOO_MANY);
  return t;
}
async function wrongPassword(req, u, t) {
  await sec.logWrong(req, clientIp(req), u);
  if (!(u ? t.account >= 5 : t.ip >= 10)) return;
  try {
    if (!(await sec.oncePerHour(u && isOffice(u) ? `wrong:${u.id}` : 'wrong:other'))) return;
  } catch (e) { console.error(e.message); return; }
  await alertAdmins('alert_tries', req, u ? `Many wrong passwords for ${u.name}` : 'Many wrong passwords on the sign-in page',
    [['Account', u ? `${u.name} (${u.email})` : 'Emails that have no account'], ['Wrong tries', `${u ? t.account : t.ip} in 15 minutes`]],
    'Nobody got in with these tries. After 10 wrong passwords that address is blocked for 15 minutes. If the password is easy to guess, change it.');
}
const registrationAttempts = new Map();
function checkRegistrationThrottle(ip) {
  const now = Date.now();
  const rec = registrationAttempts.get(ip);
  if (!rec || now - rec.first >= 15 * 60 * 1000) registrationAttempts.set(ip, { count: 1, first: now });
  else if (rec.count >= 5) throw new HttpError(429, 'Too many sign-up attempts. Please wait 15 minutes and try again.');
  else rec.count++;
}

// ---------------------------------------------------------------- products, plans, pricing
// Commission for an agent, strongest first: plan override > agent-wide rate > plan default.
async function getAgentByCode(code) {
  if (!code) return null;
  return await db.prepare("SELECT * FROM users WHERE role='agent' AND status='active' AND agent_code = ?")
    .get(String(code).trim().toUpperCase()) || null;
}
async function overridesFor(agentId) {
  const map = new Map();
  if (!agentId) return map;
  for (const o of await db.prepare('SELECT * FROM agent_overrides WHERE agent_id = ?').all(agentId)) map.set(o.plan_id, o);
  return map;
}
// The most commission a sale may pay: % of the price less your cost (Settings). 0 = no limit.
const capPct = (s, k) => Number(s[k]) || 0;
const firstCap = async () => capPct(await getSettings(), 'comm_cap_first');
const costKnown = (x) => x.cost_price > 0 || !!x.cost_free;
// cap = firstCap(). A plan with no known cost has no limit yet, but its commission is not approved until the cost is there (ledger.HELD).
function priceFor(plan, agent, ov, cap = 0) {
  let price = plan.price;
  let compare = plan.compare_price;
  let ctype = plan.commission_type;
  let cval = plan.commission_value;
  if (agent && agent.commission_rate != null) { ctype = 'percent'; cval = agent.commission_rate; }
  if (ov) {
    if (ov.price != null) {
      if (ov.price < price && !(compare > price)) compare = price;
      price = ov.price;
    }
    if (ov.commission_type) { ctype = ov.commission_type; cval = ov.commission_value || 0; }
  }
  if (compare != null && compare <= price) compare = null;
  const full = agent ? Math.max(0, Math.min(price, Math.round(ctype === 'percent' ? price * cval / 100 : cval))) : 0; // before the limit
  const commission = cap && costKnown(plan) ? Math.max(0, Math.min(full, Math.floor((price - plan.cost_price) * cap / 100))) : full;
  return { price, compare_price: compare, commission, full, commission_type: ctype, commission_value: cval };
}
// The setup fee of a plan paid every month or year: paid once, with a cost and a commission of its own. An agent's own rate counts here too; a rule for one plan is about its price only.
const setupFee = (pl) => (subs.MONTHS[pl.billing] ? pl.setup_fee : 0);
const setupFor = (pl, agent, cap = 0) => priceFor({ price: setupFee(pl), compare_price: null, cost_price: pl.setup_cost, cost_free: pl.setup_cost_free, commission_type: pl.setup_type, commission_value: pl.setup_value }, agent, null, cap);
const setupName = (pl) => `${pl.name}, setup fee`;
async function pricingAgent(user, ref) {
  if (user && user.role === 'agent' && user.status === 'active') return user;
  return getAgentByCode(ref);
}

// ---------------------------------------------------------------- agent teams
// Level 1 = Business Development Manager, 2 = Team Leader, 3 = Sales Partner (ROLE_NAME below). A sale's commission is shared:
// the Team Leader gets team_parent_pct %, the manager team_grand_pct %, the seller has the rest. An empty post above the seller: see splitCommission.
async function teamSettings() {
  const s = (await getSettings());
  return { p1: Number(s.team_parent_pct) || 0, p2: Number(s.team_grand_pct) || 0, l1: Number(s.team_limit_l1) || 0, l2: Number(s.team_limit_l2) || 0,
    vacant: ledger.rules(s).vacant };
}
async function agentRow(id) { return id ? (await db.prepare("SELECT * FROM users WHERE id = ? AND role = 'agent'").get(id)) || null : null; }
// The seller's leader and top leader (loaded once, then reused for many splits).
async function uplineFor(seller) {
  const parent = await agentRow(seller.parent_id);
  return { parent, grand: parent ? await agentRow(parent.parent_id) : null };
}
async function splitCommission(seller, total, ts, up) {
  ts = ts || await teamSettings();
  up = up || await uplineFor(seller);
  const out = [];
  let rest = total;
  if (ts.vacant === 'company') {
    // Each share belongs to a post: Team Leader (role parent) and manager (role grandparent). Somebody who sells has the seller's share only, never two.
    // A post that is empty, or above nobody because the seller has it: that share is open and stays with the company (out.open), see giveHelper.
    // up.levels = the levels at the first sale, for a renewal.
    const level = (a) => (up.levels && up.levels.get(a.id)) || a.level || 1;
    const open = [];
    for (const [lv, role, pct] of [[2, 'parent', ts.p1], [1, 'grandparent', ts.p2]]) {
      const amount = Math.round(total * pct / 100);
      if (!(amount > 0)) continue;
      const who = level(seller) > lv ? [up.parent, up.grand].find((a) => a && a.status === 'active' && level(a) === lv) : null;
      if (who) out.push({ agent_id: who.id, role, amount }); else open.push({ role, amount });
      rest -= amount;
    }
    if (rest > 0) out.unshift({ agent_id: seller.id, role: 'seller', amount: rest });
    out.open = open;
    return out;
  }
  // As it was before: the person directly above has the first share and the next one the second. Without them the share stays with the seller.
  for (const [who, role, pct] of [[up.parent, 'parent', ts.p1], [up.grand, 'grandparent', ts.p2]]) {
    const share = Math.round(total * pct / 100);
    if (!(share > 0)) continue;
    if (!who || who.status !== 'active') continue;
    out.push({ agent_id: who.id, role, amount: share });
    rest -= share;
  }
  if (rest > 0) out.unshift({ agent_id: seller.id, role: 'seller', amount: rest });
  return out;
}
// The rules that decide how much commission an order pays and to whom. Each change of them in Settings gets the next number, and each order keeps its number:
// a discount or a review later goes by the rules of the day of the sale, and it can always be seen why somebody got what they got.
const policyOf = (s) => ({ leader: Number(s.team_parent_pct) || 0, manager: Number(s.team_grand_pct) || 0, empty: ledger.rules(s).vacant,
  cap_first: capPct(s, 'comm_cap_first'), cap_renew: capPct(s, 'comm_cap_renew'), months: subs.commMonths(s), ...(s.shop_split_on === '1' ? { shop: Number(s.shop_pct) } : {}) });
// The number of the rules in Settings now. Call inside tx().
async function policyNow(who = '') {
  const rules = JSON.stringify(policyOf(await getSettings()));
  const last = await db.prepare('SELECT id, rules FROM policies ORDER BY id DESC LIMIT 1').get();
  if (last && last.rules === rules) return last.id;
  return (await db.prepare('INSERT INTO policies (rules, who) VALUES (?, ?) RETURNING id').get(rules, who)).id;
}
// The rules of an order. An order from before they were saved goes by the ones in Settings now.
async function policyFor(o) {
  const p = o.policy_id && await db.prepare('SELECT rules FROM policies WHERE id = ?').get(o.policy_id);
  return p ? JSON.parse(p.rules) : policyOf(await getSettings());
}
const splitByOrder = async (o, seller, total) => { const p = await policyFor(o); return shopSales.again(o.id, await splitCommission(seller, total, { p1: p.leader, p2: p.manager, vacant: p.empty })); };
// ts = teamSettings() result (pass it in; the limit needs no database call then).
function teamLimit(agent, ts) { return agent.level === 1 ? ts.l1 : agent.level === 2 ? ts.l2 : 0; }
async function teamCount(agentId) { return (await db.prepare("SELECT COUNT(*) n FROM users WHERE parent_id = ? AND role = 'agent'").get(agentId)).n; }
// Returns an error message, or null when this agent may add one more person to their team.
async function cannotAddSub(parent) {
  if (!parent || parent.role !== 'agent') return 'Agent not found';
  if (parent.status !== 'active') return 'That agent is not active';
  const limit = teamLimit(parent, await teamSettings());
  if (limit <= 0) return 'A Sales Partner cannot have a team';
  const n = await teamCount(parent.id);
  if (n >= limit) return `This team is full (${n} of ${limit} people)`;
  return null;
}
// ---- Managers: a district can have any number of them, each with a team of their own. A team is made by its leaders, not by its district.
const needDistrict = (district) => { if (!district) throw bad('Choose a district. A Business Development Manager needs one.'); };
// Somebody who waits for approval gets no place under a leader who is suspended: the admin picks another leader first.
async function leaderWorks(a) {
  const p = a.parent_id && await agentRow(a.parent_id);
  if (p && p.status !== 'active') throw bad(`${p.name}, their leader, is not active. Choose another leader for ${a.name}.`);
}
// Moves an agent, with everyone below them, under a new leader (null = they become a Business Development Manager). Saved orders keep their commissions.
async function moveAgent(a, parent) {
  const kids = await db.prepare("SELECT id FROM users WHERE parent_id = ? AND role = 'agent'").all(a.id);
  const deeper = kids.length ? (await db.prepare("SELECT COUNT(*) n FROM users WHERE parent_id = ANY(?) AND role = 'agent'").get(kids.map((k) => k.id))).n : 0;
  const level = parent ? parent.level + 1 : 1;
  if (parent) {
    if (parent.id === a.id || parent.parent_id === a.id || (await agentRow(parent.parent_id))?.parent_id === a.id) throw bad('A person cannot be under themselves or under their own team');
    if (parent.id === a.parent_id) throw bad(`${a.name} is already under ${parent.name}`);
    const why = await cannotAddSub(parent);
    if (why) throw bad(why);
    if (level + (deeper ? 2 : kids.length ? 1 : 0) > 3) throw bad(`${a.name} has a team, and it would be too deep there. Move their team first.`);
  }
  await db.prepare('UPDATE users SET parent_id = ?, level = ? WHERE id = ?').run(parent ? parent.id : null, level, a.id);
  if (kids.length) {
    await db.prepare('UPDATE users SET level = ? WHERE id = ANY(?)').run(level + 1, kids.map((k) => k.id));
    if (deeper) await db.prepare('UPDATE users SET level = ? WHERE parent_id = ANY(?)').run(level + 2, kids.map((k) => k.id));
  }
  return level;
}
// One agent account for each mobile number, however it is typed (077..., +94 77...).
async function phoneFree(phone, exceptId = 0) {
  const n = normPhone(phone);
  if (n.length === 9 && await db.prepare("SELECT 1 FROM users WHERE role = 'agent' AND id <> ? AND right(regexp_replace(phone, '[^0-9]', '', 'g'), 9) = ?").get(exceptId, n)) throw bad('An agent account with this mobile number already exists');
}
// What somebody asks for on the sign-up form. It is only a wish: it takes no place in a team until the admin approves it.
const ROLE_NAME = { 1: 'Business Development Manager', 2: 'Team Leader', 3: 'Sales Partner' };
async function signupWish(body) {
  const level = body.role ? int(body.role, { min: 1, max: 3, name: 'Role' }) : 0; // empty = a page opened before roles were added
  const code = level > 1 ? str(body.leader_code, { max: 20, name: 'Leader code' }) : '';
  if (!code) return { level, leader: null };
  const leader = await getAgentByCode(code);
  if (!leader) throw bad('This leader code is not valid. Check it with your leader, or leave it empty.');
  if (leader.level === 3) throw bad('This is the code of a Sales Partner, who cannot have a team. Check the code with your leader.');
  if (leader.level !== level - 1) throw bad(leader.level === 1 ? 'This is the code of a Business Development Manager. Choose Team Leader to join their team.' : 'This is the code of a Team Leader. Choose Sales Partner to join their team.');
  if (await cannotAddSub(leader)) throw bad('This team is full. Leave the code empty, and we will find you a leader.');
  return { level, leader };
}
// The other districts somebody works in, besides the one where they live.
function workDistricts(list, home) {
  if (!Array.isArray(list)) list = list ? [list] : [];
  if (list.length > 25) throw bad('Please choose the districts from the list');
  const out = [...new Set(list.map((d) => cleanDistrict(d)))];
  if (out.includes('')) throw bad('Please choose the districts from the list');
  return JSON.stringify(out.filter((d) => d !== home).sort());
}
// The history of one person: notes of the office, the steps of an application, and every move to another team.
const keepNote = (id, who, kind, o = {}) => db.prepare('INSERT INTO agent_notes (user_id, kind, old_value, new_value, note, who) VALUES (?,?,?,?,?,?)').run(id, kind, o.old || '', o.now || '', o.note || '', who);
// "Team Leader in the team of Kamal"
const placeOf = async (a) => { const p = await agentRow(a.parent_id); return p ? `${ROLE_NAME[a.level]} under ${p.name}` : `${ROLE_NAME[1]}, own team`; };
const moveReason = (body) => str(body.reason, { min: 3, max: 300, name: 'Reason' });

async function createAgent({ name, email, phone, city, district = '', password, parent, status, commission_rate = null, must_change_password = 0 }) {
  return tx(async () => {
    if (await db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?)').get(email)) throw bad('An account with this email already exists');
    await phoneFree(phone);
    if (parent) { const why = await cannotAddSub(parent); if (why) throw bad(why); } else if (status === 'active') needDistrict(district || districtFromCity(city));
    const level = parent ? parent.level + 1 : 1;
    const info = await db.prepare(`INSERT INTO users (role, name, email, phone, city, district, password_hash, status, agent_code, commission_rate, parent_id, level, must_change_password)
      VALUES ('agent',?,?,?,?,?,?,?,?,?,?,?,?)`).run(name, email, phone, city, district || districtFromCity(city), hashPassword(password), status, await newAgentCode(level), commission_rate,
      parent ? parent.id : null, level, must_change_password ? 1 : 0);
    return Number(info.lastInsertRowid);
  });
}

const PRODUCT_SELECT = `SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
  FROM products p LEFT JOIN categories c ON c.id = p.category_id`;

async function plansByProduct(activeOnly) {
  const map = new Map();
  for (const pl of await db.prepare(`SELECT * FROM plans ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY sort, id`).all()) {
    if (!map.has(pl.product_id)) map.set(pl.product_id, []);
    map.get(pl.product_id).push(pl);
  }
  return map;
}
// Free (unused) key counts: per plan, plus keys that work for any plan of a product.
async function keyCounts() {
  const plan = new Map();
  const anyPlan = new Map();
  for (const r of await db.prepare('SELECT product_id, plan_id, COUNT(*) n FROM license_keys WHERE order_item_id IS NULL GROUP BY product_id, plan_id').all()) {
    if (r.plan_id == null) anyPlan.set(r.product_id, r.n); else plan.set(r.plan_id, r.n);
  }
  return { plan, anyPlan };
}
// null = unlimited (manual delivery), otherwise the number that can be sold right now.
function availableFor(p, pl, counts) {
  if (p.delivery_mode !== 'auto') return null;
  return (counts.plan.get(pl.id) || 0) + (counts.anyPlan.get(p.id) || 0);
}

function baseProduct(p) {
  return {
    id: p.id, code: p.code, name: p.name, brand: p.brand, type: p.type, tagline: p.tagline, description: p.description,
    features: pj(p.features, []), specs: pj(p.specs, []), images: pj(p.images, []), video: p.video,
    delivery_mode: p.delivery_mode, delivery_time: p.delivery_time, requirements_prompt: p.requirements_prompt,
    category_id: p.category_id, category_name: p.category_name, category_slug: p.category_slug, category_icon: p.category_icon,
    featured: !!p.featured, words: pj(p.words, {}),
  };
}
function publicProduct(p, plans, agent, ovs, counts) {
  const out = baseProduct(p);
  out.plans = (plans || []).map((pl) => {
    const pr = priceFor(pl, agent, ovs.get(pl.id));
    return { id: pl.id, name: pl.name, billing: pl.billing, setup_fee: setupFee(pl), price: pr.price, compare_price: pr.compare_price, available: availableFor(p, pl, counts) };
  });
  const priced = out.plans.filter((x) => x.billing !== 'ask'); // 0 = every plan is "price on request"
  out.from_price = priced.length ? Math.min(...priced.map((x) => x.price)) : 0;
  out.in_stock = out.plans.some((x) => x.billing === 'ask' || x.available === null || x.available > 0);
  return out;
}

// How a plan is paid. An order pays for one month or year, so its lines say so ("Basic, 1 month").
const BILLING = { once: 'One time', month: 'Every month', year: 'Every year', ask: 'Price on request' };
const paidPlanName = (pl) => (['month', 'year'].includes(pl.billing) && !/month|year/i.test(pl.name) ? `${pl.name}, 1 ${pl.billing}` : pl.name);

// Days to pay after ordering. Every order keeps its own last day (pay_by), so a later change of the setting does not move it.
const payDays = (s) => Number(s.pay_days) || 3;
// Days left to pay: 0 = today is the last day, less than 0 = late, null = nothing to wait for (a slip came, it is paid, or an order without a last day).
const payLeft = (o) => (o.status === 'awaiting_payment' && !o.slip && o.pay_by ? Math.round((Date.parse(o.pay_by) - Date.parse(localNow().slice(0, 10))) / 864e5) : null);

// ---------------------------------------------------------------- public API
route('GET', '/api/settings', async () => {
  const s = (await getSettings());
  return {
    store_name: s.store_name, tagline: s.tagline, currency: s.currency,
    whatsapp: s.whatsapp, hotline: s.hotline, bank_details: s.bank_details,
    palette: PALETTES.includes(s.palette) ? s.palette : 'forest', phone_code: sms.smsStatus().configured, questions: pj(s.questions, []),
    company: s.company, address: s.address, contact_phone: s.contact_phone, robot_key: robot.siteKey(), codes: await anyCodes(), pay_days: payDays(s), works: pj(s.works, []),
  };
});

route('GET', '/api/categories', async () =>
  (await db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.active = 1) AS count
              FROM categories c ORDER BY c.sort, c.name`).all()).map((c) => ({ ...c, main: gloma.MAIN.has(c.slug) }))); // main: shown to customers with no products too

route('GET', '/api/products', async ({ query, user }) => {
  const agent = await pricingAgent(user, query.get('ref'));
  const ovs = await overridesFor(agent && agent.id);
  const plans = await plansByProduct(true);
  const counts = await keyCounts();
  const list = (await db.prepare(`${PRODUCT_SELECT} WHERE p.active = 1 ORDER BY p.featured DESC, p.id DESC`).all())
    .filter((p) => (plans.get(p.id) || []).length)
    .map((p) => publicProduct(p, plans.get(p.id), agent, ovs, counts));
  return { products: list, agent: agent ? { name: agent.name, code: agent.agent_code } : null };
});

route('GET', '/api/products/:id', async ({ params, query, user }) => {
  const p = await db.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND p.active = 1`).get(Number(params.id));
  const plans = await plansByProduct(true);
  if (!p || !(plans.get(p.id) || []).length) throw new HttpError(404, 'Product not found');
  const agent = await pricingAgent(user, query.get('ref'));
  const ovs = await overridesFor(agent && agent.id);
  const counts = await keyCounts();
  const related = (await db.prepare(`${PRODUCT_SELECT} WHERE p.active = 1 AND p.category_id = ? AND p.id != ? LIMIT 8`).all(p.category_id, p.id))
    .filter((r) => (plans.get(r.id) || []).length).slice(0, 4);
  return {
    product: publicProduct(p, plans.get(p.id), agent, ovs, counts),
    related: related.map((r) => publicProduct(r, plans.get(r.id), agent, ovs, counts)),
  };
});

route('GET', '/api/ref/:code', async ({ params }) => {
  const a = await getAgentByCode(params.code);
  if (!a) throw new HttpError(404, 'Agent code not found');
  return { name: a.name, code: a.agent_code, district: a.district || '', photo: a.photo || '' };
});

// The people at the office a customer can choose at the checkout: names only, never their email.
route('GET', '/api/office', async () =>
  await db.prepare("SELECT id, name FROM users WHERE role = 'admin' AND status = 'active' ORDER BY name").all());

const notRobot = async (req, body) => { if (!(await robot.isHuman(body.robot, clientIp(req)))) throw bad('Please confirm that you are not a robot'); };
const agreed = (body) => { if (body.agree !== true) throw bad('Please agree to the Terms and the Privacy Policy'); };

async function newOrderNo() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let s = 'TN-';
    for (const b of crypto.randomBytes(6)) s += chars[b % chars.length];
    if (!await db.prepare('SELECT 1 FROM orders WHERE order_no = ?').get(s)) return s;
  }
}

// ---------------------------------------------------------------- discount codes
const codeOf = (v) => String(v || '').toUpperCase().replace(/\s+/g, '').slice(0, 20);
const USED = "FROM orders u WHERE u.discount_code = d.code AND u.status <> 'cancelled'";
// lines = [{ product_id, amount }]. Returns what the code takes off, or says why it can't be used.
async function discountOff(code, lines, phone) {
  const d = await db.prepare(`SELECT d.*, (SELECT COUNT(*) ${USED}) AS used FROM discounts d WHERE d.code = ? AND d.active = 1`).get(code);
  if (!d) throw bad('This discount code is not valid');
  if (d.last_day && d.last_day < localNow().slice(0, 10)) throw bad('This discount code has ended');
  if (d.max_uses && d.used >= d.max_uses) throw bad('This discount code is used up');
  const on = lines.filter((x) => !d.product_id || x.product_id === d.product_id).reduce((t, x) => t + x.amount, 0);
  if (!on) throw bad('This discount code is not for this product');
  const nine = normPhone(phone || '').slice(-9);
  if (d.once && nine.length === 9 && await db.prepare(`SELECT 1 ${USED.replace('d.code', '?')} AND ${PHONE9('u.phone')} = ? LIMIT 1`).get(code, nine)) throw bad('You have already used this discount code');
  const all = lines.reduce((t, x) => t + x.amount, 0);
  return Math.min(all - 1, on, d.kind === 'percent' ? Math.round(on * d.value / 100) : d.value);
}
// Codes can't be guessed: wrong ones are limited for each address.
async function limitedCode(req, fn) {
  const t = await sec.countTry('discount', clientIp(req), { max: 20 });
  if (!t) throw new HttpError(429, 'Too many wrong codes. Wait 15 minutes and try again.');
  const out = await fn();
  await sec.dropTry(t.id);
  return out;
}
const anyCodes = async () => !!(await db.prepare("SELECT 1 FROM discounts WHERE active = 1 AND (last_day = '' OR last_day >= ?) LIMIT 1").get(localNow().slice(0, 10)));
// The checkout: what a code takes off, before the order is placed.
route('POST', '/api/orders/discount', {}, async ({ body, user, req }) => {
  const agent = user && user.role === 'agent' && user.status === 'active' ? user : body.ref ? await getAgentByCode(String(body.ref).slice(0, 40)) : null;
  const ovs = await overridesFor(agent && agent.id);
  const lines = [];
  for (const it of (Array.isArray(body.items) ? body.items : []).slice(0, 30)) {
    const pl = await db.prepare('SELECT pl.*, p.type FROM plans pl JOIN products p ON p.id = pl.product_id WHERE pl.id = ? AND pl.active = 1 AND p.active = 1').get(int(it && it.plan_id, { min: 1, name: 'Plan' }));
    if (pl) lines.push({ product_id: pl.product_id, amount: setupFee(pl) + priceFor(pl, agent, ovs.get(pl.id)).price * (pl.type === 'website' ? 1 : int(it.qty, { min: 1, max: 10, name: 'Quantity' })) });
  }
  const code = codeOf(body.code);
  if (!code) throw bad('Type the discount code');
  return { code, off: await limitedCode(req, () => discountOff(code, lines, typeof body.phone === 'string' ? body.phone.slice(0, 20) : '')) };
});

const readDiscount = async (body) => {
  const kind = body.kind === 'fixed' ? 'fixed' : 'percent';
  const last = str(body.last_day, { max: 10, name: 'Last day' });
  if (last && !isDay(last)) throw bad('Choose the last day from the calendar');
  const product = int(body.product_id, { min: 1, name: 'Product', allowNull: true });
  if (product && !await db.prepare('SELECT 1 FROM products WHERE id = ?').get(product)) throw bad('Product not found');
  return [kind, int(body.value, { min: 1, max: kind === 'percent' ? 99 : 1e8, name: kind === 'percent' ? 'Percent' : 'Amount' }), product, last,
    int(body.max_uses || 0, { min: 0, max: 1e6, name: 'How many times' }), body.once === false ? 0 : 1, body.active === false ? 0 : 1, str(body.note, { max: 200, name: 'Note' })];
};
const discountText = async (d) => `${d.kind === 'percent' ? `${d.value}%` : await rupees(d.value)}${d.active ? '' : ', off'}${d.last_day ? `, until ${d.last_day}` : ''}${d.max_uses ? `, ${d.max_uses} times` : ''}`;
const discountRow = async (id) => { const d = await db.prepare(`SELECT d.*, (SELECT COUNT(*) FROM orders u WHERE u.discount_code = d.code)::int AS ever FROM discounts d WHERE d.id = ?`).get(Number(id)); if (!d) throw new HttpError(404, 'Discount code not found'); return d; };
route('GET', '/api/admin/discounts', { role: 'admin' }, async () => ({ today: localNow().slice(0, 10),
  products: await db.prepare('SELECT id, name FROM products WHERE active = 1 ORDER BY name').all(),
  list: await db.prepare(`SELECT d.*, p.name AS product, COALESCE(x.used, 0) AS used, COALESCE(x.off, 0) AS off, COALESCE(x.sales, 0) AS sales, COALESCE(x.ever, 0) AS ever FROM discounts d LEFT JOIN products p ON p.id = d.product_id
    LEFT JOIN (SELECT o.discount_code, COUNT(*)::int AS ever, COUNT(*) FILTER (WHERE o.status <> 'cancelled')::int AS used, SUM(o.discount) FILTER (WHERE ${PAID})::int AS off, SUM(${REV}) FILTER (WHERE ${PAID})::int AS sales
      FROM orders o WHERE o.discount_code <> '' GROUP BY o.discount_code) x ON x.discount_code = d.code ORDER BY d.active DESC, d.id DESC`).all() }));
route('POST', '/api/admin/discounts', { role: 'admin' }, async ({ body, log }) => {
  const code = codeOf(body.code);
  if (!/^[A-Z0-9-]{3,20}$/.test(code)) throw bad('A code has 3 to 20 letters and numbers, like NEWYEAR10');
  const v = await readDiscount(body);
  const made = await db.prepare('INSERT INTO discounts (code, kind, value, product_id, last_day, max_uses, once, active, note) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (code) DO NOTHING').run(code, ...v);
  if (!made.changes) throw bad(`The code ${code} already exists`);
  await log({ kind: 'products', what: `Added the discount code ${code}`, now: await discountText(await db.prepare('SELECT * FROM discounts WHERE code = ?').get(code)) });
  return { ok: true };
});
route('PUT', '/api/admin/discounts/:id', { role: 'admin' }, async ({ params, body, log }) => {
  const old = await discountRow(params.id);
  await db.prepare('UPDATE discounts SET kind = ?, value = ?, product_id = ?, last_day = ?, max_uses = ?, once = ?, active = ?, note = ? WHERE id = ?').run(...await readDiscount(body), old.id);
  const [was, now] = [await discountText(old), await discountText(await discountRow(old.id))];
  await log({ kind: 'products', what: `Changed the discount code ${old.code}`, old: was, now });
  return { ok: true };
});
route('DELETE', '/api/admin/discounts/:id', { role: 'admin' }, async ({ params, log }) => {
  const d = await discountRow(params.id);
  if (d.ever) throw bad('Orders have this code, so it stays in the list. Turn it off instead.');
  await db.prepare('DELETE FROM discounts WHERE id = ?').run(d.id);
  await log({ kind: 'products', what: `Deleted the discount code ${d.code}`, now: 'Deleted' });
  return { ok: true };
});

route('POST', '/api/orders', { bodyLimit: 8 * 1024 * 1024 }, async ({ body, user, req }) => {
  const c = body.customer || {};
  const customer = {
    name: str(c.name, { min: 2, max: 80, name: 'Name' }),
    phone: str(c.phone, { min: 9, max: 20, name: 'WhatsApp / phone number' }),
    email: str(c.email, { min: 1, max: 120, name: 'Email' }),
    notes: str(c.notes, { max: 500, name: 'Notes' }),
  };
  if (normPhone(customer.phone).length < 9) throw bad('Please enter a valid phone number');
  if (!isEmail(customer.email)) throw bad('Please enter a valid email. We send your order there.');
  // 'none' = outside Sri Lanka. An order without a district is counted as Unknown in the reports.
  const wants = str(c.district, { max: 40, name: 'District' });
  const custDistrict = cleanDistrict(wants);
  if (wants && wants !== 'none' && !custDistrict) throw bad('Please choose the district');

  agreed(body);
  // The answers to the checkout questions are kept with the order as lines of "question: answer".
  const given = Array.isArray(body.answers) ? body.answers : [];
  const answers = [];
  for (const { q, must } of pj((await getSettings()).questions, [])) {
    const a = str((given.find((x) => x && x.q === q) || {}).a, { max: 200, name: 'Answer' }).replace(/\s+/g, ' ');
    if (a) answers.push(`${q} ${a}`);
    else if (must) throw bad('Please answer every question that is not optional');
  }
  customer.notes = [...answers, customer.notes].filter(Boolean).join('\n');

  if (!Array.isArray(body.items) || body.items.length === 0) throw bad('Choose a product first');
  if (body.items.length > 30) throw bad('Too many items in one order');
  const merged = new Map();
  for (const it of body.items) {
    const id = int(it.plan_id, { min: 1, name: 'Plan' });
    const qty = int(it.qty, { min: 1, max: 10, name: 'Quantity' });
    const prev = merged.get(id);
    merged.set(id, { qty: (prev ? prev.qty : 0) + qty, requirements: str(it.requirements, { max: 3000, name: 'Project details' }) || (prev && prev.requirements) || '' });
  }

  let agent = null;
  // The dealer shop this customer came from. An agent who orders on their own phone is never a visitor of a shop.
  const signedAgent = !!(user && user.role === 'agent' && user.status === 'active');
  const visited = signedAgent ? null : await dealers.shopOfVisitor(req);
  if (signedAgent) agent = user;
  else {
    const typed = str(body.ref, { max: 40, name: 'Agent code' });
    if (!typed && !(visited && await shopSales.canSell(visited.id))) throw bad('Enter the code of your agent');
    agent = typed ? await getAgentByCode(typed) : null;
    if (typed && !agent) throw bad('That agent code is not valid. Please check it with your agent.');
  }
  // Who at the office takes care of the order. Empty: the customer does not know, so an admin assigns it.
  const officeId = int(body.office_id, { min: 1, name: 'Office contact', allowNull: true });
  const office = officeId ? await officeMember(officeId) : null;
  if (officeId && !office) throw bad('That person is not at our office any more. Please choose again.');
  if (!user) await notRobot(req, body);
  const ovs = await overridesFor(agent && agent.id);
  const code = codeOf(body.code);
  // Checked before the photo is saved, and again below when the order is made.
  if (code) await limitedCode(req, async () => { if (!await db.prepare('SELECT 1 FROM discounts WHERE code = ? AND active = 1').get(code)) throw bad('This discount code is not valid'); });
  const slip = body.slip ? await saveImageOrPdf(body.slip) : '';

  const placed = await tx(async () => {
    const ts = await teamSettings(); // read here, so they are the same rules saveSplit() writes down
    const cap = await firstCap();
    const counts = await keyCounts();
    // Who sells it: the agent of the code, or the agent who already has this customer, or the shop. The price is always the one the customer saw.
    const products = (await db.prepare('SELECT DISTINCT product_id FROM plans WHERE id = ANY(?)').all([...merged.keys()])).map((x) => x.product_id);
    const who = await shopSales.find({ agent, shopId: visited && visited.id, phone: customer.phone, products });
    const { sale } = who;
    const earns = agent || { commission_rate: who.agent ? who.agent.commission_rate : null };
    const lines = [];
    let subtotal = 0, totalCost = 0, totalComm = 0;
    for (const [planId, { qty, requirements }] of merged) {
      const pl = await db.prepare('SELECT * FROM plans WHERE id = ? AND active = 1').get(planId);
      const p = pl && await db.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND p.active = 1`).get(pl.product_id);
      if (!pl || !p) throw bad('This product is no longer available. Please choose another one.');
      if (pl.billing === 'ask') throw bad(`Ask us for the price of ${p.name} first`);
      const q = p.type === 'website' ? 1 : qty;
      const avail = availableFor(p, pl, counts);
      if (avail !== null && avail < q) throw bad(avail > 0 ? `Only ${avail} left of ${p.name} (${pl.name})` : `${p.name} (${pl.name}) is sold out right now`);
      if (p.requirements_prompt && requirements.length < 5) throw bad(`Please tell us about your project for ${p.name}`);
      const pr = priceFor(pl, earns, ovs.get(pl.id), cap);
      // What a renewal of this plan pays is agreed now, so a later change of the plan does not alter it.
      const renew = subs.renewRule(pl, pr.price, pr.full, priceFor({ ...pl, price: pr.price }, { commission_rate: null }).commission);
      const setup = setupFor(pl, earns, cap); // once for the plan, also when more than one is bought
      lines.push({ p, pl, q, pr, requirements, renew, setup });
      subtotal += pr.price * q + setup.price;
      totalCost += pl.cost_price * q + (setup.price ? pl.setup_cost : 0);
      totalComm += pr.commission * q + setup.commission;
    }
    // Shared between the seller and their leaders (saved with the order, so later setting changes don't alter it).
    const split = !(totalComm > 0) ? [] : who.agent ? shopSales.share(await splitCommission(who.agent, totalComm, ts), sale) : await shopSales.direct(sale, totalComm);
    totalComm = split.reduce((t, x) => t + x.amount, 0);
    const orderNo = await newOrderNo();
    const token = crypto.randomBytes(16).toString('hex');
    const info = await db.prepare(`INSERT INTO orders
      (order_no, token, agent_id, customer_name, phone, email, notes, payment_method, slip, slip_at, subtotal, total, total_cost, total_commission, assigned_to, agreed_at, pay_by)
      VALUES (?,?,?,?,?,?,?,'bank',?,?,?,?,?,?,?,?,?)`).run(
      orderNo, token, who.agent ? who.agent.id : null, customer.name, customer.phone, customer.email, customer.notes,
      slip, slip ? localNow() : null, subtotal, subtotal, totalCost, totalComm, office ? office.id : null, localNow(), ledger.addDays(localNow().slice(0, 10), payDays(await getSettings())));
    const orderId = Number(info.lastInsertRowid);
    const ins = db.prepare(`INSERT INTO order_items (order_id, product_id, plan_id, product_name, plan_name, image, icon, type, delivery_mode,
      qty, unit_price, unit_cost, cost_free, unit_commission, requirements, billing, renew_type, renew_value, setup) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const { p, pl, q, pr, requirements, renew, setup } of lines) {
      await ins.run(orderId, p.id, pl.id, p.name, paidPlanName(pl), pj(p.images, [])[0] || '', p.category_icon || 'box', p.type, p.delivery_mode,
        q, pr.price, pl.cost_price, pl.cost_free, pr.commission, p.requirements_prompt ? requirements : '', pl.billing, ...renew, 0);
      if (setup.price) await ins.run(orderId, p.id, pl.id, p.name, setupName(pl), pj(p.images, [])[0] || '', p.category_icon || 'box', p.type, 'manual',
        1, setup.price, pl.setup_cost, pl.setup_cost_free, setup.commission, '', 'once', 'percent', 0, 1);
    }
    await saveSplit(orderId, split);
    await markSale(orderId, { district: custDistrict });
    if (sale) await shopSales.save(orderId, sale);
    if (code) await db.prepare('SELECT id FROM discounts WHERE code = ? FOR UPDATE').get(code); // the last use of a code is given once
    const off = code ? await discountOff(code, lines.map((x) => ({ product_id: x.p.id, amount: x.pr.price * x.q + x.setup.price })), customer.phone) : 0;
    if (off) {
      await setPrice(orderId, subtotal - off);
      await db.prepare('UPDATE orders SET discount = ?, discount_code = ? WHERE id = ?').run(off, code, orderId);
    }
    return { id: orderId, order_no: orderNo, token, total: subtotal - off, agent_id: who.agent ? who.agent.id : null };
  });
  // After the order is saved: email the customer their order link, and the person at the office (a failed email does not affect the order).
  const [em] = await Promise.all([orderEmail(placed.id, 'placed'),
    office ? assignedEmail({ id: placed.id, order_no: placed.order_no, agent_id: placed.agent_id, customer_name: customer.name, phone: customer.phone }, office, 'Chosen at the checkout') : null]);
  return { order_no: placed.order_no, token: placed.token, total: placed.total, emailed: em.sent };
});

async function orderForCustomer(o) {
  const items = await db.prepare(`SELECT id, product_id, product_name, plan_name, image, icon, type, delivery_mode, qty, unit_price, requirements, delivered,
      (SELECT c.slug FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = order_items.product_id) AS category_slug
    FROM order_items WHERE order_id = ?`).all(o.id);
  const show = !['cancelled', 'refunded'].includes(o.status);
  return {
    order_no: o.order_no, status: o.status, customer_name: o.customer_name, phone: o.phone, email: o.email,
    total: o.total, asked: o.asked, discount: o.discount, discount_code: o.discount_code, received: o.status === 'awaiting_payment' ? o.received || 0 : 0, refunded: o.refunded, slip: o.slip ? true : false, slip_url: o.slip, pay_by: o.pay_by, pay_left: payLeft(o), created_at: o.created_at, paid_at: o.paid_at, delivered_at: o.delivered_at,
    delivery_note: show && (o.status === 'delivered' || o.status === 'in_progress') ? o.delivery_note : '',
    items: items.map((i) => ({ ...i, delivered: show ? i.delivered : '' })),
  };
}
async function findOrderByToken(no, t) {
  const o = await db.prepare('SELECT * FROM orders WHERE order_no = ?').get(String(no || '').trim().toUpperCase());
  const tok = String(t || '');
  if (!o || tok.length !== o.token.length || !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(o.token))) {
    throw new HttpError(404, 'Order not found. Please use the link you got after ordering.');
  }
  return o;
}

route('GET', '/api/orders/view', async ({ query }) => orderForCustomer(await findOrderByToken(query.get('no'), query.get('t'))));

route('POST', '/api/orders/slip', { bodyLimit: 8 * 1024 * 1024 }, async ({ body }) => {
  const o = await findOrderByToken(body.no, body.t);
  if (o.status !== 'awaiting_payment') throw bad('Payment for this order is already confirmed');
  const url = await saveImageOrPdf(body.data);
  await db.prepare(`UPDATE orders SET slip=?, slip_at=${NOW}, updated_at=${NOW} WHERE id=?`).run(url, o.id);
  return { ok: true };
});

// Look up an order with its number + phone, and return the private order link.
route('GET', '/api/orders/find', async ({ query }) => {
  const o = await db.prepare('SELECT * FROM orders WHERE order_no = ?').get(String(query.get('no') || '').trim().toUpperCase());
  const phone = normPhone(query.get('phone'));
  if (!o || phone.length < 9 || normPhone(o.phone) !== phone) {
    throw new HttpError(404, 'No order found with that number and phone. Please check both and try again.');
  }
  return { order_no: o.order_no, token: o.token };
});

// ---------------------------------------------------------------- auth API
route('POST', '/api/auth/login', async ({ body, req }) => {
  await notRobot(req, body);
  const email = str(body.email, { min: 3, max: 120, name: 'Email' });
  const u = await db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
  const t = await startTry(req, email, u);
  if (!u || !verifyPassword(String(body.password || ''), u.password_hash)) {
    await wrongPassword(req, u, t);
    throw new HttpError(401, 'Email or password is incorrect');
  }
  await sec.dropTry(t.id);
  if (u.status === 'suspended') throw new HttpError(403, 'This account is suspended. Please contact the store.');
  if (u.status === 'pending') throw new HttpError(403, 'This account is waiting for the store to approve it. You will get an email when it is ready.');
  await sec.clearTries('login', clientIp(req), accountKey(email));
  return signIn(u, req);
});

const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '').trim();
route('GET', '/api/auth/google-config', async () => ({ clientId: GOOGLE_CLIENT_ID }));

route('POST', '/api/auth/google', async ({ body, req }) => {
  if (!GOOGLE_CLIENT_ID) throw new HttpError(501, 'Google Sign-In is not configured on this server yet.');
  const ip = clientIp(req);
  const t = await sec.countTry('google', ip, { max: 10 });
  if (!t) throw new HttpError(429, TOO_MANY);
  const accessToken = str(body.access_token || '', { min: 0, max: 2048, name: 'Token' });
  const idToken = str(body.credential || '', { min: 0, max: 4096, name: 'Credential' });
  let email = '';
  let verified = false;
  try {
    if (accessToken) {
      // The token must have been given to this site. Without this check, any other website that a person signed in to
      // with Google could use their token to sign in here as them.
      const c = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`);
      const ours = c.ok && (await c.json()).aud === GOOGLE_CLIENT_ID;
      const r = ours ? await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      }) : null;
      if (r && r.ok) {
        const info = await r.json();
        email = String(info.email || '');
        verified = info.email_verified === true;
      }
    } else if (idToken) {
      const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
      if (r.ok) {
        const info = await r.json();
        if (info.aud === GOOGLE_CLIENT_ID) {
          email = String(info.email || '');
          verified = info.email_verified === true || info.email_verified === 'true';
        }
      }
    }
  } catch { /* network error handled below */ }
  if (!email || !verified) {
    throw new HttpError(401, 'Could not verify your Google account. Please try again.');
  }
  const u = await db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
  if (!u) {
    throw new HttpError(404, 'No account found for this Google email. Apply as an agent or ask the admin to add you.');
  }
  if (u.status === 'suspended') throw new HttpError(403, 'This account is suspended. Please contact the store.');
  if (u.status === 'pending') throw new HttpError(403, 'This account is waiting for the store to approve it. You will get an email when it is ready.');
  await sec.dropTry(t.id);
  return signIn(u, req, 'with Google');
});

// ---------- phone codes (SMS) ----------
const CODE_MINUTES = 10;
const TOO_MANY_CODES = 'Too many codes were sent. Please wait 15 minutes and try again.';
const SMS_A_DAY = 200; // the most code messages in 24 hours, so nobody can use up the SMS money
const lkMobile = (s) => { const d = String(s || '').replace(/\D/g, '').replace(/^(?:0094|94|0)(?=\d{9}$)/, ''); return /^7\d{8}$/.test(d) ? d : ''; };
const codeHash = (mobile, code) => sec.hash(`phone:${mobile}:${code}`);
// Makes a new code, saves it under a key (the number, or what the code is for) and sends it.
async function sendCode(key, mobile, text) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await db.prepare('DELETE FROM phone_codes WHERE at < ?').run(Date.now() - 86400000);
  await db.prepare(`INSERT INTO phone_codes (phone, code_hash, at, tries) VALUES (?,?,?,0)
    ON CONFLICT (phone) DO UPDATE SET code_hash = excluded.code_hash, at = excluded.at, tries = 0`).run(key, codeHash(key, code), Date.now());
  return sms.sendSms(mobile, `${code} is your ${await storeName()} ${text}. It works for ${CODE_MINUTES} minutes. Do not share it with anyone.\n\n@${new URL(mail.siteUrl()).hostname} #${code}`); // the last line lets the phone fill in the code by itself
}
async function sendPhoneCode(req, mobile) {
  if (!(await sec.countTry('sms', clientIp(req), { account: mobile, max: 10, accountMax: 3 }))) throw new HttpError(429, TOO_MANY_CODES);
  const day = await db.prepare("SELECT COUNT(*) AS n FROM tries WHERE kind = 'sms' AND at > ?").get(Date.now() - 86400000);
  const out = Number(day.n) <= SMS_A_DAY ? await sendCode(mobile, mobile, 'code') : { sent: false, error: `The limit of ${SMS_A_DAY} codes a day is reached` };
  if (out.sent) return;
  if (await sec.oncePerHour('sms-failed')) await sec.writeLog(req, clientIp(req), { kind: 'users', what: 'A sign-up code could not be sent by SMS', now: out.error, level: 'warn' });
  throw new HttpError(503, 'The code could not be sent. Please try again later or contact the store.');
}
// Each code allows 5 tries. Returns the function that uses the code up, called when everything else is fine too.
async function checkPhoneCode(mobile, code) {
  const row = await db.prepare('UPDATE phone_codes SET tries = tries + 1 WHERE phone = ? AND tries < 5 AND at > ? RETURNING code_hash').get(mobile, Date.now() - CODE_MINUTES * 60000);
  if (!row) throw bad('This code no longer works. Ask for a new code.');
  if (row.code_hash !== codeHash(mobile, String(code).replace(/\D/g, ''))) throw bad('That code is not right. Check the SMS and try again.');
  return async () => {
    const used = await db.prepare('DELETE FROM phone_codes WHERE phone = ? AND code_hash = ?').run(mobile, row.code_hash);
    if (!used.changes) throw bad('This code no longer works. Ask for a new code.');
  };
}

// ---------- the code at sign in (admins who turned it on in Security -> Protection) ----------
// Every way in ends here. After the password, Google or an email link, the admin gets a "step" and an SMS code instead of
// being signed in; the step and the code together sign them in below.
const STEP_MINUTES = 15;
const hiddenPhone = (m) => (m ? `0${m.slice(0, 2)} ••• ${m.slice(-4)}` : '');
const stepKey = (token) => `step:${sec.hash(`step:${token}`)}`;
const backupHash = (userId, code) => sec.hash(`backup:${userId}:${code}`);
async function signIn(u, req, how = '') {
  if (!isOffice(u) || !u.two_step_phone) return startSession(u, req, how);
  const token = crypto.randomBytes(32).toString('hex');
  await db.prepare('DELETE FROM signin_steps WHERE expires_at < ?').run(Date.now());
  await db.prepare('INSERT INTO signin_steps (token_hash, user_id, how, expires_at) VALUES (?,?,?,?)').run(stepKey(token), u.id, how, Date.now() + STEP_MINUTES * 60000);
  return { step: token, phone: hiddenPhone(u.two_step_phone), ...(await sendStepCode(u, req, token)) };
}
// The limit for one account does not apply to a device that person has used before, so a stranger can't lock them out.
async function countCode(kind, u, req, max, accountMax) {
  const known = await sec.knownDevice(u.id, sec.deviceId(parseCookies(req)[sec.DEVICE_COOKIE]));
  return sec.countTry(kind, clientIp(req), { account: String(u.id), max, accountMax: known ? 0 : accountMax });
}
// Never throws: without the SMS, a backup code still works.
async function sendStepCode(u, req, token) {
  if (!(await countCode('step-sms', u, req, 5, 10))) return { sent: false, error: TOO_MANY_CODES };
  const out = await sendCode(stepKey(token), u.two_step_phone, 'sign-in code');
  if (out.sent) return { sent: true };
  if (await sec.oncePerHour(`step-sms:${u.id}`)) await sec.writeLog(req, clientIp(req), { user: u, kind: 'signin', what: 'The sign-in code could not be sent by SMS', now: out.error, level: 'warn' });
  return { sent: false, error: 'The code could not be sent. Use a backup code, or try again.' };
}
async function findStep(token) {
  const row = await db.prepare('SELECT token_hash, user_id, how FROM signin_steps WHERE token_hash = ? AND expires_at > ?').get(stepKey(String(token || '')), Date.now());
  const u = row && await db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
  if (!u || u.status !== 'active' || !u.two_step_phone) throw new HttpError(401, 'Your sign in took too long. Please sign in again.');
  return { row, u };
}
route('POST', '/api/auth/step-code', async ({ body, req }) => {
  const { u } = await findStep(body.step);
  return { phone: hiddenPhone(u.two_step_phone), ...(await sendStepCode(u, req, String(body.step))) };
});
// { step, code }: the 6 digits from the SMS, or one of the 8-character backup codes.
route('POST', '/api/auth/step', async ({ body, req }) => {
  const { row, u } = await findStep(body.step);
  const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) throw bad('Enter the code');
  const t = await countCode('step', u, req, 10, 20);
  if (!t) throw new HttpError(429, TOO_MANY);
  const backup = code.length > 6;
  let use;
  try {
    if (!backup) use = await checkPhoneCode(row.token_hash, code);
    else if (!(await db.prepare('DELETE FROM backup_codes WHERE user_id = ? AND code_hash = ?').run(u.id, backupHash(u.id, code))).changes) throw bad('That backup code is not right, or it was already used.');
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    await sec.writeLog(req, clientIp(req), { user: null, kind: 'signin', what: `Wrong sign-in code for ${u.name}`, level: 'warn' });
    if (t.account >= 5 && await sec.oncePerHour(`step:${u.id}`)) {
      await alertAdmins('alert_tries', req, `Many wrong sign-in codes for ${u.name}`, [['Account', `${u.name} (${u.email})`], ['Wrong codes', `${t.account} in 15 minutes`]],
        'Nobody got in with these codes, but the password was right. If this was not you or your team, change that password now.');
    }
    throw e;
  }
  if (use) await use();
  // Only one request can use a step.
  if (!(await db.prepare('DELETE FROM signin_steps WHERE token_hash = ?').run(row.token_hash)).changes) throw new HttpError(401, 'Your sign in took too long. Please sign in again.');
  await sec.dropTry(t.id);
  if (backup) {
    const left = Number((await db.prepare('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ?').get(u.id)).n);
    await sec.writeLog(req, clientIp(req), { user: u, kind: 'users', what: 'Used a backup code to sign in', now: `${left} left`, level: 'warn' });
    await alertAdmins('', req, `${u.name} signed in with a backup code`, [['Account', `${u.name} (${u.email})`], ['Backup codes left', left]], 'If this was not you or your team, open Security, sign that device out and change the password.');
  }
  return startSession(u, req, `${row.how ? `${row.how} and` : 'with'} a ${backup ? 'backup' : 'phone'} code`);
});

// "Send code" next to the mobile number on the sign-up form.
route('POST', '/api/auth/phone-code', async ({ body, req }) => {
  if (!sms.smsStatus().configured) throw new HttpError(503, 'The code could not be sent. Please try again later or contact the store.');
  const mobile = lkMobile(body.phone);
  if (!mobile) throw bad('Please enter a valid mobile number');
  await notRobot(req, body); // each code costs money
  await sendPhoneCode(req, mobile);
  return { ok: true, phone: `0${mobile}` };
});

// Verify the 6-digit SMS code immediately on the sign-up form (does not consume it until final registration submit).
route('POST', '/api/auth/phone-code/verify', async ({ body }) => {
  if (!sms.smsStatus().configured) throw new HttpError(503, 'SMS verification is not configured.');
  const mobile = lkMobile(body.phone);
  if (!mobile) throw bad('Please enter a valid mobile number');
  if (!body.code) throw bad('Enter the 6-digit code from the SMS');
  await checkPhoneCode(mobile, body.code);
  // The number is theirs. Give them an hour to fill in the rest of the form and take the photos.
  await db.prepare('UPDATE phone_codes SET at = ?, tries = 0 WHERE phone = ?').run(Date.now() + (60 - CODE_MINUTES) * 60000, mobile);
  return { ok: true, phone: `0${mobile}` };
});

// With SMS set up, the code from the phone is needed.
route('POST', '/api/auth/register', { bodyLimit: 4 * 1024 * 1024 }, async ({ body, req, log }) => {
  const checkPhone = sms.smsStatus().configured;
  agreed(body);
  if (!checkPhone) await notRobot(req, body); // with SMS, this was checked before the code was sent
  if (!checkPhone) checkRegistrationThrottle(clientIp(req));
  const name = str(body.name, { min: 2, max: 80, name: 'Name' });
  const email = cleanEmail(body.email);
  let phone = str(body.phone, { min: 9, max: 20, name: 'Mobile number' });
  const mobile = lkMobile(phone);
  if (checkPhone ? !mobile : normPhone(phone).length < 9) throw bad('Please enter a valid mobile number');
  const district = cleanDistrict(body.district);
  if (!district) throw bad('Please choose your district');
  const city = str(body.city, { max: 60, name: 'City' });
  const wish = await signupWish(body);
  const works = workDistricts(body.work_districts, district);
  const card = readCard(body, bad, 'Please enter your NIC number: 12 digits, or 9 digits and V');
  if (checkPhone) {
    phone = `0${mobile}`;
    if (!body.code) throw bad('Press "Send code" and enter the code from the SMS');
    const useCode = await checkPhoneCode(mobile, body.code);
    if (await db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?)').get(email)) throw bad('An account with this email already exists');
    await phoneFree(phone);
    await useCode();
  }
  // No password here: the store's approval emails a temporary one, which is changed at the first sign in.
  const id = await createAgent({ name, email, phone, city, district, password: crypto.randomBytes(24).toString('base64url'), parent: null, status: 'pending' });
  await db.prepare('UPDATE users SET agreed_at = ?, want_level = ?, want_code = ?, work_districts = ? WHERE id = ?').run(localNow(), wish.level, wish.leader ? wish.leader.agent_code : '', works, id);
  await keepCard(id, card);
  await log({ kind: 'users', who: name, what: `${name} asked to become ${wish.level ? `a ${ROLE_NAME[wish.level]}` : 'an agent'}${wish.leader ? ` under ${wish.leader.name}` : ''}${checkPhone ? ' (phone number checked by SMS)' : ''}`, now: 'Waiting' });
  return { id, status: 'pending' };
});

route('POST', '/api/auth/logout', async ({ req, user, log }) => {
  const token = parseCookies(req).sid;
  if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  if (user) await log({ kind: 'signin', what: 'Signed out' });
  return { $headers: { 'Set-Cookie': sessionCookie('', 0) }, ok: true };
});

// has_shop: an agent who also has a dealer shop opens it with the same sign-in. team_shops: shops the office gave to this manager or leader. shop_staff: the jobs of a helper of a shop (null for its owner).
route('GET', '/api/auth/me', async ({ user }) => ({ user: user && user.role === 'agent' ? { ...publicUser(user), has_shop: await dealers.owns(user.id), team_shops: await shopSales.hasTeamShops(user) } : user && user.role === 'dealer' ? { ...publicUser(user), shop_staff: await shopTeam.jobs(user) } : publicUser(user) }));

// Accounts are created only by the admin (Admin -> Agents -> Add agent). There is no public sign-up.

const signedOut = (n) => (n ? `${n} other device${n === 1 ? '' : 's'} signed out` : '');
async function askPassword(req, user, pw) {
  const t = await startTry(req, user.email, user);
  if (!verifyPassword(String(pw || ''), user.password_hash)) {
    await wrongPassword(req, user, t);
    throw bad('Current password is incorrect');
  }
  await sec.dropTry(t.id);
}
route('PUT', '/api/account/password', { role: 'any' }, async ({ body, user, req, log }) => {
  await askPassword(req, user, body.current);
  const pw = String(body.password || '');
  if (pw.length < 8) throw bad('New password must be at least 8 characters');
  if (pw.length > 200) throw bad('Password is too long');
  const n = await changePassword(user.id, pw, { keepReq: req });
  await log({ kind: 'users', code: 'password', what: 'Changed their own password', now: signedOut(n) });
  return { ok: true, signed_out: n };
});

// Only right after signing in with a temporary password. Anyone else needs their current password (above).
route('POST', '/api/account/change-temp-password', { role: 'any' }, async ({ body, user, req, log }) => {
  if (!user.must_change_password) throw new HttpError(403, 'Your password is already set. Change it with your current password.');
  const pw = String(body.password || '');
  if (pw.length < 8) throw bad('New password must be at least 8 characters');
  if (pw.length > 128) throw bad('Password is too long');
  const n = await changePassword(user.id, pw, { keepReq: req });
  await log({ kind: 'users', code: 'password', what: 'Chose a new password in place of the temporary one', now: signedOut(n) });
  const fresh = await db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  return { ok: true, user: publicUser(fresh) };
});

// ---------------------------------------------------------------- emails: set-password links
// A one-time link: "invite" for a new account (48 hours), "reset" for a forgotten password (2 hours).
const TOKEN_HOURS = { invite: 48, reset: 2 };
const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
async function newPasswordLink(u, purpose) {
  const token = crypto.randomBytes(32).toString('base64url');
  // Only the newest link of each kind works.
  await db.prepare('DELETE FROM password_tokens WHERE user_id = ? AND (purpose = ? OR expires_at < ?)').run(u.id, purpose, Date.now());
  await db.prepare('INSERT INTO password_tokens (token_hash, user_id, purpose, expires_at) VALUES (?,?,?,?)')
    .run(tokenHash(token), u.id, purpose, Date.now() + TOKEN_HOURS[purpose] * 3600000);
  return `${mail.siteUrl()}/reset?t=${token}`;
}
async function findToken(t) {
  const tok = String(t || '');
  if (tok.length < 20 || tok.length > 100) return null;
  const row = await db.prepare('SELECT * FROM password_tokens WHERE token_hash = ?').get(tokenHash(tok));
  if (!row || row.used_at || row.expires_at < Date.now()) return null;
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
  return u && u.status === 'active' ? { row, u } : null;
}
const storeName = async () => (await getSettings()).store_name || 'Store';

// The sign-in page with the email and temporary password already typed in: /login#name/password (@gmail.com is left out
// to keep the SMS short, any other address is name/domain/password). The part after # stays in the browser: it is never
// sent to the server or written in its logs. The password is temporary and has to be changed at the first sign-in.
function signInLink(u, pw) {
  const safe = (t) => encodeURIComponent(t).replace(/[!'()*~.]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const at = u.email.lastIndexOf('@');
  const domain = u.email.slice(at + 1);
  const who = [u.email.slice(0, at), ...(domain.toLowerCase() === 'gmail.com' ? [] : [domain])].map((t) => safe(t).replace(/%2E/g, '.'));
  return `${mail.siteUrl()}/login#${[...who, safe(pw)].join('/')}`;
}

// Welcome email for a new agent or admin.
// When tempPassword is provided, sends the sign-in link and temporary password (changed on first login).
async function sendInvite(u, tempPassword = '') {
  const store = await storeName();
  const loginUrl = `${mail.siteUrl()}/login`;
  const roleLabel = u.role === 'admin' ? 'an admin account' : u.role === 'finance' ? 'a finance account' : ROLE_NAME[u.level] ? `a ${ROLE_NAME[u.level]} account` : 'an agent account';
  const extra = u.role === 'agent' && u.agent_code ? mail.p(`Your agent code: <b>${mail.esc(u.agent_code)}</b>`) : '';
  if (tempPassword) {
    const intro = `We are pleased to let you know that your ${store} account is ready. Please use the details below to sign in.`;
    const safety = 'For your security, you will be asked to choose your own password when you sign in. Please do not share these details with anyone.';
    const rows = [['Email', u.email], ['Temporary password', tempPassword], ...(u.role === 'agent' && u.agent_code ? [['Agent code', u.agent_code]] : [])];
    return mail.sendMail({
      to: u.email, fromName: store, subject: `Your ${store} account is ready`,
      text: [`Dear ${u.name},`, '', intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', 'Sign in (your email and password are already filled in):', signInLink(u, tempPassword), '', safety].join('\n'),
      html: mail.layout(store, `Your ${store} account is ready`,
        mail.p(`Dear ${mail.esc(u.name)},`) + mail.p(mail.esc(intro))
        + mail.details(rows)
        + mail.button(signInLink(u, tempPassword), 'Sign in', false)
        + mail.p(`Your email and password are already filled in. ${safety}`)),
    });
  }
  const link = await newPasswordLink(u, 'invite');
  return mail.sendMail({
    to: u.email, fromName: store, subject: `Your ${store} account is ready`,
    text: `Hi ${u.name},\n\n${store} created ${roleLabel} for you.\nSign-in email: ${u.email}\n${u.agent_code && u.role === 'agent' ? `Agent code: ${u.agent_code}\n` : ''}\nChoose your password here (the link works for ${TOKEN_HOURS.invite} hours, once):\n${link}\n\nThen sign in at ${loginUrl}`,
    html: mail.layout(store, `Welcome, ${u.name.split(' ')[0]}!`,
      mail.p(`${mail.esc(store)} created ${roleLabel} for you.`) + mail.p(`Sign-in email: <b>${mail.esc(u.email)}</b>`) + extra
      + mail.p('Click the button to choose your password. The link works once, for ' + TOKEN_HOURS.invite + ' hours.')
      + mail.button(link, 'Set my password') + mail.p(`Then sign in at <a href="${mail.esc(loginUrl)}">${mail.esc(mail.siteUrl().replace(/^https?:\/\//, ''))}/login</a>.`)),
  });
}

// Forgot password: always answers the same way, so nobody can test which emails have accounts.
const forgotTries = new Map();
route('POST', '/api/auth/forgot', async ({ body, req }) => {
  if (!mail.mailStatus().configured) throw new HttpError(503, 'Password reset by email is not set up yet. Please contact the store.');
  await notRobot(req, body);
  const ip = clientIp(req);
  const rec = forgotTries.get(ip);
  if (rec && rec.count >= 5 && Date.now() - rec.first < 15 * 60 * 1000) throw new HttpError(429, 'Too many requests. Please wait 15 minutes and try again.');
  if (!rec || Date.now() - rec.first > 15 * 60 * 1000) forgotTries.set(ip, { count: 1, first: Date.now() }); else rec.count++;
  const email = str(body.email, { min: 3, max: 120, name: 'Email' });
  const u = await db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
  if (u && u.status === 'active') {
    const store = await storeName();
    const link = await newPasswordLink(u, 'reset');
    await mail.sendMail({
      to: u.email, fromName: store, subject: `Reset your ${store} password`,
      text: `Hi ${u.name},\n\nSomeone (hopefully you) asked to reset the password for ${u.email}.\nChoose a new password here (the link works for ${TOKEN_HOURS.reset} hours, once):\n${link}\n\nIf you did not ask for this, ignore this email. Your password stays the same.`,
      html: mail.layout(store, 'Reset your password', mail.p(`Hi ${mail.esc(u.name.split(' ')[0])}, someone (hopefully you) asked to reset the password for <b>${mail.esc(u.email)}</b>.`)
        + mail.button(link, 'Choose a new password') + mail.p(`The link works once, for ${TOKEN_HOURS.reset} hours. If you did not ask for this, ignore this email; your password stays the same.`)),
    });
  }
  return { ok: true };
});

// The set-password page asks who the link is for.
route('GET', '/api/auth/token', async ({ query }) => {
  const f = await findToken(query.get('t'));
  if (!f) throw new HttpError(404, 'This link has expired or was already used. Ask for a new one.');
  return { name: f.u.name, email: f.u.email, purpose: f.row.purpose };
});

// Choose the password, then sign in straight away.
route('POST', '/api/auth/set-password', async ({ body, req }) => {
  const f = await findToken(body.t);
  if (!f) throw new HttpError(404, 'This link has expired or was already used. Ask for a new one.');
  const pw = String(body.password || '');
  if (pw.length < 8) throw bad('Password must be at least 8 characters');
  if (pw.length > 200) throw bad('Password is too long');
  await tx(() => changePassword(f.u.id, pw));
  await sec.writeLog(req, clientIp(req), { user: f.u, kind: 'users', code: 'password', what: 'Chose a new password from an email link' });
  return signIn({ ...f.u, must_change_password: 0 }, req, 'with an email link');
});

// ---------------------------------------------------------------- emails: orders
// Sent to the customer's email when an order is placed, paid, delivered or cancelled. Never blocks the order.
async function orderEmail(orderId, kind, back = 0, nextDay = '') {
  try {
    if (!mail.mailStatus().configured) return { sent: false, error: 'Email sending is not set up' };
    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!o || !isEmail(o.email || '')) return { sent: false, error: 'No customer email' };
    const s = await getSettings();
    const store = s.store_name || 'Store';
    const cur = s.currency || 'Rs.';
    const money = (n) => `${cur} ${Number(n || 0).toLocaleString('en-US')}`;
    const items = await db.prepare('SELECT product_name, plan_name, qty, unit_price FROM order_items WHERE order_id = ?').all(o.id);
    const link = `${mail.siteUrl()}/order?no=${encodeURIComponent(o.order_no)}&t=${o.token}`;
    const first = mail.esc(o.customer_name.split(' ')[0]);
    const until = o.pay_by ? new Date(`${o.pay_by}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
    const list = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:6px 0 14px;font-size:14px">
      ${items.map((i) => `<tr><td style="padding:8px 0;border-bottom:1px solid #e5e7eb">${mail.esc(i.product_name)}${i.plan_name ? ` <span style="color:#6b7280">(${mail.esc(i.plan_name)})</span>` : ''}${i.qty > 1 ? ` &times; ${i.qty}` : ''}</td>
        <td align="right" style="padding:8px 0;border-bottom:1px solid #e5e7eb;white-space:nowrap">${mail.esc(money(i.unit_price * i.qty))}</td></tr>`).join('')}
      ${[['Discount', o.discount], ['Price reduced', o.asked ? o.asked - o.discount - o.total : 0]].filter((x) => x[1] > 0).map(([k, v]) => `<tr><td style="padding:8px 0">${k}</td><td align="right" style="padding:8px 0;white-space:nowrap">- ${mail.esc(money(v))}</td></tr>`).join('')}
      <tr><td style="padding:10px 0;font-weight:bold">Total</td><td align="right" style="padding:10px 0;font-weight:bold">${mail.esc(money(o.total))}</td></tr></table>`;
    const textItems = [...items.map((i) => `- ${i.product_name}${i.plan_name ? ` (${i.plan_name})` : ''}${i.qty > 1 ? ` x${i.qty}` : ''}: ${money(i.unit_price * i.qty)}`), ...(o.discount ? [`Discount: - ${money(o.discount)}`] : [])].join('\n');
    const T = {
      placed: {
        subject: `Order ${o.order_no} received`, title: 'Thank you for your order!',
        html: mail.p(`Hi ${first}, we got your order <b>${mail.esc(o.order_no)}</b>.`) + list
          + (o.slip ? mail.p('We received your payment slip and will check it soon.')
            : mail.p('Please pay by bank transfer and upload the slip on your order page.') + (until ? mail.p(`You can pay until <b>${until}</b>.`) : '')
              + (s.bank_details ? `<div style="background:#f3f4f6;border-radius:10px;padding:12px 14px;margin:0 0 12px;font-size:14px;white-space:pre-line">${mail.esc(s.bank_details)}</div>` : ''))
          + mail.button(link, 'View my order'),
        text: `Hi ${o.customer_name},\n\nWe got your order ${o.order_no}.\n${textItems}\nTotal: ${money(o.total)}\n\n${o.slip ? 'We received your payment slip and will check it soon.' : `Please pay by bank transfer and upload the slip on your order page.${until ? `\nYou can pay until ${until}.` : ''}${s.bank_details ? `\n\n${s.bank_details}` : ''}`}\n\nYour order page: ${link}`,
      },
      part: {
        subject: `We got ${money(back)} for order ${o.order_no}`, title: 'We got a part of your payment',
        html: mail.p(`Hi ${first}, we got <b>${mail.esc(money(back))}</b> for order <b>${mail.esc(o.order_no)}</b>. <b>${mail.esc(money(o.total - o.received))}</b> is still to pay.`)
          + mail.p('Please transfer the rest and upload the slip on your order page. We start when the full payment is here.') + mail.button(link, 'View my order'),
        text: `Hi ${o.customer_name},\n\nWe got ${money(back)} for order ${o.order_no}. ${money(o.total - o.received)} is still to pay.\nPlease transfer the rest and upload the slip on your order page. We start when the full payment is here.\n\n${link}`,
      },
      paid: {
        subject: `Payment confirmed for ${o.order_no}`, title: 'Payment confirmed',
        html: mail.p(`Hi ${first}, we confirmed your payment for order <b>${mail.esc(o.order_no)}</b>. We are working on it and will email you when it is delivered.`) + mail.button(link, 'View my order'),
        text: `Hi ${o.customer_name},\n\nWe confirmed your payment for order ${o.order_no}. We are working on it and will email you when it is delivered.\n\nYour order page: ${link}`,
      },
      delivered: {
        subject: `Your order ${o.order_no} is ready`, title: 'Your order is delivered',
        html: mail.p(`Hi ${first}, your order <b>${mail.esc(o.order_no)}</b> is ready. Your keys, links and instructions are on your order page.`) + list + mail.button(link, 'Open my order'),
        text: `Hi ${o.customer_name},\n\nYour order ${o.order_no} is ready. Your keys, links and instructions are on your order page:\n${link}`,
      },
      refunded: {
        subject: `Refund for order ${o.order_no}`, title: 'We are giving your money back',
        html: mail.p(`Hi ${first}, we are giving back <b>${mail.esc(money(back))}</b> for your order <b>${mail.esc(o.order_no)}</b>. It can take a few days until your bank shows it.`) + mail.button(link, 'View my order'),
        text: `Hi ${o.customer_name},\n\nWe are giving back ${money(back)} for your order ${o.order_no}. It can take a few days until your bank shows it.\n\n${link}`,
      },
      renewed: {
        subject: `Payment received, ${items[0] ? items[0].product_name : o.order_no}`, title: 'Thank you, your plan goes on',
        html: mail.p(`Hi ${first}, we got your payment. Your next payment is on <b>${mail.esc(nextDay)}</b>.`) + list + mail.button(link, 'View my order'),
        text: `Hi ${o.customer_name},\n\nWe got your payment. Your next payment is on ${nextDay}.\n${textItems}\nTotal: ${money(o.total)}\n\n${link}`,
      },
      cancelled: {
        subject: `Order ${o.order_no} cancelled`, title: 'Order cancelled',
        html: mail.p(`Hi ${first}, your order <b>${mail.esc(o.order_no)}</b> was cancelled. If you think this is a mistake, please contact us${s.whatsapp ? ` on WhatsApp (${mail.esc(s.whatsapp)})` : ''}.`) + mail.button(link, 'View my order'),
        text: `Hi ${o.customer_name},\n\nYour order ${o.order_no} was cancelled. If you think this is a mistake, please contact us${s.whatsapp ? ` on WhatsApp (${s.whatsapp})` : ''}.\n\n${link}`,
      },
    }[kind];
    if (!T) return { sent: false };
    return await mail.sendMail({ to: o.email, fromName: store, subject: `${T.subject} | ${store}`, text: T.text, html: mail.layout(store, T.title, T.html) });
  } catch (e) {
    console.error('Order email failed:', e.message);
    await problems.note('job', { error: e, where: 'Email to a customer' });
    return { sent: false, error: 'The email could not be sent' };
  }
}

// The SMS a customer gets when an admin confirms the order. Customers have no account: the link opens their order by itself.
async function orderSms(orderId) {
  try {
    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    const mobile = o && lkMobile(o.phone);
    if (!mobile) return { sent: false, error: 'The customer has no Sri Lankan mobile number' };
    const total = `${(await getSettings()).currency || 'Rs.'} ${Number(o.total || 0).toLocaleString('en-US')}`;
    const link = `${mail.siteUrl()}/order?no=${encodeURIComponent(o.order_no)}&t=${o.token}`;
    const said = `Order ${o.order_no} confirmed, ${plainSms(total) ? total : Number(o.total || 0).toLocaleString('en-US')} paid.`;
    return await sms.sendSms(mobile, await smsLetter(`${said}\n${link}`, `${said}\n${noHttps(link)}`));
  } catch (e) {
    console.error('Order SMS failed:', e.message);
    await problems.note('job', { error: e, where: 'SMS to a customer' });
    return { sent: false, error: 'The SMS could not be sent' };
  }
}

// ---------------------------------------------------------------- agent API
// Everything an agent earns comes from order_commissions (their own sales plus their share of their team's sales), and what can be
// paid comes from the ledger (backend/src/ledger.js).
const { OC } = ledger;
const syncLedger = async (orderId) => ledger.sync(await getSettings(), orderId);
// Money of an order after refunds. The cost of something that was delivered stays, also when the money went back.
const REV = '(o.subtotal - o.refunded)';
const COMM = '(o.total_commission - o.comm_back)';
const COST = "(CASE WHEN o.status = 'refunded' AND o.delivered_at IS NULL THEN 0 ELSE o.total_cost END)";
const PROFIT = `(${REV} - ${COST} - ${COMM})`;
// The part of the prices of an order's lines that was really paid (less than 1 when it was accepted for less).
const PART = '(CASE WHEN o.asked > 0 THEN o.total::float8 / o.asked ELSE 1 END)';
// Stats for many agents in a few queries (an online database is slow with one query per agent).
async function agentStatsMany(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const live = "o.status != 'cancelled'";
  const thisMonth = `substr(o.created_at, 1, 7) = ${MONTH}`;
  const lastMonth = `substr(o.created_at, 1, 7) = ${monthsAgo(1)}`;
  const today = `substr(o.created_at, 1, 10) = ${TODAY}`;
  const sum = (cond) => `COALESCE(SUM(CASE WHEN ${cond} THEN oc.amount END),0)`;
  const cnt = (cond) => `COUNT(DISTINCT CASE WHEN ${cond} THEN o.id END)`;
  await syncLedger();
  const shares = await db.prepare(`SELECT oc.agent_id AS id,
      ${sum("oc.ok AND oc.role NOT IN ('seller', 'shop')")} AS team_earned,
      ${sum("o.status='awaiting_payment'")} AS unpaid, ${cnt("o.status='awaiting_payment'")} AS unpaid_n,
      ${sum(`${live} AND ${thisMonth}`)} AS "month", ${cnt(`${live} AND ${thisMonth}`)} AS month_n,
      ${sum(`${live} AND ${lastMonth}`)} AS last_month,
      ${sum(`${live} AND ${today}`)} AS today, ${cnt(`${live} AND ${today}`)} AS today_n
    FROM ${OC} oc JOIN orders o ON o.id = oc.order_id WHERE oc.agent_id = ANY(?) GROUP BY oc.agent_id`).all(ids);
  const own = await db.prepare(`SELECT o.agent_id id, COUNT(*) n, COALESCE(SUM(${REV}),0) s FROM orders o WHERE o.status='delivered' AND o.agent_id = ANY(?) GROUP BY o.agent_id`).all(ids);
  const W = await ledger.wallets(ids);
  const S = new Map(shares.map((r) => [r.id, r]));
  const O = new Map(own.map((r) => [r.id, r]));
  for (const id of ids) {
    const s = S.get(id) || {};
    const o = O.get(id) || {};
    out.set(id, {
      ...ledger.EMPTY, ...W.get(id), // pending, soon, available, balance, earned, paid, reversed
      team_earned: s.team_earned || 0, delivered_orders: o.n || 0, delivered_sales: o.s || 0,
      unpaid: s.unpaid || 0, unpaid_orders: s.unpaid_n || 0,
      month: s.month || 0, month_orders: s.month_n || 0, last_month: s.last_month || 0,
      today: s.today || 0, today_orders: s.today_n || 0,
    });
  }
  return out;
}
async function agentStats(agentId) { return (await agentStatsMany([agentId])).get(agentId); }
// Number of people directly under them, for many agents at once.
async function teamCounts(ids) {
  if (!ids.length) return new Map();
  const rows = await db.prepare("SELECT parent_id id, COUNT(*) n FROM users WHERE role = 'agent' AND parent_id = ANY(?) GROUP BY parent_id").all(ids);
  return new Map(rows.map((r) => [r.id, r.n]));
}

// A leader sees who sold an order and their own share, never the customer of another agent.
const ownCustomer = (o) => (o.role === 'seller' ? o : { ...o, customer_name: '', phone: '' });
route('GET', '/api/agent/dashboard', { role: 'agent' }, async ({ user }) => {
  const series = await db.prepare(`SELECT substr(o.created_at, 1, 10) d, SUM(oc.amount) c, COUNT(DISTINCT o.id) n FROM ${OC} oc
     JOIN orders o ON o.id = oc.order_id WHERE oc.agent_id = ? AND o.status != 'cancelled' AND substr(o.created_at, 1, 10) >= ${daysAgo(13)}
     GROUP BY d ORDER BY d`).all(user.id);
  const teamSales = await db.prepare(`SELECT COALESCE(SUM(${REV}),0) s FROM orders o WHERE o.status='delivered' AND o.agent_id IN (
     SELECT id FROM users WHERE parent_id = ? AND role = 'agent'
     UNION SELECT id FROM users WHERE parent_id IN (SELECT id FROM users WHERE parent_id = ? AND role = 'agent') AND role = 'agent'
   )`).get(user.id, user.id);
  const top = await db.prepare(`SELECT oi.product_name AS name, COALESCE(SUM(oi.qty) FILTER (WHERE oi.setup = 0), 0) qty, ROUND(SUM(oi.qty*oi.unit_price*${PART}))::int sales FROM order_items oi
     JOIN orders o ON o.id = oi.order_id WHERE o.agent_id = ? AND o.status NOT IN ('cancelled','refunded')
     GROUP BY oi.product_name ORDER BY sales DESC LIMIT 5`).all(user.id);
  const recent = await db.prepare(`SELECT o.id, o.order_no, o.customer_name, o.status, o.subtotal, COALESCE(CASE WHEN o.status = 'cancelled' THEN oc.gross ELSE oc.amount END, 0) AS my_share,
      COALESCE(oc.role, 'seller') AS role, COALESCE(oc.helper, 0) AS helper, s.name AS seller_name, o.created_at
     FROM orders o LEFT JOIN ${OC} oc ON oc.order_id = o.id AND oc.agent_id = ? LEFT JOIN users s ON s.id = o.agent_id
     WHERE o.agent_id = ? OR oc.id IS NOT NULL ORDER BY o.id DESC LIMIT 6`).all(user.id, user.id);
  // From this agent's own sales: how much went to their leader and top leader (earned = approved, pending = not yet).
  const to_leaders = await db.prepare(`SELECT oc.role, u.name, COUNT(DISTINCT o.id) n,
      COALESCE(SUM(CASE WHEN oc.ok THEN oc.amount END), 0) AS earned,
      COALESCE(SUM(CASE WHEN o.status != 'cancelled' AND NOT oc.ok THEN oc.amount END), 0) AS pending
     FROM ${OC} oc JOIN orders o ON o.id = oc.order_id JOIN users u ON u.id = oc.agent_id
     WHERE o.agent_id = ? AND oc.role NOT IN ('seller', 'shop') AND oc.helper = 0 GROUP BY oc.role, u.name ORDER BY oc.role DESC`).all(user.id);
  return { user: publicUser(user), stats: await agentStats(user.id), series, top, recent: recent.map(ownCustomer), to_leaders,
    team_sales: teamSales.s, team_size: await teamCount(user.id), team_limit: teamLimit(user, await teamSettings()),
    refund_days: ledger.rules(await getSettings()).days };
});

// The agent's team: the people directly under them and, for Business Development Managers, the people under those.
route('GET', '/api/agent/team', { role: 'agent' }, async ({ user }) => {
  const ts = await teamSettings();
  const kids = db.prepare("SELECT * FROM users WHERE parent_id = ANY(?) AND role = 'agent' ORDER BY id");
  const direct = await kids.all([user.id]);
  const deeper = direct.length ? await kids.all(direct.map((a) => a.id)) : [];
  const all = [...direct, ...deeper];
  const ids = all.map((a) => a.id);
  // What this agent got from each member's sales, each member's own sales, and their team sizes.
  const shares = ids.length ? await db.prepare(`SELECT o.agent_id id, COALESCE(SUM(CASE WHEN oc.ok THEN oc.amount END),0) earned,
      COALESCE(SUM(CASE WHEN o.status != 'cancelled' AND NOT oc.ok THEN oc.amount END),0) pending
    FROM ${OC} oc JOIN orders o ON o.id = oc.order_id WHERE oc.agent_id = ? AND o.agent_id = ANY(?) GROUP BY o.agent_id`).all(user.id, ids) : [];
  const sales = ids.length ? await db.prepare(`SELECT o.agent_id id, COUNT(*) n, COALESCE(SUM(${REV}),0) s FROM orders o WHERE o.agent_id = ANY(?) AND o.status != 'cancelled' GROUP BY o.agent_id`).all(ids) : [];
  const counts = await teamCounts([user.id, ...ids]);
  const SH = new Map(shares.map((r) => [r.id, r]));
  const SA = new Map(sales.map((r) => [r.id, r]));
  const row = (a, depth) => {
    const mine = SH.get(a.id) || { earned: 0, pending: 0 };
    const s = SA.get(a.id) || { n: 0, s: 0 };
    return { id: a.id, name: a.name, phone: a.phone, city: a.city, district: a.district || '', agent_code: a.agent_code, status: a.status, level: a.level, depth,
      email: a.status === 'pending' ? a.email : '', // shown only on a request the agent made themselves

      created_at: a.created_at, orders: s.n, sales: s.s, my_earned: mine.earned, my_pending: mine.pending,
      team_size: counts.get(a.id) || 0, team_limit: teamLimit(a, ts) };
  };
  const members = [];
  for (const a of direct) {
    members.push(row(a, 1));
    for (const b of deeper.filter((x) => x.parent_id === a.id)) members.push({ ...row(b, 2), parent_name: a.name, parent_id: a.id });
  }
  const parent = await agentRow(user.parent_id);
  return {
    level: user.level, limit: teamLimit(user, ts), used: counts.get(user.id) || 0,
    parent_pct: ts.vacant === 'company' && user.level === 1 ? ts.p2 : ts.p1, grand_pct: ts.p2, upline: parent ? { name: parent.name, phone: parent.phone } : null,
    members,
  };
});

route('GET', '/api/agent/products', { role: 'agent' }, async ({ user }) => {
  const ovs = await overridesFor(user.id);
  const plans = await plansByProduct(true);
  const counts = await keyCounts();
  const ts = await teamSettings();
  const up = await uplineFor(user);
  // What the agent gets each time the customer pays again (plans paid every month or year).
  const signup = await signupLinks(user.agent_code);
  const limit = subs.commMonths(await getSettings());
  const cap = await firstCap(), capRenew = capPct(await getSettings(), 'comm_cap_renew');
  const renewShare = async (pl, pr) => {
    if (!subs.MONTHS[pl.billing]) return 0;
    const [renew_type, renew_value] = subs.renewRule(pl, pr.price, pr.full, priceFor({ ...pl, price: pr.price }, { commission_rate: null }).commission);
    const total = subs.commission({ billing: pl.billing, cycles: 1, qty: 1, renew_type, renew_value }, pr.price, 1, limit, { pct: capRenew, cost: pl.cost_price, known: costKnown(pl) });
    return ((await splitCommission(user, total, ts, up)).find((x) => x.role === 'seller') || { amount: 0 }).amount;
  };
  const rows = [];
  for (const p of await db.prepare(`${PRODUCT_SELECT} WHERE p.active = 1 ORDER BY c.sort, p.name`).all()) {
    const base = baseProduct(p);
    for (const pl of plans.get(p.id) || []) {
      const ov = ovs.get(pl.id);
      const pr = priceFor(pl, user, ov, cap);
      const setup = setupFor(pl, user, cap);
      const split = await splitCommission(user, pr.commission + setup.commission, ts, up); // the first order: the setup fee and the first month or year
      const mine = (split.find((s) => s.role === 'seller') || { amount: 0 }).amount;
      const shared = split.reduce((t, x) => t + x.amount, 0);
      rows.push({
        my_share: mine, upline_share: shared - mine,
        product_id: p.id, plan_id: pl.id, name: p.name, plan_name: pl.name, brand: p.brand, type: p.type,
        images: base.images, video: p.video, category_name: p.category_name, category_slug: p.category_slug, category_icon: p.category_icon,
        available: availableFor(p, pl, counts), price: pr.price, compare_price: pr.compare_price, billing: pl.billing, setup_fee: setup.price,
        commission: shared, commission_type: pr.commission < pr.full ? 'fixed' : pr.commission_type, commission_value: pr.commission < pr.full ? pr.commission : pr.commission_value, // a limited one is not that % any more
        custom: !!ov || user.commission_rate != null,
        renew_share: await renewShare(pl, pr), signup: subs.MONTHS[pl.billing] ? signup.get(p.id) || '' : '',
      });
    }
  }
  return rows;
});

route('GET', '/api/agent/orders', { role: 'agent' }, async ({ user }) => {
  // Own sales and team sales the agent gets a share of. The customer is shown only for their own sales.
  const orders = await db.prepare(`SELECT o.id, o.order_no, o.customer_name, o.phone, o.status, o.sub_id IS NOT NULL AS renewal, o.sub_change = 1 AS plan_change, ${REV} AS subtotal, o.total, o.discount, o.refunded, CASE WHEN o.status = 'cancelled' THEN o.total_commission ELSE ${COMM} END AS total_commission, o.created_at, o.pay_by, o.slip, COALESCE(oc.ok, false) AS approved, ${ledger.CHECKING} AS checking, ${ledger.SHOP_HOLD} AS shop_hold,
      COALESCE(CASE WHEN o.status = 'cancelled' THEN oc.gross ELSE oc.amount END, 0) AS my_share, COALESCE(oc.role, 'seller') AS role, COALESCE(oc.helper, 0) AS helper, s.name AS seller_name
     FROM orders o LEFT JOIN ${OC} oc ON oc.order_id = o.id AND oc.agent_id = ? LEFT JOIN users s ON s.id = o.agent_id
     WHERE o.agent_id = ? OR oc.id IS NOT NULL ORDER BY o.id DESC LIMIT 500`).all(user.id, user.id);
  const by = new Map();
  // How each order's commission was shared: the seller, their leader and the top leader (names + amounts).
  const splits = new Map();
  if (orders.length) {
    const ids = orders.map((o) => o.id);
    for (const it of await db.prepare(`SELECT order_id, product_name, plan_name, qty, unit_price FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')})`).all(...ids)) {
      if (!by.has(it.order_id)) by.set(it.order_id, []);
      by.get(it.order_id).push(it);
    }
    for (const s of await db.prepare(`SELECT oc.order_id, oc.agent_id, oc.role, oc.helper, CASE WHEN o.status = 'cancelled' THEN oc.gross ELSE oc.amount END AS amount, CASE WHEN oc.role = 'shop' THEN COALESCE((SELECT d.name FROM shop_sales k JOIN dealer_branches b ON b.id = k.branch_id JOIN dealers d ON d.id = b.dealer_id WHERE k.order_id = o.id), u.name) ELSE u.name END AS name
        FROM ${OC} oc JOIN orders o ON o.id = oc.order_id JOIN users u ON u.id = oc.agent_id WHERE oc.order_id = ANY(?) ORDER BY CASE oc.role WHEN 'seller' THEN 0 WHEN 'shop' THEN 1 WHEN 'parent' THEN 2 ELSE 3 END`).all(ids)) {
      if (!splits.has(s.order_id)) splits.set(s.order_id, []);
      splits.get(s.order_id).push({ name: s.name, role: s.helper ? 'helper' : s.role, amount: s.amount, me: s.agent_id === user.id });
    }
  }
  return orders.map(({ slip, ...o }) => ({ ...ownCustomer(o), slip: !!slip, pay_left: payLeft({ ...o, slip }), items: by.get(o.id) || [], split: splits.get(o.id) || [] }));
});

// Plans the agent (or their team) sold that customers pay again. The customer is shown only for the agent's own sales.
route('GET', '/api/agent/subs', { role: 'agent' }, async ({ user }) => {
  await tx(() => startPlans());
  const today = localNow().slice(0, 10);
  const limit = subs.commMonths(await getSettings());
  const rows = await db.prepare(`SELECT s.*, a.name AS seller, ${SUB_COST} FROM subs s ${SUB_COST_FROM} LEFT JOIN users a ON a.id = s.seller_id WHERE s.seller_id = ? OR s.parent_id = ? OR s.grand_id = ?
    ORDER BY (s.status = 'active') DESC, s.next_at, s.id LIMIT 500`).all(user.id, user.id, user.id);
  const out = [];
  for (const x of rows) {
    const mine = x.seller_id === user.id;
    const split = x.status === 'active' ? await renewalSplit(x, x.price, 1) : [];
    out.push({ id: x.id, mine, customer_name: mine ? x.customer_name : '', phone: mine ? x.phone : '', seller: mine ? '' : x.seller || '', product_name: x.product_name, plan_name: x.plan_name, billing: x.billing,
      price: x.price, start_at: x.start_at, next_at: x.next_at, ended_at: x.ended_at, state: planState(x, today), my_share: (split.find((s) => s.agent_id === user.id) || { amount: 0 }).amount });
  }
  return { months: limit, subs: out };
});

// The agent's bell: only what this agent can already see on their own pages. The texts are made in agent.js, so they can be translated.
route('GET', '/api/agent/notifications', { role: 'agent' }, async ({ user }) => {
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const since = daysAgo(7);
  const STEPS = ['delivered_at', 'paid_at', 'slip_at', 'created_at'];
  await syncLedger();
  const [unpaid, orders, chats, payouts, moves, team, logs, lessons] = await Promise.all([
    db.prepare("SELECT COUNT(*) n FROM orders WHERE agent_id = ? AND status = 'awaiting_payment' AND slip = ''").get(user.id),
    all(`SELECT o.order_no, o.sub_id, o.customer_name, o.status, o.created_at, o.slip_at, o.paid_at, o.delivered_at, o.updated_at,
        COALESCE(oc.amount, 0) share, o.agent_id = ? AS mine, s.name seller
       FROM orders o LEFT JOIN ${OC} oc ON oc.order_id = o.id AND oc.agent_id = ? LEFT JOIN users s ON s.id = o.agent_id
       WHERE (o.agent_id = ? OR (oc.id IS NOT NULL AND oc.role <> 'shop')) AND (${STEPS.map((c) => `o.${c} >= ${since}`).join(' OR ')} OR (o.status = 'cancelled' AND o.updated_at >= ${since}))
       ORDER BY o.updated_at DESC LIMIT 60`, user.id, user.id, user.id),
    all('SELECT id FROM conversations WHERE a_id = ? OR b_id = ?', user.id, user.id),
    all(`SELECT amount, method, created_at t FROM payouts WHERE agent_id = ? AND undone_at IS NULL AND created_at >= ${since} ORDER BY id DESC LIMIT 40`, user.id),
    // Commission approved after the delivery, and commission taken back (a cancelled order has its own line).
    all(`SELECT CASE WHEN l.kind = 'earn' THEN 'helped' ELSE l.kind END AS kind, l.base, l.amount, o.order_no, l.at t FROM ledger l JOIN orders o ON o.id = l.order_id LEFT JOIN order_commissions c ON c.id = l.oc_id WHERE l.agent_id = ? AND l.at >= ${since}
       AND ((l.kind = 'approve' AND l.at > COALESCE(o.delivered_at, '')) OR (l.kind = 'reverse' AND l.refund_id IS NOT NULL) OR (l.kind = 'earn' AND c.helper = 1)) ORDER BY l.id DESC LIMIT 40`, user.id),
    all(`SELECT u.name, u.status, u.created_at t, p.id <> ? AS deeper, p.name parent FROM users u JOIN users p ON p.id = u.parent_id
       WHERE u.role = 'agent' AND (p.id = ? OR p.parent_id = ?) AND u.created_at >= ${since} ORDER BY u.id DESC LIMIT 40`, user.id, user.id, user.id),
    // Sign-ins from a new device, and 5 or more wrong passwords.
    all(`SELECT code, n, place, at t FROM audit_log WHERE at >= ${since} AND ((user_id = ? AND code = 'signin' AND what LIKE '%new device%') OR (code = ? AND level = 'bad'))
       ORDER BY id DESC LIMIT 20`, user.id, `wrong:${user.id}`),
    all(`SELECT section, name, shown_at t FROM materials WHERE active = 1 AND for_who <> 'dealer' AND shown_at >= ${since} ORDER BY shown_at DESC LIMIT 10`),
  ]);
  const ids = chats.map((c) => c.id);
  const [unread, messages, store] = await Promise.all([unreadFor(user.id, ids),
    // One line for each chat: the newest message somebody else sent.
    ids.length ? all(`SELECT DISTINCT ON (m.conversation_id) u.name, u.role, m.created_at t FROM messages m JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ANY(?) AND m.sender_id <> ? AND m.created_at >= ${since} ORDER BY m.conversation_id, m.id DESC`, ids, user.id) : [], storeName()]);
  const from = (await db.prepare(`SELECT ${since} d`).get()).d;
  const feed = [];
  for (const o of orders) {
    const x = { order: o.order_no, who: o.mine ? o.customer_name : '', share: o.share, seller: o.mine ? '' : o.seller || '' };
    if (o.status === 'cancelled') feed.push({ kind: 'cancelled', ...x, share: 0, t: o.updated_at });
    // A renewal is one payment, not a new order that is delivered.
    for (const c of o.sub_id ? ['paid_at'] : STEPS) if (o[c] && o[c] >= from) feed.push({ kind: { delivered_at: 'delivered', paid_at: o.sub_id ? 'renewal' : 'paid', slip_at: 'slip', created_at: 'order' }[c], ...x, t: o[c] });
  }
  feed.push(...messages.map((m) => ({ kind: 'message', who: m.role === 'admin' ? store : m.name, t: m.t })),
    ...payouts.map((p) => ({ kind: 'payout', amount: p.amount, method: p.method, t: p.t })),
    ...moves.map((m) => ({ kind: m.kind, order: m.order_no, amount: m.kind === 'approve' ? m.base : Math.abs(m.amount), t: m.t })),
    ...lessons.map((m) => ({ kind: m.section, what: m.name, t: m.t })),
    ...team.map((m) => ({ kind: 'team', who: m.name, parent: m.deeper ? m.parent : '', pending: m.status === 'pending', t: m.t })),
    ...logs.map((l) => ({ kind: l.code === 'signin' ? 'device' : 'wrong', n: l.n, place: l.place, t: l.t })));
  const lead = await leads.forAgent(user, from);
  feed.push(...lead.feed, ...await checks.feed(user.id, from), ...await shopSales.feed(user.id, from));
  feed.sort((a, b) => String(b.t).localeCompare(String(a.t)));
  return { wait: { ...lead.wait, unread: [...unread.values()].reduce((s, n) => s + n, 0), unpaid: unpaid.n }, feed: feed.slice(0, 40) };
});

route('GET', '/api/agent/payouts', { role: 'agent' }, async ({ user }) =>
  await db.prepare('SELECT id, amount, method, ref, note, receipt, created_at, undone_at FROM payouts WHERE agent_id = ? ORDER BY id DESC').all(user.id));

// The agent's wallet: their own ledger lines only. For a team sale it shows who sold it, never the customer.
const LEDGER_ROWS = `SELECT l.id, l.agent_id, l.kind, l.amount, l.base, l.ready_at, l.note, l.at, o.order_no, o.sub_id IS NOT NULL AS renewal, CASE WHEN oc.helper = 1 THEN 'helper' ELSE oc.role END AS role, s.name AS seller, p.method, p.ref, p.receipt,
    l.who, o.id AS order_id FROM ledger l LEFT JOIN orders o ON o.id = l.order_id LEFT JOIN order_commissions oc ON oc.id = l.oc_id
    LEFT JOIN users s ON s.id = o.agent_id LEFT JOIN payouts p ON p.id = l.payout_id`;
route('GET', '/api/agent/wallet', { role: 'agent' }, async ({ user }) => {
  const stats = await agentStats(user.id);
  const [rows, s] = await Promise.all([db.prepare(`${LEDGER_ROWS} WHERE l.agent_id = ? ORDER BY l.at DESC, l.id DESC LIMIT 500`).all(user.id), getSettings()]);
  const r = ledger.rules(s);
  return { stats, refund_days: r.days, auto: r.auto, payday: ledger.nextPayday(localNow().slice(0, 10), r.payday), payout_days: r.payday, payout_min: r.min,
    bank: user.bank_details ? 'set' : '', lines: rows.map(({ who, order_id, agent_id, ...x }) => ({ ...x, seller: x.role && x.role !== 'seller' ? x.seller : '' })) };
});

// ---------------------------------------------------------------- agent: register a team member (admin approves)
// The agent fills in the person's details. The account is saved as "Waiting approval": it can't sign in and gets no
// email until the admin approves it. On approval the person gets a welcome email with a link to set their password.
async function emailAdmins(subject, title, html, text) {
  if (!mail.mailStatus().configured) return;
  const store = await storeName();
  for (const a of await db.prepare("SELECT email FROM users WHERE role = 'admin'").all()) {
    await mail.sendMail({ to: a.email, fromName: store, subject: `${subject} | ${store}`, text, html: mail.layout(store, title, html) });
  }
}
route('POST', '/api/agent/team', { role: 'agent' }, async ({ body, user, log }) => {
  const name = str(body.name, { min: 2, max: 80, name: 'Name' });
  const email = cleanEmail(body.email);
  const phone = str(body.phone, { min: 9, max: 20, name: 'Mobile number' });
  if (normPhone(phone).length < 9) throw bad('Please enter a valid mobile number');
  const city = str(body.city, { max: 60, name: 'City' });
  const district = cleanDistrict(body.district);
  if (body.district && !district) throw bad('Please choose a district from the list');
  if (!district) throw bad('Please choose their district');
  const note = str(body.note, { max: 300, name: 'Note' });
  // Same checks as the admin's: level, team limit (waiting requests hold a place), unique email.
  const id = await createAgent({ name, email, phone, city, district, password: crypto.randomBytes(24).toString('base64url'), parent: user, status: 'pending' });
  if (note) await db.prepare('UPDATE users SET request_note = ? WHERE id = ?').run(note, id);
  await log({ kind: 'users', what: `Asked to add ${name} to their team`, now: 'Waiting' });
  const link = `${mail.siteUrl()}/admin#agents`;
  await emailAdmins(`New team member request from ${user.name}`, 'New team member request',
    mail.p(`<b>${mail.esc(user.name)}</b> (${mail.esc(user.agent_code)}) asked to add a team member:`)
    + `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 12px">${[['Name', name], ['Email', email], ['Mobile', phone], ['District', district], ['City', city], ['Note', note]]
      .filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#6b7280">${k}</td><td style="padding:3px 0"><b>${mail.esc(v)}</b></td></tr>`).join('')}</table>`
    + mail.p('Approve or reject it in the admin panel.') + mail.button(link, 'Open requests'),
    `${user.name} (${user.agent_code}) asked to add a team member:\nName: ${name}\nEmail: ${email}\nMobile: ${phone}\nDistrict: ${district}${city ? `\nCity: ${city}` : ''}${note ? `\nNote: ${note}` : ''}\n\nApprove or reject it here: ${link}`);
  return { id, status: 'pending' };
});

// The agent can take back a request the admin has not approved yet.
route('DELETE', '/api/agent/team/:id', { role: 'agent' }, async ({ params, user, log }) => {
  const name = await nameOf('users', Number(params.id));
  const r = await db.prepare("DELETE FROM users WHERE id = ? AND parent_id = ? AND role = 'agent' AND status = 'pending'").run(Number(params.id), user.id);
  if (!r.changes) throw bad('Only requests that are still waiting for approval can be cancelled');
  await log({ kind: 'users', what: `Took back the request to add ${name}`, old: 'Waiting', now: 'Removed' });
  return { ok: true };
});

// Agents cannot change their own details (name, phone, email, district, city, bank details): only the store can,
// in Admin -> Agents -> Edit. Agents ask for a change in Messages. (They can still change their own password.)
route('PUT', '/api/agent/profile', { role: 'agent' }, async () => {
  throw new HttpError(403, 'Only the store can change your details. Send them a message to ask for a change.');
});
// The picture of an agent, for the page their customers see. The office can take it away.
async function setPhoto(id, url) {
  const old = await tx(async () => {
    const u = await db.prepare("SELECT photo FROM users WHERE id = ? AND role = 'agent' FOR UPDATE").get(id);
    if (!u) throw new HttpError(404, 'Agent not found');
    await db.prepare('UPDATE users SET photo = ? WHERE id = ?').run(url, id);
    return u.photo;
  });
  if (old) { try { await removeFile(old); } catch (e) { console.error('Could not delete a file:', e.message); } }
  return old;
}
route('PUT', '/api/agent/photo', { role: 'agent', bodyLimit: 2 * 1024 * 1024 }, async ({ body, user, log }) => {
  if (!await sec.countTry('agent-photo', `user:${user.id}`, { max: 10 })) throw new HttpError(429, 'Too many at once. Wait 15 minutes and try again.');
  const photo = await saveImage(body.data, 1024 * 1024, 'agent-');
  await setPhoto(user.id, photo);
  await log({ kind: 'users', what: 'Changed their own photo' });
  return { photo };
});
route('DELETE', '/api/agent/photo', { role: 'agent' }, async ({ user, log }) => { if (await setPhoto(user.id, '')) await log({ kind: 'users', what: 'Removed their own photo' }); return { ok: true }; });
route('DELETE', '/api/admin/agents/:id/photo', { role: 'admin' }, async ({ params, log }) => {
  const id = Number(params.id) || 0;
  if (await setPhoto(id, '')) await log({ kind: 'users', what: `Removed the photo of ${await nameOf('users', id)}` });
  return { ok: true };
});

// Agents (and owners of dealer shops, shop-team.js) can save their own payout bank details (confirming the account number twice).
// bank_checked is always cleared so the office still verifies it before paying.
async function saveBank({ body, user, req, log }) {
  const holder = str(body.holder, { min: 2, max: 80, name: 'Account holder name' });
  const bank = str(body.bank, { min: 2, max: 120, name: 'Bank and branch' });
  const account = str(body.account, { min: 5, max: 40, name: 'Account number' });
  const confirm = str(body.account_confirm, { min: 5, max: 40, name: 'Confirm account number' });
  const norm = (s) => s.replace(/[\s-]+/g, '');
  if (norm(account) !== norm(confirm)) throw bad('Account numbers do not match. Please type your account number twice.');
  const details = `${holder}\n${bank}\n${account}`;
  const before = user.bank_details || '';
  await db.prepare("UPDATE users SET bank_details = ?, bank_checked = '' WHERE id = ?").run(details, user.id);
  if (details !== before) await bankChanged(req, user, log, `the bank details of ${user.name}`, before, details);
  return { ok: true, bank_details: details };
}
route('PUT', '/api/agent/bank', { role: 'agent' }, saveBank);

// ---------------------------------------------------------------- audit log helpers
const ACCOUNT_STATUS = { pending: 'Waiting', active: 'Active', suspended: 'Suspended' };
const ORDER_STATUS = { awaiting_payment: 'Payment to check', paid: 'Paid', in_progress: 'In progress', delivered: 'Delivered', cancelled: 'Cancelled', refunded: 'Refunded' };
const rupees = async (n) => (n == null ? '' : `${(await getSettings()).currency || 'Rs.'} ${Number(n).toLocaleString('en-US')}`);
// One line for each field that changed: labels = { column: 'name shown in the log' }.
async function logChanges(log, kind, about, labels, before, after, show = (k, v) => v) {
  for (const [k, label] of Object.entries(labels)) {
    const a = before[k] == null ? '' : before[k];
    const b = after[k] == null ? '' : after[k];
    if (String(a) === String(b)) continue;
    const [old, now] = [String(show(k, a)), String(show(k, b))];
    await log({ kind, what: `Changed the ${label}${about ? ` of ${about}` : ''}`, old, now: now || 'Empty' });
  }
}
const nameOf = async (table, id) => ((await db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id)) || {}).name || `#${id}`;

// ---------------------------------------------------------------- admin: overview
// Date range for the dashboard: a SQL condition for this period and for the period before it.
// Orders whose payment is confirmed: only these count as money in.
const PAID = "o.status IN ('paid','in_progress','delivered')";
const MONEY = "o.status IN ('paid','in_progress','delivered','refunded')"; // for sums with REV and PROFIT: a refund counts there as minus
function rangeSql(range, col = 'o.created_at') {
  const day = `substr(${col}, 1, 10)`;
  const mon = `substr(${col}, 1, 7)`;
  if (range === 'month') {
    return { label: 'this month', cur: `${mon} = ${MONTH}`, prev: `${mon} = ${monthsAgo(1)}`, days: null };
  }
  if (range === 'all') return { label: 'all time', cur: '1=1', prev: null, days: null };
  const n = [7, 30, 90].includes(Number(range)) ? Number(range) : 30;
  return { label: `last ${n} days`, days: n,
    cur: `${day} > ${daysAgo(n)}`,
    prev: `${day} > ${daysAgo(2 * n)} AND ${day} <= ${daysAgo(n)}` };
}

// Delivered orders an admin has to approve the commission of (none when it goes by itself).
function toApproveSql(settings) {
  const r = ledger.rules(settings);
  return r.auto ? 'SELECT 0 n' : `SELECT COUNT(DISTINCT oc.order_id) n FROM ${OC} oc JOIN orders o ON o.id = oc.order_id WHERE o.status = 'delivered' AND NOT oc.ok
    AND oc.amount > 0 AND NOT ${ledger.HELD} AND NOT ${ledger.CHECKING} AND substr(COALESCE(o.delivered_at, o.updated_at), 1, 10) <= ${daysAgo(r.days)}`;
}
// Delivered orders whose commission would be approved now, but your cost is missing.
const heldSql = (settings) => `SELECT COUNT(DISTINCT oc.order_id) n FROM ${OC} oc JOIN orders o ON o.id = oc.order_id WHERE o.status = 'delivered' AND NOT oc.ok
    AND oc.amount > 0 AND ${ledger.HELD} AND substr(COALESCE(o.delivered_at, o.updated_at), 1, 10) <= ${daysAgo(ledger.rules(settings).days)}`;

// Plans that send keys by themselves and have 2 keys or fewer left.
const AUTO_PLANS = `SELECT pl.id, pl.name AS plan, p.id AS pid, p.name FROM plans pl JOIN products p ON p.id = pl.product_id
  WHERE p.active=1 AND pl.active=1 AND p.delivery_mode='auto'`;
function keysRunningOut(plans, counts) {
  return plans.map((r) => ({ product_id: r.pid, name: `${r.name} (${r.plan})`, keys: (counts.plan.get(r.id) || 0) + (counts.anyPlan.get(r.pid) || 0) }))
    .filter((r) => r.keys <= 2);
}

// The bell: what is waiting for the office now, and everything that happened in the last 7 days (newest first).
route('GET', '/api/admin/notifications', { role: 'admin' }, async ({ user }) => {
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const since = daysAgo(7);
  const order = (at) => all(`SELECT o.order_no, o.customer_name, o.total, o.${at} t, a.name agent, s.name office, o.sub_id, o.sub_change FROM orders o
    LEFT JOIN users a ON a.id = o.agent_id LEFT JOIN users s ON s.id = o.assigned_to WHERE o.${at} >= ${since}${at === 'paid_at' ? '' : ' AND o.sub_id IS NULL'} ORDER BY o.${at} DESC LIMIT 40`);
  const [wait, plans, counts, chats, placed, slips, paid, delivered, agents, messages, payouts, refunds, logs] = await Promise.all([
    db.prepare(`SELECT (SELECT COUNT(*) FROM orders WHERE status='awaiting_payment' AND slip != '') slips,
      (SELECT COUNT(*) FROM orders WHERE status='awaiting_payment' AND slip = '') unpaid,
      (SELECT COUNT(*) FROM orders WHERE status IN ('paid','in_progress')) deliver,
      (SELECT COUNT(*) FROM users WHERE role='agent' AND status='pending') agents,
      (SELECT COUNT(*) FROM users WHERE role='agent' AND status='pending' AND next_call <> '' AND next_call <= ${TODAY}) calls,
      (SELECT COUNT(*) FROM subs WHERE status='active' AND next_at <= ${TODAY}) renewals`).get(),
    all(AUTO_PLANS), keyCounts(), all("SELECT id FROM conversations WHERE kind = 'store'"),
    order('created_at'), order('slip_at'), order('paid_at'), order('delivered_at'),
    all(`SELECT u.name, u.agent_code, u.created_at t, p.name parent FROM users u LEFT JOIN users p ON p.id = u.parent_id
      WHERE u.role='agent' AND u.created_at >= ${since} ORDER BY u.id DESC LIMIT 40`),
    // One line for each chat: the newest message an agent sent to the store.
    all(`SELECT DISTINCT ON (m.conversation_id) u.name, m.created_at t FROM messages m JOIN conversations c ON c.id = m.conversation_id AND c.kind = 'store'
      JOIN users u ON u.id = m.sender_id AND u.role IN ('agent', 'dealer') WHERE m.created_at >= ${since} ORDER BY m.conversation_id, m.id DESC`),
    all(`SELECT u.name, p.amount, p.created_at t FROM payouts p JOIN users u ON u.id = p.agent_id WHERE p.undone_at IS NULL AND p.created_at >= ${since} ORDER BY p.id DESC LIMIT 40`),
    all(`SELECT o.order_no, o.customer_name who, r.amount, r.created_at t FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.created_at >= ${since} ORDER BY r.id DESC LIMIT 40`),
    all(`SELECT who, what, n, level, code, place, at t FROM audit_log WHERE level <> '' AND at >= ${since} ORDER BY id DESC LIMIT 40`),
  ]);
  const unread = [...(await unreadFor(user.id, chats.map((c) => c.id))).values()].reduce((s, n) => s + n, 0);
  const list = (rows, kind, what) => rows.map((r) => ({ kind, what: `${r.sub_change ? 'Plan change paid,' : r.sub_id ? 'Renewal paid,' : what} ${r.order_no}`, who: r.customer_name, amount: r.total, agent: r.agent || '', office: r.office || '', order: r.order_no, t: r.t }));
  const feed = [
    ...list(placed, 'order', 'New order'), ...list(slips, 'slip', 'Payment slip for'), ...list(paid, 'paid', 'Payment confirmed for'), ...list(delivered, 'delivered', 'Delivered'),
    ...agents.map((r) => ({ kind: 'agent', what: 'New agent sign-up', who: r.name, note: r.parent ? `under ${r.parent}` : '', agent_code: r.agent_code || '', t: r.t })),
    ...messages.map((r) => ({ kind: 'message', what: `Message from ${r.name}`, t: r.t })),
    ...refunds.map((r) => ({ kind: 'refund', what: `Refund for ${r.order_no}`, who: r.who, amount: r.amount, order: r.order_no, t: r.t })),
    ...payouts.map((r) => ({ kind: 'payout', what: 'Commission paid', who: r.name, amount: r.amount, t: r.t })),
    ...logs.map((r) => ({ kind: 'security', what: r.what, note: r.code.startsWith('wrong:') ? `${r.n} tries` : `by ${r.who}`, place: r.place, bad: r.level === 'bad', t: r.t })),
  ].sort((a, b) => String(b.t).localeCompare(String(a.t))).slice(0, 40);
  const commissions = (await db.prepare(toApproveSql(await getSettings())).get()).n;
  const no_cost = (await db.prepare(heldSql(await getSettings())).get()).n;
  return { wait: { ...wait, leads: await leads.toCheck(), demos: await demos.toCheck(), shop_customers: await walkins.toCheck(), shop_sales: await shopSales.count(), asks: await shopTeam.count(), kits: await kits.count(), dealers: await dealers.toCheck(), new_shops: (await db.prepare("SELECT COUNT(*) AS n FROM dealer_branches WHERE state IN ('submitted', 'review')").get()).n, checks: await checks.count(), backup: await backupState(), errors: (await db.prepare(`SELECT COUNT(*) AS n FROM problems WHERE ${problems.OPEN}`).get()).n, unread, commissions, no_cost, low_keys: keysRunningOut(plans, counts).slice(0, 8) }, feed };
});

route('GET', '/api/admin/overview', { role: 'admin' }, async ({ query }) => {
  const one = (sql) => db.prepare(sql).get();
  const all = (sql) => db.prepare(sql).all();
  const range = String(query.get('range') || '30');
  const R = rangeSql(range);
  // Money (revenue, profit, sales charts) counts only orders whose payment is confirmed; the order count includes unpaid ones.
  const kpiSql = (cond) => (cond ? one(`SELECT COALESCE(SUM(CASE WHEN ${MONEY} THEN ${REV} END),0) rev,
      COALESCE(SUM(CASE WHEN ${MONEY} THEN ${PROFIT} END),0) profit,
      COUNT(*) n, COUNT(*) FILTER (WHERE ${PAID}) won, COALESCE(SUM(CASE WHEN ${MONEY} THEN ${COMM} END),0) comm FROM orders o WHERE o.status != 'cancelled' AND ${cond}`) : null);
  // Daily points for the sparklines (monthly for "all time").
  const bucket = range === 'all' ? 'substr(o.created_at, 1, 7)' : 'substr(o.created_at, 1, 10)';

  await syncLedger();
  const TO_APPROVE = toApproveSql(await getSettings());

  // The queries do not depend on each other, so they run at the same time.
  const [delivered, open, month, walletMap, slipsRow, deliverRow, pendingRow, activeRow, customerRow, series, topProducts, topAgents, counts, autoPlans,
    cur, prev, agentsCurRow, agentsPrevRow, spark, sparkAgents, funnel, statusRows, byType, monthly, recent, team,
    evOrders, evSlips, evDelivered, evAgents, evPayouts, toApprove] = await Promise.all([
    one(`SELECT COALESCE(SUM(${REV}),0) rev, COALESCE(SUM(${COST}),0) cost, COALESCE(SUM(${COMM}),0) comm, COUNT(*) FILTER (WHERE o.status='delivered') n
         FROM orders o WHERE o.status IN ('delivered','refunded')`),
    one(`SELECT COALESCE(SUM(${REV}),0) rev, COALESCE(SUM(${COST}),0) cost, COALESCE(SUM(${COMM}),0) comm, COUNT(*) n
         FROM orders o WHERE o.status IN ('awaiting_payment','paid','in_progress')`),
    one(`SELECT COALESCE(SUM(${REV}),0) rev, COALESCE(SUM(${PROFIT}),0) profit, COUNT(*) FILTER (WHERE ${PAID}) n
         FROM orders o WHERE ${MONEY} AND substr(o.created_at, 1, 7) = ${MONTH}`),
    ledger.wallets(),
    one("SELECT COUNT(*) n FROM orders WHERE status='awaiting_payment' AND slip != ''"),
    one("SELECT COUNT(*) n FROM orders WHERE status IN ('paid','in_progress')"),
    one("SELECT COUNT(*) n FROM users WHERE role='agent' AND status='pending'"),
    one("SELECT COUNT(*) n FROM users WHERE role='agent' AND status='active'"),
    one("SELECT COUNT(DISTINCT COALESCE(NULLIF(lower(trim(email)), ''), NULLIF(trim(phone), ''))) n FROM orders"),
    all(`SELECT substr(o.created_at, 1, 10) d, SUM(${REV}) rev, SUM(${PROFIT}) profit, COUNT(*) n
         FROM orders o WHERE o.status != 'cancelled' AND substr(o.created_at, 1, 10) >= ${daysAgo(13)} GROUP BY d ORDER BY d`),
    all(`SELECT oi.product_name AS name, COALESCE(SUM(oi.qty) FILTER (WHERE oi.setup = 0), 0) qty, ROUND(SUM(oi.qty*oi.unit_price*${PART}))::int rev,
         ROUND(SUM(oi.qty*(oi.unit_price*${PART}-oi.unit_cost-oi.unit_commission)))::int profit FROM order_items oi JOIN orders o ON o.id=oi.order_id
         WHERE o.status NOT IN ('cancelled','refunded') GROUP BY oi.product_name ORDER BY rev DESC LIMIT 5`),
    all(`SELECT u.id, u.name, u.agent_code, COUNT(o.id) orders, COALESCE(SUM(${REV}),0) sales,
         COALESCE(SUM(${COMM}),0) comm FROM users u JOIN orders o ON o.agent_id = u.id AND o.status != 'cancelled'
         WHERE u.role='agent' GROUP BY u.id ORDER BY sales DESC LIMIT 5`),
    keyCounts(),
    all(AUTO_PLANS),
    kpiSql(R.cur),
    kpiSql(R.prev),
    one(`SELECT COUNT(*) n FROM users o WHERE role='agent' AND ${R.cur}`),
    R.prev ? one(`SELECT COUNT(*) n FROM users o WHERE role='agent' AND ${R.prev}`) : null,
    all(`SELECT ${bucket} d, COALESCE(SUM(CASE WHEN ${MONEY} THEN ${REV} END),0) rev,
         COALESCE(SUM(CASE WHEN ${MONEY} THEN ${PROFIT} END),0) profit, COUNT(*) n
         FROM orders o WHERE o.status != 'cancelled' AND ${R.cur} GROUP BY d ORDER BY d`),
    all(`SELECT ${bucket} d, COUNT(*) n FROM users o WHERE role='agent' AND ${R.cur} GROUP BY d ORDER BY d`),
    // Order pipeline: placed -> slip sent -> paid -> delivered.
    one(`SELECT COUNT(*) placed, SUM(CASE WHEN o.slip != '' OR o.paid_at IS NOT NULL THEN 1 ELSE 0 END) slip,
         SUM(CASE WHEN o.paid_at IS NOT NULL THEN 1 ELSE 0 END) paid, SUM(CASE WHEN o.status = 'delivered' THEN 1 ELSE 0 END) delivered,
         COALESCE(SUM(CASE WHEN o.status != 'cancelled' THEN ${REV} END),0) AS value FROM orders o WHERE ${R.cur}`),
    all(`SELECT o.status, COUNT(*) n FROM orders o WHERE ${R.cur} GROUP BY o.status`),
    all(`SELECT oi.type, ROUND(SUM(oi.qty * oi.unit_price * ${PART}))::int sales, COALESCE(SUM(oi.qty) FILTER (WHERE oi.setup = 0), 0) qty FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE ${PAID} AND ${R.cur} GROUP BY oi.type ORDER BY sales DESC`),
    all(`SELECT substr(o.created_at, 1, 7) m, SUM(${REV}) rev, SUM(${PROFIT}) profit, COUNT(*) FILTER (WHERE ${PAID}) n
         FROM orders o WHERE ${MONEY} AND substr(o.created_at, 1, 7) >= ${monthsAgo(5)} GROUP BY m ORDER BY m`),
    all(`SELECT o.id, o.order_no, o.customer_name, o.email, o.total, o.status, o.created_at, u.name AS agent_name
         FROM orders o LEFT JOIN users u ON u.id = o.agent_id ORDER BY o.id DESC LIMIT 6`),
    all(`SELECT u.id, u.name, u.level, u.agent_code, COUNT(o.id) orders, COALESCE(SUM(${REV}),0) sales,
         COALESCE((SELECT SUM(oc.amount) FROM ${OC} oc JOIN orders o2 ON o2.id = oc.order_id
                   WHERE oc.agent_id = u.id AND o2.status != 'cancelled' AND ${rangeSql(range, 'o2.created_at').cur}),0) earned
         FROM users u LEFT JOIN orders o ON o.agent_id = u.id AND o.status != 'cancelled' AND ${R.cur}
         WHERE u.role = 'agent' AND u.status = 'active' GROUP BY u.id ORDER BY sales DESC, earned DESC, u.id LIMIT 6`),
    // Activity feed: the latest events of every kind.
    all('SELECT order_no, customer_name, total, created_at t FROM orders ORDER BY id DESC LIMIT 8'),
    all('SELECT order_no, customer_name, slip_at t FROM orders WHERE slip_at IS NOT NULL ORDER BY slip_at DESC LIMIT 8'),
    all('SELECT order_no, customer_name, delivered_at t FROM orders WHERE delivered_at IS NOT NULL ORDER BY delivered_at DESC LIMIT 8'),
    all("SELECT u.name, p.name AS parent, u.created_at t FROM users u LEFT JOIN users p ON p.id = u.parent_id WHERE u.role='agent' ORDER BY u.id DESC LIMIT 8"),
    all('SELECT u.name, p.amount, p.created_at t FROM payouts p JOIN users u ON u.id = p.agent_id WHERE p.undone_at IS NULL ORDER BY p.id DESC LIMIT 8'),
    one(TO_APPROVE),
  ]);

  // The network: districts with active people, active people of each level, and leads whose protected days are over.
  const net = await db.prepare(`SELECT COUNT(DISTINCT NULLIF(district, '')) districts, COUNT(*) FILTER (WHERE level = 1) managers, COUNT(*) FILTER (WHERE level = 2) leaders, COUNT(*) FILTER (WHERE level = 3) partners,
    (SELECT COUNT(*) FROM leads WHERE status = 'open' AND protected_until <= ?) late_leads FROM users WHERE role = 'agent' AND status = 'active'`).get(localNow());
  const lowKeys = keysRunningOut(autoPlans, counts);
  const byStatus = {};
  for (const r of statusRows) byStatus[r.status] = r.n;
  const ev = [
    ...evOrders.map((r) => ({ kind: 'order', who: r.customer_name, what: `placed order ${r.order_no}`, amount: r.total, t: r.t })),
    ...evSlips.map((r) => ({ kind: 'slip', who: r.customer_name, what: `uploaded a payment slip for ${r.order_no}`, t: r.t })),
    ...evDelivered.map((r) => ({ kind: 'delivered', who: r.customer_name, what: `received order ${r.order_no}`, t: r.t })),
    ...evAgents.map((r) => ({ kind: 'agent', who: r.name, what: r.parent ? `joined ${r.parent}'s team` : 'joined as an agent', t: r.t })),
    ...evPayouts.map((r) => ({ kind: 'payout', who: r.name, what: 'was paid commission', amount: r.amount, t: r.t })),
  ].sort((a, b) => String(b.t).localeCompare(String(a.t)));
  const agentsCur = agentsCurRow.n;
  const agentsPrev = agentsPrevRow ? agentsPrevRow.n : null;
  const owed = { paid: 0, available: 0, soon: 0, pending: 0, back: 0 };
  for (const w of walletMap.values()) {
    for (const k of ['paid', 'soon', 'pending']) owed[k] += w[k];
    if (w.available > 0) owed.available += w.available; else owed.back -= w.available;
  }
  const pct = (a, b) => (b == null ? null : b === 0 ? (a > 0 ? 100 : 0) : Math.round(((a - b) / b) * 100));
  const dash = {
    range, label: R.label, days: R.days, network: { ...net, sales: cur.won },
    kpis: {
      revenue: { value: cur.rev, change: prev && pct(cur.rev, prev.rev) },
      profit: { value: cur.profit, change: prev && pct(cur.profit, prev.profit) },
      orders: { value: cur.n, change: prev && pct(cur.n, prev.n) },
      agents: { value: agentsCur, change: agentsPrev == null ? null : pct(agentsCur, agentsPrev) },
    },
    spark, spark_agents: sparkAgents, funnel, by_status: byStatus, by_type: byType, monthly, recent, team,
    activity: ev.slice(0, 7),
  };

  return {
    dash,
    revenue: delivered.rev, profit: delivered.rev - delivered.cost - delivered.comm, cost: delivered.cost,
    commission_earned: delivered.comm, commission_paid: owed.paid, commission_owed: owed.available, commission_soon: owed.soon, commission_pending: owed.pending, commission_back: owed.back,
    to_approve: toApprove.n, to_check: await checks.count(), no_cost: (await db.prepare(heldSql(await getSettings())).get()).n, renewals: (await db.prepare(`SELECT COUNT(*) n FROM subs WHERE status='active' AND next_at <= ${TODAY}`).get()).n,
    delivered_orders: delivered.n,
    open_revenue: open.rev, open_profit: open.rev - open.cost - open.comm, open_commission: open.comm, open_orders: open.n,
    month_revenue: month.rev, month_profit: month.profit, month_orders: month.n,
    slips_to_check: slipsRow.n, to_deliver: deliverRow.n, pending_agents: pendingRow.n, active_agents: activeRow.n, total_customers: customerRow.n,
    series, top_products: topProducts, top_agents: topAgents, low_keys: lowKeys.slice(0, 8),
  };
});

// ---------------------------------------------------------------- admin: reports (backend/src/reports.js)
route('GET', '/api/admin/reports', { role: 'admin' }, async ({ query }) => {
  let [from, to] = ['from', 'to'].map((k) => (isDay(query.get(k)) ? query.get(k) : ''));
  if (from && to && from > to) [from, to] = [to, from];
  await tx(() => startPlans());
  await syncLedger();
  const ts = await teamSettings();
  return { ...await reports.build({ from, to, today: localNow().slice(0, 10), money: MONEY, cost: COST, cap: { leaders: ts.l1, partners: ts.l1 * ts.l2 } }), ...await shopSales.report({ from, to }), ...await kits.report({ from, to }) };
});

// ---------------------------------------------------------------- admin: products
const VIDEO_RE = /^((\/uploads|\/api\/files)\/[\w.-]+\.(mp4|webm)|https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be|vimeo\.com)\/[^\s"'<>]+|https:\/\/[^\s"'<>]+\.(mp4|webm)(\?[^\s"'<>]*)?)$/i;
// Covers that come with the site, such as /img/products/canva-pro.svg.
const SITE_IMAGE_RE = /^\/img\/products\/[a-z0-9-]+\.(svg|png|jpe?g|webp)$/i;
const IMAGE_RE = /^((\/uploads|\/api\/files)\/[\w.-]+|https:\/\/[^\s"'<>]+)$/;

// The texts in Sinhala (si) and Tamil (ta). Empty ones are left out, so the store shows the English text for them.
function productWords(w) {
  const out = {};
  for (const [lang, label] of [['si', 'Sinhala'], ['ta', 'Tamil']]) {
    const x = w[lang] || {};
    const t = {
      tagline: str(x.tagline, { max: 200, name: `${label} short description` }),
      description: str(x.description, { max: 6000, name: `${label} description` }),
      features: (Array.isArray(x.features) ? x.features : []).slice(0, 20).map((f) => str(f, { max: 200, name: `${label} "What you get" line` })).filter(Boolean),
      requirements_prompt: str(x.requirements_prompt, { max: 800, name: `${label} questions for the customer` }),
    };
    for (const k of Object.keys(t)) if (!t[k].length) delete t[k];
    if (Object.keys(t).length) out[lang] = t;
  }
  return JSON.stringify(out);
}

// "gloma loan" -> "GLOMA-LOAN"
function codeInput(v, name) {
  const code = str(v, { max: 30, name }).toUpperCase().replace(/\s+/g, '-');
  if (code && !/^[A-Z0-9][A-Z0-9_-]*$/.test(code)) throw bad(`${name}: use only English letters, numbers and -`);
  return code;
}

function productInput(b) {
  const type = TYPES.includes(b.type) ? b.type : 'software';
  const out = {
    name: str(b.name, { min: 2, max: 140, name: 'Name' }),
    brand: str(b.brand, { max: 60, name: 'Brand' }),
    type,
    category_id: b.category_id ? int(b.category_id, { min: 1, name: 'Category' }) : null,
    tagline: str(b.tagline, { max: 160, name: 'Short line' }),
    description: str(b.description, { max: 5000, name: 'Description' }),
    video: str(b.video, { max: 400, name: 'Video' }),
    delivery_mode: b.delivery_mode === 'manual' ? 'manual' : 'auto',
    delivery_time: str(b.delivery_time, { max: 80, name: 'Delivery time' }),
    requirements_prompt: str(b.requirements_prompt, { max: 600, name: 'Questions for the customer' }),
    featured: b.featured ? 1 : 0,
    active: b.active === false || b.active === 0 ? 0 : 1,
  };
  out.code = b.code === undefined ? null : codeInput(b.code, 'Product code');
  // Not sent (an admin page opened before this existed) = keep what is saved.
  out.words = b.words && typeof b.words === 'object' ? productWords(b.words) : null;
  if (out.video && !VIDEO_RE.test(out.video)) throw bad('Video must be an uploaded MP4/WebM, a YouTube or Vimeo link, or an https link to an .mp4 file');
  const images = (Array.isArray(b.images) ? b.images : []).map((u) => String(u || '').trim()).filter(Boolean).slice(0, 10);
  for (const u of images) if (!(IMAGE_RE.test(u) || SITE_IMAGE_RE.test(u)) || u.length > 400) throw bad('Each photo must be uploaded or an https:// link');
  out.images = JSON.stringify(images);
  out.features = JSON.stringify((Array.isArray(b.features) ? b.features : []).slice(0, 20)
    .map((f) => str(f, { max: 160, name: 'Feature' })).filter(Boolean));
  out.specs = JSON.stringify((Array.isArray(b.specs) ? b.specs : []).slice(0, 20).map((s) => ({
    k: str(s && s.k, { max: 40, name: 'Detail name' }), v: str(s && s.v, { max: 160, name: 'Detail value' }),
  })).filter((s) => s.k && s.v));
  const plans = Array.isArray(b.plans) ? b.plans : [];
  if (!plans.length) throw bad('Add at least one plan with a price');
  if (plans.length > 12) throw bad('Too many plans (max 12)');
  out.plans = plans.map((pl, i) => {
    const billing = BILLING[pl.billing] ? pl.billing : null; // null (not sent) = keep what is saved
    const price = billing === 'ask' ? 0 : int(pl.price, { min: 1, name: `Price of plan ${i + 1}` });
    const ctype = pl.commission_type === 'fixed' ? 'fixed' : 'percent';
    const compare = int(pl.compare_price, { min: 0, name: `Old price of plan ${i + 1}`, allowNull: true });
    return {
      id: pl.id ? int(pl.id, { min: 1, name: 'Plan' }) : null,
      name: str(pl.name, { min: 1, max: 60, name: `Name of plan ${i + 1}` }),
      code: pl.code === undefined ? null : codeInput(pl.code, `Code of plan ${i + 1}`), billing,
      price, compare_price: billing === 'ask' ? null : compare || null,
      cost_price: int(pl.cost_price || 0, { min: 0, name: `Cost of plan ${i + 1}` }),
      cost_free: pl.cost_free === undefined ? null : pl.cost_free ? 1 : 0, // it costs nothing (null = keep what is saved)
      commission_type: ctype,
      commission_value: ctype === 'percent' ? num(pl.commission_value || 0, { min: 0, max: 100, name: `Commission % of plan ${i + 1}` })
        : int(pl.commission_value || 0, { min: 0, max: price, name: `Commission of plan ${i + 1}` }),
      // What a renewal pays (plans paid every month or year). Not sent = keep what is saved.
      renew_type: pl.renew_value === undefined ? null : pl.renew_type === 'fixed' ? 'fixed' : 'percent',
      renew_value: pl.renew_value === undefined ? null : pl.renew_type === 'fixed' ? int(pl.renew_value || 0, { min: 0, max: price, name: `Renewal commission of plan ${i + 1}` })
        : num(pl.renew_value || 0, { min: 0, max: 100, name: `Renewal commission % of plan ${i + 1}` }),
      ...setupInput(pl, billing, `plan ${i + 1}`),
      active: pl.active === false ? 0 : 1,
      sort: i,
    };
  });
  const codes = out.plans.map((pl) => pl.code).filter(Boolean);
  if (new Set(codes).size !== codes.length) throw bad('Two plans have the same code');
  return out;
}

// The setup fee of a plan. Not sent = keep what is saved; only plans paid every month or year have one.
function setupInput(pl, billing, of) {
  if (billing && !subs.MONTHS[billing]) return { setup_fee: 0, setup_cost: 0, setup_cost_free: 0, setup_type: null, setup_value: null };
  if (pl.setup_fee === undefined) return { setup_fee: null, setup_cost: null, setup_cost_free: null, setup_type: null, setup_value: null };
  const fee = int(pl.setup_fee || 0, { min: 0, name: `Setup fee of ${of}` });
  if (!fee) return { setup_fee: 0, setup_cost: 0, setup_cost_free: 0, setup_type: null, setup_value: null };
  const cost = pl.setup_cost_free ? 0 : int(pl.setup_cost || 0, { min: 0, name: `Setup cost of ${of}` });
  const fixed = pl.setup_type === 'fixed';
  return { setup_fee: fee, setup_cost: cost, setup_cost_free: pl.setup_cost_free ? 1 : 0, setup_type: fixed ? 'fixed' : 'percent',
    setup_value: fixed ? int(pl.setup_value || 0, { min: 0, max: fee, name: `Setup commission of ${of}` }) : num(pl.setup_value || 0, { min: 0, max: 100, name: `Setup commission % of ${of}` }) };
}

async function freeCode(code, exceptId) {
  const other = code && await db.prepare('SELECT name FROM products WHERE code = ? AND id <> ?').get(code, exceptId || 0);
  if (other) throw bad(`${other.name} already uses the product code ${code}`);
}
// A cost that was missing goes into the orders that were sold without it. A cost that is there is never changed.
const NO_COST = 'unit_cost = 0 AND cost_free = 0';
async function fillCost(cost, free, where, ...args) {
  if (!(cost > 0 || free)) return 0;
  return (await db.prepare(`WITH u AS (UPDATE order_items SET unit_cost = ?${where.startsWith('plan_id = ') ? ' * cost_units' : ''}, cost_free = ? WHERE ${NO_COST} AND ${where} RETURNING order_id, unit_cost * qty AS c),
    s AS (SELECT order_id, SUM(c)::int AS c FROM u GROUP BY order_id) UPDATE orders o SET total_cost = o.total_cost + s.c FROM s WHERE o.id = s.order_id`).run(cost, cost > 0 ? 0 : 1, ...args)).changes;
}
const fillPlan = (id, cost, free) => fillCost(cost, free, 'plan_id = ? AND setup = 0', id);
const fillSetup = (id, cost, free) => fillCost(cost, free, 'plan_id = ? AND setup = 1', id);
async function savePlans(productId, plans) {
  const existing = new Set((await db.prepare('SELECT id FROM plans WHERE product_id = ?').all(productId)).map((r) => r.id));
  const keep = new Set();
  const upd = db.prepare(`UPDATE plans SET name=?, price=?, compare_price=?, cost_price=?, commission_type=?, commission_value=?, sort=?, active=?,
    code=COALESCE(?, code), billing=COALESCE(?, billing), cost_free=COALESCE(?, cost_free), renew_type=COALESCE(?, renew_type), renew_value=COALESCE(?, renew_value),
    setup_fee=COALESCE(?, setup_fee), setup_cost=COALESCE(?, setup_cost), setup_cost_free=COALESCE(?, setup_cost_free), setup_type=COALESCE(?, setup_type), setup_value=COALESCE(?, setup_value) WHERE id=? AND product_id=?`);
  const ins = db.prepare(`INSERT INTO plans (product_id, name, price, compare_price, cost_price, commission_type, commission_value, sort, active, code, billing, cost_free, renew_type, renew_value,
    setup_fee, setup_cost, setup_cost_free, setup_type, setup_value)
    VALUES (?,?,?,?,?,?,?,?,?,COALESCE(?, ''),COALESCE(?, 'once'),COALESCE(?, 0),?,?,COALESCE(?, 0),COALESCE(?, 0),COALESCE(?, 0),COALESCE(?, 'percent'),COALESCE(?, 10))`);
  for (const pl of plans) {
    const vals = [pl.name, pl.price, pl.compare_price, pl.cost_price, pl.commission_type, pl.commission_value, pl.sort, pl.active, pl.code, pl.billing, pl.cost_price > 0 ? 0 : pl.cost_free];
    const renew = [pl.renew_type, pl.renew_value];
    const setup = [pl.setup_fee, pl.setup_cost, pl.setup_cost_free, pl.setup_type, pl.setup_value];
    if (pl.id && existing.has(pl.id)) { await upd.run(...vals, ...renew, ...setup, pl.id, productId); keep.add(pl.id); }
    else await ins.run(productId, ...vals, ...(pl.renew_type ? renew : subs.halfOf(pl.commission_type, pl.commission_value)), ...setup);
  }
  for (const id of existing) if (!keep.has(id)) await db.prepare('DELETE FROM plans WHERE id = ?').run(id);
  for (const pl of await db.prepare('SELECT * FROM plans WHERE product_id = ?').all(productId)) {
    await fillPlan(pl.id, pl.cost_price, pl.cost_free);
    await fillSetup(pl.id, pl.setup_cost, pl.setup_cost_free);
  }
}

route('GET', '/api/admin/products', { role: 'admin' }, async () => {
  const plans = await plansByProduct(false);
  const counts = await keyCounts();
  const used = new Map((await db.prepare('SELECT product_id, COUNT(*) n FROM license_keys WHERE order_item_id IS NOT NULL GROUP BY product_id').all()).map((r) => [r.product_id, r.n]));
  const sold = new Map((await db.prepare("SELECT oi.product_id, SUM(oi.qty) n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.setup = 0 AND o.status NOT IN ('cancelled','refunded') GROUP BY oi.product_id").all()).map((r) => [r.product_id, r.n]));
  const cap = await firstCap();
  return (await db.prepare(`${PRODUCT_SELECT} ORDER BY p.id DESC`).all()).map((p) => {
    const pls = (plans.get(p.id) || []).map((pl) => {
      const pr = priceFor(pl, { commission_rate: null }, null, cap);
      const st = setupFor(pl, { commission_rate: null }, cap);
      return { ...pl, setup_fee: st.price, setup_known: !!(pl.setup_cost || pl.setup_cost_free), setup_commission: st.commission, setup_profit: st.price ? st.price - pl.setup_cost - st.commission : 0, active: !!pl.active, cost_known: costKnown(pl), limited: pr.commission < pr.full, commission: pr.commission, profit: pl.price - pl.cost_price - pr.commission, available: availableFor(p, pl, counts) };
    });
    return { ...baseProduct(p), active: !!p.active, plans: pls, keys_used: used.get(p.id) || 0, sold: sold.get(p.id) || 0 };
  });
});

// What the audit log compares when a product is saved.
async function productSnapshot(id) {
  const p = await db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!p) return null;
  return { p, plans: await db.prepare('SELECT * FROM plans WHERE product_id = ? ORDER BY sort, id').all(id) };
}
async function logProduct(log, a, b) {
  if (!a || !b) return;
  const name = b.p.name;
  if (a.p.name !== name) await log({ kind: 'products', what: 'Renamed a product', old: a.p.name, now: name });
  if (a.p.active !== b.p.active) await log({ kind: 'products', what: `${b.p.active ? 'Showed' : 'Hid'} ${name} on the site`, old: a.p.active ? 'Shown' : 'Hidden', now: b.p.active ? 'Shown' : 'Hidden' });
  const cost = async (pl) => (pl.cost_price ? rupees(pl.cost_price) : pl.cost_free ? 'No cost' : 'Not added');
  const comm = async (pl) => (pl.commission_type === 'percent' ? `${pl.commission_value}%` : rupees(pl.commission_value));
  for (const pl of b.plans) {
    const o = a.plans.find((x) => x.id === pl.id);
    const about = `${name}, ${pl.name}`;
    if (!o) { await log({ kind: 'products', what: `Added the plan ${about}`, now: await rupees(pl.price) }); continue; }
    if (o.name !== pl.name) await log({ kind: 'products', what: `Renamed a plan of ${name}`, old: o.name, now: pl.name });
    if (o.price !== pl.price) await log({ kind: 'products', what: `Changed the price of ${about}`, old: await rupees(o.price), now: await rupees(pl.price) });
    if (o.compare_price !== pl.compare_price) await log({ kind: 'products', what: `Changed the old price shown for ${about}`, old: await rupees(o.compare_price), now: await rupees(pl.compare_price) || 'Empty' });
    if (o.cost_price !== pl.cost_price || o.cost_free !== pl.cost_free) await log({ kind: 'products', what: `Changed your cost of ${about}`, old: await cost(o), now: await cost(pl) });
    if (o.commission_type !== pl.commission_type || o.commission_value !== pl.commission_value) await log({ kind: 'products', what: `Changed the commission of ${about}`, old: await comm(o), now: await comm(pl) });
    if (['month', 'year'].includes(pl.billing) && (o.renew_type !== pl.renew_type || o.renew_value !== pl.renew_value)) await log({ kind: 'products', what: `Changed the renewal commission of ${about}`, old: await comm({ commission_type: o.renew_type, commission_value: o.renew_value }), now: await comm({ commission_type: pl.renew_type, commission_value: pl.renew_value }) });
    if (o.setup_fee !== pl.setup_fee) await log({ kind: 'products', what: `Changed the setup fee of ${about}`, old: o.setup_fee ? await rupees(o.setup_fee) : 'None', now: pl.setup_fee ? await rupees(pl.setup_fee) : 'None' });
    if (pl.setup_fee) {
      const c = (x) => cost({ cost_price: x.setup_cost, cost_free: x.setup_cost_free }), m = (x) => comm({ commission_type: x.setup_type, commission_value: x.setup_value });
      if (await c(o) !== await c(pl)) await log({ kind: 'products', what: `Changed your setup cost of ${about}`, old: await c(o), now: await c(pl) });
      if (await m(o) !== await m(pl)) await log({ kind: 'products', what: `Changed the setup commission of ${about}`, old: await m(o), now: await m(pl) });
    }
    if (o.billing !== pl.billing) await log({ kind: 'products', what: `Changed how ${about} is paid`, old: BILLING[o.billing], now: BILLING[pl.billing] });
    if (o.code !== pl.code) await log({ kind: 'products', what: `Changed the plan code of ${about}`, old: o.code || 'Empty', now: pl.code || 'Empty' });
    if (o.active !== pl.active) await log({ kind: 'products', what: `${pl.active ? 'Showed' : 'Hid'} the plan ${about}`, old: o.active ? 'Shown' : 'Hidden', now: pl.active ? 'Shown' : 'Hidden' });
  }
  for (const o of a.plans) if (!b.plans.some((x) => x.id === o.id)) await log({ kind: 'products', what: `Deleted the plan ${name}, ${o.name}`, old: await rupees(o.price), now: 'Deleted' });
  const LABELS = { code: 'product code', brand: 'brand', type: 'type', category_id: 'category', tagline: 'short line', description: 'description', features: 'features', specs: 'details', images: 'photos',
    video: 'video', delivery_mode: 'delivery', delivery_time: 'delivery time', requirements_prompt: 'question to the customer', featured: 'featured mark', words: 'Sinhala and Tamil texts' };
  const other = Object.keys(LABELS).filter((k) => String(a.p[k] ?? '') !== String(b.p[k] ?? ''));
  if (other.length) await log({ kind: 'products', what: `Changed ${name}`, now: other.map((k) => LABELS[k]).join(', ') });
}

route('POST', '/api/admin/products/demo', { role: 'admin' }, async ({ log }) => {
  const { PRODUCTS, addProducts } = require('./src/catalog');
  const added = await tx(() => addProducts(db, PRODUCTS));
  await log({ kind: 'products', what: 'Added the sample products', now: `${added.length} added` });
  return { added, count: added.length };
});

// The sample products that are still on the site. Only the names of the sample list count, and nothing that has a product code.
const samplesShown = () => db.prepare(`SELECT p.id, p.name, (SELECT COUNT(DISTINCT i.order_id) FROM order_items i WHERE i.product_id = p.id) orders,
    (SELECT COUNT(*) FROM subs s WHERE s.product_id = p.id AND s.status = 'active') plans
  FROM products p WHERE p.active = 1 AND p.code = '' AND p.name = ANY(?) ORDER BY p.name`).all(require('./src/catalog').PRODUCTS.map((x) => x.name));
route('GET', '/api/admin/products/samples', { role: 'admin' }, samplesShown);
// Hides the chosen ones. Nothing is deleted: their orders, keys and commissions stay, and the "On the site" switch brings one back.
route('POST', '/api/admin/products/samples', { role: 'admin' }, async ({ body, log }) => {
  if (!Array.isArray(body.ids) || !body.ids.length) throw bad('Choose the products to hide');
  const hide = await tx(async () => {
    const list = (await samplesShown()).filter((x) => body.ids.includes(x.id));
    if (list.length) await db.prepare(`UPDATE products SET active = 0, updated_at = ${NOW} WHERE id = ANY(?)`).run(list.map((x) => x.id));
    return list;
  });
  if (!hide.length) throw bad('These products are hidden already');
  await log({ kind: 'products', what: `Hid ${hide.length} sample product${hide.length === 1 ? '' : 's'} on the site`, old: 'Shown', now: hide.map((x) => x.name).join(', ') });
  return { count: hide.length };
});

// Gloma's own products (backend/src/gloma.js): what is not in the store yet, and the button that adds it.
route('GET', '/api/admin/products/gloma', { role: 'admin' }, async () => (await gloma.plan(db)).map(({ g, id, todo, pro }) => ({
  id, todo, pro, name: g.name, hidden: g.hidden || '',
  plans: g.plans.map(([name, code, billing, price, commission_type, commission_value, on]) => ({ name, code, billing, price, commission_type, commission_value, active: !!on })),
})));
route('POST', '/api/admin/products/gloma', { role: 'admin' }, async ({ log }) => {
  const { before, done } = await tx(async () => {
    const before = new Map();
    for (const x of await gloma.plan(db)) if (x.todo === 'fix' || x.todo === 'plan') before.set(x.id, await productSnapshot(x.id));
    return { before, done: await gloma.apply(db, NOW) };
  });
  for (const d of done) {
    if (d.todo !== 'add') await logProduct(log, before.get(d.id), await productSnapshot(d.id));
    else await log({ kind: 'products', what: `Added the product ${d.name}`, now: 'From the Gloma list' });
  }
  return { count: done.length };
});

route('POST', '/api/admin/products', { role: 'admin' }, async ({ body, log }) => {
  const d = productInput(body);
  const out = await tx(async () => {
    await freeCode(d.code);
    const info = await db.prepare(`INSERT INTO products (name, brand, type, category_id, tagline, description, features, specs, images, video,
      delivery_mode, delivery_time, requirements_prompt, featured, active, words, code) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(d.name, d.brand, d.type, d.category_id, d.tagline, d.description, d.features, d.specs, d.images, d.video,
        d.delivery_mode, d.delivery_time, d.requirements_prompt, d.featured, d.active, d.words || '{}', d.code || '');
    const id = Number(info.lastInsertRowid);
    await savePlans(id, d.plans);
    return { id };
  });
  await log({ kind: 'products', what: `Added the product ${d.name}`, now: d.active ? 'Shown' : 'Hidden' });
  return out;
});

route('PUT', '/api/admin/products/:id', { role: 'admin' }, async ({ body, params, log }) => {
  const d = productInput(body);
  const id = Number(params.id);
  const before = await productSnapshot(id);
  await tx(async () => {
    await freeCode(d.code, id);
    const r = await db.prepare(`UPDATE products SET name=?, brand=?, type=?, category_id=?, tagline=?, description=?, features=?, specs=?, images=?,
      video=?, delivery_mode=?, delivery_time=?, requirements_prompt=?, featured=?, active=?, words=COALESCE(?, words), code=COALESCE(?, code), updated_at=${NOW} WHERE id=?`)
      .run(d.name, d.brand, d.type, d.category_id, d.tagline, d.description, d.features, d.specs, d.images, d.video,
        d.delivery_mode, d.delivery_time, d.requirements_prompt, d.featured, d.active, d.words, d.code, id);
    if (!r.changes) throw new HttpError(404, 'Product not found');
    await savePlans(id, d.plans);
  });
  await logProduct(log, before, await productSnapshot(id));
  return { ok: true };
});

// The "In the shop" switch: shows or hides a product without touching anything else.
route('PUT', '/api/admin/products/:id/active', { role: 'admin' }, async ({ params, body, log }) => {
  if (typeof body.active !== 'boolean') throw bad('Say if the product is shown or hidden');
  const r = await db.prepare(`UPDATE products SET active=?, updated_at=${NOW} WHERE id=?`).run(body.active ? 1 : 0, Number(params.id));
  if (!r.changes) throw new HttpError(404, 'Product not found');
  await log({ kind: 'products', what: `${body.active ? 'Showed' : 'Hid'} ${await nameOf('products', Number(params.id))} on the site`, now: body.active ? 'Shown' : 'Hidden' });
  return { ok: true };
});
route('DELETE', '/api/admin/products/:id', { role: 'admin' }, async ({ params, log }) => {
  const id = Number(params.id);
  const name = await nameOf('products', id);
  if (await db.prepare('SELECT 1 FROM order_items WHERE product_id = ? UNION ALL SELECT 1 FROM ext_links WHERE product_id = ? LIMIT 1').get(id, id)) {
    await db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(id);
    await log({ kind: 'products', what: `Hid ${name} on the site (it has orders or a connection, so it can't be deleted)`, now: 'Hidden' });
    return { ok: true, hidden: true };
  }
  const gone = await db.prepare('DELETE FROM products WHERE id = ?').run(id);
  if (gone.changes) await log({ kind: 'products', what: `Deleted the product ${name}`, now: 'Deleted', level: 'warn' });
  return { ok: true };
});

// --- license keys / download links for auto delivery
route('GET', '/api/admin/products/:id/keys', { role: 'admin' }, async ({ params }) => {
  const pid = Number(params.id);
  const p = await db.prepare('SELECT id, name, delivery_mode FROM products WHERE id=?').get(pid);
  if (!p) throw new HttpError(404, 'Product not found');
  const plans = await db.prepare('SELECT id, name FROM plans WHERE product_id=? ORDER BY sort, id').all(pid);
  const keys = await db.prepare(`SELECT k.id, k.plan_id, k.content, k.created_at, k.assigned_at, o.order_no
    FROM license_keys k LEFT JOIN order_items oi ON oi.id = k.order_item_id LEFT JOIN orders o ON o.id = oi.order_id
    WHERE k.product_id = ? ORDER BY (k.order_item_id IS NOT NULL), k.id DESC LIMIT 1000`).all(pid);
  const stats = plans.map((pl) => ({
    ...pl,
    free: keys.filter((k) => k.plan_id === pl.id && !k.assigned_at).length,
    used: keys.filter((k) => k.plan_id === pl.id && k.assigned_at).length,
  }));
  return { product: p, plans: stats, any_plan_free: keys.filter((k) => k.plan_id == null && !k.assigned_at).length, keys };
});

route('POST', '/api/admin/products/:id/keys', { role: 'admin', bodyLimit: 512 * 1024 }, async ({ params, body, log }) => {
  const pid = Number(params.id);
  if (!await db.prepare('SELECT 1 FROM products WHERE id=?').get(pid)) throw new HttpError(404, 'Product not found');
  const planId = body.plan_id ? int(body.plan_id, { min: 1, name: 'Plan' }) : null;
  if (planId && !await db.prepare('SELECT 1 FROM plans WHERE id=? AND product_id=?').get(planId, pid)) throw bad('Plan not found');
  const lines = String(body.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw bad('Paste at least one key or link (one per line)');
  if (lines.length > 2000) throw bad('Add at most 2000 at a time');
  for (const l of lines) if (l.length > 1000) throw bad('One of the lines is too long (max 1000 characters)');
  // Insert in batches of 500 rows (one round trip each).
  await tx(async () => {
    for (let i = 0; i < lines.length; i += 500) {
      const part = lines.slice(i, i + 500);
      await db.prepare(`INSERT INTO license_keys (product_id, plan_id, content) VALUES ${part.map(() => '(?,?,?)').join(',')}`)
        .run(...part.flatMap((l) => [pid, planId, l]));
    }
  });
  await log({ kind: 'products', what: `Added keys to ${await nameOf('products', pid)}`, now: `${lines.length} added` });
  return { added: lines.length };
});

route('DELETE', '/api/admin/keys/:id', { role: 'admin' }, async ({ params, log }) => {
  const of = await db.prepare('SELECT p.name FROM license_keys k JOIN products p ON p.id = k.product_id WHERE k.id = ?').get(Number(params.id));
  const r = await db.prepare('DELETE FROM license_keys WHERE id = ? AND order_item_id IS NULL').run(Number(params.id));
  if (!r.changes) throw bad('This key was already given to a customer, so it cannot be deleted');
  await log({ kind: 'products', what: `Deleted a key of ${of ? of.name : 'a product'}`, now: 'Deleted' });
  return { ok: true };
});

// --- uploads
route('POST', '/api/admin/upload', { role: 'admin', bodyLimit: 8 * 1024 * 1024 }, async ({ body }) => ({ url: await saveImage(body.data) }));

// Raw video upload: the body is the file itself (Content-Type video/mp4 or video/webm).
route('POST', '/api/admin/upload-video', { role: 'admin', raw: true, bodyLimit: 60 * 1024 * 1024 }, async ({ rawBody, req }) => {
  const ct = String(req.headers['content-type'] || '');
  const ext = ct.startsWith('video/mp4') ? 'mp4' : ct.startsWith('video/webm') ? 'webm' : null;
  if (!ext) throw bad('Please upload an MP4 or WebM video');
  if (!rawBody || rawBody.length < 100) throw bad('The video file is empty');
  const looksMp4 = rawBody.toString('ascii', 4, 8) === 'ftyp';
  const looksWebm = rawBody[0] === 0x1a && rawBody[1] === 0x45 && rawBody[2] === 0xdf && rawBody[3] === 0xa3;
  if ((ext === 'mp4' && !looksMp4) || (ext === 'webm' && !looksWebm)) throw bad('That file does not look like a valid video');
  return { url: await saveFile(`${crypto.randomBytes(10).toString('hex')}.${ext}`, rawBody, `video/${ext}`) };
});

// ---------------------------------------------------------------- training lessons and marketing files
// The photos and PDFs of this page have names that start with "mat-", so nothing else can be put in or deleted here.
const ourFile = (url, ext) => url.startsWith(FILE_BASE) && new RegExp(`^mat-[0-9a-f]{20}\\.(${ext})$`).test(url.slice(FILE_BASE.length));
const SECTION_NAME = { training: 'training lesson', marketing: 'marketing file' };

// PDF_MAX: the host takes at most 4.5 MB in one request.
const PDF_MAX = 4 * 1024 * 1024;
route('POST', '/api/admin/materials/photo', { role: 'admin', bodyLimit: 5 * 1024 * 1024 }, async ({ body }) => ({ url: await saveImage(body.data, 3 * 1024 * 1024, 'mat-') }));
route('POST', '/api/admin/materials/pdf', { role: 'admin', raw: 'pdf', bodyLimit: PDF_MAX }, async ({ rawBody }) => {
  if (rawBody.toString('latin1', 0, 5) !== '%PDF-') throw bad('That file does not look like a PDF');
  return { url: await saveFile(`mat-${crypto.randomBytes(10).toString('hex')}.pdf`, rawBody, 'application/pdf') };
});
route('POST', '/api/admin/materials/video-sign', { role: 'admin' }, async ({ body }) => {
  const ct = String(body.type || '');
  const ext = ct.startsWith('video/webm') ? 'webm' : ct.startsWith('video/mp4') ? 'mp4' : null;
  if (!ext) throw bad('Please choose an MP4 or WebM video');
  const signed = await createSignedUpload(`mat-${crypto.randomBytes(10).toString('hex')}.${ext}`);
  return signed ? { direct: true, ...signed } : { direct: false };
});

async function materialInput(b) {
  const x = {
    section: b.section,
    name: str(b.name, { min: 2, max: 120, name: 'Title' }),
    body: str(b.body, { max: 6000, name: 'Text' }),
    image: str(b.image, { max: 400, name: 'Photo' }),
    file: str(b.file, { max: 400, name: 'PDF' }),
    link: str(b.link, { max: 400, name: 'Link' }),
    lang: b.lang || '',
    product_id: b.section === 'marketing' ? int(b.product_id, { min: 1, name: 'Product', allowNull: true }) : null,
    sort: b.section === 'training' ? int(b.sort || 0, { max: 999, name: 'Lesson number' }) : 0,
    active: b.active ? 1 : 0,
    for_who: b.section === 'training' ? b.for_who : '', // undefined: not sent, stays as it is
    home: b.section !== 'training' ? 0 : b.home === true ? 1 : b.home === false ? -1 : null, // null: not chosen now, stays as it is
  };
  if (!Object.hasOwn(SECTION_NAME, x.section)) throw bad('Choose training or marketing');
  if (!['', 'en', 'si', 'ta'].includes(x.lang)) throw bad('Choose a language');
  if (x.for_who !== undefined && !['', 'agent', 'dealer'].includes(x.for_who)) throw bad('Choose who sees it');
  if (x.image && !ourFile(x.image, 'png|jpg|webp')) throw bad('Please upload the photo again');
  if (x.file && !ourFile(x.file, 'pdf')) throw bad('Please upload the PDF again');
  if (x.link && !/^(https:\/\/[^\s"'<>]+|(\/uploads|\/api\/files)\/[\w.-]+\.(mp4|webm))$/i.test(x.link)) throw bad('The link must start with https:// or be an uploaded MP4/WebM video');
  if (!x.body && !x.image && !x.file && !x.link) throw bad('Add a text, a photo, a PDF or a link');
  if (x.product_id && !(await db.prepare('SELECT 1 FROM products WHERE id = ?').get(x.product_id))) throw bad('That product is not in the store any more');
  return x;
}
const MATERIAL_ORDER = "ORDER BY m.section DESC, CASE WHEN m.section = 'training' THEN m.sort ELSE 0 END, CASE WHEN m.section = 'training' THEN m.id ELSE -m.id END";
// Files nobody uses any more, after a change or a delete.
async function dropFiles(urls) {
  for (const u of urls.filter(Boolean)) {
    if (await db.prepare('SELECT 1 FROM materials WHERE image = ? OR file = ? OR link = ? LIMIT 1').get(u, u, u)) continue;
    try { await removeFile(u); } catch (e) { console.error('Could not delete a file:', e.message); }
  }
}

route('GET', '/api/admin/materials', { role: 'admin' }, async () => {
  const [list, agents] = await Promise.all([
    db.prepare(`SELECT m.*, p.name AS product, (SELECT COUNT(*) FROM material_done d JOIN users u ON u.id = d.user_id WHERE d.material_id = m.id AND u.role = 'agent' AND u.status = 'active') AS done,
      (SELECT COUNT(*) FROM material_done d JOIN users u ON u.id = d.user_id WHERE d.material_id = m.id AND u.role = 'dealer' AND u.status = 'active') AS done_shops
      FROM materials m LEFT JOIN products p ON p.id = m.product_id ${MATERIAL_ORDER}`).all(),
    db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'agent' AND status = 'active'").get(),
  ]);
  const home = homeLessons(list);
  return { list: list.map((m) => ({ ...m, on_home: home.has(m.id) })), agents: agents.n };
});

route('POST', '/api/admin/materials', { role: 'admin' }, async ({ body, log }) => {
  const x = await materialInput(body);
  const id = Number((await db.prepare('INSERT INTO materials (section, name, body, image, file, link, lang, product_id, sort, active, home, for_who, shown_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(x.section, x.name, x.body, x.image, x.file, x.link, x.lang, x.product_id, x.sort, x.active, x.home || 0, x.for_who || '', x.active ? localNow() : '')).lastInsertRowid);
  await log({ kind: 'training', what: `Added the ${SECTION_NAME[x.section]} ${x.name}`, now: x.active ? 'Shown' : 'Hidden' });
  return { id };
});

route('PUT', '/api/admin/materials/:id', { role: 'admin' }, async ({ body, params, log }) => {
  const x = await materialInput(body);
  const old = await tx(async () => {
    const was = await db.prepare('SELECT * FROM materials WHERE id = ?').get(Number(params.id));
    if (!was) throw new HttpError(404, 'This is not here any more');
    if (x.home === null) x.home = was.home;
    if (x.for_who === undefined) x.for_who = was.for_who;
    await db.prepare('UPDATE materials SET section=?, name=?, body=?, image=?, file=?, link=?, lang=?, product_id=?, sort=?, active=?, home=?, for_who=?, shown_at=? WHERE id=?')
      .run(x.section, x.name, x.body, x.image, x.file, x.link, x.lang, x.product_id, x.sort, x.active, x.home, x.for_who, was.shown_at || (x.active ? localNow() : ''), was.id);
    return was;
  });
  await dropFiles([old.image !== x.image && old.image, old.file !== x.file && old.file]);
  if (old.home !== x.home) await log({ kind: 'training', what: `${x.home === 1 ? 'Opened' : 'Closed'} the lesson ${x.name} on the home page`, now: x.home === 1 ? 'Everyone can watch it' : 'Agents only' });
  await log({ kind: 'training', what: `Changed the ${SECTION_NAME[x.section]} ${x.name}`, old: old.name === x.name ? '' : old.name, now: old.active === x.active ? '' : x.active ? 'Shown' : 'Hidden' });
  return { ok: true };
});

route('DELETE', '/api/admin/materials/:id', { role: 'admin' }, async ({ params, log }) => {
  const [old] = await db.prepare('DELETE FROM materials WHERE id = ? RETURNING *').all(Number(params.id));
  if (!old) return { ok: true };
  await dropFiles([old.image, old.file]);
  await log({ kind: 'training', what: `Deleted the ${SECTION_NAME[old.section]} ${old.name}`, now: 'Deleted' });
  return { ok: true };
});

const VIDEO_LINKS = [/^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\/?\?(?:[^#\s]*&)?v=|shorts\/|embed\/(?!videoseries)|live\/)|youtu\.be\/)([\w-]{6,})/i, /^https:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?\d/i, /\.(mp4|webm)(\?|$)/i]; // the same as TN.isVideo
// The lessons everybody can watch on the home page (a set of ids): the ones with the tick. While there is none, the first lesson with a video,
// unless the admin took a lesson off. list: in the order of the lessons.
function homeLessons(list) {
  const can = list.filter((m) => m.section === 'training' && m.active === 1 && m.for_who !== 'dealer' && VIDEO_LINKS.some((r) => r.test(m.link)));
  const ticked = can.filter((m) => m.home === 1);
  return new Set((ticked.length || list.some((m) => m.home === -1) ? ticked : can.slice(0, 1)).map((m) => m.id));
}
// Of the other lessons the home page gets the name only, never the video or the text.
route('GET', '/api/lessons', async () => {
  const list = await db.prepare("SELECT id, section, name, image, link, lang, active, home FROM materials WHERE section = 'training' AND for_who <> 'dealer' ORDER BY sort, id").all();
  const home = homeLessons(list);
  if (!home.size) return [];
  return list.filter((m) => m.active === 1).map((m) => (home.has(m.id) ? { id: m.id, name: m.name, lang: m.lang, image: m.image, link: m.link } : { id: m.id, name: m.name, lang: m.lang }));
});

// What the agents see: only what is shown, and the product only while it is in the store.
route('GET', '/api/agent/materials', { role: 'agent' }, async ({ user }) =>
  db.prepare(`SELECT m.id, m.section, m.name, m.body, m.image, m.file, m.link, m.lang, m.sort, p.id AS product_id, p.name AS product, d.at IS NOT NULL AS done
    FROM materials m LEFT JOIN products p ON p.id = m.product_id AND p.active = 1 LEFT JOIN material_done d ON d.material_id = m.id AND d.user_id = ?
    WHERE m.active = 1 AND m.for_who <> 'dealer' ${MATERIAL_ORDER}`).all(user.id));
// The lessons for a dealer shop: its owner and its staff.
route('GET', '/api/dealer/lessons', { role: 'any' }, async ({ user }) => {
  await shopTeam.scope(user);
  return db.prepare(`SELECT m.id, m.section, m.name, m.body, m.image, m.file, m.link, m.lang, m.sort, d.at IS NOT NULL AS done FROM materials m LEFT JOIN material_done d ON d.material_id = m.id AND d.user_id = ?
    WHERE m.active = 1 AND m.section = 'training' AND m.for_who <> 'agent' ${MATERIAL_ORDER}`).all(user.id);
});

const lessonDone = (not) => async ({ params, body, user }) => {
  if (not === 'agent') await shopTeam.scope(user);
  const id = Number(params.id) || 0;
  if (!(await db.prepare("SELECT 1 FROM materials WHERE id = ? AND active = 1 AND section = 'training' AND for_who <> ?").get(id, not))) throw new HttpError(404, 'This lesson is not here any more');
  if (body.done) await db.prepare('INSERT INTO material_done (material_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(id, user.id);
  else await db.prepare('DELETE FROM material_done WHERE material_id = ? AND user_id = ?').run(id, user.id);
  return { ok: true };
};
route('POST', '/api/agent/materials/:id/done', { role: 'agent' }, lessonDone('dealer'));
route('POST', '/api/dealer/lessons/:id/done', { role: 'any' }, lessonDone('agent'));

// ---------------------------------------------------------------- admin: categories
const ICONS = ['palette', 'sparkle', 'film', 'briefcase', 'globe', 'grid', 'code', 'key', 'book', 'music', 'camera', 'laptop', 'phone', 'gamepad', 'box', 'robot', 'cart', 'chart', 'megaphone'];
function slugify(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category'; }

route('GET', '/api/admin/categories', { role: 'admin' }, async () =>
  await db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS count FROM categories c ORDER BY sort, name`).all());

// The seven categories of the store (backend/src/gloma.js): what is missing, and the button that adds them.
route('GET', '/api/admin/categories/main', { role: 'admin' }, async () => {
  const { names, move, drop } = await gloma.catPlan(db);
  return { add: names, move: move.map(({ name, to }) => ({ name, to })), drop: drop.map((c) => c.name) };
});
route('POST', '/api/admin/categories/main', { role: 'admin' }, async ({ log }) => {
  const { names, move, drop } = await tx(() => gloma.applyCats(db, NOW));
  if (names.length) await log({ kind: 'products', what: `Added ${names.length} categor${names.length === 1 ? 'y' : 'ies'}`, now: names.join(', ') });
  for (const m of move) await log({ kind: 'products', what: `Changed the category of ${m.name}`, old: m.from || 'No category', now: m.to });
  for (const c of drop) await log({ kind: 'products', what: `Deleted the category ${c.name}`, now: 'Deleted, it was empty' });
  return { added: names.length, moved: move.length };
});

route('POST', '/api/admin/categories', { role: 'admin' }, async ({ body, log }) => {
  const name = str(body.name, { min: 2, max: 40, name: 'Name' });
  const icon = ICONS.includes(body.icon) ? body.icon : 'box';
  let slug = slugify(name);
  if (await db.prepare('SELECT 1 FROM categories WHERE slug=?').get(slug)) slug += '-' + crypto.randomBytes(2).toString('hex');
  const sort = (await db.prepare('SELECT COALESCE(MAX(sort),0)+1 n FROM categories').get()).n;
  const id = Number((await db.prepare('INSERT INTO categories (name, slug, icon, sort) VALUES (?,?,?,?)').run(name, slug, icon, sort)).lastInsertRowid);
  await log({ kind: 'products', what: `Added the category ${name}` });
  return { id };
});

route('PUT', '/api/admin/categories/:id', { role: 'admin' }, async ({ body, params, log }) => {
  const name = str(body.name, { min: 2, max: 40, name: 'Name' });
  const icon = ICONS.includes(body.icon) ? body.icon : 'box';
  const old = await nameOf('categories', Number(params.id));
  await db.prepare('UPDATE categories SET name=?, icon=? WHERE id=?').run(name, icon, Number(params.id));
  await log({ kind: 'products', what: 'Changed a category', old: old === name ? '' : old, now: name });
  return { ok: true };
});

route('DELETE', '/api/admin/categories/:id', { role: 'admin' }, async ({ params, log }) => {
  const name = await nameOf('categories', Number(params.id));
  const gone = await db.prepare('DELETE FROM categories WHERE id=?').run(Number(params.id));
  if (gone.changes) await log({ kind: 'products', what: `Deleted the category ${name}`, now: 'Deleted' });
  return { ok: true };
});

// ---------------------------------------------------------------- admin: orders
route('GET', '/api/admin/orders', { role: 'admin' }, async ({ query }) => {
  // Optional filters done here: status, agent (an id), and a date range (from/to as YYYY-MM-DD) so old orders can be found too.
  const conds = [];
  const args = [];
  const status = query.get('status');
  if (status) { conds.push('o.status = ?'); args.push(status); }
  if (/^\d{1,9}$/.test(query.get('agent') || '')) { conds.push('o.agent_id = ?'); args.push(Number(query.get('agent'))); }
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  if (day(query.get('from'))) { conds.push('substr(o.created_at, 1, 10) >= ?'); args.push(day(query.get('from'))); }
  if (day(query.get('to'))) { conds.push('substr(o.created_at, 1, 10) <= ?'); args.push(day(query.get('to'))); }
  const orders = await db.prepare(`SELECT o.*, ${PROFIT} AS net_profit, ${COST} AS net_cost, u.name AS agent_name, u.agent_code, u.district AS agent_district, u.parent_id AS agent_parent_id, t.name AS assigned_name
     FROM orders o LEFT JOIN users u ON u.id = o.agent_id LEFT JOIN users t ON t.id = o.assigned_to
     ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''} ORDER BY o.id DESC LIMIT 2000`).all(...args);
  const by = new Map();
  if (orders.length) {
    const ids = orders.map((o) => o.id);
    for (const it of await db.prepare('SELECT * FROM order_items WHERE order_id = ANY(?) ORDER BY id').all(ids)) {
      if (!by.has(it.order_id)) by.set(it.order_id, []);
      by.get(it.order_id).push(it);
    }
  }
  const splits = new Map();
  if (orders.length) {
    const ids = orders.map((o) => o.id);
    for (const s of await db.prepare(`SELECT oc.order_id, oc.agent_id, oc.role, oc.helper, oc.gross, oc.amount, oc.ok, CASE WHEN oc.role = 'shop' THEN COALESCE((SELECT d.name FROM shop_sales k JOIN dealer_branches b ON b.id = k.branch_id JOIN dealers d ON d.id = b.dealer_id WHERE k.order_id = oc.order_id), u.name) ELSE u.name END AS name, u.agent_code FROM ${OC} oc JOIN users u ON u.id = oc.agent_id
        WHERE oc.order_id = ANY(?) ORDER BY oc.id`).all(ids)) {
      if (!splits.has(s.order_id)) splits.set(s.order_id, []);
      splits.get(s.order_id).push(s);
    }
  }
  // Orders to confirm of a customer who already has the same plan: the admin says if it is the next payment of it.
  const again = orders.some((o) => o.status === 'awaiting_payment') ? await sameplan(orders.filter((o) => o.status === 'awaiting_payment').map((o) => o.id)) : [];
  const backs = orders.some((o) => o.refunded) ? await db.prepare('SELECT * FROM refunds WHERE order_id = ANY(?) ORDER BY id').all(orders.filter((o) => o.refunded).map((o) => o.id)) : [];
  const came = orders.some((o) => o.received !== null) ? await db.prepare('SELECT * FROM order_payments WHERE order_id = ANY(?) ORDER BY id').all(orders.filter((o) => o.received !== null).map((o) => o.id)) : [];
  const atShop = await shopSales.ofOrders(orders.map((o) => o.id));
  const counts = {};
  for (const r of await db.prepare('SELECT status, COUNT(*) n FROM orders GROUP BY status').all()) counts[r.status] = r.n;
  counts.slip = (await db.prepare("SELECT COUNT(*) n FROM orders WHERE status='awaiting_payment' AND slip != ''").get()).n;
  return {
    counts, limited: orders.length >= 2000,
    orders: orders.map((o) => {
      const { token, open_share, ...rest } = o;
      return { ...rest, shop: atShop.get(o.id) || null, pay_left: payLeft(o), link: `/order?no=${o.order_no}&t=${token}`, profit: o.net_profit, cost: o.net_cost,
        payments: came.filter((x) => x.order_id === o.id), refunds: o.refunded ? backs.filter((x) => x.order_id === o.id) : [], items: by.get(o.id) || [], splits: splits.get(o.id) || [], open: ledger.openShares(o, splits.get(o.id) || []).filter((x) => !x.given && x.amount > 0), again: again.filter((x) => x.for_order === o.id) };
    }),
  };
});

// ---------------------------------------------------------------- plans paid every month or year (rules in backend/src/subs.js)
const startPlans = (orderId) => subs.start(async (id) => await uplineFor(await agentRow(id) || {}), orderId);
const stopPlans = async (orderId, note) => db.prepare("UPDATE subs SET status = 'stopped', ended_at = ?, end_note = ? WHERE last_order_id = ? AND status = 'active'").run(localNow().slice(0, 10), note, orderId);
// Plans the customers of these orders already have: the same plan and the same phone number, in an order with only that plan.
const PHONE9 = (c) => `right(regexp_replace(${c}, '[^0-9]', '', 'g'), 9)`;
const sameplan = (orderIds) => db.prepare(`SELECT s.*, o.id AS for_order, i.id AS for_item, i.qty AS for_qty, a.name AS seller FROM orders o JOIN order_items i ON i.order_id = o.id AND i.billing IN ('month','year')
  JOIN subs s ON s.plan_id = i.plan_id AND s.billing = i.billing AND ${PHONE9('s.phone')} = ${PHONE9('o.phone')} LEFT JOIN users a ON a.id = s.seller_id
  WHERE o.id = ANY(?) AND s.ext = '' AND o.sub_id IS NULL AND (SELECT COUNT(*) FROM order_items x WHERE x.order_id = o.id) = 1 ORDER BY (s.status = 'active') DESC, s.id DESC`).all(orderIds);
// The commission of a renewal, shared between the original seller and their leaders at that time. A seller who is suspended now gets nothing: that part stays with the company.
// Your cost of n months (or years): the plan's cost now, or what the first order had when the plan is gone.
const SUB_COST = 'COALESCE(cp.cost_price, ci.unit_cost) AS cost1, COALESCE(cp.cost_free, ci.cost_free) AS free1';
const SUB_COST_FROM = 'JOIN order_items ci ON ci.id = s.item_id LEFT JOIN plans cp ON cp.id = s.plan_id';
async function renewalCost(sub, n) {
  const c = sub.cost1 !== undefined ? sub : await db.prepare(`SELECT ${SUB_COST} FROM subs s ${SUB_COST_FROM} WHERE s.id = ?`).get(sub.id);
  return { cost: c.cost1 * sub.qty * n, free: c.free1 ? 1 : 0, known: c.cost1 > 0 || !!c.free1 };
}
async function renewalSplit(sub, amount, n) {
  const st = await getSettings();
  return shareSub(sub, subs.commission(sub, amount, n, subs.commMonths(st), { pct: capPct(st, 'comm_cap_renew'), ...await renewalCost(sub, n) }));
}
// The office decided that nobody gets commission for this plan, because the agent bought it themselves (backend/src/checks.js).
const noShare = (sub) => db.prepare("SELECT 1 FROM order_checks WHERE order_id = ? AND decision = 'none'").get(sub.order_id);
// Between the original seller and the leaders they had at the first sale.
async function shareSub(sub, total) {
  const seller = await agentRow(sub.seller_id);
  if (!seller || !total || await noShare(sub)) return [];
  const first = await db.prepare('SELECT team FROM orders WHERE id = ?').get(sub.order_id);
  const levels = new Map(pj((first && first.team) || '[]', []).map((x) => [x.id, x.level]));
  return withoutGone(seller, await splitCommission(seller, total, null, { parent: await agentRow(sub.parent_id), grand: await agentRow(sub.grand_id), levels }));
}
// A seller who left gets nothing any more; the leaders do.
const withoutGone = (seller, split) => Object.assign(split.filter((x) => x.role !== 'seller' || seller.status === 'active'), { open: split.open });
// keep = the order moves to another agent, by the rules it already has.
async function saveSplit(orderId, split, keep = false) {
  const of = split.reduce((t, x) => t + x.amount, 0);
  if (!keep) await db.prepare('UPDATE orders SET policy_id = ? WHERE id = ?').run(await policyNow(), orderId);
  await db.prepare('UPDATE orders SET open_share = ? WHERE id = ?').run(split.open && split.open.length ? JSON.stringify({ of, list: split.open }) : '', orderId);
  for (const x of split) await db.prepare('INSERT INTO order_commissions (order_id, agent_id, role, amount) VALUES (?,?,?,?)').run(orderId, x.agent_id, x.role, x.amount);
  return split.reduce((t, x) => t + x.amount, 0);
}
// One payment moved the plan on by n months (or years). A plan that was stopped, or fromToday, starts counting from today again.
async function planPaid(sub, n, orderId, price, fromToday, day = localNow().slice(0, 10)) {
  const next = { ...sub, cycles: sub.cycles + n };
  if (fromToday || sub.status !== 'active') Object.assign(next, { anchor_at: day, anchor_cycles: sub.cycles });
  next.next_at = subs.nextAt(next);
  await db.prepare("UPDATE subs SET cycles=?, anchor_at=?, anchor_cycles=?, next_at=?, price=?, qty=?, was_plan='', status='active', ended_at='', end_note='', last_order_id=? WHERE id=?")
    .run(next.cycles, next.anchor_at, next.anchor_cycles, next.next_at, price, sub.qty, orderId, sub.id);
  return next;
}
// An order from the shop that is the next payment of a plan the customer already has. Nothing was earned for it yet, so its commission is written anew.
async function orderIsRenewal(o, sub) {
  sub.qty = sub.for_qty;
  const list = o.asked || o.total; // a discount is for this payment only, the plan keeps its price
  const split = await renewalSplit(sub, list, 1);
  await db.prepare('DELETE FROM order_commissions WHERE order_id = ?').run(o.id);
  await db.prepare('DELETE FROM shop_sales WHERE order_id = ?').run(o.id); // the next payment of a plan belongs to its first seller
  const total = await saveSplit(o.id, split);
  await db.prepare('UPDATE orders SET sub_id=?, sub_cycle=?, agent_id=?, total_commission=?, price_before=\'\' WHERE id=?').run(sub.id, sub.cycles + 1, sub.seller_id, total, o.id);
  await db.prepare('UPDATE order_items SET unit_commission=? WHERE id=?').run(Math.round(total / sub.for_qty), sub.for_item);
  await planPaid(sub, 1, o.id, list);
}

// ---------------------------------------------------------------- reminders before the next payment (rules in backend/src/remind.js)
// One email and one SMS for one plan. Counts as sent when at least one of them went out.
async function sendReminder(sub) {
  const s = await getSettings();
  const store = s.store_name || 'Store';
  const first = await db.prepare('SELECT order_no FROM orders WHERE id = ?').get(sub.order_id);
  const plan = `${sub.product_name}${sub.plan_name ? ` ${PLAN_ONLY(sub.plan_name)}` : ''}${sub.qty > 1 ? ` x${sub.qty}` : ''}`;
  const amount = await rupees(sub.price);
  const day = remind.dayText(sub.next_at);
  const late = sub.next_at < localNow().slice(0, 10);
  const is = late ? 'was due on' : 'is due on';
  const shortDay = new Date(`${sub.next_at}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const contact = s.whatsapp ? `WhatsApp +${s.whatsapp.replace(/^0/, '94')}` : s.contact_phone || s.hotline || '';
  const how = `Pay by bank transfer, write ${first.order_no} as the reference, and send us the slip${contact ? ` (${contact})` : ''}.`;
  const mobile = lkMobile(sub.phone);
  const byMail = mail.mailStatus().configured && isEmail(sub.email || '');
  const bySms = s.remind_by !== 'email' && sms.smsStatus().configured && !!mobile;
  const email = async () => {
    const e = mail.esc;
    return mail.sendMail({ to: sub.email, fromName: store, subject: `${late ? 'Payment is late' : 'Payment reminder'}: ${plan}, ${day} | ${store}`,
      text: `Hi ${sub.customer_name},\n\nYour next payment for ${plan} ${is} ${day}.\nAmount: ${amount}\n\n${how}${s.bank_details ? `\n\n${s.bank_details}` : ''}\n\nIf you already paid, you can ignore this message.`,
      html: mail.layout(store, late ? 'Your payment is late' : 'Your next payment', mail.p(`Hi ${e(sub.customer_name.split(' ')[0])}, your next payment for <b>${e(plan)}</b> ${is} <b>${e(day)}</b>.`)
        + mail.p(`Amount: <b>${e(amount)}</b>`) + mail.p(e(how))
        + (s.bank_details ? `<div style="background:#f3f4f6;border-radius:10px;padding:12px 14px;margin:0 0 12px;font-size:14px;white-space:pre-line">${e(s.bank_details)}</div>` : '')
        + mail.p('If you already paid, you can ignore this message.')) });
  };
  const text = async () => {
    // Letters that are not in the SMS alphabet would make it cost more, so those names are left out.
    const cost = plainSms(amount) ? amount : `Rs. ${Number(sub.price).toLocaleString('en-US')}`;
    const bank = plainSms(s.bank_details || '') && s.bank_details ? `Bank: ${s.bank_details.replace(/\s*\n\s*/g, ', ')}` : '';
    const other = byMail ? 'Bank details: see our email' : 'Call us for the bank details';
    const names = [...new Set([plainSms(plan) ? plan : 'your plan', 'your plan'])];
    const ways = names.flatMap((name) => [bank, other].filter(Boolean).map((b) => `${cost} for ${name} ${is} ${shortDay}.\n${b}\nReference: ${first.order_no}`));
    return sms.sendSms(mobile, await smsLetter(...ways));
  };
  const [em, sm] = await Promise.all([byMail ? email() : null, bySms ? text() : null]);
  const errors = [em && !em.sent && `Email: ${em.error}`, sm && !sm.sent && `SMS: ${sm.error}`].filter(Boolean);
  if (!em && !sm) errors.push(mail.mailStatus().configured || sms.smsStatus().configured ? 'No email address or mobile number that can be used' : 'Email and SMS are both off');
  return { email: !!(em && em.sent), sms: !!(sm && sm.sent), sent: !!((em && em.sent) || (sm && sm.sent)), error: errors.join('. ') };
}
// Take the plan first, then send. Returns null when another run already took it.
async function remindOne(sub, key) {
  const now = await remind.claim(sub, key, localNow());
  if (!now) return null;
  let r;
  try { r = await sendReminder(now); } catch (e) { console.error('Reminder failed:', e.message); await problems.note('job', { error: e, where: 'Payment reminder' }); r = { sent: false, error: 'The reminder could not be sent' }; }
  if (!r.sent) await remind.giveBack(sub, key, r.error);
  else if (r.error) await db.prepare('UPDATE subs SET remind_error = ? WHERE id = ?').run(r.error, sub.id);
  return r;
}
// All reminders of today, five at a time. The host stops a request after 30 seconds, so no new ones start after 15; the next run sends the rest.
async function remindAll() {
  await tx(() => startPlans());
  const today = localNow().slice(0, 10);
  const times = remind.timesOf(await getSettings());
  const list = await remind.due(today, times);
  const out = { at: localNow(), sent: 0, emails: 0, texts: 0, failed: 0, left: 0 };
  const stop = Date.now() + 15000;
  let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < list.length && Date.now() < stop) {
      const sub = list[i++];
      const r = await remindOne(sub, remind.dueKey(sub, today, times));
      if (!r) continue;
      if (r.sent) out.sent++; else out.failed++;
      if (r.email) out.emails++;
      if (r.sms) out.texts++;
    }
  }));
  out.left = list.length - i;
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('remind_last', JSON.stringify(out));
  return out;
}
const remindText = (r) => `${r.sent} sent (${r.emails} email, ${r.texts} SMS)${r.failed ? `, ${r.failed} failed` : ''}${r.left ? `, ${r.left} left for the next run` : ''}`;
route('GET', '/api/cron/reminders', async ({ req, log }) => {
  if (!remind.allowed(req)) throw new HttpError(401, 'Not allowed');
  await events.retryAll().catch((e) => { console.error('Waiting events:', e.message); return problems.note('job', { error: e, where: 'Waiting events' }); });
  await problems.tidy();
  const leadMails = await leads.warn().catch((e) => { console.error('Lead emails:', e.message); return problems.note('job', { error: e, where: 'Lead emails' }).then(() => 0); });
  if (leadMails) await log({ user: null, who: 'SmartTime, by itself', kind: 'orders', what: 'Emails to agents: 2 days left for a customer', now: `${leadMails} sent` });
  const r = await remindAll();
  if (r.sent || r.failed) await log({ user: null, who: 'SmartTime, by itself', kind: 'orders', what: 'Payment reminders to customers', now: remindText(r) });
  return r;
});
// ---------------------------------------------------------------- errors of the site (backend/src/problems.js)
problems.setup({ on: () => sec.alertOn('alert_errors'), send: emailAdmins });
mail.hooks.failed = (why) => problems.note('mail', { what: why, where: 'Gmail' });
sms.hooks.failed = (why) => problems.note('sms', { what: why, where: 'Dialog' });
// For a watcher outside (UptimeRobot): 200 when the site and its database answer.
for (const m of ['GET', 'HEAD']) route(m, '/api/health', async () => { await db.prepare('SELECT 1 AS ok').get(); return { ok: true }; });
// From frontend/js/watch.js, without sign-in. What comes in is only text: it is cleaned, cut and counted.
route('POST', '/api/problems', { bodyLimit: 4096 }, async ({ req, body }) => {
  const what = typeof body.what === 'string' ? body.what : '';
  const page = /^\/[a-z]{0,20}$/.test(body.page) ? body.page : '';
  const file = /^\/[\w./-]{0,60}$/.test(body.file) ? body.file : '';
  if (!what || !page || !await sec.countTry('problem', clientIp(req), { max: 10 })) return { ok: true };
  await problems.note('browser', { what, where: `Page ${page}`, detail: file ? `${file}:${Math.trunc(Number(body.line)) || 0}` : '', device: sec.deviceName(req) });
  return { ok: true };
});
route('GET', '/api/admin/problems', { role: 'admin' }, async () => ({ mail_on: mail.mailStatus().configured, alert_on: await sec.alertOn('alert_errors'), health: `${mail.siteUrl()}/api/health`,
  list: await db.prepare(`SELECT id, kind, what, spot, detail, device, n, back, fixed, mail_ms > 0 AS told, first_at, last_at, ${problems.OPEN} AS open FROM problems ORDER BY fixed, last_ms DESC LIMIT 100`).all() }));
route('PUT', '/api/admin/problems/:id', { role: 'admin' }, async ({ params, body, log }) => {
  if (typeof body.fixed !== 'boolean') throw bad('Choose fixed or not');
  const p = await db.prepare('UPDATE problems SET fixed = ? WHERE id = ? RETURNING what').get(body.fixed ? 1 : 0, Number(params.id) || 0);
  if (!p) throw new HttpError(404, 'Error not found');
  await log({ kind: 'settings', what: body.fixed ? 'Marked an error as fixed' : 'Opened an error again', now: p.what });
  return { ok: true };
});
route('POST', '/api/admin/problems/test', { role: 'admin' }, async ({ user }) => {
  if (!mail.mailStatus().configured) throw bad('Email is not set up yet');
  const store = await storeName();
  const text = 'This is only a test. When something breaks on the site, an email like this comes to every admin.';
  const out = await mail.sendMail({ to: user.email, fromName: store, subject: `Test: error emails work | ${store}`, text, html: mail.layout(store, 'Error emails work', mail.p(text)) });
  if (!out.sent) throw bad(out.error);
  return { to: user.email };
});

// ---------------------------------------------------------------- the test site (backend/src/test-site.js)
// Called like the buttons on the site, so the test data goes through the same rules as real orders.
const press = (method, pattern, x) => routes.find((r) => r.method === method && r.pattern === pattern).handler({ params: {}, query: new URLSearchParams(), body: {}, ...x });
const onlyTest = async () => {
  if (!testSite.on() || (await getSettings()).site_kind !== 'test') throw new HttpError(404, 'Not found');
};
async function testChecks() {
  const sale = pj((await getSettings()).test_orders, {});
  const paid = async (id) => (await db.prepare('SELECT amount FROM order_commissions WHERE order_id = ? ORDER BY amount DESC').all(id)).map((x) => x.amount);
  const out = [];
  for (const s of [...testSite.SALES, { key: 'renewal', title: 'OnlineXco Basic, second month', want: [210, 60, 30] }]) if (sale[s.key]) out.push({ title: s.title, want: s.want, got: await paid(sale[s.key]) });
  const left = async (id) => (await db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM ledger WHERE order_id = ?').get(id)).n;
  if (sale.back) out.push({ title: 'Normal Website, all money given back', want: [0], got: [await left(sale.back)] });
  if (sale.half) out.push({ title: 'Normal Website, half given back', want: [1500], got: [await left(sale.half)] });
  return out.map((x) => ({ ...x, ok: String(x.want) === String(x.got) }));
}
route('GET', '/api/admin/test', { role: 'admin' }, async () => {
  await onlyTest();
  const s = await getSettings();
  return { emails: testSite.emails(), filled_at: s.test_filled || '', checks: await testChecks(),
    people: await db.prepare("SELECT name, email, agent_code, level, status, district FROM users WHERE email IN ('manager@test.example','agent1@test.example','partner1-1@test.example','manager-kandy@test.example','waiting@test.example','suspended@test.example') ORDER BY status = 'active' DESC, district, level").all() };
});
// Deletes everything on the test site except its admins and settings, and makes the test data again.
let filling = false;
route('POST', '/api/admin/test/fill', { role: 'admin' }, async ({ req, res, user, log }) => {
  await onlyTest();
  if (filling) throw bad('It is being made right now. Wait a moment.');
  filling = true;
  testSite.setQuiet(true);
  try {
    const list = testSite.people();
    const hash = hashPassword(testSite.password());
    await tx(async () => {
      const keep = {};
      for (const [t, sql] of [['users', "SELECT * FROM users WHERE role = 'admin'"], ['sessions', "SELECT s.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.role = 'admin'"]]) keep[t] = await db.prepare(sql).all();
      await db.exec(`TRUNCATE ${ALL_TABLES.filter((t) => t !== 'settings').join(', ')} RESTART IDENTITY CASCADE`);
      for (const t of ['users', 'sessions']) await db.prepare(`INSERT INTO ${t} SELECT * FROM json_populate_recordset(NULL::${t}, ?::json)`).run(JSON.stringify(keep[t]));
      await db.exec("SELECT setval(pg_get_serial_sequence('users', 'id'), (SELECT MAX(id) FROM users))");
      for (const level of [1, 2, 3]) {
        await db.prepare(`INSERT INTO users (role, name, email, phone, city, district, password_hash, status, agent_code, level, parent_id)
          SELECT 'agent', x.name, x.email, x.phone, x.city, x.district, ?, x.status, x.code, x.level, p.id
          FROM json_to_recordset(?::json) AS x(name text, email text, phone text, city text, district text, status text, code text, level int, parent text) LEFT JOIN users p ON p.email = x.parent`)
          .run(hash, JSON.stringify(list.filter((p) => p.level === level)));
      }
      await db.prepare("DELETE FROM settings WHERE key IN ('test_orders', 'test_filled')").run();
      await db.prepare("INSERT INTO settings (key, value) VALUES ('bank_details', 'TEST BANK, account 000 000 000 (do not pay)') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run();
      await db.prepare("INSERT INTO settings (key, value) VALUES ('questions', '[]') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run();
    });
    const by = (x) => ({ req, res, user, log, ...x });
    await press('POST', '/api/admin/products/gloma', by({}));
    await db.prepare("UPDATE products SET active = 1 WHERE code = 'ONLINEXCO'").run();
    const seller = await db.prepare("SELECT * FROM users WHERE email = 'partner1-1@test.example'").get();
    let n = 0;
    const buy = async (code, plan) => {
      const pl = await db.prepare('SELECT pl.id FROM plans pl JOIN products p ON p.id = pl.product_id WHERE p.code = ? AND pl.code = ?').get(code, plan);
      n++;
      const o = await press('POST', '/api/orders', by({ user: seller, body: { agree: true, customer: { name: `Test Customer ${n}`, phone: `07110000${String(n).padStart(2, '0')}`, email: `customer${n}@test.example` },
        items: [{ plan_id: pl.id, qty: 1, requirements: 'Made-up test order' }] } }));
      return (await db.prepare('SELECT id, total FROM orders WHERE order_no = ?').get(o.order_no));
    };
    const change = (id, body) => press('PUT', '/api/admin/orders/:id', by({ params: { id: String(id) }, body }));
    const sold = async (code, plan) => {
      const o = await buy(code, plan);
      if ((await change(o.id, { action: 'confirm_payment' })).status !== 'delivered') await change(o.id, { action: 'deliver', delivery_note: 'Test delivery' });
      return o;
    };
    const ids = {};
    for (const s of testSite.SALES) ids[s.key] = (await sold(s.code, s.plan)).id;
    const sub = await db.prepare('SELECT * FROM subs ORDER BY id LIMIT 1').get();
    ids.renewal = (await press('POST', '/api/admin/subs/:id/pay', by({ params: { id: String(sub.id) }, body: { cycle: sub.cycles + 1, amount: 2999, ref: 'TEST-2' } }))).id;
    for (const [key, part] of [['back', 1], ['half', 2]]) {
      const o = await sold('WEB-NORMAL', 'NORMAL');
      await press('POST', '/api/admin/orders/:id/refund', by({ params: { id: String(o.id) }, body: { amount: o.total / part, reason: 'Test refund' } }));
      ids[key] = o.id;
    }
    await buy('WEB-3D', '3D'); // waits for its payment
    for (const [k, v] of [['test_orders', JSON.stringify(ids)], ['test_filled', (await db.prepare(`SELECT ${NOW} AS t`).get()).t]]) await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(k, v);
    return { ok: true, people: list.length, checks: await testChecks() };
  } finally { filling = false; testSite.setQuiet(false); }
});

// ---------------------------------------------------------------- backups (backend/src/backup.js)
// Every night: a locked copy of all tables, put back in a test, and sent to the store's own Gmail. So it is not only where the live data is.
const BACKUP_MAIL_MAX = 17 * 1024 * 1024; // Gmail takes 25 MB, and an attachment grows by a third
const backupTo = () => mail.mailStatus().from;
const backupReady = () => { if (!backup.ready()) throw bad('Add BACKUP_KEY in Vercel first. The Backup page shows how.'); };
let backupBusy = false;
async function makeBackup({ how, who }) {
  if (backupBusy) throw bad('A backup is being made right now. Wait a minute.');
  backupBusy = true;
  const store = await storeName();
  const row = { ok: 0, size: 0, rows: 0, sent: '', error: '' };
  let buf = null;
  try {
    buf = await backup.whole(backup.seal(backup.lines({ store })));
    row.size = buf.length;
    row.rows = (await backup.test(backup.open(buf))).rows;
    row.ok = 1;
  } catch (e) {
    console.error('Backup:', e);
    row.error = `The backup could not be made or tested: ${String(e.message).slice(0, 200)}`;
  } finally { backupBusy = false; }
  const at = localNow();
  if (row.ok && how !== 'download') {
    const lines = [`${row.rows} rows, ${Math.max(1, Math.round(row.size / 1024))} KB. It was put back in a test, and every row was the same.`,
      `The file is locked. It opens only with your backup key (key ${backup.keyId()}). Without the key nobody can read it, not even you.`,
      'Photos and videos are not in it. Download them now and then on the Backup page.', 'Keep this email. To get the shop back from it, see "Getting the shop back" in README.md.'];
    const out = !mail.mailStatus().configured ? { error: 'Email is not set up, so the backup has nowhere to go' }
      : row.size > BACKUP_MAIL_MAX ? { error: 'The backup is too big for an email. Download it on the Backup page' }
        : await mail.sendMail({ to: backupTo(), fromName: store, subject: `Backup ${at.slice(0, 10)} | ${store}`, text: lines.join('\n\n'),
          html: mail.layout(store, `Backup of ${at.slice(0, 10)}`, lines.map((l) => mail.p(mail.esc(l))).join('')), attachments: [{ filename: backup.fileName(at), content: buf, contentType: 'application/octet-stream' }] });
    if (out.sent) row.sent = backupTo(); else row.error = out.error;
  }
  await db.prepare('INSERT INTO backups (how, ok, size, row_count, key_id, sent_to, error, who, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(how, row.ok, row.size, row.rows, backup.keyId(), row.sent, row.error, who, at);
  await db.prepare('DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY id DESC LIMIT 100)').run();
  return { ...row, at, buf };
}
// '' = fine, 'off' = no key yet, 'failed' = the last try went wrong, 'late' = no good one that left the server in the last 2 days.
async function backupState() {
  if (!backup.ready()) return 'off';
  const last = await db.prepare('SELECT error FROM backups ORDER BY id DESC LIMIT 1').get();
  if (last && last.error) return 'failed';
  return await db.prepare("SELECT 1 FROM backups WHERE ok = 1 AND error = '' AND how <> 'photos' AND created_at >= ? LIMIT 1").get(ledger.addDays(localNow().slice(0, 10), -2)) ? '' : 'late';
}
route('GET', '/api/cron/backup', async ({ req, log }) => {
  if (!remind.allowed(req)) throw new HttpError(401, 'Not allowed');
  // Once a night the agents' balances are checked too. A difference shows in Errors, which emails the admins.
  try {
    const b = await balance.check(syncLedger);
    if (!b.ok) await problems.note('job', { what: "The agents' balances are not the same as the orders and payouts", where: 'Balance check (Payouts, Balance check)', detail: `${b.problems.length} problems, ${b.agents.filter((x) => x.diff).length} agents` });
  } catch (e) { await problems.note('job', { error: e, where: 'Balance check' }); }
  if (!backup.ready()) return { off: true };
  const r = await makeBackup({ how: 'daily', who: 'SmartTime, by itself' });
  if (r.error) {
    await log({ user: null, who: 'SmartTime, by itself', kind: 'settings', what: 'The daily backup failed', now: r.error, level: 'bad' });
    await emailAdmins('The backup failed', 'The daily backup failed', mail.p(mail.esc(r.error)) + mail.button(`${mail.siteUrl()}/admin#backup`, 'Open Backup'), `${r.error}\n${mail.siteUrl()}/admin#backup`);
  }
  return { ok: !r.error, rows: r.rows, size: r.size };
});
route('GET', '/api/admin/backups', { role: 'admin' }, async () => ({ ready: backup.ready(), key_id: backup.keyId(), auto: remind.automatic(), to: mail.mailStatus().configured ? backupTo() : '', state: await backupState(),
  list: await db.prepare('SELECT id, how, ok, size, row_count AS rows, key_id, sent_to, error, who, created_at FROM backups ORDER BY id DESC LIMIT 30').all() }));
route('POST', '/api/admin/backups', { role: 'admin' }, async ({ user, log }) => {
  backupReady();
  const r = await makeBackup({ how: 'hand', who: user.name });
  await log({ kind: 'settings', what: r.error ? 'A backup failed' : 'Made a backup', now: r.error || `${r.rows} rows, sent to ${r.sent}`, level: r.error ? 'bad' : '' });
  if (r.error) throw bad(r.error);
  return { rows: r.rows, size: r.size, sent_to: r.sent };
});
// The file itself, for the admin's own PC. With photos it is sent piece by piece while it is made, so it is not tested here.
route('POST', '/api/admin/backups/download', { role: 'admin' }, async ({ body, user, req, res, log }) => {
  await askPassword(req, user, body.password);
  backupReady();
  const files = body.files === true;
  const at = localNow();
  const headers = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${backup.fileName(at)}"` };
  const made = files ? null : await makeBackup({ how: 'download', who: user.name });
  if (made && made.error) throw bad(made.error);
  await log({ kind: 'settings', what: `Downloaded a backup${files ? ' with photos' : ''}`, level: 'warn' });
  await alertAdmins('', req, `${user.name} downloaded a backup`, [['What', files ? 'All data and photos' : 'All data']], 'The file is locked with the backup key. If this was not you or your team, change the passwords.');
  if (backupBusy) throw bad('A backup is being made right now. Wait a minute.');
  backupBusy = files;
  try {
    let size = 0;
    const source = files ? backup.seal(backup.lines({ store: await storeName(), files: { base: FILE_BASE, list: listFiles } })) : [made.buf];
    res.writeHead(200, headers);
    for await (const x of source) {
      if (res.destroyed) return undefined;
      for (let i = 0; i < x.length; i += 1048576) if (!res.write(x.subarray(i, i + 1048576))) await Promise.race([once(res, 'drain'), once(res, 'close')]);
      size += x.length;
    }
    if (files) await db.prepare("INSERT INTO backups (how, ok, size, key_id, who, created_at) VALUES ('photos', 1, ?, ?, ?, ?)").run(size, backup.keyId(), user.name, at);
    res.end();
  } finally { if (files) backupBusy = false; }
});

route('POST', '/api/admin/subs/remind', { role: 'admin' }, async ({ log }) => {
  if (!remind.timesOf(await getSettings()).length) throw bad('Reminders are off. Turn them on in Settings.');
  const r = await remindAll();
  if (r.sent || r.failed) await log({ kind: 'orders', what: 'Payment reminders to customers', now: remindText(r) });
  return r;
});
// One customer, also when the payment is late or the reminders are off.
route('POST', '/api/admin/subs/:id/remind', { role: 'admin' }, async ({ params, log }) => {
  const sub = await db.prepare('SELECT * FROM subs WHERE id = ?').get(Number(params.id));
  if (!sub || sub.status !== 'active') throw new HttpError(404, 'This plan is not running');
  notExt(sub);
  const today = localNow().slice(0, 10);
  if (sub.remind_at.startsWith(today)) throw bad(`${sub.customer_name} already got a reminder today`);
  const r = await remindOne(sub, remind.dueKey(sub, today, remind.timesOf(await getSettings())) || `${sub.next_at}:hand`);
  if (!r) throw bad(`${sub.customer_name} already got a reminder today`);
  if (!r.sent) throw bad(`Nothing was sent. ${r.error}`);
  await log({ kind: 'orders', what: `Payment reminder to ${sub.customer_name}`, now: [r.email && 'email', r.sms && 'SMS'].filter(Boolean).join(' and ') });
  return { ...r, who: sub.customer_name };
});

const planState = (x, today) => (x.status !== 'active' ? 'stopped' : x.ext_state === 'failed' || x.next_at < today ? 'overdue' : x.next_at <= ledger.addDays(today, 7) ? 'soon' : 'active');
route('GET', '/api/admin/subs', { role: 'admin' }, async () => {
  await tx(() => startPlans());
  const today = localNow().slice(0, 10);
  const limit = subs.commMonths(await getSettings());
  const [rows, orders] = await Promise.all([
    db.prepare(`SELECT s.*, o.order_no, a.name AS seller, a.agent_code, a.status AS seller_status, ${SUB_COST} FROM subs s ${SUB_COST_FROM} JOIN orders o ON o.id = s.order_id LEFT JOIN users a ON a.id = s.seller_id
      ORDER BY (s.status = 'active') DESC, s.next_at, s.id LIMIT 2000`).all(),
    db.prepare(`SELECT o.sub_id, o.order_no, o.total, o.refunded, o.paid_at, o.status, ${COMM} AS commission FROM orders o WHERE o.sub_id IS NOT NULL ORDER BY o.id DESC`).all(),
  ]);
  const by = new Map();
  for (const o of orders) by.set(o.sub_id, [...(by.get(o.sub_id) || []), o]);
  const st = await getSettings();
  const times = remind.timesOf(st);
  return { today, months: limit, cap: capPct(st, 'comm_cap_renew'),
    remind: { when: times.length ? remind.TIMES[st.remind_days] : '', auto: remind.automatic(), mail: mail.mailStatus().configured, sms: st.remind_by !== 'email' && sms.smsStatus().configured,
      due: rows.filter((x) => remind.isDue(x, today, times)).length, last: pj(st.remind_last, null) },
    subs: rows.map((x) => ({
    remind_at: x.remind_for.startsWith(`${x.next_at}:`) ? x.remind_at.slice(0, 10) : '', remind_error: x.remind_error,
    cost: x.cost1 * x.qty, cost_known: x.cost1 > 0 || !!x.free1,
    ext: x.ext, id: x.id, order_no: x.order_no, customer_name: x.customer_name, phone: x.phone, product_name: x.product_name, plan_name: x.plan_name, billing: x.billing, qty: x.qty, price: x.price,
    seller: x.seller || '', agent_code: x.agent_code || '', seller_off: x.seller_status !== 'active', start_at: x.start_at, next_at: x.next_at, cycles: x.cycles, plan_id: x.plan_id, was_plan: x.was_plan, state: planState(x, today), ended_at: x.ended_at, end_note: x.end_note,
    renew_type: x.renew_type, renew_value: x.renew_value, left: limit ? subs.paidCycles(x, 1e6, limit) : null, payments: by.get(x.id) || [] })) };
});

// A payment for a plan is an order of its own. The service goes on, so it is delivered at once and the refund days count from then. Call inside tx().
async function renewalOrder(sub, n, amount, { note = '', at = localNow(), fromToday = false }) {
  const first = await db.prepare('SELECT * FROM orders WHERE id = ?').get(sub.order_id);
  const item = await db.prepare('SELECT * FROM order_items WHERE id = ?').get(sub.item_id);
  const { cost, free } = await renewalCost(sub, n);
  const split = await renewalSplit(sub, amount, n);
  const total = split.reduce((t, x) => t + x.amount, 0);
  const no = await newOrderNo();
  const id = Number((await db.prepare(`INSERT INTO orders (order_no, token, agent_id, customer_name, phone, email, notes, payment_method, subtotal, total, total_cost, total_commission, status, created_at, updated_at, paid_at, delivered_at, sub_id, sub_cycle)
    VALUES (?,?,?,?,?,?,?,'bank',?,?,?,?,'delivered',?,?,?,?,?,?)`).run(no, crypto.randomBytes(16).toString('hex'), sub.seller_id, sub.customer_name, sub.phone, sub.email,
    `Renewal of ${first.order_no}${note ? `\n${note}` : ''}`, amount, amount, cost, total, at, at, at, at, sub.id, sub.cycles + 1)).lastInsertRowid);
  await db.prepare(`INSERT INTO order_items (order_id, product_id, plan_id, product_name, plan_name, image, icon, type, delivery_mode, qty, unit_price, unit_cost, cost_free, cost_units, unit_commission, billing)
    VALUES (?,?,?,?,?,?,?,?,'manual',1,?,?,?,?,?,?)`).run(id, sub.product_id, sub.plan_id, sub.product_name, subs.planLabel(sub, n), item.image, item.icon, item.type, amount, cost, free, sub.qty * n, total, sub.billing);
  await saveSplit(id, split);
  await markSale(id, { from: sub });
  const next = await planPaid(sub, n, id, Math.round(amount / n), fromToday, at.slice(0, 10));
  return { id, order_no: no, commission: total, next };
}
// The payments of this plan are made in another product, which sends them here by itself (backend/src/events.js).
const notExt = (sub) => { if (sub && sub.ext) throw bad(`${sub.product_name} sends the payments and changes of this plan by itself. Nothing has to be done here.`); };
route('POST', '/api/admin/subs/:id/pay', { role: 'admin' }, async ({ params, body, log }) => {
  const n = int(body.n ?? 1, { min: 1, max: 12, name: 'How many' });
  const amount = int(body.amount, { min: 1, name: 'Amount' });
  const ref = str(body.ref, { max: 60, name: 'Bank reference' });
  const out = await tx(async () => {
    const sub = await db.prepare('SELECT * FROM subs WHERE id = ?').get(Number(params.id));
    if (!sub) throw new HttpError(404, 'Plan not found');
    notExt(sub);
    // Pressed twice, or saved in another window: the same month is never paid two times.
    if (Number(body.cycle) !== sub.cycles + 1) throw bad('A payment for this plan was saved a moment ago. Open it again to see it.');
    const { id, order_no: no, commission: total, next } = await renewalOrder(sub, n, amount, { note: ref && `Bank reference: ${ref}`, fromToday: body.from_today === true });
    await syncLedger(id);
    return { ok: true, id, order_no: no, commission: total, next_at: next.next_at, who: sub.customer_name, plan: `${sub.product_name}, ${subs.planLabel(sub, n)}` };
  });
  await log({ kind: 'orders', what: `Renewal paid by ${out.who}: ${out.plan}`, now: `${await rupees(amount)}, order ${out.order_no}` });
  const em = await orderEmail(out.id, 'renewed', 0, out.next_at);
  return { ...out, emailed: em.sent, email_error: !em.sent && mail.mailStatus().configured ? em.error : undefined };
});

// Move a customer to another plan of the same product that is paid in the same way (Basic -> Standard).
//   next  the new price starts with the next payment; until then they keep the old plan (was_plan). No money moves.
//   now   the new plan starts today and the next payment day stays. If the customer paid the difference, that is an order of its own,
//         with the renewal commission of the new plan. Commission comes only from money that was paid.
const PLAN_ONLY = (s) => s.replace(/, 1 (month|year)$/, '');
async function planChoices(sub) {
  const today = localNow().slice(0, 10);
  const seller = await agentRow(sub.seller_id);
  const ovs = await overridesFor(seller && seller.id);
  const st = await getSettings();
  const old = await renewalCost(sub, 1);
  const none = await noShare(sub);
  const { days, part } = subs.restOf(sub, today);
  const list = sub.product_id ? await db.prepare('SELECT * FROM plans WHERE product_id = ? AND billing = ? AND id IS DISTINCT FROM ? ORDER BY sort, id').all(sub.product_id, sub.billing, sub.plan_id) : [];
  return { days, late: sub.next_at < today, plans: list.map((pl) => {
    const pr = priceFor(pl, seller, ovs.get(pl.id));
    const [renew_type, renew_value] = none ? ['percent', 0] : seller ? subs.renewRule(pl, pr.price, pr.full, priceFor({ ...pl, price: pr.price }, { commission_rate: null }).commission) : [pl.renew_type, pl.renew_value];
    const price = pr.price * sub.qty;
    const known = costKnown(pl) && old.known;
    return { id: pl.id, name: pl.name, full_name: paidPlanName(pl), price, active: !!pl.active, renew_type, renew_value, known,
      diff: Math.max(0, Math.round((price - sub.price) * part)), cost: known ? Math.max(0, Math.round((pl.cost_price * sub.qty - old.cost) * part)) : 0,
      // The renewal rate in %, 0 when the months with commission are over. The limit is % after the cost.
      rate: !seller || !subs.paidCycles({ ...sub, cycles: sub.cycles - 1 }, 1, subs.commMonths(st)) ? 0 : renew_type === 'fixed' ? renew_value / pr.price * 100 : renew_value, cap: capPct(st, 'comm_cap_renew') };
  }) };
}
const changeCommission = (p, amount) => Math.max(0, Math.min(amount, Math.round(amount * p.rate / 100), p.cap && p.known ? Math.floor((amount - p.cost) * p.cap / 100) : amount));
// Changes the plan; p = one of planChoices(). Money that was paid for it becomes an order. Call inside tx().
async function changeOrder(sub, p, { now, amount, note = '', at = localNow() }) {
  const oldName = PLAN_ONLY(sub.plan_name), newName = PLAN_ONLY(p.full_name);
  let order = null;
  if (amount) {
    const first = await db.prepare('SELECT * FROM orders WHERE id = ?').get(sub.order_id);
    const item = await db.prepare('SELECT * FROM order_items WHERE id = ?').get(sub.item_id);
    const split = await shareSub(sub, changeCommission(p, amount));
    const total = split.reduce((t, x) => t + x.amount, 0);
    const no = await newOrderNo();
    const id = Number((await db.prepare(`INSERT INTO orders (order_no, token, agent_id, customer_name, phone, email, notes, payment_method, subtotal, total, total_cost, total_commission, status, created_at, updated_at, paid_at, delivered_at, sub_id, sub_cycle, sub_change)
      VALUES (?,?,?,?,?,?,?,'bank',?,?,?,?,'delivered',?,?,?,?,?,?,1)`).run(no, crypto.randomBytes(16).toString('hex'), sub.seller_id, sub.customer_name, sub.phone, sub.email,
      `Plan change of ${first.order_no}${note ? `\n${note}` : ''}`, amount, amount, p.cost, total, at, at, at, at, sub.id, sub.cycles)).lastInsertRowid);
    // With an unknown cost the line has no plan: Missing costs then asks for the cost of this change, not of a whole month.
    await db.prepare(`INSERT INTO order_items (order_id, product_id, plan_id, product_name, plan_name, image, icon, type, delivery_mode, qty, unit_price, unit_cost, cost_free, unit_commission, billing)
      VALUES (?,?,?,?,?,?,?,?,'manual',1,?,?,?,?,?)`).run(id, sub.product_id, p.known ? p.id : null, sub.product_name, `${oldName} → ${newName}`, item.image, item.icon, item.type, amount, p.cost, p.known && !p.cost ? 1 : 0, total, sub.billing);
    await saveSplit(id, split);
    await markSale(id, { from: sub });
    await syncLedger(id);
    order = { id, order_no: no, commission: total };
  }
  // Changed again before the next payment: they still have the plan they paid for.
  const had = sub.was_plan || oldName;
  const was = now || had === newName ? '' : had;
  await db.prepare('UPDATE subs SET plan_id=?, plan_name=?, price=?, renew_type=?, renew_value=?, was_plan=? WHERE id=?').run(p.id, p.full_name, p.price, p.renew_type, p.renew_value, was, sub.id);
  return order;
}
route('GET', '/api/admin/subs/:id/plans', { role: 'admin' }, async ({ params }) => {
  const sub = await db.prepare('SELECT * FROM subs WHERE id = ?').get(Number(params.id));
  if (!sub) throw new HttpError(404, 'Plan not found');
  return await planChoices(sub);
});
route('POST', '/api/admin/subs/:id/change', { role: 'admin' }, async ({ params, body, log }) => {
  const planId = int(body.plan_id, { min: 1, name: 'New plan' });
  const now = body.when === 'now';
  const amount = now ? int(body.amount || 0, { min: 0, name: 'Amount' }) : 0;
  const ref = str(body.ref, { max: 60, name: 'Bank reference' });
  const out = await tx(async () => {
    const sub = await db.prepare('SELECT * FROM subs WHERE id = ?').get(Number(params.id));
    if (!sub) throw new HttpError(404, 'Plan not found');
    notExt(sub);
    // Pressed twice, or changed or paid in another window meanwhile.
    if (Number(body.from || 0) !== (sub.plan_id || 0) || Number(body.cycle) !== sub.cycles) throw bad('This plan was changed a moment ago. Open it again to see it.');
    if (sub.status !== 'active') throw bad('This plan is stopped. Start it again first.');
    const { late, plans } = await planChoices(sub);
    const p = plans.find((x) => x.id === planId);
    if (!p) throw bad('Choose another plan of the same product');
    if (now && late) throw bad('The payment is late. Change the plan from the next payment, then record that payment.');
    // The difference is counted from the plan they have, and that is not the saved one while a change waits.
    if (now && sub.was_plan) throw bad(`A change waits for the next payment. Change back to ${sub.was_plan} first, then change the plan today.`);
    const oldName = PLAN_ONLY(sub.plan_name), newName = PLAN_ONLY(p.full_name);
    const order = await changeOrder(sub, p, { now, amount, note: ref && `Bank reference: ${ref}` });
    return { ok: true, ...order, id: order ? order.id : undefined, who: sub.customer_name, product: sub.product_name, old: oldName, now: newName, price: p.price, next_at: sub.next_at };
  });
  await log({ kind: 'orders', what: `Changed the plan of ${out.who}: ${out.product}`, old: out.old, now: `${out.now}, ${now ? `from today${out.order_no ? `, ${await rupees(amount)} paid, order ${out.order_no}` : ''}` : `from ${out.next_at}`}` });
  const em = out.id ? await orderEmail(out.id, 'renewed', 0, out.next_at) : { sent: false };
  return { ...out, emailed: em.sent, email_error: out.id && !em.sent && mail.mailStatus().configured ? em.error : undefined };
});

route('POST', '/api/admin/subs/:id/stop', { role: 'admin' }, async ({ params, body, log }) => {
  const note = str(body.reason, { min: 3, max: 200, name: 'Reason' });
  const sub = await db.prepare('SELECT * FROM subs WHERE id = ?').get(Number(params.id));
  if (!sub) throw new HttpError(404, 'Plan not found');
  notExt(sub);
  const done = await db.prepare("UPDATE subs SET status = 'stopped', ended_at = ?, end_note = ? WHERE id = ? AND status = 'active'").run(localNow().slice(0, 10), note, sub.id);
  if (!done.changes) throw bad('This plan is already stopped');
  await log({ kind: 'orders', what: `Stopped the plan of ${sub.customer_name}: ${sub.product_name}, ${sub.plan_name}`, old: 'Active', now: `Stopped, ${note}` });
  return { ok: true };
});

// ---------------------------------------------------------------- payments from other products (backend/src/events.js, guide: frontend/integration.html)
const events = extEvents({
  problem: (error, name) => problems.note('job', { error, where: `Waiting events of ${name}` }),
  HttpError, newOrderNo, paidPlanName, startPlans, renewalOrder, changeOrder, refundOrder, planChoices, syncLedger, rupees,
  localTime: (d) => LOCAL_FMT.format(d).replace('T', ' '), today: () => localNow().slice(0, 10),
  // What the first payment of this plan pays, by the same rules as an order in the shop, and what each renewal will pay.
  async agentPlan(agentId, plan, amount) {
    const agent = await agentRow(agentId);
    const ov = (await overridesFor(agentId)).get(plan.id);
    const pr = priceFor({ ...plan, price: amount }, agent, ov ? { ...ov, price: null } : null, await firstCap());
    return { commission: pr.commission, renew: subs.renewRule(plan, amount, pr.full, priceFor({ ...plan, price: amount }, { commission_rate: null }).commission) };
  },
  async splitFor(agentId, total) {
    const agent = await agentRow(agentId);
    if (!agent || !total) return [];
    return withoutGone(agent, await splitCommission(agent, total));
  },
  saveSplit,
  // An event that could not be used: one email an hour for each product.
  async failed(req, link, e, why, status) {
    if (!mail.mailStatus().configured || !(await sec.oncePerHour(`event:${link.product_id}`))) return;
    const url = `${mail.siteUrl()}/admin#connections`;
    const text = status === 500 ? 'SmartTime had a problem. The sender tries again by itself.' : why;
    await emailAdmins(`${link.name}: an event could not be used`, `${link.name}: an event could not be used`,
      mail.p(`Event <b>${mail.esc(e.event_id)}</b> (${mail.esc(e.event)})`) + mail.p(mail.esc(text)) + mail.button(url, 'Open Connections'), `Event ${e.event_id} (${e.event})\n${text}\n\n${url}`);
  },
});
// Anybody can call these two; without the right signature nothing is read or saved. Wrong ones are limited for each address.
const signed = (fn) => async ({ req, rawBody, body }) => {
  try { return await fn(req, rawBody, body); } catch (e) {
    if (e.status === 401) {
      const t = await sec.countTry('event', clientIp(req), { max: 60 });
      if (await sec.oncePerHour('event:wrong')) await sec.writeLog(req, clientIp(req), { kind: 'settings', what: 'A payment event with a wrong signature was refused', now: String(body.product_code || '').slice(0, 40), level: 'warn' });
      if (!t) throw new HttpError(429, 'Too many wrong signatures. Wait 15 minutes.');
    }
    throw e;
  }
};
route('POST', '/api/v1/integrations/events', { raw: 'json' }, signed(events.receive));
route('POST', '/api/v1/integrations/reconcile', { raw: 'json', bodyLimit: 1024 * 1024 }, signed(events.reconcile));

const MODES = { test: 'Test', live: 'Live', off: 'Off' };
const extLink = async (id) => {
  const l = await db.prepare('SELECT l.*, p.name, p.code FROM ext_links l JOIN products p ON p.id = l.product_id WHERE l.product_id = ?').get(Number(id));
  if (!l) throw new HttpError(404, 'Connection not found');
  return l;
};
// The page where a customer signs up in that product, with the agent's code on it.
async function signupLinks(code) {
  const out = new Map();
  for (const l of await db.prepare("SELECT product_id, signup_url FROM ext_links WHERE mode = 'live' AND signup_url <> ''").all()) {
    const u = new URL(l.signup_url); u.searchParams.set('ref', code);
    out.set(l.product_id, u.toString());
  }
  return out;
}
const EV_COLUMNS = 'e.id, e.product_id, e.event_id, e.event, e.subscription_id, e.status, e.result, e.tries, e.test, e.created_at, e.updated_at, o.order_no';
const extOpen = async () => Number((await db.prepare("SELECT COUNT(*) AS n FROM ext_events e JOIN ext_links l ON l.product_id = e.product_id WHERE l.mode = 'live' AND e.test = 0 AND e.status IN ('failed','waiting')").get()).n);
route('GET', '/api/admin/connections/open', { role: 'admin' }, async () => ({ n: await extOpen() }));
route('GET', '/api/admin/connections', { role: 'admin' }, async () => {
  const [links, counts, checks, products, list] = await Promise.all([
    db.prepare('SELECT l.product_id, l.mode, l.signup_url, l.last_at, l.secret_at, l.secret, p.name, p.code FROM ext_links l JOIN products p ON p.id = l.product_id ORDER BY p.name').all(),
    db.prepare("SELECT product_id, COUNT(*) FILTER (WHERE status = 'failed') AS failed, COUNT(*) FILTER (WHERE status = 'waiting') AS waiting, COUNT(*) FILTER (WHERE status IN ('done','ignored')) AS done, MAX(test) AS test FROM ext_events GROUP BY product_id, test").all(),
    db.prepare('SELECT DISTINCT ON (product_id) * FROM ext_checks ORDER BY product_id, day DESC').all(),
    db.prepare("SELECT id, name, code, ARRAY(SELECT code FROM plans WHERE product_id = products.id AND code <> '' AND billing IN ('month','year') ORDER BY sort) AS plans FROM products WHERE code <> '' ORDER BY name").all(),
    db.prepare(`SELECT ${EV_COLUMNS} FROM ext_events e LEFT JOIN orders o ON o.id = e.order_id ORDER BY (e.status IN ('failed','waiting') AND e.test = 0) DESC, e.id DESC LIMIT 300`).all(),
  ]);
  return { url: `${mail.siteUrl()}/api/v1/integrations/events`, guide: `${mail.siteUrl()}/integration`, events: list,
    products: products.filter((p) => p.plans.length && !links.some((l) => l.product_id === p.id)),
    ready: extEvents.ready(),
    links: links.map(({ secret, ...l }) => {
      const c = counts.find((x) => x.product_id === l.product_id && x.test === (l.mode === 'test' ? 1 : 0)) || {};
      const k = checks.find((x) => x.product_id === l.product_id);
      return { ...l, key_ok: !!extEvents.unlock(l.product_id, secret), plans: (products.find((p) => p.id === l.product_id) || { plans: [] }).plans, failed: Number(c.failed || 0), waiting: Number(c.waiting || 0), done: Number(c.done || 0),
        check: k ? { day: k.day, at: k.at, sent: k.sent, missing: pj(k.missing, []), different: pj(k.different, []), extra: pj(k.extra, []) } : null };
    }) };
});
const lockReady = () => { if (!extEvents.ready()) throw bad('Add INTEGRATION_KEY in Vercel first. The Connections page shows how.'); };
route('POST', '/api/admin/connections', { role: 'admin' }, async ({ body, log }) => {
  const p = await db.prepare("SELECT id, name, code FROM products WHERE id = ? AND code <> ''").get(int(body.product_id, { min: 1, name: 'Product' }));
  if (!p) throw bad('Choose a product that has a product code');
  lockReady();
  const secret = extEvents.newSecret();
  const made = await db.prepare('INSERT INTO ext_links (product_id, secret) VALUES (?,?) ON CONFLICT DO NOTHING').run(p.id, extEvents.lock(p.id, secret));
  if (!made.changes) throw bad(`${p.name} is already connected`);
  await log({ kind: 'settings', what: `Connected ${p.name}`, now: 'Test' });
  return { secret, code: p.code };
});
// Changing a connection needs the password: whoever has the key can report sales.
route('POST', '/api/admin/connections/:id/secret', { role: 'admin' }, async ({ params, body, user, req, log }) => {
  const l = await extLink(params.id);
  await askPassword(req, user, body.password);
  lockReady();
  const secret = extEvents.newSecret();
  await db.prepare('UPDATE ext_links SET secret = ?, secret_at = ? WHERE product_id = ?').run(extEvents.lock(l.product_id, secret), localNow(), l.product_id);
  await log({ kind: 'settings', what: `Made a new secret key for ${l.name}`, level: 'warn' });
  await alertAdmins('', req, `${user.name} made a new secret key for ${l.name}`, [], 'If this was not you or your team, turn the connection off and change the password.');
  return { secret, code: l.code };
});
route('PUT', '/api/admin/connections/:id', { role: 'admin' }, async ({ params, body, user, req, log }) => {
  const l = await extLink(params.id);
  if (body.signup_url !== undefined) {
    let to = str(body.signup_url, { max: 300, name: 'Sign-up page' });
    if (to) { try { const u = new URL(to); if (u.protocol !== 'https:') throw 0; to = u.toString(); } catch { throw bad('The sign-up page must be a link that starts with https://'); } }
    await db.prepare('UPDATE ext_links SET signup_url = ? WHERE product_id = ?').run(to, l.product_id);
    if (to !== l.signup_url) await log({ kind: 'settings', what: `Changed the sign-up page of ${l.name}`, old: l.signup_url, now: to });
  }
  if (body.mode !== undefined && body.mode !== l.mode) {
    if (!Object.hasOwn(MODES, body.mode)) throw bad('Choose test, live or off');
    if (body.mode === 'test' && Number((await db.prepare('SELECT COUNT(*) AS n FROM ext_money WHERE product_id = ?').get(l.product_id)).n)) throw bad('Real payments have already come in. Turn the connection off instead, or the ones that come now would be lost.');
    if (body.mode === 'live') {
      await askPassword(req, user, body.password);
      if (!extEvents.unlock(l.product_id, l.secret)) throw bad('The secret key can not be read. Make a new secret key first.');
    }
    await db.prepare('UPDATE ext_links SET mode = ? WHERE product_id = ?').run(body.mode, l.product_id);
    if (body.mode === 'live') await db.prepare('DELETE FROM ext_events WHERE product_id = ? AND test = 1').run(l.product_id);
    await log({ kind: 'settings', what: `Changed the connection of ${l.name}`, old: MODES[l.mode], now: MODES[body.mode], level: body.mode === 'off' ? 'warn' : '' });
  }
  return { ok: true };
});
route('GET', '/api/admin/connections/events/:id', { role: 'admin' }, async ({ params }) => {
  const e = await db.prepare(`SELECT ${EV_COLUMNS}, e.body, p.name FROM ext_events e JOIN products p ON p.id = e.product_id LEFT JOIN orders o ON o.id = e.order_id WHERE e.id = ?`).get(Number(params.id));
  if (!e) throw new HttpError(404, 'Event not found');
  return e;
});
route('POST', '/api/admin/connections/events/:id/again', { role: 'admin' }, async ({ params, log }) => {
  const r = await events.replay(Number(params.id));
  await log({ kind: 'orders', what: `Tried an event of ${r.product} again: ${r.event}`, now: r.result });
  return r;
});

// Give keys / links from the key list to every auto-delivery item of an order.
async function assignKeys(orderId) {
  const items = await db.prepare("SELECT * FROM order_items WHERE order_id = ? AND delivery_mode = 'auto' AND delivered = ''").all(orderId);
  for (const it of items) {
    const keys = await db.prepare(`SELECT id, content FROM license_keys WHERE order_item_id IS NULL AND product_id = ? AND (plan_id = ? OR plan_id IS NULL)
      ORDER BY (plan_id IS NULL), id LIMIT ?`).all(it.product_id, it.plan_id, it.qty);
    if (keys.length < it.qty) {
      throw bad(`Not enough keys for ${it.product_name} (${it.plan_name}): need ${it.qty}, have ${keys.length}. Add keys in Products first.`);
    }
    await db.prepare(`UPDATE license_keys SET order_item_id = ?, assigned_at = ${NOW} WHERE id = ANY(?)`).run(it.id, keys.map((k) => k.id));
    await db.prepare('UPDATE order_items SET delivered = ? WHERE id = ?').run(keys.map((k) => k.content).join('\n'), it.id);
  }
}

const officeMember = (id) => db.prepare("SELECT id, name, email FROM users WHERE id = ? AND role = 'admin' AND status = 'active'").get(id);
// Tell someone of the store's team that an order is theirs now.
async function assignedEmail(o, to, by) {
  try {
    if (!mail.mailStatus().configured) return { sent: false };
    const store = await storeName();
    const agent = o.agent_id ? await db.prepare('SELECT name, agent_code FROM users WHERE id = ?').get(o.agent_id) : null;
    const items = (await db.prepare('SELECT product_name, plan_name, qty FROM order_items WHERE order_id = ? ORDER BY id').all(o.id)).map((i) => `${i.product_name}, ${i.plan_name} x${i.qty}`).join('; ');
    const rows = [['Order', o.order_no], ['Product', items], ['Customer', `${o.customer_name}, ${o.phone}`], ['Agent', agent ? `${agent.name} (${agent.agent_code})` : 'Direct'], ['Given by', by]];
    const link = `${mail.siteUrl()}/admin#orders`;
    return await mail.sendMail({ to: to.email, fromName: store, subject: `Order ${o.order_no} is assigned to you | ${store}`,
      text: `Order ${o.order_no} is assigned to you.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${link}`,
      html: mail.layout(store, `Order ${o.order_no} is assigned to you`, `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 12px">${rows
        .map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#6b7280;vertical-align:top">${k}</td><td style="padding:3px 0"><b>${mail.esc(v)}</b></td></tr>`).join('')}</table>` + mail.button(link, 'Open orders')) });
  } catch (e) {
    console.error('Assignment email failed:', e.message);
    await problems.note('job', { error: e, where: 'Email about an assigned order' });
    return { sent: false, error: 'The email could not be sent' };
  }
}

// Give an order to someone of the store's team (an admin account), or to nobody. That person gets an email.
route('PUT', '/api/admin/orders/:id/assign', { role: 'admin' }, async ({ params, body, user, log }) => {
  const o = await db.prepare('SELECT o.*, t.name AS assigned_name FROM orders o LEFT JOIN users t ON t.id = o.assigned_to WHERE o.id = ?').get(Number(params.id));
  if (!o) throw new HttpError(404, 'Order not found');
  const id = int(body.admin_id, { min: 1, name: 'Team member', allowNull: true });
  const to = id ? await officeMember(id) : null;
  if (id && !to) throw bad('Choose someone from the team');
  if ((o.assigned_to || null) === (to ? to.id : null)) return { ok: true, assigned_name: o.assigned_name || '' };
  await db.prepare(`UPDATE orders SET assigned_to = ?, updated_at = ${NOW} WHERE id = ?`).run(to ? to.id : null, o.id);
  await log({ kind: 'orders', what: `${to ? 'Assigned' : 'Unassigned'} order ${o.order_no}`, old: o.assigned_name || 'Nobody', now: to ? to.name : 'Nobody' });
  const sent = to && to.id !== user.id ? await assignedEmail(o, to, user.name) : { sent: false };
  return { ok: true, assigned_name: to ? to.name : '', emailed: sent.sent, email_error: sent.error || '' };
});
// Correct the district of the customer. Renewals of the same order that came after it are corrected too; the ones before stay.
route('PUT', '/api/admin/orders/:id/district', { role: 'admin' }, async ({ params, body, log }) => {
  const to = cleanDistrict(body.district);
  if (body.district && !to) throw bad('Please choose the district');
  const { o, more } = await tx(async () => {
    const row = await db.prepare('SELECT o.id, o.order_no, o.customer_district, COALESCE(s.order_id, o.id) AS root FROM orders o LEFT JOIN subs s ON s.id = o.sub_id WHERE o.id = ?').get(Number(params.id));
    if (!row) throw new HttpError(404, 'Order not found');
    if (row.customer_district === to) return { o: row, more: 0 };
    const n = (await db.prepare('UPDATE orders SET customer_district = ? WHERE id = ? OR (id > ? AND sub_id IN (SELECT id FROM subs WHERE order_id = ?))').run(to, row.id, row.id, row.root)).changes;
    return { o: row, more: n - 1 };
  });
  if (o.customer_district !== to) await log({ kind: 'orders', what: `Changed the customer's district of ${o.order_no}${more ? ` and ${more} ${more === 1 ? 'renewal' : 'renewals'}` : ''}`, old: o.customer_district || 'Unknown', now: to || 'Unknown' });
  return { ok: true, district: to, renewals: more };
});
// Give money back to the customer: all of it or a part. The commission goes back by the same part. If an agent was already paid,
// their balance goes below zero and their next commission fills it up. The admin sends the money at the bank; this records it.
// amount is at most what is left of the order. Call inside tx().
async function refundOrder(o, amount, { reason, ref, who }) {
  await syncLedger(o.id);
  const refundId = Number((await db.prepare('INSERT INTO refunds (order_id, amount, reason, ref, who) VALUES (?,?,?,?,?)').run(o.id, amount, reason, ref, who)).lastInsertRowid);
  const commission = await ledger.reverse(o.id, o.refunded + amount, o.total, { refundId, note: reason, who });
  await db.prepare('UPDATE refunds SET commission = ? WHERE id = ?').run(commission, refundId);
  const full = amount === o.total - o.refunded;
  await db.prepare(`UPDATE orders SET refunded = refunded + ?, comm_back = comm_back + ?, updated_at = ${NOW}${full ? ", status = 'refunded'" : ''} WHERE id = ?`).run(amount, commission, o.id);
  if (full) await stopPlans(o.id, 'The money was given back');
  return { full, commission };
}
route('POST', '/api/admin/orders/:id/refund', { role: 'admin' }, async ({ body, params, user, req, log }) => {
  const id = Number(params.id);
  const amount = int(body.amount, { min: 1, name: 'Amount' });
  const reason = str(body.reason, { min: 3, max: 200, name: 'Reason' });
  const ref = str(body.ref, { max: 60, name: 'Bank reference' });
  const out = await tx(async () => {
    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!o) throw new HttpError(404, 'Order not found');
    if (!['paid', 'in_progress', 'delivered'].includes(o.status)) throw bad(o.status === 'refunded' ? 'This order is already refunded' : 'Only a paid order can be refunded');
    // Pressed twice, or refunded in another window meanwhile: do not give the same money back again.
    if (body.before !== undefined && Number(body.before) !== o.refunded) throw bad('This order was refunded a moment ago. Open it again to see it.');
    const left = o.total - o.refunded;
    if (amount > left) throw bad(`At most ${await rupees(left)} is left to give back`);
    const { full, commission } = await refundOrder(o, amount, { reason, ref, who: user.name });
    return { ok: true, order_no: o.order_no, full, commission };
  });
  await log({ kind: 'orders', what: `Refunded order ${out.order_no}${out.full ? '' : ' in part'}`, now: `${await rupees(amount)}, ${reason}`, level: 'warn' });
  await alertAdmins('alert_money', req, `${user.name} refunded order ${out.order_no}`, [['Amount', await rupees(amount)], ['Reason', reason]], 'If this was not you or your team, open Security and check who did it.');
  const em = await orderEmail(id, 'refunded', amount);
  return { ...out, emailed: em.sent, email_error: !em.sent && mail.mailStatus().configured ? em.error : undefined };
});

// A share that stayed with the company because nobody had that post goes to one agent who really helped with this sale. Only an admin can say so,
// for this order only, and never to somebody who already has a part of it.
route('POST', '/api/admin/orders/:id/helper', { role: 'admin' }, async ({ params, body, user, log }) => {
  if (body.role !== 'parent' && body.role !== 'grandparent') throw bad('Choose the share');
  const agentId = int(body.agent_id, { min: 1, name: 'Agent' });
  const why = str(body.reason, { min: 3, max: 200, name: 'What they did' });
  const out = await tx(async () => {
    const o = await db.prepare(`SELECT o.*, ${ledger.CHECKING} AS checking FROM orders o WHERE o.id = ?`).get(Number(params.id) || 0);
    if (!o) throw new HttpError(404, 'Order not found');
    if (!['paid', 'in_progress', 'delivered'].includes(o.status)) throw bad('Only a paid order has commission to give');
    if (o.checking) throw bad('Decide first who gets the commission of this order (Payouts, To review or Shop sales)');
    const agent = await agentRow(agentId);
    if (!agent || agent.status !== 'active') throw bad('Choose an active agent');
    const rows = await db.prepare(`SELECT oc.* FROM ${OC} oc WHERE oc.order_id = ?`).all(o.id);
    const share = ledger.openShares(o, rows).find((x) => x.role === body.role);
    if (!share || !(share.amount > 0)) throw bad('That share is not open on this order');
    if (share.given) throw bad('That share was given a moment ago. Open the order again to see it.');
    if (agent.id === o.agent_id || rows.some((x) => x.agent_id === agent.id)) throw bad(`${agent.name} already has a part of this commission`);
    await syncLedger(o.id);
    const oc = Number((await db.prepare('INSERT INTO order_commissions (order_id, agent_id, role, amount, helper) VALUES (?,?,?,?,1)').run(o.id, agent.id, share.role, share.amount)).lastInsertRowid);
    await ledger.add({ agent_id: agent.id, oc_id: oc, order_id: o.id, kind: 'earn', amount: share.amount });
    const taken = await ledger.catchUp(o);
    await syncLedger(o.id); // approved at once when the time for refunds is over already
    await db.prepare(`UPDATE orders SET total_commission = total_commission + ?, comm_back = comm_back + ?, updated_at = ${NOW} WHERE id = ?`).run(share.amount, taken, o.id);
    return { ok: true, order_no: o.order_no, name: agent.name, amount: share.amount - taken };
  });
  await log({ kind: 'payouts', what: `Gave an open share of order ${out.order_no} to a helper`, old: 'The company', now: `${out.name}, ${await rupees(out.amount)} (${why})`, level: 'warn' });
  return out;
});

// The commission of an order that is paid with "got" instead of its full price "list": the same part of it, and never over the limit after your cost.
// old = { commission, split } and the lines' unit_commission are for the full price. A leader's share is rounded, the seller has the rest, like in splitCommission().
function commissionFor(items, list, got, old, cap) {
  if (got >= list || !old.commission) return old;
  let full = 0, now = 0;
  for (const i of items) {
    const comm = i.qty * i.unit_commission;
    const part = comm * got / list;
    full += comm;
    now += cap && (i.unit_cost > 0 || i.cost_free) ? Math.max(0, Math.min(part, Math.floor((i.qty * i.unit_price * got / list - i.qty * i.unit_cost) * cap / 100))) : part;
  }
  const commission = Math.min(old.commission, Math.round(full ? old.commission * now / full : old.commission * got / list));
  const split = old.split.map((x) => ({ ...x, amount: Math.round(x.amount * commission / old.commission) }));
  const seller = split.find((x) => x.role === 'seller') || split[0];
  if (seller) seller.amount += commission - split.reduce((t, x) => t + x.amount, 0);
  return { commission, split };
}
// An order with its full price: the lines and the commission as they were before a discount.
async function fullPrice(o) {
  const items = await db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(o.id);
  const split = await db.prepare('SELECT * FROM order_commissions WHERE order_id = ? ORDER BY id').all(o.id);
  const was = pj(o.price_before || 'null', null);
  if (was) {
    for (const i of items) i.unit_commission = was.items[i.id] ?? i.unit_commission;
    for (const x of split) x.amount = was.split[x.id] ?? x.amount;
  }
  return { list: o.asked || o.total, items, old: { commission: was ? was.commission : o.total_commission, split } };
}
// This is the price of the order from now on (a discount, or less was accepted), so commission, reports and refunds count with it. Call inside tx(), before anything is earned.
async function setPrice(orderId, price) {
  const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const { list, items, old } = await fullPrice(o);
  const next = commissionFor(items, list, price, old, (await policyFor(o))[o.sub_id ? 'cap_renew' : 'cap_first']);
  const before = price < list ? JSON.stringify({ commission: old.commission, items: Object.fromEntries(items.map((i) => [i.id, i.unit_commission])), split: Object.fromEntries(old.split.map((x) => [x.id, x.amount])) }) : '';
  for (const x of next.split) await db.prepare('UPDATE order_commissions SET amount = ? WHERE id = ?').run(x.amount, x.id);
  for (const i of items) await db.prepare('UPDATE order_items SET unit_commission = ? WHERE id = ?').run(next.commission && i.unit_commission ? Math.max(1, Math.round(i.unit_commission * next.commission / old.commission)) : 0, i.id);
  await db.prepare('UPDATE orders SET asked = ?, subtotal = ?, total = ?, total_commission = ?, price_before = ? WHERE id = ?').run(price < list ? list : 0, price, price, next.commission, before, o.id);
  return next;
}
// What each agent gets when this amount comes in, to see before it is saved. Nothing is written.
route('GET', '/api/admin/orders/:id/commission', { role: 'admin' }, async ({ params, query }) => {
  const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(params.id));
  if (!o || o.status !== 'awaiting_payment') throw bad('Payment is already confirmed for this order');
  let { list, items, old } = await fullPrice(o);
  // For the discount window: the price with this discount. Otherwise the money that came in, which never earns more than the price.
  const got = query.has('discount') ? list - int(query.get('discount'), { min: 0, max: list, name: 'Discount' }) : Math.min(o.total, (o.received || 0) + int(query.get('amount'), { min: 0, name: 'Amount' }));
  const sub = query.get('renew') ? (await sameplan([o.id])).find((x) => x.id === Number(query.get('renew'))) : null;
  if (sub) {
    sub.qty = sub.for_qty;
    const split = await renewalSplit(sub, list, 1);
    old = { split, commission: split.reduce((t, x) => t + x.amount, 0) };
    items[0].unit_commission = Math.round(old.commission / items[0].qty);
  }
  const cap = sub ? capPct(await getSettings(), 'comm_cap_renew') : (await policyFor(o))[o.sub_id ? 'cap_renew' : 'cap_first'];
  const { commission, split } = commissionFor(items, list, got, old, cap);
  const names = new Map((await db.prepare('SELECT id, name FROM users WHERE id = ANY(?)').all(split.map((x) => x.agent_id))).map((x) => [x.id, x.name]));
  const full = query.has('discount') ? old.commission : commissionFor(items, list, o.total, old, cap).commission;
  return { commission, full, profit: got - o.total_cost - commission, split: split.map((x) => ({ name: names.get(x.agent_id) || '', role: x.role, amount: x.amount })) };
});

// A discount for one order that is not paid yet, from an admin. It takes the place of the one it had; 0 = no discount.
route('PUT', '/api/admin/orders/:id/discount', { role: 'admin' }, async ({ params, body, log }) => {
  const amount = int(body.amount, { min: 0, name: 'Discount' });
  const note = str(body.note, { max: 200, name: 'Reason' });
  const out = await tx(async () => {
    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(params.id));
    if (!o) throw new HttpError(404, 'Order not found');
    if (o.status !== 'awaiting_payment') throw bad('A discount can only be given before the payment is confirmed');
    const list = o.asked || o.total;
    if (amount >= list) throw bad(`The discount must be less than ${await rupees(list)}`);
    if (o.received && list - amount <= o.received) throw bad(`${await rupees(o.received)} already came in. Use Payment received and accept it as the full payment.`);
    await setPrice(o.id, list - amount);
    await db.prepare(`UPDATE orders SET discount = ?, discount_code = '', discount_note = ?, updated_at = ${NOW} WHERE id = ?`).run(amount, amount ? note : '', o.id);
    return { ok: true, order_no: o.order_no, was: o.discount, total: list - amount };
  });
  if (amount !== out.was) await log({ kind: 'orders', what: `${amount ? 'Gave a discount on' : 'Took the discount off'} order ${out.order_no}`, old: await rupees(out.was), now: `${await rupees(amount)}${note ? `, ${note}` : ''}`, level: 'warn' });
  return out;
});

route('PUT', '/api/admin/orders/:id', { role: 'admin' }, async ({ body, params, user, log }) => {
  const action = String(body.action || '');
  const before = await db.prepare('SELECT status, order_no FROM orders WHERE id = ?').get(Number(params.id));
  const out = await tx(async () => {
    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(params.id));
    if (!o) throw new HttpError(404, 'Order not found');
    const items = await db.prepare('SELECT delivery_mode FROM order_items WHERE order_id = ?').all(o.id);
    const hasManual = items.some((i) => i.delivery_mode === 'manual');
    const set = (status, extra = '') => db.prepare(`UPDATE orders SET status=?, updated_at=${NOW}${extra} WHERE id=?`).run(status, o.id);

    if (action === 'confirm_payment') {
      if (o.status !== 'awaiting_payment') throw bad('Payment is already confirmed for this order');
      // Pressed twice, or saved in another window meanwhile: do not count the same money again.
      if (body.before !== undefined && Number(body.before) !== (o.received || 0)) throw bad('A payment was saved for this order a moment ago. Open it again to see it.');
      const had = o.received || 0;
      const amount = body.amount === undefined ? o.total - had : int(body.amount, { min: had ? 0 : 1, max: 1e8, name: 'Amount received' });
      const got = had + amount;
      const less = got < o.total;
      if (less && !['accept', 'wait'].includes(body.less)) throw bad(`This is ${await rupees(o.total - got)} less than the price. Choose if you wait for the rest or accept it.`);
      if (less && body.less === 'wait' && !amount) throw bad('Type the amount that came in');
      if (amount) await db.prepare('INSERT INTO order_payments (order_id, amount, ref, slip, who) VALUES (?,?,?,?,?)').run(o.id, amount, str(body.ref, { max: 60, name: 'Bank reference' }), o.slip, user.name);
      await db.prepare('UPDATE orders SET received = ? WHERE id = ?').run(got, o.id);
      if (less && body.less === 'wait') {
        // Nothing is delivered and nothing is earned yet. The slip was checked, so the customer can send the next one.
        await db.prepare(`UPDATE orders SET slip = '', slip_at = NULL, updated_at = ${NOW} WHERE id = ?`).run(o.id);
        return { ok: true, status: 'awaiting_payment', part: amount, left: o.total - got };
      }
      const again = await sameplan([o.id]);
      if (again.length && body.renew === undefined) throw bad('This customer already has this plan. Open the order and choose if this is its next payment.');
      const sub = body.renew ? again.find((x) => x.id === Number(body.renew)) : null;
      if (body.renew && !sub) throw bad('That plan was changed a moment ago. Open the order again.');
      if (sub) await orderIsRenewal(o, sub);
      const price = less ? got : o.total;
      if (less || (sub && price < (o.asked || o.total))) await setPrice(o.id, price);
      await assignKeys(o.id);
      if (hasManual) await set('in_progress', `, paid_at=${NOW}`);
      else await set('delivered', `, paid_at=${NOW}, delivered_at=${NOW}`);
      if (!sub) await startPlans(o.id);
      await syncLedger(o.id);
      return { ok: true, status: hasManual ? 'in_progress' : 'delivered', got, price: o.total };
    }
    if (action === 'deliver') {
      if (!['paid', 'in_progress', 'delivered'].includes(o.status)) throw bad('Confirm the payment first');
      const note = str(body.delivery_note, { max: 3000, name: 'Delivery message' });
      if (hasManual && !note) throw bad('Write what you are delivering: the website link, logins or a download link');
      await assignKeys(o.id);
      await db.prepare('UPDATE orders SET delivery_note=? WHERE id=?').run(note, o.id);
      if (o.status !== 'delivered') await set('delivered', `, delivered_at=${NOW}`);
      await syncLedger(o.id);
      return { ok: true, status: 'delivered' };
    }
    if (action === 'note') {
      await db.prepare(`UPDATE orders SET delivery_note=?, updated_at=${NOW} WHERE id=?`)
        .run(str(body.delivery_note, { max: 3000, name: 'Delivery message' }), o.id);
      return { ok: true };
    }
    if (action === 'cancel') {
      if (o.status === 'cancelled') return { ok: true };
      if (o.status === 'delivered') throw bad('A delivered order cannot be cancelled. Use Refund instead.');
      if (o.status === 'refunded') throw bad('This order is already refunded');
      if (o.status !== 'awaiting_payment') {
        // Its commission was already in the agents' wallets as pending: take it back.
        await syncLedger(o.id);
        const back = await ledger.reverse(o.id, o.total, o.total, { note: 'Order cancelled', who: user.name });
        await db.prepare('UPDATE orders SET comm_back = comm_back + ? WHERE id = ?').run(back, o.id);
      }
      await set('cancelled');
      await stopPlans(o.id, 'The order was cancelled');
      return { ok: true, status: 'cancelled' };
    }
    throw bad('Unknown action');
  });
  if (out.part) {
    await log({ kind: 'orders', what: `Recorded a part payment of order ${before.order_no}`, now: `${await rupees(out.part)}, ${await rupees(out.left)} still to pay` });
    const em = await orderEmail(Number(params.id), 'part', out.part);
    return { ...out, emailed: em.sent, email_error: !em.sent && mail.mailStatus().configured ? em.error : undefined };
  }
  if (out.got !== undefined && out.got !== out.price) await log({ kind: 'orders', what: out.got < out.price ? `Accepted less than the price for order ${before.order_no}` : `Received more than the price for order ${before.order_no}`,
    old: await rupees(out.price), now: await rupees(out.got), level: out.got < out.price ? 'warn' : '' });
  if (before && (out.status ? out.status !== before.status : action === 'note')) {
    await log({ kind: 'orders', what: action === 'note' ? `Changed the delivery message of order ${before.order_no}` : `Changed order ${before.order_no}`,
      old: out.status ? ORDER_STATUS[before.status] : '', now: out.status ? ORDER_STATUS[out.status] : '', level: out.status === 'cancelled' ? 'warn' : '' });
  } else if (before && action === 'deliver') await log({ kind: 'orders', what: `Changed the delivery message of order ${before.order_no}` });
  // Tell the customer when the order moves on (only on a real change, not when a note is edited).
  const kind = !out.status || !before || out.status === before.status ? null
    : out.status === 'in_progress' ? 'paid' : out.status === 'delivered' ? 'delivered' : out.status === 'cancelled' ? 'cancelled' : null;
  if (kind) {
    const texts = action === 'confirm_payment' && sms.smsStatus().configured;
    const [em, sm] = await Promise.all([orderEmail(Number(params.id), kind), texts ? orderSms(Number(params.id)) : null]);
    out.emailed = em.sent;
    if (sm) { out.texted = sm.sent; if (!sm.sent) out.sms_error = sm.error; }
    if (!em.sent && mail.mailStatus().configured) out.email_error = em.error;
  }
  return out;
});

// ---------------------------------------------------------------- admin: agents
route('GET', '/api/admin/agents', { role: 'admin' }, async () => {
  const agents = await db.prepare("SELECT * FROM users WHERE role='agent' ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC").all();
  const ovCount = new Map((await db.prepare('SELECT agent_id, COUNT(*) n FROM agent_overrides GROUP BY agent_id').all()).map((r) => [r.agent_id, r.n]));
  const orderCount = new Map((await db.prepare(`SELECT o.agent_id, COUNT(*) n, SUM(${REV}) s FROM orders o WHERE o.status!='cancelled' AND o.agent_id IS NOT NULL GROUP BY o.agent_id`).all())
    .map((r) => [r.agent_id, r]));
  const names = new Map(agents.map((a) => [a.id, a.name]));
  const ts = await teamSettings();
  const ids = agents.map((a) => a.id);
  const [stats, counts] = await Promise.all([agentStatsMany(ids), teamCounts(ids)]);
  // Team shares that are approved: what each seller passed up, and what each leader got from each seller.
  const shares = await db.prepare(`SELECT oc.agent_id receiver, o.agent_id seller, SUM(oc.amount) v FROM ${OC} oc JOIN orders o ON o.id = oc.order_id
     WHERE oc.ok AND oc.role NOT IN ('seller', 'shop') GROUP BY oc.agent_id, o.agent_id`).all();
  const gaveUp = new Map();
  const fromTeam = new Map();
  for (const r of shares) {
    gaveUp.set(r.seller, (gaveUp.get(r.seller) || 0) + r.v);
    if (!fromTeam.has(r.receiver)) fromTeam.set(r.receiver, {});
    fromTeam.get(r.receiver)[r.seller] = r.v;
  }
  return agents.map((a) => {
    const oc = orderCount.get(a.id);
    return { ...publicUser(a), bank_checked: a.bank_checked, commission_rate: a.commission_rate, overrides: ovCount.get(a.id) || 0, request_note: a.request_note || '', want_level: a.want_level, want_code: a.want_code, stage: a.stage, next_call: a.next_call, work_districts: pj(a.work_districts, []),
      orders: oc ? oc.n : 0, sales: oc ? oc.s : 0, stats: { ...stats.get(a.id), gave_up: gaveUp.get(a.id) || 0 },
      from_team: fromTeam.get(a.id) || {},
      parent_name: a.parent_id ? names.get(a.parent_id) || '' : '', team_size: counts.get(a.id) || 0, team_limit: teamLimit(a, ts) };
  });
});

route('POST', '/api/admin/agents', { role: 'admin' }, async ({ body, log }) => {
  const name = str(body.name, { min: 2, max: 80, name: 'Name' });
  const email = str(body.email, { min: 3, max: 120, name: 'Email' }).toLowerCase();
  const phone = str(body.phone, { min: 9, max: 20, name: 'Phone number' });
  const city = str(body.city, { max: 60, name: 'City' });
  if (!isEmail(email)) throw bad('Please enter a valid email');
  const { pw, invite, bySms, tempPw, mustChange } = invitePassword(body, phone);
  const rate = num(body.commission_rate, { min: 0, max: 100, name: 'Commission %', allowNull: true });
  const parent = body.parent_id ? await agentRow(int(body.parent_id, { min: 1, name: 'Upline agent' })) : null;
  if (body.parent_id && !parent) throw bad('Upline agent not found');
  const district = cleanDistrict(body.district);
  if (body.district && !district) throw bad('Please choose a district from the list');
  const id = await createAgent({ name, email, phone, city, district, password: pw, parent, status: 'active', commission_rate: rate, must_change_password: mustChange });
  await log({ kind: 'users', what: `Added the agent ${name}${parent ? `, under ${parent.name}` : ''}`, now: 'Active' });
  return { id, ...(await inviteResult(id, invite, tempPw)), ...(await approvedSms(id, bySms, pw)), ...(mustChange ? { temp_password: pw } : {}) };
});

function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(10), (b) => chars[b % chars.length]).join('');
}

// New accounts: generate a temporary password (or use admin's) and email the sign-in link + temp password.
// phone is given for agents only: with "Send an SMS too" ticked they get the temporary password on their phone as well.
function invitePassword(body, phone = '') {
  const bySms = body.send_sms === true && sms.smsStatus().configured;
  if (bySms && !lkMobile(phone)) throw bad('This phone number cannot get an SMS. Correct it, or untick the SMS.');
  const st = mail.mailStatus();
  const invite = body.send_invite !== false && st.configured;
  let pw = String(body.password || '');
  let mustChange = false;
  if (!pw) {
    if (!invite && !bySms) throw bad(st.configured ? 'Type a password, or tick "Email them a sign-in link & temporary password"' : 'Type a password (sending emails is not set up yet)');
    pw = tempPassword();
    mustChange = true;
  } else if (pw.length < 8) {
    throw bad('Password must be at least 8 characters');
  } else if (invite || bySms) {
    mustChange = true;
  }
  return { pw, invite, bySms, tempPw: invite ? pw : '', mustChange };
}
// The SMS with an agent's sign-in details: email (if there is room), temporary password and agent code, one on each line, and the filled-in link.
// Whoever holds this phone can sign in with it, so the number has to be right.
async function signInSms(u, pw, first) {
  // The link already holds the email, so that line is the first to go when one SMS is too small.
  const write = (email, link) => [first ? 'Agent account approved.' : 'New sign-in details.', ...(email ? [`Email: ${u.email}`] : []), `Password: ${pw}`, ...(u.agent_code ? [`Agent code: ${u.agent_code}`] : []), link].join('\n');
  const link = signInLink(u, pw);
  return sms.sendSms(lkMobile(u.phone), await smsLetter(write(true, link), write(false, link), write(false, noHttps(link)), write(false, noHttps(`${mail.siteUrl()}/login`))));
}
const plainSms = sms.plain;
const noHttps = (url) => url.replace(/^https?:\/\//, '');
// What goes around the text of an SMS: the store's name before it, and the company with its phone number after it.
async function smsFrame() {
  const s = await getSettings();
  const store = s.store_name || 'Store';
  const company = String(s.company || '').replace(/[\s,]*(\(?\s*(pvt|private)\.?\s*\)?)?[\s.]*\b(ltd|limited)\b\.?\s*$/i, '').trim();
  const tel = lkMobile(s.contact_phone) ? `0${lkMobile(s.contact_phone)}` : String(s.contact_phone || '').replace(/\s+/g, '');
  return { store: plainSms(store) ? `${store}: ` : '', signs: [...new Set([[company, tel].filter(Boolean).join(' '), tel && `Tel ${tel}`, ''])].filter(plainSms) };
}
// Every SMS except the phone codes goes through here and should cost one SMS (160 letters). Give the same text in one or more
// ways, the best first. When it is too long, the company name goes first, then the shorter ways, then the phone number.
async function smsLetter(...ways) {
  const { store, signs } = await smsFrame();
  const all = [signs.filter(Boolean), ['']].flatMap((group) => ways.flatMap((t) => group.map((sign) => `${store}${t}${sign && `\n${sign}`}`)));
  return sms.cheapest([...all, ...ways]);
}
async function approvedSms(id, bySms, pw) {
  if (!bySms) return {};
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!lkMobile(u.phone)) return { sms_error: 'This agent has no Sri Lankan mobile number' };
  const out = await signInSms(u, pw, true);
  return out.sent ? { sms_sent: true } : { sms_error: out.error };
}
async function inviteResult(id, invite, tempPw = '') {
  if (!invite) return { invited: false };
  const r = await sendInvite(await db.prepare('SELECT * FROM users WHERE id = ?').get(id), tempPw);
  return r.sent ? { invited: true } : { invited: false, email_error: r.error };
}

// Team member requests from agents: approve (the person gets the welcome email) or reject (the request is removed).
// The agent who asked is told either way.
async function tellLeader(member, approved, reason = '') {
  if (!mail.mailStatus().configured || !member.parent_id) return;
  const leader = await db.prepare("SELECT * FROM users WHERE id = ? AND role = 'agent'").get(member.parent_id);
  if (!leader) return;
  const store = await storeName();
  const first = mail.esc(leader.name.split(' ')[0]);
  const title = approved ? `${member.name} joined your team` : `Request for ${member.name} not approved`;
  const html = approved
    ? mail.p(`Hi ${first}, the store approved <b>${mail.esc(member.name)}</b> as your team member. They got an email to set their password and sign in.`)
    : mail.p(`Hi ${first}, the store did not approve your request to add <b>${mail.esc(member.name)}</b>.`) + (reason ? mail.p(`Reason: ${mail.esc(reason)}`) : '');
  await mail.sendMail({ to: leader.email, fromName: store, subject: `${title} | ${store}`, html: mail.layout(store, title, html + mail.button(`${mail.siteUrl()}/agent#team`, 'Open my team')),
    text: approved ? `Hi ${leader.name},\n\nThe store approved ${member.name} as your team member. They got an email to set their password and sign in.`
      : `Hi ${leader.name},\n\nThe store did not approve your request to add ${member.name}.${reason ? `\nReason: ${reason}` : ''}` });
}
route('POST', '/api/admin/agents/:id/approve', { role: 'admin' }, async ({ params, body, user, log }) => {
  const a = await db.prepare("SELECT * FROM users WHERE id = ? AND role = 'agent'").get(Number(params.id));
  if (!a) throw new HttpError(404, 'Agent not found');
  if (a.status !== 'pending') throw bad('This agent is already approved');
  const { pw, invite, bySms, tempPw } = invitePassword(body, a.phone);
  // Somebody who applied by themselves becomes a manager with a team of their own, or goes under the leader chosen here.
  const leader = body.parent_id ? await agentRow(int(body.parent_id, { min: 1, name: 'Leader' })) : null;
  if (body.parent_id && !leader) throw bad('Leader not found');
  const hash = hashPassword(pw);
  await tx(async () => {
    await phoneFree(a.phone, a.id); // never a second account for the same person
    if (leader && leader.id !== a.parent_id) await moveAgent(a, leader); else if (a.level === 1) needDistrict(a.district); else await leaderWorks(a);
    const finalLevel = leader ? leader.level + 1 : a.level;
    const newCode = !String(a.agent_code || '').startsWith(agentCodePrefix(finalLevel)) ? await newAgentCode(finalLevel) : a.agent_code;
    const done = await db.prepare("UPDATE users SET status = 'active', request_note = '', password_hash = ?, must_change_password = 1, agent_code = ? WHERE id = ? AND status = 'pending'").run(hash, newCode, a.id);
    if (!done.changes) throw bad('This agent is already approved');
    await db.prepare("UPDATE users SET next_call = '' WHERE id = ?").run(a.id);
    await keepNote(a.id, user.name, 'approved', { now: await placeOf(await agentRow(a.id)), note: a.request_note });
  });
  const out = { ...(await inviteResult(a.id, invite, tempPw)), ...(await approvedSms(a.id, bySms, pw)) };
  await log({ kind: 'users', what: `Approved ${a.name}${leader ? `, under ${leader.name}` : a.level === 1 ? `, ${ROLE_NAME[1]}` : ''}`, old: 'Waiting', now: 'Active' });
  await tellLeader(leader ? { ...a, parent_id: leader.id } : a, true);
  return { ok: true, ...out };
});
route('POST', '/api/admin/agents/:id/reject', { role: 'admin' }, async ({ params, body, log }) => {
  const a = await db.prepare("SELECT * FROM users WHERE id = ? AND role = 'agent'").get(Number(params.id));
  if (!a) throw new HttpError(404, 'Agent not found');
  if (a.status !== 'pending') throw bad('Only requests waiting for approval can be rejected. Suspend an active agent instead.');
  const reason = str(body.reason, { max: 300, name: 'Reason' });
  await db.prepare("DELETE FROM users WHERE id = ? AND status = 'pending'").run(a.id);
  await log({ kind: 'users', what: `Rejected ${a.name}`, old: 'Waiting', now: 'Rejected' });
  await tellLeader(a, false, reason);
  return { ok: true };
});

// ---------------------------------------------------------------- customer leads and meetings (backend/src/leads.js)
// Orders for a customer who is the lead of another agent, or for the agent themselves: the commission waits for the office (backend/src/checks.js).
const checks = require('./src/checks')({ route, HttpError, bad, str, splitByOrder, saveSplit, agentRow, syncLedger, startPlans });
const leads = require('./src/leads')({ route, HttpError, bad, str, int, cleanDistrict, localNow, countTry: sec.countTry, mail,
  mailWrap: async (a, rows) => {
    const store = await storeName();
    const link = `${mail.siteUrl()}/agent#leads`;
    const title = rows.length === 1 ? `2 days left for ${rows[0].business}` : `2 days left for ${rows.length} customers`;
    const lines = rows.map((r) => `${r.business} (${r.product_name}): until ${r.protected_until.slice(0, 10)}`);
    return mail.sendMail({ to: a.email, fromName: store, subject: `${title} | ${store}`,
      html: mail.layout(store, title, mail.p(`Hi ${mail.esc(a.name.split(' ')[0])}, these customers are kept for you only until the day shown. Follow up now. If you are still talking after that day, the office decides if you get more time.`)
        + lines.map((x) => mail.p(`<b>${mail.esc(x)}</b>`)).join('') + mail.button(link, 'Open my customers')),
      text: `Hi ${a.name},\n\nThese customers are kept for you only until the day shown:\n${lines.join('\n')}\n\nFollow up now. If you are still talking after that day, the office decides if you get more time.\n\n${link}` });
  } });

// ---------------------------------------------------------------- dealer shops (backend/src/dealers.js)
const dealers = require('./src/dealers')({ route, HttpError, bad, str, int, cleanDistrict, cleanEmail: (v) => cleanEmail(v), localNow, normPhone, lkMobile, agreed, notRobot, throttle: checkRegistrationThrottle, clientIp,
  smsOn: () => sms.smsStatus().configured, sendText: async (phone, ways) => sms.sendSms(lkMobile(phone), await smsLetter(...ways)), plainSms, noHttps, checkPhoneCode, saveFile: saveImageOrPdf, getAgentByCode, mail, storeName,
  parseCookies, cookieSecure: COOKIE_SECURE, hashPassword, endSessions, newPasswordLink, canSell: (id) => shopSales.canSell(id), scope: (u, job) => shopTeam.scope(u, job), isStaff: (id) => shopTeam.isStaff(id) });
// The staff of a shop, and the wallet of its owner.
const shopTeam = makeShopTeam({ route, HttpError, bad, str, int, localNow, clientIp, countTry: sec.countTry, cleanEmail: (v) => cleanEmail(v), mail, storeName, hashPassword, endSessions, newPasswordLink, getSettings, syncLedger, saveBank, mask: sec.mask, ledgerRows: LEDGER_ROWS, rupees: (n) => rupees(n), alertAdmins });
// The one-time branding and training package of a shop.
const kits = require('./src/kits')({ route, HttpError, bad, str, int, localNow, clientIp, countTry: sec.countTry, saveFile: saveImageOrPdf, mail, storeName, getSettings, rupees: (n) => rupees(n), ownerOnly: shopTeam.ownerOnly });
// Orders that come through a shop, and the shop's part of the commission.
const shopSales = require('./src/shop-sales')({ route, HttpError, bad, str, num, getSettings, splitCommission, agentRow, syncLedger, policyNow, alertAdmins, scope: shopTeam.scope, ownerOnly: shopTeam.ownerOnly, isDay: (v) => isDay(v), startPlans, planState, localNow });

// Customers who walk into a shop, and WhatsApp clicks.
const walkins = require('./src/walkins');
walkins({ route, HttpError, bad, str, int, cleanDistrict, localNow, countTry: sec.countTry, clientIp, scope: shopTeam.scope, visitor: (req) => dealers.visitorOf(req) });

const demos = require('./src/demos')({ route, HttpError, bad, str, int, localNow, countTry: sec.countTry, clientIp, notRobot, mail, storeName, scope: shopTeam.scope });

// ---------------------------------------------------------------- admin: applicants
// Everyone who waits for approval, with the step the office is at. Only an approval makes the account active, whatever the step.
// The identity card of an agent. Only an admin can open it, and every opening is written down.
async function keepCard(userId, c) {
  await tx(async () => {
    await db.prepare('INSERT INTO agent_ids (user_id, nic, nic_key) VALUES (?,?,?) ON CONFLICT (user_id) DO UPDATE SET nic = EXCLUDED.nic, nic_key = EXCLUDED.nic_key, ok = 0').run(userId, c.nic, c.key);
    for (const side of ['front', 'back']) await db.prepare('INSERT INTO agent_id_photos (user_id, side, data) VALUES (?,?,?) ON CONFLICT (user_id, side) DO UPDATE SET data = EXCLUDED.data').run(userId, side, c[side]);
  });
}
const cardAgent = async (id) => {
  const a = await db.prepare("SELECT u.id, u.name, i.nic, i.ok FROM users u LEFT JOIN agent_ids i ON i.user_id = u.id WHERE u.id = ? AND u.role = 'agent'").get(Number(id));
  if (!a) throw new HttpError(404, 'Agent not found');
  return a;
};
const nicEnd = (nic) => (nic ? `Ends with ${nic.slice(-4)}` : 'None');
// What the pages of the office show: the last 4 letters, and other agents with the same card.
route('GET', '/api/admin/agents/:id/card', { role: 'admin' }, async ({ params }) => {
  const a = await cardAgent(params.id);
  const same = a.nic ? await db.prepare("SELECT u.name, u.agent_code, u.status FROM agent_ids i JOIN users u ON u.id = i.user_id WHERE i.nic_key = (SELECT nic_key FROM agent_ids WHERE user_id = ?) AND i.user_id <> ? ORDER BY u.id").all(a.id, a.id) : [];
  return { has_id: Boolean(a.nic), nic_end: a.nic ? a.nic.slice(-4) : '', ok: a.ok === 1, same };
});
route('GET', '/api/admin/agents/:id/identity', { role: 'admin' }, async ({ params, log }) => {
  const a = await cardAgent(params.id);
  if (!a.nic) throw new HttpError(404, 'We do not have the NIC of this agent');
  const photos = await db.prepare('SELECT side, data FROM agent_id_photos WHERE user_id = ?').all(a.id);
  await log({ kind: 'users', what: `Opened the NIC of ${a.name}` });
  return { $headers: { 'Cache-Control': 'no-store' }, nic: a.nic, ...Object.fromEntries(photos.map((x) => [x.side, x.data])) };
});
// The office adds or changes the card: for an agent from before we asked for it, or one a leader asked for.
route('PUT', '/api/admin/agents/:id/identity', { role: 'admin', bodyLimit: 4 * 1024 * 1024 }, async ({ params, body, log }) => {
  const c = readCard(body, bad, 'Please enter the NIC number: 12 digits, or 9 digits and V');
  const a = await cardAgent(params.id);
  await keepCard(a.id, c);
  await log({ kind: 'users', what: `${a.name}: NIC`, old: nicEnd(a.nic), now: nicEnd(c.nic) });
  return { ok: true };
});
route('PUT', '/api/admin/agents/:id/card', { role: 'admin' }, async ({ params, body, log }) => {
  const a = await cardAgent(params.id);
  if (!a.nic) throw bad('We do not have the NIC of this agent');
  const on = body.ok === true ? 1 : 0;
  await db.prepare('UPDATE agent_ids SET ok = ? WHERE user_id = ?').run(on, a.id);
  await log({ kind: 'users', what: `${a.name}: NIC checked`, old: a.ok ? 'Yes' : 'No', now: on ? 'Yes' : 'No' });
  return { ok: true };
});

const STAGES = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', registered: 'Registered', interviewed: 'Interviewed', recommended: 'Recommended' };
route('GET', '/api/admin/applicants', { role: 'admin' }, async () => {
  const people = await db.prepare(`SELECT u.*, p.name leader, p.agent_code leader_code, p.level leader_level, p.status leader_status FROM users u LEFT JOIN users p ON p.id = u.parent_id
    WHERE u.role = 'agent' AND u.status = 'pending' ORDER BY u.id DESC`).all();
  const codes = people.map((x) => x.want_code).filter(Boolean);
  const wished = new Map((codes.length ? await db.prepare("SELECT name, agent_code, status, level FROM users WHERE role = 'agent' AND agent_code = ANY(?)").all(codes) : []).map((x) => [x.agent_code, x]));
  const last = new Map((people.length ? await db.prepare("SELECT DISTINCT ON (user_id) user_id, note FROM agent_notes WHERE note <> '' AND user_id = ANY(?) ORDER BY user_id, id DESC").all(people.map((x) => x.id)) : []).map((x) => [x.user_id, x.note]));
  return { today: localNow().slice(0, 10), people: people.map((x) => {
    const w = wished.get(x.want_code);
    const leader = x.leader ? { name: x.leader, code: x.leader_code, level: x.leader_level, ok: x.leader_status === 'active', asked: true }
      : w ? { name: w.name, code: w.agent_code, level: w.level, ok: w.status === 'active', asked: false } : null;
    return { id: x.id, name: x.name, email: x.email, phone: x.phone, city: x.city, district: x.district, work_districts: pj(x.work_districts, []), created_at: x.created_at,
      level: x.level, want_level: x.parent_id ? x.level : x.want_level, leader, stage: STAGES[x.stage] ? x.stage : 'new', next_call: x.next_call, request_note: x.request_note || '', last_note: last.get(x.id) || '',
      // Nobody is their leader yet. A manager needs none. A leader is never guessed from the district.
      unassigned: x.want_level !== 1 && !(leader && leader.ok) };
  }) };
});
// The office writes in somebody who called or came by. They become an applicant like everybody else.
route('POST', '/api/admin/applicants', { role: 'admin' }, async ({ body, user, log }) => {
  const name = str(body.name, { min: 2, max: 80, name: 'Name' });
  const email = cleanEmail(body.email);
  const phone = str(body.phone, { min: 9, max: 20, name: 'Mobile number' });
  if (normPhone(phone).length < 9) throw bad('Please enter a valid mobile number');
  const district = cleanDistrict(body.district);
  if (!district) throw bad('Please choose their district');
  const wish = await signupWish(body);
  if (!wish.level) throw bad('Choose what they want to be');
  const note = str(body.note, { max: 1000, name: 'Note' });
  const works = workDistricts(body.work_districts, district);
  const id = await createAgent({ name, email, phone, city: str(body.city, { max: 60, name: 'City' }), district, password: crypto.randomBytes(24).toString('base64url'), parent: null, status: 'pending' });
  await db.prepare('UPDATE users SET want_level = ?, want_code = ?, work_districts = ? WHERE id = ?').run(wish.level, wish.leader ? wish.leader.agent_code : '', works, id);
  await keepNote(id, user.name, 'stage', { now: `${STAGES.new}, written in by the office`, note });
  await log({ kind: 'users', what: `Added the applicant ${name}`, now: 'Waiting' });
  return { id };
});
route('POST', '/api/admin/applicants/:id', { role: 'admin' }, async ({ params, body, user, log }) => {
  const id = Number(params.id);
  const note = str(body.note, { max: 1000, name: 'Note' });
  const { a, stage, call } = await tx(async () => {
    const a = await agentRow(id);
    if (!a) throw new HttpError(404, 'This application is not here any more');
    if (a.status !== 'pending') throw bad('This person is already approved');
    const stage = body.stage === undefined ? a.stage : String(body.stage);
    if (!Object.hasOwn(STAGES, stage)) throw bad('Choose a step from the list');
    const call = body.next_call === undefined ? a.next_call : String(body.next_call || '');
    if (call && (!isDay(call) || Number.isNaN(Date.parse(call)) || new Date(call).toISOString().slice(0, 10) !== call)) throw bad('Choose the day of the next call');
    if (call !== a.next_call && call && call < localNow().slice(0, 10)) throw bad('The next call cannot be in the past');
    if (stage === a.stage && call === a.next_call && !note) throw bad('Nothing is changed yet');
    await db.prepare('UPDATE users SET stage = ?, next_call = ? WHERE id = ?').run(stage, call, id);
    // The note goes with the first thing that changed.
    let left = note;
    const add = async (kind, old, now) => { await keepNote(id, user.name, kind, { old, now, note: left }); left = ''; };
    if (stage !== a.stage) await add('stage', STAGES[a.stage] || '', STAGES[stage]);
    if (call !== a.next_call) await add('call', a.next_call, call);
    if (left) await add('note', '', '');
    return { a, stage, call };
  });
  if (stage !== a.stage) await log({ kind: 'users', what: `Changed the step of the applicant ${a.name}`, old: STAGES[a.stage] || '', now: STAGES[stage] });
  return { ok: true, stage, next_call: call };
});
// Notes, steps and moves of one person, the newest first. Only for the office.
route('GET', '/api/admin/agents/:id/history', { role: 'admin' }, async ({ params }) => {
  if (!await agentRow(Number(params.id))) throw new HttpError(404, 'Agent not found');
  return db.prepare('SELECT id, kind, old_value, new_value, note, who, created_at FROM agent_notes WHERE user_id = ? ORDER BY id DESC LIMIT 200').all(Number(params.id));
});

// Send the set-password email again (an agent or admin lost it, or the link expired).
route('POST', '/api/admin/users/:id/invite', { role: 'admin' }, async ({ params, body, user, req, log }) => {
  if (!mail.mailStatus().configured) throw bad('Sending emails is not set up yet. See Settings -> Email.');
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(Number(params.id));
  if (!u) throw new HttpError(404, 'Account not found');
  if (u.status !== 'active') throw bad(u.status === 'pending' ? 'Approve this agent first; the welcome email goes out then.' : 'This account is suspended. Set it to Active first.');
  let tempPw = '';
  if (body && body.temp) {
    tempPw = tempPassword();
    await changePassword(u.id, tempPw, { temporary: true, keepReq: u.id === user.id ? req : null });
  }
  const r = await sendInvite(u, tempPw);
  await log({ kind: 'users', code: tempPw ? 'reset' : '', what: tempPw ? `Gave ${u.name} a new temporary password` : `Emailed ${u.name} a set-password link` });
  if (!r.sent) throw bad(r.error || 'The email could not be sent');
  return { ok: true, to: u.email };
});

// Sent to one agent by hand, by email, SMS or both: new sign-in details (kind 'signin'), or the admin's own words.
route('POST', '/api/admin/agents/:id/send', { role: 'admin' }, async ({ params, body, req, log }) => {
  const a = await db.prepare("SELECT * FROM users WHERE id = ? AND role = 'agent'").get(Number(params.id));
  if (!a) throw new HttpError(404, 'Agent not found');
  const byEmail = body.email === true;
  const bySms = body.sms === true;
  if (!byEmail && !bySms) throw bad('Choose email, SMS or both');
  if (byEmail && !mail.mailStatus().configured) throw bad('Sending emails is not set up yet. See Settings -> Email.');
  if (bySms && !sms.smsStatus().configured) throw bad('Sending SMS is not set up yet. See Settings -> SMS codes.');
  const mobile = lkMobile(a.phone);
  if (bySms && !mobile) throw bad('This agent has no Sri Lankan mobile number. Correct the phone number, or send an email only.');
  const signin = body.kind === 'signin';
  if (signin && a.status !== 'active') throw bad(a.status === 'pending' ? 'Approve this agent first; the sign-in details go out then.' : 'This account is suspended. Set it to Active first.');
  const text = signin ? '' : str(body.text, { min: 1, max: bySms ? 480 : 2000, name: 'Message' });
  // "Send to all" in the admin panel calls this once for each agent, so the limit for one admin is high.
  if (!(await sec.countTry('agent-send', clientIp(req), { account: String(a.id), max: 500, accountMax: 5 }))) throw new HttpError(429, 'Too many messages. Please wait 15 minutes and try again.');
  const pw = signin ? tempPassword() : '';
  const store = await storeName();
  // Sent first and saved after, so the old password keeps working when nothing could be sent.
  const [em, sm] = await Promise.all([
    !byEmail ? null : signin ? sendInvite(a, pw) : mail.sendMail({ to: a.email, fromName: store, subject: `Message from ${store}`, text,
      html: mail.layout(store, `Message from ${store}`, mail.p(mail.esc(text).replace(/\n/g, '<br>'))) }),
    !bySms ? null : signin ? signInSms(a, pw, false) : sms.sendSms(mobile, await smsLetter(text)),
  ]);
  const errors = { ...(em && !em.sent ? { email_error: em.error } : {}), ...(sm && !sm.sent ? { sms_error: sm.error } : {}) };
  const ways = [em && em.sent && 'email', sm && sm.sent && 'SMS'].filter(Boolean).join(' and ');
  if (!ways) throw bad(Object.values(errors).join('. '));
  if (signin) await changePassword(a.id, pw, { temporary: true });
  await log(signin ? { kind: 'users', code: 'reset', what: `Gave ${a.name} a new temporary password by ${ways}` } : { kind: 'users', what: `Sent ${a.name} a message by ${ways}`, now: text });
  return { ok: true, ways, ...errors };
});

// Bank details changed: written in the log and emailed to the admins (only the last 4 digits of long numbers).
async function bankChanged(req, user, log, what, before, after) {
  const old = sec.mask(before);
  const now = `${sec.mask(after) || 'Empty'}${old === sec.mask(after) ? ' (the hidden digits changed)' : ''}`;
  await log({ kind: 'settings', code: 'bank', what: `Changed ${what}`, old, now, level: 'warn' });
  await alertAdmins('alert_money', req, `${user.name} changed ${what}`, [['Before', old || 'Empty'], ['After', now]], 'If this was not you or your team, open Security, sign that device out and put the right details back.');
}
route('PUT', '/api/admin/agents/:id', { role: 'admin' }, async ({ body, params, user, req, log }) => {
  const id = Number(params.id);
  const a = await db.prepare("SELECT * FROM users WHERE id=? AND role='agent'").get(id);
  if (!a) throw new HttpError(404, 'Agent not found');
  const status = ['pending', 'active', 'suspended'].includes(body.status) ? body.status : a.status;
  const name = body.name !== undefined ? str(body.name, { min: 2, max: 80, name: 'Name' }) : a.name;
  const phone = body.phone !== undefined ? str(body.phone, { max: 20, name: 'Phone' }) : a.phone;
  const city = body.city !== undefined ? str(body.city, { max: 60, name: 'City' }) : a.city;
  const bank = body.bank_details !== undefined ? str(body.bank_details, { max: 400, name: 'Bank details' }) : (a.bank_details || '');
  const rate = body.commission_rate !== undefined
    ? num(body.commission_rate, { min: 0, max: 100, name: 'Commission %', allowNull: true }) : a.commission_rate;
  if (body.password && String(body.password).length < 8) throw bad('Password must be at least 8 characters');
  let district = a.district;
  if (body.district !== undefined) {
    district = cleanDistrict(body.district);
    if (body.district && !district) throw bad('Please choose a district from the list');
  }
  // The agent signs in with this email, so a typo can be fixed here.
  const email = body.email !== undefined ? cleanEmail(body.email) : a.email;
  await emailFree(email, id);
  await tx(async () => {
    if (normPhone(phone) !== normPhone(a.phone)) await phoneFree(phone, id);
    if (a.level === 1 && status === 'active' && (a.status !== 'active' || district !== a.district)) needDistrict(district);
    if (a.status === 'pending' && status === 'active') {
      await phoneFree(phone, id);
      await leaderWorks(a);
      await db.prepare("UPDATE users SET next_call = '' WHERE id = ?").run(id);
      await keepNote(id, user.name, 'approved', { now: await placeOf(a), note: a.request_note });
    }
    if (body.work_districts !== undefined) await db.prepare('UPDATE users SET work_districts = ? WHERE id = ?').run(workDistricts(body.work_districts, district), id);
    await db.prepare('UPDATE users SET status=?, name=?, email=?, phone=?, city=?, district=?, commission_rate=?, bank_details=? WHERE id=?').run(status, name, email, phone, city, district, rate, bank, id);
  });
  if (status !== a.status) {
    await log({ kind: 'users', what: `${status === 'suspended' ? 'Suspended' : a.status === 'pending' ? 'Approved' : status === 'active' ? 'Allowed again:' : 'Changed the status of'} ${name}`,
      old: ACCOUNT_STATUS[a.status], now: ACCOUNT_STATUS[status], level: status === 'suspended' ? 'warn' : '' });
  }
  await logChanges(log, 'users', name, { name: 'name', email: 'email', phone: 'phone', city: 'city', district: 'district', commission_rate: 'commission' }, a,
    { name, email, phone, city, district, commission_rate: rate }, (k, v) => (k === 'commission_rate' ? (v === '' ? 'Plan default' : `${v}%`) : v));
  if (bank !== (a.bank_details || '')) await db.prepare("UPDATE users SET bank_checked = '' WHERE id = ?").run(id); // to check again before the next payout
  if (bank !== (a.bank_details || '')) await bankChanged(req, user, log, `the bank details of ${name}`, a.bank_details, bank);
  if (status === 'suspended') await db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  if (body.password) {
    await changePassword(id, String(body.password));
    await log({ kind: 'users', code: 'reset', what: `Set a new password for ${name}`, level: 'warn' });
  }
  // Setting a waiting request to Active here counts as approving it: welcome email (if email is on) and tell the leader.
  if (a.status === 'pending' && status === 'active') {
    const tempPw = tempPassword();
    await db.prepare("UPDATE users SET request_note = '', password_hash = ?, must_change_password = 1 WHERE id = ?").run(hashPassword(tempPw), id);
    const out = { ...(await inviteResult(id, mail.mailStatus().configured, tempPw)), ...(await approvedSms(id, sms.smsStatus().configured, tempPw)) };
    await tellLeader(a, true);
    return { ok: true, ...out };
  }
  return { ok: true };
});

// ---------------------------------------------------------------- admin: districts
// Roles by level: 1 = Business Development Manager, 2 = Team Leader, 3 = Sales Partner. A person counts in their own district.
// What the map shows, by the active people who live there: many = 51 or more, more = 21 to 50, few = 1 to 20,
// pending = nobody yet but applications wait, vacant = nobody. A district is never full: it can always take one more.
const districtState = (d) => (d.active > 50 ? 'many' : d.active > 20 ? 'more' : d.active ? 'few' : d.pending ? 'pending' : 'vacant');
// buy_orders and buy_sales are the paid orders of customers in that district (saved with the order), whoever sold them and wherever the seller lives.
// meetings are the ones at a place in that district. team = only that manager's team, product = only sales and plans of that product.
// orders and sales are paid orders of agents who live in that district, in the chosen dates. Commission to pay is everything earned and not paid yet.
// Plans are the monthly and yearly plans that run now, whatever the dates; monthly = what they bring in a month (a yearly plan counts as one twelfth, as in Reports).
async function districtData(query) {
  const [from, to] = ['from', 'to'].map((k) => (isDay(query.get(k)) ? query.get(k) : ''));
  const [team, product] = ['team', 'product'].map((k) => (/^\d{1,9}$/.test(query.get(k) || '') ? Number(query.get(k)) : 0));
  await tx(() => startPlans());
  const DAY = 'substr(COALESCE(o.paid_at, o.created_at), 1, 10)';
  // The part of one product in an order goes by the price of its lines, as in Reports.
  const part = product ? `ROUND(${REV} * COALESCE((SELECT SUM(i.qty * i.unit_price) FILTER (WHERE i.product_id = ${product})::float8 / NULLIF(SUM(i.qty * i.unit_price), 0) FROM order_items i WHERE i.order_id = o.id), 0))::int` : REV;
  let [everyone, ts, sold, running, meets, products] = await Promise.all([
    db.prepare(`SELECT u.id, u.name, u.agent_code, u.level, u.status, u.district, u.created_at, u.parent_id, u.want_level, u.work_districts, p.name parent, p.district parent_district
      FROM users u LEFT JOIN users p ON p.id = u.parent_id WHERE u.role = 'agent' ORDER BY u.level, u.name`).all(),
    teamSettings(),
    db.prepare(`SELECT o.agent_id, o.customer_district AS district, o.team, ${part} AS s FROM orders o WHERE ${PAID} AND (? = '' OR ${DAY} >= ?) AND (? = '' OR ${DAY} <= ?)
      ${product ? `AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.product_id = ${product})` : ''}`).all(from, from, to, to),
    db.prepare(`SELECT seller_id id, COUNT(*) n, COUNT(*) FILTER (WHERE next_at < ?) late, SUM(price / (CASE billing WHEN 'year' THEN 12.0 ELSE 1.0 END))::float8 m
      FROM subs WHERE status = 'active' ${product ? `AND product_id = ${product}` : ''} GROUP BY seller_id`).all(localNow().slice(0, 10)),
    db.prepare(`SELECT m.id, m.district, m.at, m.status, l.business, l.product_name AS product, l.owner_id, u.name AS owner FROM meetings m JOIN leads l ON l.id = m.lead_id JOIN users u ON u.id = l.owner_id
      WHERE m.online = 0 AND m.status <> 'cancelled' AND (? = '' OR substr(m.at, 1, 10) >= ?) AND (? = '' OR substr(m.at, 1, 10) <= ?) ${product ? `AND l.product_id = ${product}` : ''} ORDER BY m.at DESC`).all(from, from, to, to),
    db.prepare('SELECT id, name FROM products ORDER BY active DESC, name').all(),
  ]);
  const money = await agentStatsMany(everyone.map((x) => x.id));
  const topOf = (o) => (pj(o.team, []).at(-1) || {}).id || 0; // the manager on the day of the sale
  if (team) sold = sold.filter((o) => topOf(o) === team);
  const S = new Map();
  const buys = new Map();
  for (const o of sold) for (const [map, k] of [[S, o.agent_id], [buys, o.district]]) { const x = map.get(k) || { n: 0, s: 0 }; x.n++; x.s += o.s; map.set(k, x); }
  const R = new Map(running.map((x) => [x.id, x]));
  const cap = { agents: ts.l1, partners: ts.l1 * ts.l2 }; // of one manager's team
  // Each person's team = the manager at the top of it. Its people can live in any district.
  const P = new Map(everyone.map((x) => [x.id, x]));
  const up = (x) => P.get(x.parent_id);
  for (const x of everyone) { x.team = 0; x.kids = 0; }
  for (const x of everyone) {
    let t = x;
    while (up(t)) { t = up(t); if (x.status === 'active') t.team++; }
    x.top = t.id;
    x.top_name = t.name;
    if (up(x) && x.status !== 'suspended') up(x).kids++;
  }
  const people = team ? everyone.filter((x) => x.top === team) : everyone;
  if (team) meets = meets.filter((m) => P.get(m.owner_id)?.top === team);
  // Suspended leaders who still have people under them: nobody new can join there until somebody takes their place.
  const leaderless = people.filter((x) => x.status === 'suspended' && x.kids).map((x) => ({ id: x.id, name: x.name, level: x.level, district: x.district, team: x.team, waiting: x.kids }));
  for (const x of people) Object.assign(x, { orders: S.get(x.id)?.n || 0, sales: S.get(x.id)?.s || 0, owed: Math.max(0, money.get(x.id)?.balance || 0),
    plans: R.get(x.id)?.n || 0, late: R.get(x.id)?.late || 0, monthly: R.get(x.id)?.m || 0 });
  const districts = [...DISTRICTS, ''].map((name) => {
    const all = people.filter((x) => (x.district || '') === name);
    const on = (level) => all.filter((x) => x.level === level && x.status === 'active').length;
    const sum = (k) => all.reduce((t, x) => t + x[k], 0);
    const managers = all.filter((x) => x.level === 1 && x.status === 'active').map((x) => ({ id: x.id, name: x.name, code: x.agent_code }));
    const d = { name, managers: managers.length, manager: managers, agents: on(2), partners: on(3), pending: all.filter((x) => x.status === 'pending').length,
      active: all.filter((x) => x.status === 'active').length, suspended: all.filter((x) => x.status === 'suspended').length, orders: sum('orders'), sales: sum('sales'), owed: sum('owed'), plans: sum('plans'), late: sum('late'), monthly: Math.round(sum('monthly')),
      buy_orders: buys.get(name)?.n || 0, buy_sales: buys.get(name)?.s || 0, meetings: meets.filter((m) => m.district === name).length };
    return { ...d, state: name ? districtState(d) : '' };
  });
  for (const x of people) x.monthly = Math.round(x.monthly);
  return { people, cap, districts, leaderless, meets, products, teams: everyone.filter((x) => x.level === 1 && (x.status !== 'pending')).map((x) => ({ id: x.id, name: x.name, code: x.agent_code })),
    direct: team ? 0 : R.get(null)?.n || 0 }; // direct = running plans that no agent sold
}
route('GET', '/api/admin/districts', { role: 'admin' }, async ({ query }) => {
  const { cap, districts, direct, leaderless, products, teams } = await districtData(query);
  return { cap, direct, leaderless, products, teams, districts: districts.filter((d) => d.name), unknown: districts.find((d) => !d.name) };
});
route('GET', '/api/admin/districts/:name', { role: 'admin' }, async ({ params, query }) => {
  const name = params.name === 'none' ? '' : cleanDistrict(decodeURIComponent(params.name));
  if (!name && params.name !== 'none') throw new HttpError(404, 'District not found');
  const { people, cap, districts, meets } = await districtData(query);
  return { cap, ...districts.find((d) => d.name === name), meets: meets.filter((m) => m.district === name).slice(0, 20), people: people.filter((x) => (x.district || '') === name),
    // Active people of other districts who also work here. They are not in the count.
    also: !name ? [] : people.filter((x) => x.status === 'active' && x.district !== name && pj(x.work_districts, []).includes(name)).map((x) => ({ id: x.id, name: x.name, agent_code: x.agent_code, level: x.level, district: x.district })) };
});

// Give an agent a higher place: a new team of their own (they become a manager), or the place of a leader above them (replace).
// With replace the two people change places. The team stays together, and so does everyone else.
route('POST', '/api/admin/agents/:id/promote', { role: 'admin' }, async ({ params, body, user, log }) => {
  const reason = moveReason(body);
  const id = Number(params.id);
  const oldId = body.replace ? int(body.replace, { min: 1, name: 'Leader' }) : 0;
  const out = await tx(async () => {
    const a = await agentRow(id);
    if (!a) throw new HttpError(404, 'Agent not found');
    if (a.status !== 'active') throw bad('Only an active agent can get this place');
    if (a.level === 1) throw bad(`${a.name} is already a manager`);
    const was = await placeOf(a);
    const kept = async (x, before) => keepNote(x.id, user.name, 'move', { old: before, now: await placeOf(await agentRow(x.id)), note: reason });
    if (!oldId) { needDistrict(a.district); await moveAgent(a, null); await kept(a, was); return { a, old: null }; }
    let old = await agentRow(a.parent_id);
    while (old && old.id !== oldId) old = await agentRow(old.parent_id);
    if (!old) throw bad(`That leader is not above ${a.name}`);
    if (old.level === 1) needDistrict(a.district);
    const oldWas = await placeOf(old);
    // Only the people directly under each of them get a new leader.
    const team = async (x) => (await db.prepare("SELECT id FROM users WHERE parent_id = ? AND role = 'agent' AND id <> ?").all(x.id, a.id)).map((k) => k.id);
    const [ofOld, ofNew] = [await team(old), await team(a)];
    const set = db.prepare('UPDATE users SET parent_id = ?, level = ? WHERE id = ?');
    await set.run(old.parent_id, old.level, a.id);
    await set.run(a.parent_id === old.id ? a.id : a.parent_id, a.level, old.id);
    if (ofOld.length) await db.prepare('UPDATE users SET parent_id = ? WHERE id = ANY(?)').run(a.id, ofOld);
    if (ofNew.length) await db.prepare('UPDATE users SET parent_id = ? WHERE id = ANY(?)').run(old.id, ofNew);
    await kept(a, was);
    await kept(old, oldWas);
    return { a, old };
  });
  await log({ kind: 'users', what: out.old ? `${out.a.name} took the place of ${out.old.name}, ${ROLE_NAME[out.old.level]}` : `Made ${out.a.name} a ${ROLE_NAME[1]}`,
    old: out.old ? out.old.name : ROLE_NAME[out.a.level], now: `${out.old ? out.a.name : ROLE_NAME[1]} (${reason})`, level: 'warn' });
  return { ok: true };
});
// Put an agent, with their team, under another leader.
route('POST', '/api/admin/agents/:id/move', { role: 'admin' }, async ({ params, body, user, log }) => {
  const reason = moveReason(body);
  const pid = int(body.parent_id, { min: 1, name: 'Leader', allowNull: true });
  const [a, leader] = [await agentRow(Number(params.id)), pid ? await agentRow(pid) : null];
  if (!a) throw new HttpError(404, 'Agent not found');
  if (pid && !leader) throw bad('Leader not found');
  if (!pid && !a.parent_id) throw bad(`${a.name} is already a ${ROLE_NAME[1]}`);
  const before = await agentRow(a.parent_id);
  await tx(async () => {
    const x = await agentRow(a.id);
    const was = await placeOf(x);
    await moveAgent(x, leader ? await agentRow(leader.id) : null);
    await keepNote(a.id, user.name, 'move', { old: was, now: await placeOf(await agentRow(a.id)), note: reason });
  });
  await log({ kind: 'users', what: `Moved ${a.name} to another leader`, old: before ? before.name : ROLE_NAME[1], now: `${leader ? leader.name : ROLE_NAME[1]} (${reason})`, level: 'warn' });
  return { ok: true };
});

// ---------------------------------------------------------------- admin accounts
// Admins sign in with their own (real) email. Any admin can add another admin, change an admin's name or email,
// set a new password for another admin, or remove one. You can't remove yourself, and there is always one admin left.
const cleanEmail = (v) => {
  const email = str(v, { min: 3, max: 120, name: 'Email' }).toLowerCase();
  if (!isEmail(email)) throw bad('Please enter a valid email');
  return email;
};
async function emailFree(email, exceptId = 0) {
  if (await db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?) AND id <> ?').get(email, exceptId)) throw bad('An account with this email already exists');
}
// People of the office: an admin can do everything, a finance account only pays the agents.
const OFFICE = { admin: 'admin', finance: 'finance account' };
const officeRole = (v) => { if (!Object.hasOwn(OFFICE, v)) throw bad('Choose what this account can do'); return v; };
route('GET', '/api/admin/admins', { role: 'admin' }, async ({ user }) =>
  (await db.prepare("SELECT id, name, email, role, created_at FROM users WHERE role IN ('admin','finance') ORDER BY id").all()).map((a) => ({ ...a, me: a.id === user.id })));

route('POST', '/api/admin/admins', { role: 'admin' }, async ({ body, log }) => {
  const name = str(body.name, { min: 2, max: 80, name: 'Name' });
  const email = cleanEmail(body.email);
  const role = officeRole(body.role || 'admin');
  const { pw, invite } = invitePassword(body);
  await emailFree(email);
  const info = await db.prepare("INSERT INTO users (role, name, email, password_hash, status) VALUES (?, ?, ?, ?, 'active')").run(role, name, email, hashPassword(pw));
  const id = Number(info.lastInsertRowid);
  await log({ kind: 'users', what: `Added the ${OFFICE[role]} ${name}`, now: email, level: 'warn' });
  return { id, ...(await inviteResult(id, invite)) };
});

// Email settings: is Gmail connected?
route('GET', '/api/admin/mail', { role: 'admin' }, async () => ({ ...mail.mailStatus(), site_url: mail.siteUrl() }));

// SMS settings: is Dialog connected?
route('GET', '/api/admin/sms', { role: 'admin' }, async () => ({ ...sms.smsStatus(), store: (await smsFrame()).store, signs: (await smsFrame()).signs }));

route('PUT', '/api/admin/admins/:id', { role: 'admin' }, async ({ body, params, user, req, log }) => {
  const id = Number(params.id);
  const a = await db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('admin','finance')").get(id);
  if (!a) throw new HttpError(404, 'Account not found');
  const role = body.role !== undefined ? officeRole(body.role) : a.role;
  if (role !== a.role && id === user.id) throw bad('You cannot change what your own account can do. Ask another admin to do it.');
  const name = body.name !== undefined ? str(body.name, { min: 2, max: 80, name: 'Name' }) : a.name;
  const email = body.email !== undefined ? cleanEmail(body.email) : a.email;
  await emailFree(email, id);
  await db.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?').run(name, email, id);
  await logChanges(log, 'users', name, { name: 'name', email: 'email' }, a, { name, email });
  if (role !== a.role) {
    await tx(async () => {
      await db.prepare("UPDATE users SET role = ? WHERE id = ? AND role IN ('admin','finance')").run(role, id);
      // Two admins can change each other at the same moment.
      if (!(await db.prepare("SELECT 1 FROM users WHERE role = 'admin' AND status = 'active'").get())) throw bad('One admin has to stay');
    });
    await endSessions(id);
    const can = { admin: 'Everything', finance: 'Only payouts' };
    await log({ kind: 'users', what: `Changed what ${name} can do`, old: can[a.role], now: can[role], level: 'warn' });
  }
  // A new password for another admin (your own is changed with your current password, below).
  if (body.password && id !== user.id) {
    if (String(body.password).length < 8) throw bad('Password must be at least 8 characters');
    await changePassword(id, String(body.password));
    await log({ kind: 'users', code: 'reset', what: `Set a new password for the ${OFFICE[role]} ${name}`, level: 'warn' });
  }
  return { ok: true };
});

route('DELETE', '/api/admin/admins/:id', { role: 'admin' }, async ({ params, user, log }) => {
  const id = Number(params.id);
  if (id === user.id) throw bad('You cannot remove your own account. Ask another admin to do it.');
  const name = await nameOf('users', id);
  await tx(async () => {
    const x = await db.prepare("DELETE FROM users WHERE id = ? AND role IN ('admin','finance') RETURNING role").get(id);
    if (!x) throw new HttpError(404, 'Account not found');
    if (!(await db.prepare("SELECT 1 FROM users WHERE role = 'admin' AND status = 'active'").get())) throw bad('One admin has to stay');
  });
  await log({ kind: 'users', what: `Removed the account of ${name} from the office`, now: 'Removed', level: 'warn' });
  return { ok: true };
});

route('DELETE', '/api/admin/agents/:id', { role: 'admin' }, async ({ params, log }) => {
  const id = Number(params.id);
  if (await db.prepare('SELECT 1 FROM orders WHERE agent_id=? LIMIT 1').get(id) || await db.prepare('SELECT 1 FROM order_commissions WHERE agent_id=? LIMIT 1').get(id)) {
    throw bad('This agent has orders or team earnings. Suspend the agent instead so their history stays correct.');
  }
  if (await teamCount(id)) throw bad('This agent has a team. Suspend the agent instead.');
  if (await db.prepare('SELECT 1 FROM leads WHERE owner_id = ? LIMIT 1').get(id)) throw bad('This agent has customers in the leads list. Suspend the agent instead so the history stays.');
  const name = await nameOf('users', id);
  await setPhoto(id, '').catch((e) => { if (e.status !== 404) throw e; });
  const gone = await db.prepare("DELETE FROM users WHERE id=? AND role='agent'").run(id);
  if (gone.changes) await log({ kind: 'users', what: `Deleted the agent ${name}`, now: 'Deleted', level: 'warn' });
  return { ok: true };
});

// Every plan with this agent's price, commission and your profit.
route('GET', '/api/admin/agents/:id/plans', { role: 'admin' }, async ({ params }) => {
  const a = await db.prepare("SELECT * FROM users WHERE id=? AND role='agent'").get(Number(params.id));
  if (!a) throw new HttpError(404, 'Agent not found');
  const ovs = await overridesFor(a.id);
  const cap = await firstCap();
  return (await db.prepare(`SELECT pl.*, p.name AS product_name, p.active AS product_active FROM plans pl JOIN products p ON p.id = pl.product_id
      WHERE pl.billing <> 'ask' ORDER BY p.name, pl.sort, pl.id`).all()).map((pl) => {
    const ov = ovs.get(pl.id) || null;
    const base = priceFor(pl, { commission_rate: a.commission_rate }, null, cap);
    const eff = priceFor(pl, a, ov, cap);
    return {
      id: pl.id, product_name: pl.product_name, name: pl.name, active: !!(pl.active && pl.product_active), cost_price: pl.cost_price, cost_known: costKnown(pl),
      base_price: pl.price, base_commission: base.commission, base_type: base.commission_type, base_value: base.commission_value,
      price: eff.price, commission: eff.commission, profit: eff.price - pl.cost_price - eff.commission,
      override: ov ? { price: ov.price, commission_type: ov.commission_type, commission_value: ov.commission_value } : null,
    };
  });
});

route('PUT', '/api/admin/agents/:id/plans/:pid', { role: 'admin' }, async ({ body, params, log }) => {
  const agentId = Number(params.id);
  const planId = Number(params.pid);
  const agent = await db.prepare("SELECT * FROM users WHERE id=? AND role='agent'").get(agentId);
  if (!agent) throw new HttpError(404, 'Agent not found');
  const plan = await db.prepare('SELECT * FROM plans WHERE id=?').get(planId);
  if (!plan) throw new HttpError(404, 'Plan not found');
  const price = int(body.price, { min: 1, name: 'Price', allowNull: true });
  const ctype = body.commission_type === 'fixed' ? 'fixed' : body.commission_type === 'percent' ? 'percent' : null;
  let cval = ctype ? num(body.commission_value, { min: 0, max: ctype === 'percent' ? 100 : 1e9, name: 'Commission' }) : null;
  if (ctype === 'fixed') cval = Math.round(cval);
  const rule = async (o) => (o ? [o.price == null ? '' : await rupees(o.price), o.commission_type === 'percent' ? `${o.commission_value}% commission` : o.commission_type ? `${await rupees(o.commission_value)} commission` : ''].filter(Boolean).join(', ') : 'Normal price');
  const about = `the special price of ${agent.name} for ${await nameOf('products', plan.product_id)}, ${plan.name}`;
  const oldRule = await db.prepare('SELECT * FROM agent_overrides WHERE agent_id=? AND plan_id=?').get(agentId, planId);
  if (price == null && !ctype) {
    await db.prepare('DELETE FROM agent_overrides WHERE agent_id=? AND plan_id=?').run(agentId, planId);
    if (oldRule) await log({ kind: 'users', what: `Removed ${about}`, old: await rule(oldRule), now: 'Normal price' });
    return { ok: true, removed: true };
  }
  // A rule that loses money on every sale needs a clear "yes" from the admin (allow_loss).
  const eff = priceFor(plan, agent, { price, commission_type: ctype, commission_value: cval }, await firstCap());
  const profit = eff.price - plan.cost_price - eff.commission;
  if (profit < 0 && body.allow_loss !== true) {
    const cur = (await getSettings()).currency;
    throw new HttpError(409, `With this rule you lose ${cur} ${(-profit).toLocaleString('en-US')} on every sale `
      + `(price ${cur} ${eff.price.toLocaleString('en-US')}, cost ${cur} ${plan.cost_price.toLocaleString('en-US')}, commission ${cur} ${eff.commission.toLocaleString('en-US')}).`);
  }
  await db.prepare(`INSERT INTO agent_overrides (agent_id, plan_id, price, commission_type, commission_value) VALUES (?,?,?,?,?)
     ON CONFLICT(agent_id, plan_id) DO UPDATE SET price=excluded.price, commission_type=excluded.commission_type, commission_value=excluded.commission_value`)
    .run(agentId, planId, price, ctype, cval);
  const newRule = { price, commission_type: ctype, commission_value: cval };
  if ((await rule(oldRule)) !== (await rule(newRule))) await log({ kind: 'users', what: `Changed ${about}`, old: await rule(oldRule), now: await rule(newRule) });
  return { ok: true };
});

route('DELETE', '/api/admin/agents/:id/plans/:pid', { role: 'admin' }, async ({ params, log }) => {
  const gone = await db.prepare('DELETE FROM agent_overrides WHERE agent_id=? AND plan_id=?').run(Number(params.id), Number(params.pid));
  if (gone.changes) {
    const pl = await db.prepare('SELECT pl.name, p.name AS product FROM plans pl JOIN products p ON p.id = pl.product_id WHERE pl.id = ?').get(Number(params.pid));
    await log({ kind: 'users', what: `Removed the special price of ${await nameOf('users', Number(params.id))} for ${pl.product}, ${pl.name}`, now: 'Normal price' });
  }
  return { ok: true };
});

// ---------------------------------------------------------------- admin: payouts
// Finance sees what is needed to pay an agent or the owner of a dealer shop: no phone, email, sales or prices. ask = the payout an owner asks for.
route('GET', '/api/admin/payouts/agents', { role: 'admin', finance: true }, async () => {
  const agents = await db.prepare(`SELECT u.id, u.name, u.role, ${payeeCode('u')} AS agent_code, u.district, u.status, u.level, u.parent_id, u.bank_details, u.bank_checked, CASE WHEN u.role = 'dealer' THEN (SELECT string_agg(d.name, ', ' ORDER BY d.id) FROM dealers d WHERE d.owner_id = u.id) END AS shop FROM users u WHERE ${payee('u')} ORDER BY u.id DESC`).all();
  const ids = agents.map((a) => a.id);
  const [stats, asks] = [await agentStatsMany(ids), await openAsks(ids)];
  return agents.map((a) => ({ ...a, stats: stats.get(a.id), ask: asks.get(a.id) || null }));
});
// Every agent's balance next to what the orders and payouts say (backend/src/balance.js).
route('GET', '/api/admin/payouts/check', { role: 'admin', finance: true }, async () => ({ at: localNow(), ...await balance.check(syncLedger) }));
route('GET', '/api/admin/payouts', { role: 'admin', finance: true }, async () =>
  await db.prepare(`SELECT p.*, u.name AS agent_name, ${payeeCode('u')} AS agent_code FROM payouts p JOIN users u ON u.id = p.agent_id ORDER BY p.id DESC LIMIT 500`).all());

const isBank = (method) => /^bank/i.test(method);
route('POST', '/api/admin/payouts', { role: 'admin', finance: true, bodyLimit: 6 * 1024 * 1024 }, async ({ body, user, req, log }) => {
  const agentId = int(body.agent_id, { min: 1, name: 'Agent' });
  const amount = int(body.amount, { min: 1, name: 'Amount' });
  const method = str(body.method, { max: 40, name: 'Method' });
  const ref = str(body.ref, { max: 60, name: 'Bank reference' });
  const receipt = body.receipt ? await saveImageOrPdf(body.receipt, 4 * 1024 * 1024, 'pay-') : '';
  const note = str(body.note, { max: 200, name: 'Note' });
  const settings = await getSettings();
  const r = ledger.rules(settings);
  if (r.max && amount > r.max) throw bad(`One payout can be at most ${await rupees(r.max)} (Settings, Commission and payouts)`);
  await syncLedger();
  // Only pay what is approved, so a typo cannot overpay.
  // Checked and saved in one transaction, so two payouts at the same moment cannot both pass.
  const out = await tx(async () => {
    const a = await db.prepare(`SELECT u.* FROM users u WHERE u.id=? AND ${payee('u')}`).get(agentId);
    if (!a) throw bad('Agent not found');
    const shop = a.role === 'dealer';
    const { balance } = await agentStats(agentId);
    if (amount > balance) {
      throw bad(balance > 0 ? `${shop ? "This shop's" : "This agent's"} balance is ${await rupees(balance)}. You can pay at most that.`
        : `This ${shop ? 'shop' : 'agent'} has no balance to pay yet. Commission can be paid when it is approved, after the order is delivered.`);
    }
    if (amount < r.min) throw bad(`One payout is at least ${await rupees(r.min)} (Settings, Commission and payouts)`);
    if (isBank(method)) {
      if (!a.bank_details) throw bad(shop ? 'The owner of the shop has to add the bank details first, in their Wallet' : "Add the agent's bank details first (Agents, Edit)");
      if (!a.bank_checked && body.bank_ok !== true) throw bad(`Check the bank details with the ${shop ? 'owner of the shop' : 'agent'}, then tick the box`);
      if (!ref) throw bad('Write the reference number of the bank transfer');
      if (await db.prepare('SELECT 1 FROM payouts WHERE lower(ref) = lower(?) AND undone_at IS NULL').get(ref)) throw bad('A payout with this reference number is already recorded');
      if (!a.bank_checked) await db.prepare(`UPDATE users SET bank_checked = ${NOW} WHERE id = ?`).run(agentId);
    }
    const info = await db.prepare('INSERT INTO payouts (agent_id, amount, method, ref, note, who, receipt) VALUES (?,?,?,?,?,?,?)').run(agentId, amount, method, ref, note, user.name, receipt);
    const id = Number(info.lastInsertRowid);
    await ledger.add({ agent_id: agentId, kind: 'payout', amount: -amount, payout_id: id, note, who: user.name });
    await shopTeam.pay(agentId, amount, id, user.name);
    return { id };
  });
  const agentName = await nameOf('users', agentId);
  const paid = await rupees(amount);
  await log({ kind: 'payouts', what: `Recorded a payout to ${agentName}`, now: ref ? `${paid}, ${ref}` : paid });
  await alertAdmins('alert_money', req, `${user.name} recorded a payout to ${agentName}`, [['Amount', paid], ['Method', method], ['Reference', ref]], 'If this was not you or your team, open Security and check who did it.');
  return out;
});

// A payout recorded by mistake is undone, never deleted: the amount goes back to the agent's balance with a line of its own.
route('POST', '/api/admin/payouts/:id/undo', { role: 'admin', finance: true }, async ({ params, body, user, req, log }) => {
  const why = str(body.note, { min: 3, max: 200, name: 'Reason' });
  const p = await tx(async () => {
    const x = await db.prepare('SELECT p.*, u.name FROM payouts p JOIN users u ON u.id = p.agent_id WHERE p.id = ?').get(Number(params.id));
    if (!x) throw new HttpError(404, 'Payout not found');
    if (x.undone_at) throw bad('This payout is already undone');
    await db.prepare(`UPDATE payouts SET undone_at = ${NOW}, undone_note = ? WHERE id = ?`).run(why, x.id);
    await ledger.add({ agent_id: x.agent_id, kind: 'payout_back', amount: x.amount, payout_id: x.id, note: why, who: user.name });
    await shopTeam.undone(x.id, why);
    return x;
  });
  await log({ kind: 'payouts', what: `Undid a payout to ${p.name}`, old: await rupees(p.amount), now: why, level: 'warn' });
  await alertAdmins('alert_money', req, `${user.name} undid a payout to ${p.name}`, [['Amount', await rupees(p.amount)], ['Reason', why]], 'If this was not you or your team, open Security and check who did it.');
  return { ok: true };
});

// ---------------------------------------------------------------- admin: commission and its ledger
// Orders the customer paid for whose commission is not approved yet. due = the day it is approved by itself.
route('GET', '/api/admin/commissions', { role: 'admin', finance: true }, async ({ user }) => {
  await syncLedger();
  const r = ledger.rules(await getSettings());
  const rows = await db.prepare(`SELECT o.id, o.order_no, o.customer_name, o.status, o.total, o.refunded, o.paid_at, o.delivered_at, substr(COALESCE(o.delivered_at, o.updated_at), 1, 10) AS day,
      ${ledger.HELD} AS held, ${ledger.CHECKING} AS checking, ${ledger.SHOP_HOLD} AS shop_hold, CASE WHEN oc.helper = 1 THEN 'helper' ELSE oc.role END AS role, oc.amount, u.name, u.id AS agent_id FROM ${OC} oc JOIN orders o ON o.id = oc.order_id JOIN users u ON u.id = oc.agent_id
    WHERE NOT oc.ok AND oc.amount > 0 AND ${PAID} ORDER BY o.delivered_at NULLS LAST, o.id, oc.id`).all();
  const by = new Map();
  for (const { role, amount, name, agent_id, day, ...o } of rows) {
    if (!by.has(o.id)) by.set(o.id, { ...o, due: o.status === 'delivered' ? ledger.addDays(day, r.days) : '', amount: 0, split: [] });
    const x = by.get(o.id);
    x.amount += amount;
    x.split.push({ role, amount, name, agent_id });
  }
  const today = localNow().slice(0, 10);
  // Finance does not need to know who the customer is.
  const orders = [...by.values()].map(({ customer_name, total, refunded, ...x }) => (user.role === 'admin' ? { ...x, customer_name, total, refunded } : x));
  return { orders, today, days: r.days, auto: r.auto, payday: ledger.nextPayday(today, r.payday), min: r.min, max: r.max };
});
route('POST', '/api/admin/commissions/approve', { role: 'admin' }, async ({ body, user, log }) => {
  const ids = [...new Set((Array.isArray(body.orders) ? body.orders : []).slice(0, 500).map((x) => int(x, { min: 1, name: 'Order' })))];
  if (!ids.length) throw bad('Choose an order');
  await syncLedger();
  const n = await ledger.approve(await getSettings(), ids, user.name, localNow().slice(0, 10));
  if (!n && (await db.prepare(`SELECT COUNT(*) n FROM orders o WHERE o.id = ANY(?) AND ${ledger.SHOP_HOLD}`).get(ids)).n) throw bad('This order came through a dealer shop. Decide first who gets the commission (Payouts, Shop sales).');
  if (!n && (await db.prepare(`SELECT COUNT(*) n FROM orders o WHERE o.id = ANY(?) AND ${ledger.CHECKING}`).get(ids)).n) throw bad('The customer is the lead of another agent, or the agent ordered it themselves. Decide first who gets the commission (Payouts, To review).');
  if (!n) throw bad((await db.prepare(`SELECT COUNT(*) n FROM orders o WHERE o.id = ANY(?) AND ${ledger.HELD}`).get(ids)).n ? 'Add your cost of the product first (Payouts, Missing costs). Then the commission can be approved.' : 'Nothing to approve. The order has to be delivered first.');
  const nos = (await db.prepare(`SELECT o.order_no FROM orders o WHERE o.id = ANY(?) AND o.status = 'delivered' AND NOT ${ledger.HELD} AND NOT ${ledger.CHECKING} ORDER BY o.id`).all(ids)).map((x) => x.order_no);
  await log({ kind: 'payouts', what: `Approved the commission of ${n} order${n === 1 ? '' : 's'}`, now: nos.slice(0, 10).join(', ') + (nos.length > 10 ? ` and ${nos.length - 10} more` : '') });
  return { ok: true, count: n };
});
// What you pay for a product. Plans on the site without a cost, and sold lines without one (their plan can be gone).
route('GET', '/api/admin/costs', { role: 'admin' }, async () => {
  const ON_SITE = "(pl.active = 1 AND p.active = 1 AND pl.billing <> 'ask') AS shown FROM plans pl JOIN products p ON p.id = pl.product_id";
  const [plans, setups, sold] = await Promise.all([
    db.prepare(`SELECT pl.id AS plan_id, 0 AS setup, p.name AS product_name, pl.name AS plan_name, pl.price, pl.billing, ${ON_SITE} WHERE pl.cost_price = 0 AND pl.cost_free = 0`).all(),
    db.prepare(`SELECT pl.id AS plan_id, 1 AS setup, p.name AS product_name, pl.name || ', setup fee' AS plan_name, pl.setup_fee AS price, 'once' AS billing, ${ON_SITE}
      WHERE pl.setup_cost = 0 AND pl.setup_cost_free = 0 AND pl.setup_fee > 0 AND pl.billing IN ('month','year')`).all(),
    db.prepare(`SELECT i.plan_id, i.setup, CASE WHEN i.plan_id IS NULL THEN i.product_name ELSE '' END AS product_name, CASE WHEN i.plan_id IS NULL THEN i.plan_name ELSE '' END AS plan_name, MIN(i.id) AS item_id, MAX(i.unit_price) AS price,
        COUNT(DISTINCT o.id) AS orders, COUNT(DISTINCT w.order_id) FILTER (WHERE i.unit_commission > 0) AS waiting
      FROM order_items i JOIN orders o ON o.id = i.order_id LEFT JOIN (SELECT DISTINCT oc.order_id FROM ${OC} oc WHERE NOT oc.ok AND oc.amount > 0) w ON w.order_id = o.id
      WHERE i.unit_cost = 0 AND i.cost_free = 0 AND ${PAID} GROUP BY 1, 2, 3, 4`).all(),
  ]);
  const key = (x) => `${x.plan_id}:${x.setup}`;
  const of = new Map(sold.filter((x) => x.plan_id).map((x) => [key(x), x]));
  const rows = [...plans, ...setups].map((p) => ({ ...p, orders: 0, waiting: 0, ...(of.get(key(p)) ? { orders: of.get(key(p)).orders, waiting: of.get(key(p)).waiting } : {}) })).filter((p) => p.shown || p.orders);
  for (const x of sold) if (!x.plan_id) rows.push({ ...x, billing: 'once', shown: false });
  return rows.sort((a, b) => b.waiting - a.waiting || b.orders - a.orders || a.product_name.localeCompare(b.product_name) || a.price - b.price);
});
route('POST', '/api/admin/costs', { role: 'admin' }, async ({ body, log }) => {
  const list = (Array.isArray(body.rows) ? body.rows : []).slice(0, 300).map((x) => {
    const free = x.free === true;
    return { setup: x.setup ? 1 : 0, plan: int(x.plan_id, { min: 1, name: 'Plan', allowNull: true }), item: int(x.item_id, { min: 1, name: 'Order line', allowNull: true }), free, cost: free ? 0 : int(x.cost, { min: 1, name: 'Your cost' }) };
  });
  if (!list.length) throw bad('Type a cost first');
  const { orders, notes } = await tx(async () => {
    let orders = 0;
    const notes = [];
    for (const x of list) {
      const y = x.plan ? await db.prepare(`SELECT p.name AS product_name, pl.name${x.setup ? " || ', setup fee'" : ''} AS plan_name FROM plans pl JOIN products p ON p.id = pl.product_id WHERE pl.id = ? AND ${x.setup ? 'pl.setup_cost = 0 AND pl.setup_cost_free = 0' : 'pl.cost_price = 0 AND pl.cost_free = 0'}`).get(x.plan)
        : await db.prepare(`SELECT product_name, plan_name FROM order_items WHERE id = ? AND plan_id IS NULL AND ${NO_COST}`).get(x.item);
      if (!y) continue; // saved in another window meanwhile
      if (x.plan) await db.prepare(`UPDATE plans SET ${x.setup ? 'setup_cost = ?, setup_cost_free = ?' : 'cost_price = ?, cost_free = ?'} WHERE id = ?`).run(x.cost, x.free ? 1 : 0, x.plan);
      orders += x.plan ? await (x.setup ? fillSetup : fillPlan)(x.plan, x.cost, x.free) : await fillCost(x.cost, x.free, 'plan_id IS NULL AND product_name = ? AND plan_name = ?', y.product_name, y.plan_name);
      notes.push([`Added your cost of ${y.product_name}, ${y.plan_name}`, x.free ? 'No cost' : await rupees(x.cost)]);
    }
    return { orders, notes };
  });
  for (const [what, now] of notes) await log({ kind: 'products', what, old: 'Not added', now });
  await syncLedger();
  return { ok: true, count: notes.length, orders };
});
// Every line of the ledger (or of one agent), newest first.
route('GET', '/api/admin/ledger', { role: 'admin', finance: true }, async ({ query }) => {
  await syncLedger();
  const id = Number(query.get('agent')) || 0;
  const rows = await db.prepare(`SELECT x.*, u.name AS agent_name, ${payeeCode('u')} AS agent_code FROM (${LEDGER_ROWS} ${id ? 'WHERE l.agent_id = ?' : ''}) x JOIN users u ON u.id = x.agent_id
    ORDER BY x.at DESC, x.id DESC LIMIT 2000`).all(...(id ? [id] : []));
  return { rows, limited: rows.length >= 2000 };
});
// An agent who was paid for an order that was refunded later: they gave the money back, or the store lets it go.
route('POST', '/api/admin/agents/:id/settle', { role: 'admin', finance: true }, async ({ params, body, user, req, log }) => {
  const id = Number(params.id);
  const amount = int(body.amount, { min: 1, name: 'Amount' });
  if (body.way === 'forgiven' && user.role !== 'admin') throw new HttpError(403, 'Only an admin can let the money go');
  const way = body.way === 'forgiven' ? 'Let go by the store' : 'Paid back by the agent';
  const note = str(body.note, { max: 200, name: 'Note' });
  await tx(async () => {
    if (!await db.prepare(`SELECT 1 FROM users u WHERE u.id=? AND ${payee('u')}`).get(id)) throw new HttpError(404, 'Agent not found');
    const { balance } = await agentStats(id);
    if (balance >= 0) throw bad('This agent does not owe anything');
    if (amount > -balance) throw bad(`This agent owes ${await rupees(-balance)}. You can settle at most that.`);
    await ledger.add({ agent_id: id, kind: 'settle', amount, note: note ? `${way}: ${note}` : way, who: user.name });
  });
  const name = await nameOf('users', id);
  await log({ kind: 'payouts', what: `Settled what ${name} owed`, now: `${await rupees(amount)}, ${way}`, level: 'warn' });
  await alertAdmins('alert_money', req, `${user.name} settled what ${name} owed`, [['Amount', await rupees(amount)], ['How', way]], 'If this was not you or your team, open Security and check who did it.');
  return { ok: true };
});

// ---------------------------------------------------------------- messages
// Agents and dealer shops talk to the store (any admin answers). Agents also talk to people in their own team line: their leader, their Business Development Manager,
// and the people under them. Admins can read every conversation and answer the store ones.
const MSG_MAX = 2000;
// Who can write: an agent, and everybody of a dealer shop (they have only the store in their list).
const chatter = (user) => { if (!['agent', 'dealer'].includes(user.role)) throw new HttpError(403, 'You do not have access to this'); return user; };
const msgBody = (v) => {
  const s = String(v == null ? '' : v).replace(/\r\n/g, '\n').trim();
  if (!s) throw bad('Type a message');
  if (s.length > MSG_MAX) throw bad(`A message can be at most ${MSG_MAX} characters`);
  return s;
};
// Everyone this agent may message: the store, their leader and Business Development Manager, and their own team (active people only).
async function msgContacts(user) {
  const out = [{ key: 'store', kind: 'store', name: (await getSettings()).store_name || 'Store', role: 'store' }];
  const parent = user.parent_id ? await agentRow(user.parent_id) : null;
  const grand = parent && parent.parent_id ? await agentRow(parent.parent_id) : null;
  // A Team Leader's leader is their Business Development Manager; a Sales Partner has a leader and, above them, a Business Development Manager.
  if (parent && parent.status === 'active') out.push({ key: String(parent.id), kind: 'team', user: parent, role: parent.level === 1 ? 'main' : 'leader' });
  if (grand && grand.status === 'active') out.push({ key: String(grand.id), kind: 'team', user: grand, role: 'main' });
  const kids = await db.prepare("SELECT * FROM users WHERE role = 'agent' AND status = 'active' AND parent_id = ? ORDER BY name").all(user.id);
  const grandKids = kids.length ? await db.prepare("SELECT * FROM users WHERE role = 'agent' AND status = 'active' AND parent_id = ANY(?) ORDER BY name").all(kids.map((k) => k.id)) : [];
  for (const k of kids) out.push({ key: String(k.id), kind: 'team', user: k, role: 'sub' });
  for (const k of grandKids) out.push({ key: String(k.id), kind: 'team', user: k, role: 'subsub', via: (kids.find((x) => x.id === k.parent_id) || {}).name || '' });
  return out;
}
const pairOf = (kind, me, otherId) => (kind === 'store' ? [me, null] : [Math.min(me, otherId), Math.max(me, otherId)]);
async function findConv(kind, a, b) {
  return db.prepare('SELECT * FROM conversations WHERE kind = ? AND a_id = ? AND COALESCE(b_id, 0) = ?').get(kind, a, b || 0);
}
async function getOrMakeConv(kind, a, b) {
  const c = await findConv(kind, a, b);
  if (c) return c;
  await db.prepare('INSERT INTO conversations (kind, a_id, b_id) VALUES (?,?,?) ON CONFLICT DO NOTHING').run(kind, a, b);
  return findConv(kind, a, b);
}
async function markRead(userId, convId) {
  const last = (await db.prepare('SELECT COALESCE(MAX(id), 0) m FROM messages WHERE conversation_id = ?').get(convId)).m;
  await db.prepare(`INSERT INTO message_reads (user_id, conversation_id, last_read) VALUES (?,?,?)
    ON CONFLICT (user_id, conversation_id) DO UPDATE SET last_read = GREATEST(message_reads.last_read, EXCLUDED.last_read)`).run(userId, convId, last);
}
async function unreadFor(userId, convIds) {
  if (!convIds.length) return new Map();
  const rows = await db.prepare(`SELECT m.conversation_id id, COUNT(*) n FROM messages m
     LEFT JOIN message_reads r ON r.conversation_id = m.conversation_id AND r.user_id = ?
     WHERE m.conversation_id = ANY(?) AND m.id > COALESCE(r.last_read, 0) AND COALESCE(m.sender_id, 0) <> ?
     GROUP BY m.conversation_id`).all(userId, convIds, userId);
  return new Map(rows.map((r) => [r.id, r.n]));
}
async function lastMessages(convIds) {
  if (!convIds.length) return new Map();
  const rows = await db.prepare(`SELECT DISTINCT ON (conversation_id) conversation_id id, body, sender_id, created_at FROM messages
     WHERE conversation_id = ANY(?) ORDER BY conversation_id, id DESC`).all(convIds);
  return new Map(rows.map((r) => [r.id, r]));
}
async function threadOf(convId) {
  return db.prepare(`SELECT m.id, m.body, m.created_at, m.sender_id, u.name AS sender_name, u.role AS sender_role FROM messages m
     LEFT JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? ORDER BY m.id DESC LIMIT 300`).all(convId).then((r) => r.reverse());
}
// One short email when someone gets a new message and had nothing unread in that chat (not one per message).
async function emailNewMessage(conv, sender, body, toUsers) {
  if (!mail.mailStatus().configured) return;
  const store = await storeName();
  for (const u of toUsers) {
    const n = (await unreadFor(u.id, [conv.id])).get(conv.id) || 0;
    if (n !== 1) continue;
    const from = sender.role === 'admin' ? store : sender.name;
    const link = `${mail.siteUrl()}/${u.role === 'admin' ? 'admin#messages' : u.role === 'dealer' ? 'dealer#support' : 'agent#messages'}`;
    const short = body.length > 300 ? `${body.slice(0, 300)}...` : body;
    await mail.sendMail({ to: u.email, fromName: store, subject: `New message from ${from} | ${store}`,
      text: `${from} wrote:\n\n${short}\n\nReply here: ${link}`,
      html: mail.layout(store, `New message from ${from}`, `<div style="background:#f3f4f6;border-radius:10px;padding:12px 14px;margin:0 0 12px;font-size:14px;white-space:pre-line">${mail.esc(short)}</div>`
        + mail.button(link, 'Open messages')) });
  }
}

// Send one default auto-reply in a store chat if the agent's latest message has waited longer than chat_auto_reply_mins without an admin reply.
async function maybeAutoReply(conv) {
  if (!conv || conv.kind !== 'store') return;
  const s = await getSettings();
  const mins = Number(s.chat_auto_reply_mins ?? 5);
  const reply = String(s.chat_auto_reply || '').trim();
  if (!reply || !Number.isFinite(mins) || mins <= 0) return;
  const last = await db.prepare('SELECT id, sender_id, created_at FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1').get(conv.id);
  if (!last || last.sender_id !== conv.a_id) return;
  const sentMs = Date.parse(`${String(last.created_at).replace(' ', 'T')}+05:30`);
  const nowMs = Date.parse(`${localNow().replace(' ', 'T')}+05:30`);
  if (!Number.isFinite(sentMs) || !Number.isFinite(nowMs) || nowMs - sentMs < mins * 60 * 1000) return;
  await db.prepare('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, NULL, ?)').run(conv.id, reply);
  await db.prepare(`UPDATE conversations SET last_at = ${NOW} WHERE id = ?`).run(conv.id);
}

// ---- agent side
route('GET', '/api/messages/contacts', { role: 'any' }, async ({ user }) => {
  const contacts = await msgContacts(chatter(user));
  const convs = [];
  for (const c of contacts) {
    const [a, b] = pairOf(c.kind, user.id, c.user && c.user.id);
    const conv = await findConv(c.kind, a, b);
    if (conv && c.kind === 'store') await maybeAutoReply(conv);
    c.conv = conv;
    if (conv) convs.push(conv.id);
  }
  const unread = await unreadFor(user.id, convs);
  const last = await lastMessages(convs);
  return contacts.map((c) => {
    const lm = c.conv && last.get(c.conv.id);
    return { key: c.key, kind: c.kind, role: c.role, via: c.via || '', name: c.user ? c.user.name : c.name,
      level: c.user ? c.user.level : 0, district: c.user ? c.user.district || '' : '', phone: c.user && ['leader', 'main'].includes(c.role) ? c.user.phone : '',
      unread: c.conv ? unread.get(c.conv.id) || 0 : 0, last: lm ? { body: lm.body.slice(0, 120), at: lm.created_at, mine: lm.sender_id === user.id } : null };
  });
});
async function agentConv(user, key, create) {
  const c = (await msgContacts(chatter(user))).find((x) => x.key === String(key));
  if (!c) throw new HttpError(404, 'You can message the store, your leader, your Business Development Manager and your own team');
  const [a, b] = pairOf(c.kind, user.id, c.user && c.user.id);
  return { c, conv: create ? await getOrMakeConv(c.kind, a, b) : await findConv(c.kind, a, b) };
}
route('GET', '/api/messages/with/:key', { role: 'any' }, async ({ user, params }) => {
  const { c, conv } = await agentConv(user, params.key, false);
  if (conv && c.kind === 'store') await maybeAutoReply(conv);
  if (conv) await markRead(user.id, conv.id);
  const msgs = conv ? await threadOf(conv.id) : [];
  const store = (await getSettings()).store_name || 'Store';
  return { key: c.key, kind: c.kind, role: c.role, name: c.user ? c.user.name : c.name,
    messages: msgs.map((m) => ({ id: m.id, body: m.body, at: m.created_at, mine: m.sender_id === user.id,
      from: m.sender_id === user.id ? 'You' : m.sender_id === null ? `${store} (Auto-reply)` : m.sender_role === 'admin' ? `${store} (${(m.sender_name || 'Admin').split(' ')[0]})` : (m.sender_name || 'Someone') })) };
});
route('POST', '/api/messages/with/:key', { role: 'any' }, async ({ user, params, body }) => {
  const text = msgBody(body.body);
  const { c, conv } = await agentConv(user, params.key, true);
  const info = await db.prepare('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?,?,?)').run(conv.id, user.id, text);
  await db.prepare(`UPDATE conversations SET last_at = ${NOW} WHERE id = ?`).run(conv.id);
  await markRead(user.id, conv.id);
  const to = c.kind === 'store' ? await db.prepare("SELECT * FROM users WHERE role = 'admin'").all() : [c.user];
  await emailNewMessage(conv, user, text, to);
  return { id: Number(info.lastInsertRowid) };
});
route('GET', '/api/messages/unread', { role: 'any' }, async ({ user }) => {
  // Agents: their own chats. Admins: the store chats (agent-to-agent chats are for reading, not answering).
  const convs = user.role === 'admin'
    ? await db.prepare("SELECT id FROM conversations WHERE kind = 'store'").all()
    : await db.prepare('SELECT id FROM conversations WHERE a_id = ? OR b_id = ?').all(user.id, user.id);
  const m = await unreadFor(user.id, convs.map((c) => c.id));
  return { unread: [...m.values()].reduce((s, n) => s + n, 0) };
});

// ---- admin side: every conversation
// The dealer shop of somebody who signs in as one: as its owner, or as its staff.
const SHOP_OF = `COALESCE((SELECT d.name FROM dealers d WHERE d.owner_id = a.id ORDER BY d.id LIMIT 1), (SELECT d.name FROM dealer_staff s JOIN dealer_branches b ON b.id = s.branch_id JOIN dealers d ON d.id = b.dealer_id WHERE s.user_id = a.id))`;
route('GET', '/api/admin/messages', { role: 'admin' }, async ({ user }) => {
  const convs = await db.prepare(`SELECT c.*, a.name a_name, a.level a_level, a.agent_code a_code, a.district a_district, a.role a_role, ${SHOP_OF} a_shop,
      b.name b_name, b.level b_level, b.agent_code b_code, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) n
     FROM conversations c JOIN users a ON a.id = c.a_id LEFT JOIN users b ON b.id = c.b_id ORDER BY c.last_at DESC LIMIT 500`).all();
  const ids = convs.map((c) => c.id);
  const unread = await unreadFor(user.id, ids);
  const last = await lastMessages(ids);
  return convs.filter((c) => c.n > 0).map((c) => {
    const lm = last.get(c.id);
    return { id: c.id, kind: c.kind, last_at: c.last_at, count: c.n, unread: c.kind === 'store' ? unread.get(c.id) || 0 : 0, unread_team: c.kind === 'team' ? unread.get(c.id) || 0 : 0,
      a: { id: c.a_id, name: c.a_name, level: c.a_level, code: c.a_code || '', district: c.a_district || '', ...(c.a_role === 'dealer' ? { shop: c.a_shop || 'Dealer shop' } : {}) },
      b: c.b_id ? { id: c.b_id, name: c.b_name, level: c.b_level, code: c.b_code } : null,
      last: lm ? { body: lm.body.slice(0, 120), at: lm.created_at, from_admin: lm.sender_id && !(lm.sender_id === c.a_id || lm.sender_id === c.b_id) } : null };
  });
});
// Start (or open) the store chat with an agent.
route('POST', '/api/admin/messages/start', { role: 'admin' }, async ({ body }) => {
  const a = await db.prepare(`SELECT a.*, ${SHOP_OF} AS shop FROM users a WHERE a.id = ? AND a.role IN ('agent', 'dealer')`).get(int(body.agent_id, { min: 1, name: 'Agent' }));
  if (!a) throw new HttpError(404, 'Agent not found');
  if (a.status === 'pending') throw bad('Approve this agent first');
  return { id: (await getOrMakeConv('store', a.id, null)).id, a: { id: a.id, name: a.name, level: a.level, code: a.agent_code || '', district: a.district || '', ...(a.role === 'dealer' ? { shop: a.shop || 'Dealer shop' } : {}) } };
});
route('GET', '/api/admin/messages/:id', { role: 'admin' }, async ({ user, params }) => {
  const c = await db.prepare('SELECT * FROM conversations WHERE id = ?').get(Number(params.id));
  if (!c) throw new HttpError(404, 'Conversation not found');
  await markRead(user.id, c.id);
  const msgs = await threadOf(c.id);
  return { id: c.id, kind: c.kind, can_reply: c.kind === 'store',
    messages: msgs.map((m) => ({ id: m.id, body: m.body, at: m.created_at, sender_id: m.sender_id, from: m.sender_id === null ? 'Auto-reply' : (m.sender_name || 'Someone'), admin: m.sender_id === null || m.sender_role === 'admin', mine: m.sender_id === user.id })) };
});
route('POST', '/api/admin/messages/:id', { role: 'admin' }, async ({ user, params, body }) => {
  const text = msgBody(body.body);
  const c = await db.prepare('SELECT * FROM conversations WHERE id = ?').get(Number(params.id));
  if (!c) throw new HttpError(404, 'Conversation not found');
  if (c.kind !== 'store') throw bad('This is a chat between two agents. You can read it; message an agent from your own store chat with them.');
  const info = await db.prepare('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?,?,?)').run(c.id, user.id, text);
  await db.prepare(`UPDATE conversations SET last_at = ${NOW} WHERE id = ?`).run(c.id);
  await markRead(user.id, c.id);
  await emailNewMessage(c, user, text, [await db.prepare('SELECT * FROM users WHERE id = ?').get(c.a_id)]);
  return { id: Number(info.lastInsertRowid) };
});

// ---------------------------------------------------------------- admin: settings
route('GET', '/api/admin/settings', { role: 'admin' }, async () => (await getSettings()));
route('PUT', '/api/admin/settings', { role: 'admin' }, async ({ body, user, req, log }) => {
  const s = {
    store_name: str(body.store_name, { min: 2, max: 40, name: 'Store name' }),
    tagline: str(body.tagline, { max: 100, name: 'Tagline' }),
    currency: str(body.currency, { min: 1, max: 6, name: 'Currency' }),
    whatsapp: str(body.whatsapp, { max: 20, name: 'WhatsApp' }).replace(/[^\d]/g, ''),
    hotline: str(body.hotline, { max: 30, name: 'Hotline' }),
    ...Object.fromEntries([['company', 60, 'Company name'], ['address', 120, 'Address'], ['contact_phone', 30, 'Contact number']]
      .filter(([k]) => body[k] !== undefined).map(([k, max, name]) => [k, str(body[k], { max, name }).replace(/[^\S\n]+/g, ' ').replace(/ ?\n\s*/g, '\n')])),
    bank_details: str(body.bank_details, { max: 400, name: 'Bank details' }),
    palette: PALETTES.includes(body.palette) ? body.palette : ((await getSettings()).palette || 'forest'),
    team_parent_pct: String(num(body.team_parent_pct ?? 20, { min: 0, max: 90, name: 'Upline agent share' })),
    team_grand_pct: String(num(body.team_grand_pct ?? 10, { min: 0, max: 90, name: 'Top agent share' })),
    team_limit_l1: String(int(body.team_limit_l1 ?? 10, { min: 0, max: 1000, name: 'Team Leaders per Business Development Manager' })),
    team_limit_l2: String(int(body.team_limit_l2 ?? 5, { min: 0, max: 1000, name: 'Sales Partners per Team Leader' })),
  };
  // Commission rules. A page that was open since before they existed does not send them.
  const has = (k) => body[k] !== undefined;
  if (has('refund_days')) s.refund_days = String(int(body.refund_days, { min: 0, max: 90, name: 'Days for refunds' }));
  if (has('commission_approval')) s.commission_approval = body.commission_approval === 'admin' ? 'admin' : 'auto';
  if (has('payout_days')) s.payout_days = ledger.RULES[body.payout_days] ? body.payout_days : '';
  if (has('payout_min')) s.payout_min = String(int(body.payout_min || 0, { min: 0, name: 'Smallest payout' }));
  if (has('payout_max')) s.payout_max = String(int(body.payout_max || 0, { min: 0, name: 'Largest payout' }));
  if (has('renewal_months')) s.renewal_months = String(int(body.renewal_months || 0, { min: 0, max: 120, name: 'Months renewals pay commission' }));
  if (has('comm_cap_first')) s.comm_cap_first = String(num(body.comm_cap_first || 0, { min: 0, max: 100, name: 'Commission limit of a sale' }));
  if (has('comm_cap_renew')) s.comm_cap_renew = String(num(body.comm_cap_renew || 0, { min: 0, max: 100, name: 'Commission limit of a renewal' }));
  if (has('remind_days')) s.remind_days = remind.TIMES[body.remind_days] ? String(body.remind_days) : '';
  if (has('pay_days')) s.pay_days = String(int(body.pay_days, { min: 2, max: 30, name: 'Days to pay' }));
  if (has('chat_auto_reply_mins')) s.chat_auto_reply_mins = String(int(body.chat_auto_reply_mins || 0, { min: 0, max: 1440, name: 'Chat auto-reply wait (minutes)' }));
  if (has('chat_auto_reply')) s.chat_auto_reply = str(body.chat_auto_reply, { max: 1000, name: 'Chat auto-reply message' });
  if (has('remind_by')) s.remind_by = body.remind_by === 'email' ? 'email' : 'both';
  if (has('empty_share')) s.empty_share = body.empty_share === 'seller' ? 'seller' : 'company';
  if (Number(s.payout_max) && Number(s.payout_min) > Number(s.payout_max)) throw bad('The smallest payout cannot be more than the largest');
  if (Number(s.team_parent_pct) + Number(s.team_grand_pct) > 90) throw bad('The two team shares together can be at most 90%, so the seller always keeps some commission');
  const before = await getSettings();
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  await tx(async () => {
    await policyNow(); // the rules until now, when no order has written them down yet
    for (const [k, v] of Object.entries(s)) await up.run(k, v);
    await policyNow(user.name);
  });
  await logChanges(log, 'settings', '', { store_name: 'store name', tagline: 'tagline', currency: 'currency', whatsapp: 'WhatsApp number', hotline: 'hotline', company: 'company name', address: 'address', contact_phone: 'contact number', palette: 'colour theme',
    team_parent_pct: "Team Leader's share", team_grand_pct: "manager's share", team_limit_l1: 'limit of Team Leaders per Business Development Manager', team_limit_l2: 'limit of Sales Partners per Team Leader',
    ...Object.fromEntries([['refund_days', 'days for refunds before commission is approved'], ['commission_approval', 'way commission is approved'], ['payout_days', 'payout days'], ['payout_min', 'smallest payout'],
      ['payout_max', 'largest payout'], ['empty_share', 'share of an empty post'], ['renewal_months', 'months renewals pay commission'], ['comm_cap_first', 'commission limit of a sale'], ['comm_cap_renew', 'commission limit of a renewal'], ['remind_days', 'payment reminders'], ['pay_days', 'days to pay an order'], ['remind_by', 'way payment reminders are sent']].filter(([k]) => s[k] !== undefined)) }, before, s,
  (k, v) => (k === 'remind_days' ? remind.TIMES[v] || v : k === 'remind_by' ? (v === 'email' ? 'Email' : 'Email and SMS') : k === 'payout_days' ? ledger.RULES[v] || v : k === 'commission_approval' ? (v === 'admin' ? 'An admin approves' : 'By itself') : k === 'empty_share' ? (v === 'seller' ? 'The seller' : 'The company') : /^comm_cap/.test(k) ? (Number(v) ? `${v}% after your cost` : 'No limit') : /_pct$/.test(k) && v !== '' ? `${v}%` : v));
  if (s.bank_details !== (before.bank_details || '')) await bankChanged(req, user, log, 'the bank details shown to customers', before.bank_details, s.bank_details);
  return { ok: true };
});

// Every version of the commission rules, newest first, and how many orders were made with each.
route('GET', '/api/admin/policies', { role: 'admin' }, async () => {
  const now = await tx(() => policyNow());
  const [rows, old] = await Promise.all([
    db.prepare('SELECT p.id, p.rules, p.who, p.created_at, (SELECT COUNT(*) FROM orders o WHERE o.policy_id = p.id AND o.agent_id IS NOT NULL) AS orders FROM policies p ORDER BY p.id DESC LIMIT 200').all(),
    db.prepare('SELECT COUNT(*) AS n FROM orders WHERE policy_id IS NULL AND agent_id IS NOT NULL').get(),
  ]);
  return { now, before: old.n, versions: rows.map(({ rules, ...x }) => ({ ...x, ...JSON.parse(rules) })) };
});

// Websites we made for customers, with their links: shown on the page customers open from an agent's link (at most 12).
route('PUT', '/api/admin/works', { role: 'admin' }, async ({ body, log }) => {
  if (!Array.isArray(body.works) || body.works.length > 12) throw bad('You can show at most 12 websites');
  const list = body.works.map((w) => {
    const name = str(w && w.name, { min: 2, max: 60, name: 'Name of the website' });
    let url = null;
    try { url = new URL(/^https?:\/\//i.test(w.url) ? w.url : `https://${w.url}`); } catch { /* not a link */ }
    if (!url || !['http:', 'https:'].includes(url.protocol) || !/\.[a-z]{2,}$/i.test(url.hostname) || url.username || url.href.length > 300) throw bad(`Check the link of ${name}`);
    const photo = String(w.photo || '');
    if (photo && (photo.length > 400 || !/^(https:\/\/|\/uploads\/)[^\s"'<>]+$/.test(photo))) throw bad(`Add the photo of ${name} again`);
    return { name, url: url.href, photo };
  });
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('works', JSON.stringify(list));
  await log({ kind: 'settings', what: 'Changed the websites we made', now: list.map((w) => w.name).join(', ') || 'None' });
  return { works: list };
});

// The questions customers are asked at the checkout (at most 6, each with at most 8 answers to tap).
route('PUT', '/api/admin/questions', { role: 'admin' }, async ({ body, log }) => {
  if (!Array.isArray(body.questions) || body.questions.length > 6) throw bad('You can ask at most 6 questions');
  const line = (v, max, name) => str(v, { max, name }).replace(/\s+/g, ' ');
  const list = body.questions.map((x) => {
    const q = line(x && x.q, 120, 'Question');
    if (!q) throw bad('Write the question, or remove it');
    const answers = [...new Set((Array.isArray(x.answers) ? x.answers : []).map((a) => line(a, 60, 'Answer')).filter(Boolean))];
    if (answers.length > 8) throw bad('A question can have at most 8 answers');
    return { q, answers, must: x.must === true };
  });
  if (new Set(list.map((x) => x.q)).size < list.length) throw bad('The same question is there twice');
  const text = (l) => l.map((x) => x.q).join(' | ') || 'None';
  const before = pj((await getSettings()).questions, []);
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('questions', JSON.stringify(list));
  await log({ kind: 'settings', what: 'Changed the checkout questions', old: text(before), now: text(list) });
  return { questions: list };
});

// ---------------------------------------------------------------- admin: security
// The audit log can only be read here: there is no route that changes or deletes a line.
const LOG_KINDS = ['signin', 'orders', 'products', 'payouts', 'users', 'training', 'settings'];
const ALERTS = { alert_device: 'An admin signs in from a new device', alert_tries: 'There are many wrong passwords', alert_money: 'Bank details, payouts or refunds change', alert_errors: 'Something breaks on the site' };
const LOG_COLUMNS = 'id, at, user_id, who, kind, what, old_value, new_value, n, level, device, ip, place';
const roleOf = (u) => (u.role === 'admin' ? 'Admin' : u.role === 'finance' ? 'Finance' : u.role === 'dealer' ? 'Dealer shop' : ROLE_NAME[u.level] || 'Agent');
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');

async function liveSessions(req, userId = 0) {
  const mine = parseCookies(req).sid;
  return (await db.prepare(`SELECT s.token, s.user_id, s.last_at, s.device, s.place, s.ip, u.name, u.role, u.level FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.expires_at > ?${userId ? ' AND s.user_id = ?' : ''} ORDER BY (s.token = ?) DESC, s.last_at DESC`).all(...[Date.now(), ...(userId ? [userId] : []), mine]))
    .map(({ token, ...x }) => ({ id: sec.sessionId(token), user_id: x.user_id, name: x.name, role: roleOf(x), device: x.device, place: x.place, ip: x.ip, last_at: x.last_at, me: token === mine }));
}

route('GET', '/api/admin/security/overview', { role: 'admin' }, async ({ user }) => {
  const [s, pw, suspended, wrong, latest, first] = await Promise.all([
    getSettings(),
    db.prepare("SELECT at FROM audit_log WHERE user_id = ? AND code = 'password' ORDER BY id DESC LIMIT 1").get(user.id),
    db.prepare(`SELECT COUNT(*) AS n, (SELECT COUNT(*) FROM sessions s JOIN users x ON x.id = s.user_id WHERE x.status = 'suspended' AND s.expires_at > ?) AS signed_in
      FROM users WHERE status = 'suspended'`).get(Date.now()),
    db.prepare(`SELECT id, at, what, n, place FROM audit_log WHERE kind = 'signin' AND code LIKE 'wrong:%' AND ms > ? AND substr(at, 1, 10) = ${TODAY} ORDER BY n DESC, id DESC LIMIT 200`).all(Date.now() - 86400000),
    db.prepare(`SELECT ${LOG_COLUMNS} FROM audit_log WHERE kind <> 'signin' ORDER BY id DESC LIMIT 5`).all(),
    db.prepare('SELECT at FROM audit_log ORDER BY id LIMIT 1').get(),
  ]);
  const many = wrong.filter((w) => w.n >= 5);
  return {
    password_at: pw ? pw.at : '', two_step: !!user.two_step_phone, mail_on: mail.mailStatus().configured, alerts_on: Object.keys(ALERTS).filter((k) => s[k] !== '0').length, alerts: Object.keys(ALERTS).length,
    suspended: suspended.n, suspended_signed_in: suspended.signed_in, wrong_today: wrong.reduce((t, w) => t + w.n, 0), worst: many[0] || null, latest, since: first ? first.at : '',
  };
});

route('GET', '/api/admin/security/users', { role: 'admin' }, async ({ user }) => {
  const [users, last, dev] = await Promise.all([
    db.prepare("SELECT id, name, email, role, level, status, agent_code FROM users ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'finance' THEN 1 ELSE 2 END, name").all(),
    db.prepare("SELECT DISTINCT ON (user_id) user_id, at FROM audit_log WHERE code = 'signin' AND user_id IS NOT NULL ORDER BY user_id, id DESC").all(),
    db.prepare('SELECT user_id, COUNT(*) AS n FROM sessions WHERE expires_at > ? GROUP BY user_id').all(Date.now()),
  ]);
  const lastBy = new Map(last.map((x) => [x.user_id, x.at]));
  const devBy = new Map(dev.map((x) => [x.user_id, x.n]));
  return users.map((u) => ({ id: u.id, name: u.name, email: u.email, code: u.agent_code || '', role: roleOf(u), status: u.status, last: lastBy.get(u.id) || '', devices: devBy.get(u.id) || 0, me: u.id === user.id }));
});

route('GET', '/api/admin/security/users/:id', { role: 'admin' }, async ({ params, req, user }) => {
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(Number(params.id));
  if (!u) throw new HttpError(404, 'User not found');
  const last = await db.prepare("SELECT at, place, device FROM audit_log WHERE user_id = ? AND code = 'signin' ORDER BY id DESC LIMIT 1").get(u.id);
  return { id: u.id, name: u.name, email: u.email, role: roleOf(u), admin: isOffice(u), two_step: !!u.two_step_phone, status: u.status, me: u.id === user.id, last: last || null,
    devices: await liveSessions(req, u.id), log: await db.prepare(`SELECT ${LOG_COLUMNS} FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT 8`).all(u.id), mail_on: mail.mailStatus().configured };
});

route('POST', '/api/admin/security/users/:id/sign-out', { role: 'admin' }, async ({ params, req, user, log }) => {
  const u = await db.prepare('SELECT id, name FROM users WHERE id = ?').get(Number(params.id));
  if (!u) throw new HttpError(404, 'User not found');
  const n = await endSessions(u.id, u.id === user.id ? req : null);
  await log({ kind: 'users', what: u.id === user.id ? 'Signed out their own other devices' : `Signed out ${u.name} everywhere`, now: `${n} device${n === 1 ? '' : 's'}` });
  return { signed_out: n };
});

// Emails the person a link to choose a new password. Once it is sent, the old password and every device stop working.
route('POST', '/api/admin/security/users/:id/new-password', { role: 'admin' }, async ({ params, user, log }) => {
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(Number(params.id));
  if (!u) throw new HttpError(404, 'User not found');
  if (u.id === user.id) throw bad('Change your own password in Settings.');
  if (u.status !== 'active') throw bad('Only active users can get a new password.');
  if (!mail.mailStatus().configured) throw bad('Emails are off, so the link can\'t be sent. Connect Gmail in Settings, or type a new password for them in Agents.');
  const store = await storeName();
  const link = await newPasswordLink(u, 'reset');
  const r = await mail.sendMail({
    to: u.email, fromName: store, subject: `Choose a new ${store} password`,
    text: `Hi ${u.name},\n\n${store} asked you to choose a new password. Your old password no longer works.\nChoose it here (the link works for ${TOKEN_HOURS.reset} hours, once):\n${link}\n\nIf the link has expired, use "Forgot password?" on the sign-in page.`,
    html: mail.layout(store, 'Choose a new password', mail.p(`Hi ${mail.esc(u.name.split(' ')[0])}, ${mail.esc(store)} asked you to choose a new password. Your old password no longer works.`)
      + mail.button(link, 'Choose a new password') + mail.p(`The link works once, for ${TOKEN_HOURS.reset} hours. If it has expired, use "Forgot password?" on the sign-in page.`)),
  });
  if (!r.sent) throw bad(`${r.error}. Their password was not changed.`);
  // The link just sent must stay valid, so this does not use changePassword().
  await db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(crypto.randomBytes(32).toString('hex')), u.id);
  const n = await endSessions(u.id);
  await log({ kind: 'users', code: 'reset', what: `Asked ${u.name} for a new password`, now: `${n} device${n === 1 ? '' : 's'} signed out` });
  return { ok: true, to: u.email };
});

// ?q= &who=<user id or "none"> &kind= &from= &to= (YYYY-MM-DD) &before=<id> &all=1 (for the download, at most 5000 lines)
route('GET', '/api/admin/security/log', { role: 'admin' }, async ({ query }) => {
  const conds = []; const vals = [];
  const add = (sql, ...v) => { conds.push(sql); vals.push(...v); };
  const q = String(query.get('q') || '').trim().slice(0, 80);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    add('(what ILIKE ? OR who ILIKE ? OR old_value ILIKE ? OR new_value ILIKE ? OR place ILIKE ? OR ip ILIKE ?)', like, like, like, like, like, like);
  }
  const who = query.get('who');
  if (who === 'none') add("user_id IS NULL AND who = 'Not signed in'"); else if (/^\d{1,9}$/.test(who || '')) add('user_id = ?', Number(who));
  if (LOG_KINDS.includes(query.get('kind'))) add('kind = ?', query.get('kind'));
  if (isDay(query.get('from'))) add('at >= ?', query.get('from'));
  if (isDay(query.get('to'))) add('at <= ?', `${query.get('to')} 99`);
  if (/^\d{1,9}$/.test(query.get('before') || '')) add('id < ?', Number(query.get('before')));
  const size = query.get('all') === '1' ? 5000 : 50;
  const rows = await db.prepare(`SELECT ${LOG_COLUMNS} FROM audit_log ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${size + 1}`).all(...vals);
  return { rows: rows.slice(0, size), more: rows.length > size };
});

route('GET', '/api/admin/security/devices', { role: 'admin' }, async ({ req }) => liveSessions(req));
route('DELETE', '/api/admin/security/devices/:id', { role: 'admin' }, async ({ params, req, log }) => {
  const mine = parseCookies(req).sid;
  const s = (await db.prepare('SELECT s.token, s.device, u.name FROM sessions s JOIN users u ON u.id = s.user_id').all()).find((x) => sec.sessionId(x.token) === params.id);
  if (!s) throw new HttpError(404, 'This device is already signed out');
  if (s.token === mine) throw bad('This is the device you are using now. Use Sign out in the menu.');
  await db.prepare('DELETE FROM sessions WHERE token = ?').run(s.token);
  await log({ kind: 'users', what: `Signed out a device of ${s.name}`, now: s.device });
  return { ok: true };
});
route('POST', '/api/admin/security/devices/sign-out-others', { role: 'admin' }, async ({ req, log }) => {
  const n = (await db.prepare('DELETE FROM sessions WHERE token <> ?').run(parseCookies(req).sid || '')).changes;
  await log({ kind: 'users', what: 'Signed out every other device, of all users', now: `${n} device${n === 1 ? '' : 's'}`, level: 'warn' });
  return { signed_out: n };
});

// The code at sign in. Turning it on proves first that the SMS reaches the phone, so nobody locks themselves out.
// Each change needs the password: a signed-in device left open is not enough.
const BACKUP_CODES = 8;
async function newBackupCodes(userId) {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const codes = Array.from({ length: BACKUP_CODES }, () => Array.from({ length: 8 }, () => letters[crypto.randomInt(letters.length)]).join(''));
  await db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(userId);
  for (const c of codes) await db.prepare('INSERT INTO backup_codes (user_id, code_hash) VALUES (?,?)').run(userId, backupHash(userId, c));
  return codes.map((c) => `${c.slice(0, 4)}-${c.slice(4)}`);
}
const cleanMobile = (p) => { const m = lkMobile(p); if (!m) throw bad('Please enter a valid mobile number'); return m; };
route('GET', '/api/admin/security/two-step', { role: 'admin', finance: true }, async ({ user }) => ({
  on: !!user.two_step_phone, phone: hiddenPhone(user.two_step_phone), sms_on: sms.smsStatus().configured,
  my_phone: lkMobile(user.phone) ? `0${lkMobile(user.phone)}` : '',
  codes_left: Number((await db.prepare('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ?').get(user.id)).n),
}));
route('POST', '/api/admin/security/two-step/start', { role: 'admin', finance: true }, async ({ body, user, req }) => {
  if (!sms.smsStatus().configured) throw bad('SMS is not connected, so a code can\'t be sent.');
  const mobile = cleanMobile(body.phone);
  await askPassword(req, user, body.password);
  if (!(await sec.countTry('step-sms', clientIp(req), { account: String(user.id), max: 5 }))) throw new HttpError(429, TOO_MANY_CODES);
  const out = await sendCode(`on:${user.id}:${mobile}`, mobile, 'code');
  if (!out.sent) throw new HttpError(503, `${out.error}. Nothing was changed.`);
  return { phone: `0${mobile}` };
});
route('POST', '/api/admin/security/two-step/confirm', { role: 'admin', finance: true }, async ({ body, user, req, log }) => {
  const mobile = cleanMobile(body.phone);
  const use = await checkPhoneCode(`on:${user.id}:${mobile}`, body.code);
  const codes = await tx(async () => {
    await use();
    await db.prepare('UPDATE users SET two_step_phone = ? WHERE id = ?').run(mobile, user.id);
    return newBackupCodes(user.id);
  });
  const n = await endSessions(user.id, req);
  const what = user.two_step_phone ? 'Changed the phone for sign-in codes' : 'Turned on the code at sign in';
  await log({ kind: 'users', what, old: user.two_step_phone ? hiddenPhone(user.two_step_phone) : 'Off', now: hiddenPhone(mobile) });
  await alertAdmins('', req, `${user.name}: ${what.toLowerCase()}`, [['Account', `${user.name} (${user.email})`], ['Phone', hiddenPhone(mobile)]], 'If this was not you or your team, change the password now.');
  return { codes, phone: hiddenPhone(mobile), signed_out: n };
});
route('POST', '/api/admin/security/two-step/codes', { role: 'admin', finance: true }, async ({ body, user, req, log }) => {
  if (!user.two_step_phone) throw bad('Turn on the code at sign in first.');
  await askPassword(req, user, body.password);
  const codes = await tx(() => newBackupCodes(user.id));
  await log({ kind: 'users', what: 'Made new backup codes', level: 'warn' });
  return { codes };
});
// Your own, or another admin's who lost their phone and backup codes ({ user_id }).
route('POST', '/api/admin/security/two-step/off', { role: 'admin', finance: true }, async ({ body, user, req, log }) => {
  const u = body.user_id ? await db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('admin','finance')").get(Number(body.user_id) || 0) : user;
  if (body.user_id && user.role !== 'admin') throw new HttpError(403, 'You do not have access to this');
  if (!u) throw new HttpError(404, 'User not found');
  await askPassword(req, user, body.password);
  if (!u.two_step_phone) return { ok: true };
  await tx(async () => {
    await db.prepare("UPDATE users SET two_step_phone = '' WHERE id = ?").run(u.id);
    await db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(u.id);
    await db.prepare('DELETE FROM signin_steps WHERE user_id = ?').run(u.id);
  });
  const what = `Turned off the code at sign in${u.id === user.id ? '' : ` for ${u.name}`}`;
  await log({ kind: 'users', what, old: hiddenPhone(u.two_step_phone), now: 'Off', level: 'warn' });
  await alertAdmins('', req, `${user.name}: ${what.toLowerCase()}`, [['Account', `${u.name} (${u.email})`]], 'If this was not you or your team, change the password and turn the code on again.');
  return { ok: true };
});

route('GET', '/api/admin/security/alerts', { role: 'admin' }, async () => {
  const s = await getSettings();
  return { mail_on: mail.mailStatus().configured, alerts: Object.entries(ALERTS).map(([key, label]) => ({ key, label, on: s[key] !== '0' })) };
});
route('PUT', '/api/admin/security/alerts', { role: 'admin' }, async ({ body, req, user, log }) => {
  if (!Object.hasOwn(ALERTS, body.key) || typeof body.on !== 'boolean') throw bad('Choose which email to turn on or off');
  const was = (await getSettings())[body.key] !== '0';
  if (was === body.on) return { ok: true };
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(body.key, body.on ? '1' : '0');
  await log({ kind: 'settings', what: `Turned ${body.on ? 'on' : 'off'} the email "${ALERTS[body.key]}"`, old: was ? 'On' : 'Off', now: body.on ? 'On' : 'Off', level: body.on ? '' : 'warn' });
  // Always sent, so nobody can switch the alerts off quietly.
  if (!body.on) await alertAdmins('', req, `${user.name} turned off a security email`, [['Email', ALERTS[body.key]]], 'If this was not you or your team, open Security and turn it on again.');
  return { ok: true };
});

// ---------------------------------------------------------------- static files
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf',
};
const PAGES = { '/': 'index.html', '/products': 'shop/index.html', '/shop': 'shop/index.html', '/product': 'product.html', '/checkout': 'checkout.html', '/order': 'order.html',
  '/track': 'track.html', '/login': 'login.html', '/register': 'register.html', '/agent': 'agent.html', '/admin': 'admin.html',
  '/reset': 'reset.html', '/integration': 'integration.html', '/dealers': 'dealers.html', '/dealer': 'dealer.html', '/verify': 'verify.html', '/terms': 'legal.html', '/privacy': 'legal.html' };

// Content fingerprint for a file, remembered until the file changes (size or time). Big files (videos) use size + time.
const etags = new Map();
function fileEtag(file, stat) {
  const key = `${file}|${stat.size}|${stat.mtimeMs}`;
  let tag = etags.get(key);
  if (!tag) {
    tag = stat.size > 2 * 1024 * 1024 ? `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`
      : `"${crypto.createHash('sha1').update(fs.readFileSync(file)).digest('base64url').slice(0, 20)}"`;
    etags.set(key, tag);
  }
  return tag;
}

// Pages ask for their scripts and styles by content (/js/common.js?v=abc), so browsers keep those files for good
// and still get the new one straight after an update.
const versionOf = (file) => { try { return fileEtag(file, fs.statSync(file)).replace(/[^\w-]/g, '').slice(0, 12); } catch { return ''; } };
const versioned = (url) => { const v = versionOf(path.join(PUBLIC_DIR, url)); return v ? `${url}?v=${v}` : url; };
// What WhatsApp, Messages and Facebook show when someone shares a link: the logo and one line. They need the full address.
const shareTags = () => `<meta property="og:site_name" content="SmartTime">
  <meta property="og:type" content="website">
  <meta property="og:title" content="SmartTime">
  <meta property="og:description" content="Your Network. Your Business. Your Future.">
  <meta property="og:image" content="${mail.siteUrl()}/img/smarttime-share.png?v=2">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
</head>`;
const pageHtml = (file) => (testSite.on() ? testSite.page : String)(fs.readFileSync(file, 'utf8')).replace('</head>', shareTags)
  .replace(/(src|href)="(\/(?:js|css)\/[\w.-]+)"/g, (all, attr, url) => `${attr}="${versioned(url)}"${url === '/js/i18n.js' ? ` data-words="${versioned('/js/words.js')}"` : ''}`);

function serveStatic(req, res, pathname, version = '') {
  let base = PUBLIC_DIR;
  let rel = PAGES[pathname] || pathname;
  if (pathname.startsWith('/uploads/')) { base = UPLOAD_DIR; rel = pathname.slice('/uploads/'.length); }
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base + path.sep)) return false;
  let stat;
  try { stat = fs.statSync(file); } catch { return false; }
  if (!stat.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  const forGood = base === PUBLIC_DIR && version && version === versionOf(file);
  const cache = base === UPLOAD_DIR ? 'public, max-age=86400' : forGood ? 'public, max-age=31536000, immutable' : 'no-cache';
  // Vercel keeps a copy close to the visitor (only Vercel reads this header). A new deployment starts with an empty cache.
  // A ?v= that does not match is never kept, or an old file could stay under the new address.
  const cdn = base === UPLOAD_DIR || req.headers.range || ext === '.mp4' || ext === '.webm' || (version && !forGood) ? {}
    : { 'Vercel-CDN-Cache-Control': forGood ? 'max-age=31536000' : 'max-age=600, stale-while-revalidate=86400' };
  // Browsers re-check the other site files on every visit. They are matched by a fingerprint of their contents (ETag), not by date:
  // hosts like Vercel give every file the same old date, so a date check would keep showing the previous version.
  const page = ext === '.html' && base === PUBLIC_DIR ? Buffer.from(pageHtml(file)) : null;
  const etag = page ? `"${crypto.createHash('sha1').update(page).digest('base64url').slice(0, 20)}"` : fileEtag(file, stat);
  const common = { ...cdn, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache, ETag: etag,
    'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' };
  if (req.headers['if-none-match'] === etag && !req.headers.range) {
    res.writeHead(304, { ...cdn, 'Cache-Control': cache, ETag: etag });
    return res.end(), true;
  }
  if (page) {
    res.writeHead(200, { ...common, 'Accept-Ranges': 'none', 'Content-Length': page.length });
    return res.end(req.method === 'HEAD' ? undefined : page), true;
  }
  // Byte ranges let browsers seek inside videos.
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : stat.size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : stat.size - 1;
    if (start < 0) start = 0;
    if (end >= stat.size) end = stat.size - 1;
    if (start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return res.end(), true;
    }
    res.writeHead(206, { ...common, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end(), true;
    fs.createReadStream(file, { start, end }).pipe(res);
    return true;
  }
  res.writeHead(200, { ...common, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end(), true;
  fs.createReadStream(file).pipe(res);
  return true;
}

// Files kept in the database (on hosts with no lasting disk, like Vercel), served at /api/files/<name>.
// Big files (the product video) go out in pieces of at most 4 MB: video players ask for byte ranges anyway,
// and Vercel limits one response to 4.5 MB.
const FILE_CHUNK = 4 * 1024 * 1024;
async function serveDbFile(req, res, name) {
  const f = await fileInfo(name);
  if (!f) return false;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0;
  let end = f.size - 1;
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, f.size - Number(m[2]));
    end = m[1] && m[2] ? Math.min(Number(m[2]), f.size - 1) : f.size - 1;
    if (start > end || start >= f.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${f.size}` });
      return res.end(), true;
    }
  }
  const ranged = !!(m && (m[1] || m[2]));
  // A HEAD request just asks for the size; a big download without a range still gets the first piece only.
  const partial = ranged || (req.method !== 'HEAD' && f.size > FILE_CHUNK);
  if (partial && end - start + 1 > FILE_CHUNK) end = start + FILE_CHUNK - 1;
  const headers = { 'Content-Type': f.content_type, 'Cache-Control': 'public, max-age=86400', 'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff', 'Content-Length': end - start + 1 };
  if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${f.size}`;
  res.writeHead(partial ? 206 : 200, headers);
  if (req.method === 'HEAD') return res.end(), true;
  res.end(await fileChunk(name, start, end - start + 1));
  return true;
}

// ---------------------------------------------------------------- server
async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let pathname;
  let where = 'The site';
  try { pathname = decodeURIComponent(url.pathname); } catch { pathname = '/'; }
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  const fileMatch = /^\/api\/files\/([\w.-]+)$/.exec(pathname);
  if (fileMatch && (req.method === 'GET' || req.method === 'HEAD')) {
    try { if (await serveDbFile(req, res, fileMatch[1])) return; } catch (e) { console.error(e); await problems.note('server', { error: e, where: 'A photo or video' }); }
    return sendJson(res, 404, { error: 'File not found' });
  }

  if (!pathname.startsWith('/api/')) {
    if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, pathname, url.searchParams.get('v') || '')) return;
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<h1>404 - Page not found</h1><p><a href="/">Back to the store</a></p>');
  }

  try {
    let match = null;
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(pathname);
      if (m) { match = { r, m }; break; }
    }
    if (!match) throw new HttpError(404, 'Not found');
    const { r, m } = match;
    where = `${r.method} ${r.pattern}`; // the pattern, so no order number or token goes into an error
    const params = {};
    r.keys.forEach((k, i) => { params[k] = m[i + 1]; });

    const user = await getUser(req);
    if (r.role) {
      if (!user) throw new HttpError(401, 'Please sign in');
      if (r.role !== 'any' && user.role !== r.role && !(r.finance && user.role === 'finance')) throw new HttpError(403, 'You do not have access to this');
      if (user.status !== 'active') throw new HttpError(403, 'Your account is not active yet');
    }

    let body = {};
    let rawBody = null;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // Compare the media type itself (before any ";"), so "text/plain; application/json" does not pass.
      const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (r.raw && r.raw !== 'json') {
        // Raw uploads use a non-form content type, so browsers block cross-site posts (CSRF).
        if (r.raw === 'pdf' ? ct !== 'application/pdf' : !/^video\/[\w.+-]+$/.test(ct)) throw new HttpError(415, r.raw === 'pdf' ? 'Please choose a PDF file' : 'Send the video file');
        rawBody = await readBody(req, r.bodyLimit);
      } else {
        // JSON-only bodies: blocks cross-site form posts (CSRF) since they cannot send application/json.
        if (ct !== 'application/json') throw new HttpError(415, 'Send JSON');
        rawBody = await readBody(req, r.bodyLimit);
        const raw = rawBody.toString('utf8');
        try { body = raw ? JSON.parse(raw) : {}; } catch { throw bad('Invalid JSON'); }
        if (!body || typeof body !== 'object') body = {};
      }
    }

    // log({ kind, what, old, now }) adds a line to the audit log for the signed-in person.
    const log = (e) => sec.writeLog(req, clientIp(req), { user, ...e });
    const out = await r.handler({ req, res, params, query: url.searchParams, body, rawBody, user, log });
    if (res.headersSent) return; // the handler has sent a file by itself
    let headers = {};
    const status = (out && out.$status) || 200;
    if (out) delete out.$status;
    if (out && out.$headers) { headers = out.$headers; delete out.$headers; }
    sendJson(res, status, out === undefined ? { ok: true } : out, headers);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) {
      console.error(e);
      await problems.note('server', { error: e, where, device: sec.deviceName(req) });
    }
    if (res.headersSent) { res.destroy(); return; } // half a file: cut the line, so the browser does not take it for a whole one
    sendJson(res, status, { error: status === 500 ? 'Something went wrong. Please try again.' : e.message });
  }
}

// On a host (Vercel): serve static files immediately and only open the database for /api/ requests (once per warm instance).
async function hostedHandler(req, res) {
  if (String(req.url || '').startsWith('/api/')) {
    try {
      await init();
    } catch (e) {
      console.error(e);
      if (!e.refused) await problems.down(e);
      return sendJson(res, 503, { error: e.refused && testSite.on() ? e.message : 'The database is not reachable right now. Please try again in a minute.' });
    }
  }
  return handler(req, res);
}
module.exports = hostedHandler;
module.exports.handler = handler;
module.exports.start = init;

// Mistakes that no request waits for.
if (process.env.VERCEL || require.main === module) {
  process.on('unhandledRejection', (e) => { console.error(e); problems.note('server', { error: e instanceof Error ? e : new Error(String(e)), where: 'In the background' }); });
  process.on('uncaughtException', async (e) => { console.error(e); await problems.note('server', { error: e, where: 'In the background' }); process.exit(1); });
}

if (process.env.VERCEL) {
  // Vercel runs this file as a Node service and sends every request to the server it listens with.
  if (require.main === module) http.createServer(hostedHandler).listen(PORT);
} else if (require.main === module) {
  // On this PC (npm start): connect to the database first (and create the tables on first run), then listen.
  init().then(async ({ where }) => {
    const name = (await getSettings()).store_name;
    http.createServer(handler).listen(PORT, () => {
      console.log(`\n  ${name} is running`);
      console.log(`  Store:     http://localhost:${PORT}`);
      console.log(`  Login:     http://localhost:${PORT}/login`);
      console.log(`  Database:  ${where}`);
      console.log(`  Uploads:   ${storageWhere}\n`);
    });
  }).catch((e) => {
    console.error(`\n  Could not start the database: ${e.message}`);
    if (process.env.DATABASE_URL) console.error('  Check DATABASE_URL in your .env file.');
    console.error('');
    process.exit(1);
  });
}
