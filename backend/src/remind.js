'use strict';
// Reminders for customers before the next payment of a monthly or yearly plan: which plans are due for one today, and what it says.
// Vercel calls GET /api/cron/reminders once a day (see "crons" in vercel.json) with the password in CRON_SECRET.
// A plan remembers its last reminder in subs.remind_for ("<payment day>:<days before>"), so running this again never sends it twice,
// and a day that was missed is made up for on the next one.
const crypto = require('node:crypto');
const { db } = require('./db');

// Settings -> remind_days. '' = no reminders.
const TIMES = { '': 'Off', 1: '1 day before', 3: '3 days before', 5: '5 days before', 7: '7 days before', '7,1': '7 days and 1 day before' };
const timesOf = (s) => String(s.remind_days || '').split(',').filter(Boolean).map(Number).sort((a, b) => a - b);
const daysTo = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// The reminder this plan should have had by today ('' = none). Nothing is sent by itself after the payment day.
function dueKey(sub, today, times) {
  const left = daysTo(today, sub.next_at);
  const t = sub.status === 'active' && left >= 0 ? times.find((n) => n >= left) : undefined;
  return t === undefined ? '' : `${sub.next_at}:${t}`;
}
const isDue = (sub, today, times) => { const k = dueKey(sub, today, times); return !!k && !sub.ext && k !== sub.remind_for && !String(sub.remind_at).startsWith(today); };

async function due(today, times) {
  if (!times.length) return [];
  const last = new Date(Date.parse(today) + Math.max(...times) * 864e5).toISOString().slice(0, 10);
  const rows = await db.prepare("SELECT * FROM subs WHERE status = 'active' AND ext = '' AND next_at >= ? AND next_at <= ? ORDER BY next_at, id").all(today, last);
  return rows.filter((x) => isDue(x, today, times));
}

// Two runs at the same moment: only the one that changes the row sends. Returns the plan as it is now, or undefined.
const claim = (sub, key, at) => db.prepare(`UPDATE subs SET remind_for = ?, remind_at = ?, remind_error = '' WHERE id = ? AND status = 'active' AND next_at = ? AND remind_for = ? AND remind_at = ? RETURNING *`)
  .get(key, at, sub.id, sub.next_at, sub.remind_for, sub.remind_at);
// Nothing could be sent: put the old values back, so the next run tries again.
const giveBack = (sub, key, error) => db.prepare('UPDATE subs SET remind_for = ?, remind_at = ?, remind_error = ? WHERE id = ? AND remind_for = ?').run(sub.remind_for, sub.remind_at, error, sub.id, key);

// The daily call must bring the password. Without CRON_SECRET (16 letters or more) nobody can start it from outside.
const secret = () => { const s = String(process.env.CRON_SECRET || '').trim(); return s.length >= 16 ? s : ''; };
function allowed(req) {
  const h = (v) => crypto.createHash('sha256').update(v).digest();
  return !!secret() && crypto.timingSafeEqual(h(String(req.headers.authorization || '')), h(`Bearer ${secret()}`));
}

const dayText = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

module.exports = { TIMES, timesOf, dueKey, isDue, due, claim, giveBack, allowed, automatic: () => !!secret(), dayText, daysTo };
