'use strict';
/* Errors of the site: caught, put together (the same one is one line with a count) and emailed to the admins.
 *
 * kind: 'server'  something broke while a page or button was answered      'job'   something the server does by itself
 *       'browser' something broke on a customer's or agent's own screen    'mail'  an email could not be sent     'sms'  an SMS could not be sent
 * Email: at the first time, when a fixed one comes back, and at most once a day while it goes on. A browser error waits for its third time, because old
 * phones and browser add-ons make many that mean nothing, and never brings the visitor's own words into the email. 'mail' only shows in the admin panel.
 * Nothing here may break the action it reports: note() and down() never throw. */
const crypto = require('node:crypto');
const { db, ROOT, sqlTime } = require('./db');
const mail = require('./mail');

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MAILS_AN_HOUR = 6;
const BROWSER_MAX = 50; // open browser errors that are kept, so nobody can fill the list
const BROWSER_TIMES = 3;
const KINDS = ['server', 'job', 'browser', 'mail', 'sms'];

// No customer data and no keys in an error: emails, long numbers, tokens and links are taken out.
const clean = (s, max = 300) => String(s == null ? '' : s)
  .replace(/(?:https?|postgres(?:ql)?):\/\/\S+/gi, '[link]').replace(/[^\s@"'<>()]+@[^\s@"'<>()]+\.\w+/g, '[email]')
  .replace(/\b(?=\w*\d)[A-Za-z0-9_-]{20,}\b/g, '[code]').replace(/\+?\d(?:[ -]?\d){5,}/g, '[number]')
  .replace(/\s+/g, ' ').trim().slice(0, max);
// The lines of our own files, like "backend/server.js:120:9 name".
function placeIn(stack) {
  return String(stack || '').split('\n').map((l) => /^\s*at (?:(.*?) \()?(?:file:\/\/)?(.*?):(\d+):(\d+)\)?$/.exec(l)).filter((m) => m && m[2].startsWith(ROOT) && !m[2].includes('node_modules'))
    .slice(0, 6).map((m) => `${m[2].slice(ROOT.length + 1)}:${m[3]}${m[1] ? ` ${clean(m[1], 60)}` : ''}`).join('\n');
}
// The same error with other numbers or names in it is still the same one.
const keyOf = (kind, what, where, at) => crypto.createHash('sha256').update([kind, what.replace(/\d+/g, '#').replace(/"[^"]*"|'[^']*'/g, '*'), where, at].join('|')).digest('hex').slice(0, 32);

const TITLE = { server: 'An error on the site', job: 'Something the site does by itself failed', browser: "An error on visitors' screens", sms: 'An SMS could not be sent' };
let settingOn = async () => true; // alert_errors, set by server.js
let sendTo = async () => {}; // (subject, title, html, text) to every admin, set by server.js

// Is it the database itself? Then nothing can be saved. A short hiccup is not: it is asked once more.
async function dbGone(e) {
  if (!e || !(/^(ECONN|ETIMEDOUT|ENOTFOUND|57P0|08|53300)/.test(e.code || '') || /timeout exceeded when trying to connect|Connection terminated|not started yet/i.test(e.message || ''))) return false;
  let timer;
  try {
    await Promise.race([db.prepare('SELECT 1 AS ok').get(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer')), 4000); })]);
    return false;
  } catch { return true; } finally { clearTimeout(timer); }
}

// Save one error, and tell the admins when it is time. { what, where, detail } or { error, where }.
async function note(kind, { error = null, what = '', where = '', detail = '', device = '' }) {
  try {
    if (await dbGone(error)) return void await down(error);
    const text = clean(what || (error && (error.message || error.name)) || 'Unknown error');
    const spot = clean(where, 120);
    const trace = error ? [error.code && `Code ${clean(error.code, 20)}`, placeIn(error.stack)].filter(Boolean).join('\n') : String(detail || '').split('\n').map((l) => clean(l, 160)).join('\n').slice(0, 900);
    const key = keyOf(kind, text, spot, trace.split('\n').find((l) => /:\d+/.test(l)) || '');
    const now = Date.now();
    if (kind === 'browser' && !await db.prepare('SELECT 1 FROM problems WHERE key = ?').get(key)
      && (await db.prepare("SELECT COUNT(*) AS n FROM problems WHERE kind = 'browser' AND fixed = 0").get()).n >= BROWSER_MAX) return;
    // A fixed one that comes back starts to count again, and is told again.
    const p = await db.prepare(`INSERT INTO problems (key, kind, what, spot, detail, device, last_ms) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT (key) DO UPDATE SET n = CASE WHEN problems.fixed = 1 THEN 1 ELSE problems.n + 1 END, back = CASE WHEN problems.fixed = 1 THEN 1 ELSE problems.back END,
        first_at = CASE WHEN problems.fixed = 1 THEN ${sqlTime.NOW} ELSE problems.first_at END, mail_ms = CASE WHEN problems.fixed = 1 THEN 0 ELSE problems.mail_ms END, fixed = 0,
        what = excluded.what, detail = excluded.detail, device = excluded.device, last_ms = excluded.last_ms, last_at = ${sqlTime.NOW} RETURNING *`).get(key, kind, text, spot, trace, clean(device, 60), now);
    if (kind === 'mail' || (kind === 'browser' && p.n < BROWSER_TIMES) || !mail.mailStatus().configured || !await settingOn()) return;
    if (p.mail_ms > now - DAY) return;
    if ((await db.prepare("SELECT COUNT(*) AS n FROM tries WHERE kind = 'problem-mail' AND at > ?").get(now - HOUR)).n >= MAILS_AN_HOUR) return;
    // Only one copy of the site sends it.
    if (!(await db.prepare('UPDATE problems SET mail_ms = ? WHERE id = ? AND mail_ms = ?').run(now, p.id, p.mail_ms)).changes) return;
    await db.prepare("INSERT INTO tries (kind, ip, account, at) VALUES ('problem-mail', '', '', ?)").run(now);
    const link = `${mail.siteUrl()}/admin#errors`;
    const rows = [['What', kind === 'browser' ? 'Open Errors to read it' : p.what], ['Where', p.spot], ['How often', p.n === 1 ? 'Once' : `${p.n} times since ${p.first_at.slice(0, 16)}`], ['Last time', p.last_at.slice(0, 16)]].filter(([, v]) => v);
    const title = p.back && p.n === 1 ? `${TITLE[kind]} came back` : TITLE[kind];
    const say = 'You get this again only if it still happens tomorrow, or if it comes back after you mark it as fixed.';
    await sendTo(title, title, `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 12px">${rows
      .map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#6b7280;vertical-align:top">${k}</td><td style="padding:3px 0"><b>${mail.esc(v)}</b></td></tr>`).join('')}</table>${mail.p(say)}${mail.button(link, 'Open Errors')}`,
    `${title}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${say}\n${link}`);
  } catch (e) {
    console.error('Error alert:', e.message);
    if (kind === 'server') await down(error || e);
  }
}

// The database does not answer, so nothing can be saved and nobody's address can be read: the email goes to the store's own Gmail, at most once an hour from each copy of the site.
let toldDown = 0;
async function down(error) {
  try {
    if (!mail.mailStatus().configured || Date.now() - toldDown < HOUR) return;
    toldDown = Date.now();
    const lines = ['SmartTime could not reach its database, so people can not buy or sign in right now.', `What it said: ${clean(error && (error.code || error.message))}`,
      'Look at Supabase first (is the project paused or full?), then at Vercel. The site goes on by itself when the database answers again.'];
    await mail.sendMail({ to: mail.mailStatus().from, fromName: 'SmartTime', subject: 'The database does not answer | SmartTime', text: lines.join('\n\n'),
      html: mail.layout('SmartTime', 'The database does not answer', lines.map((l) => mail.p(mail.esc(l))).join('')) });
  } catch (e) { console.error('Error alert:', e.message); }
}

// What the bell and the page count as open.
const OPEN = `fixed = 0 AND (kind <> 'browser' OR n >= ${BROWSER_TIMES})`;
const tidy = () => db.prepare('DELETE FROM problems WHERE last_ms < ?').run(Date.now() - 90 * DAY);

module.exports = { KINDS, OPEN, note, down, tidy, clean, setup: (x) => { settingOn = x.on; sendTo = x.send; } };
