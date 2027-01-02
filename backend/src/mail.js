'use strict';
// Sending email through Gmail (an "App password" from the Google account, not the normal password).
//   GMAIL_USER=yourname@gmail.com
//   GMAIL_APP_PASSWORD=abcd efgh ijkl mnop        (16 letters; spaces are fine)
//   SITE_URL=https://your-site.vercel.app          (optional: the address used in email links)
// Put them in .env on this PC, and in Vercel -> Project -> Settings -> Environment Variables online.
// For testing without Gmail: MAIL_OUTBOX=<folder> saves each email there as a .json file instead of sending it.
const fs = require('node:fs');
const path = require('node:path');
const testSite = require('./test-site');

const user = () => String(process.env.GMAIL_USER || '').trim();
const pass = () => String(process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const outbox = () => String(process.env.MAIL_OUTBOX || '').trim();

function mailStatus() {
  if (user() && pass()) return { configured: true, via: 'gmail', from: user() };
  if (outbox()) return { configured: true, via: 'outbox', from: 'test outbox' };
  return { configured: false, via: '', from: '' };
}

// Where links in emails point. Never taken from the request (a faked Host header must not change reset links).
function siteUrl() {
  const s = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^/\s]+$/.test(s)) return s;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return `http://localhost:${Number(process.env.PORT) || 3000}`;
}

let transport = null;
function gmail() {
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: user(), pass: pass() },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
  }
  return transport;
}

// Company name, address and phone from Settings, as lines. An email still goes out when they cannot be read.
async function signedBy() {
  try {
    const s = await require('./db').getSettings();
    return [s.company, ...String(s.address || '').split('\n'), s.contact_phone && `Tel: ${s.contact_phone}`].map((x) => String(x || '').trim()).filter(Boolean);
  } catch { return []; }
}
const SIGN = '<!--signed-->'; // where layout() leaves room for it

const hooks = { failed: null }; // called with the reason when Gmail does not take an email (set in server.js)
// Send one email. Never throws: returns { sent: true } or { sent: false, error }.
async function sendMail({ to, subject, text, html, fromName = 'Store', attachments }) {
  const st = mailStatus();
  if (!st.configured) return { sent: false, error: 'Email sending is not set up' };
  if (testSite.on()) {
    if (testSite.quiet()) return { sent: true };
    ({ to, subject } = testSite.redirect({ to, subject }));
  }
  const by = await signedBy();
  html = html && html.replace(SIGN, () => (by.length ? p(`Kind regards,<br><b>${esc(by[0])}</b>${by.slice(1).map((x) => `<br>${esc(x)}`).join('')}`) : ''));
  text = text && by.length ? `${text}\n\nKind regards,\n${by.join('\n')}` : text;
  const name = String(fromName).replace(/["\r\n]/g, '').slice(0, 60) || 'Store';
  try {
    if (st.via === 'outbox') {
      fs.mkdirSync(outbox(), { recursive: true });
      const file = path.join(outbox(), `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
      fs.writeFileSync(file, JSON.stringify({ to, subject, text, html, from: name, attachments: attachments && attachments.map((a) => ({ filename: a.filename, base64: a.content.toString('base64') })) }, null, 1));
      return { sent: true };
    }
    await gmail().sendMail({ from: `"${name}" <${user()}>`, to, subject, text, html, attachments });
    return { sent: true };
  } catch (e) {
    console.error('Email to', to, 'failed:', e.message);
    // Gmail's usual reasons, in plain words.
    const msg = /Invalid login|BadCredentials|535/i.test(e.message) ? 'Gmail did not accept the address or App password'
      : /timeout|ETIMEDOUT|ECONNREFUSED|ENOTFOUND/i.test(e.message) ? 'Could not reach Gmail. Try again later'
        : 'The email could not be sent';
    if (hooks.failed) await hooks.failed(msg);
    return { sent: false, error: msg };
  }
}

// ---------- simple branded layout ----------
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function layout(store, title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#0a1f3a;padding:18px 24px;color:#ffffff;font-size:20px;font-weight:bold"><a href="${siteUrl()}" style="color:#ffffff;text-decoration:none"><img src="${siteUrl()}/img/smarttime-email.png?v=2" width="150" height="35" alt="${esc(store)}" style="display:block;border:0;color:#ffffff"></a></td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 14px;font-size:20px;line-height:1.3">${esc(title)}</h1>
${bodyHtml}
${SIGN}
</td></tr>
<tr><td style="padding:14px 24px;background:#f9fafb;color:#6b7280;font-size:12px">This email was sent by ${esc(store)}. If it was not meant for you, you can ignore it.</td></tr>
</table></td></tr></table></body></html>`;
}
const p = (html) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${html}</p>`;
const button = (href, label, showLink = true) => `<p style="margin:18px 0"><a href="${esc(href)}" style="display:inline-block;background:#0a1f3a;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">${esc(label)}</a></p>${showLink ? `
<p style="margin:0 0 12px;font-size:12px;color:#6b7280;word-break:break-all">Or open this link: ${esc(href)}</p>` : ''}`;
// [[name, value]] in a box, one under the other.
const details = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;border-radius:12px;padding:8px 16px;margin:0 0 6px">${rows.map(([k, v]) => `<tr><td style="padding:8px 0"><span style="font-size:12px;color:#6b7280">${esc(k)}</span><br><b style="font-size:16px;word-break:break-all">${esc(v)}</b></td></tr>`).join('')}</table>`;

module.exports = { hooks, mailStatus, signedBy, siteUrl, sendMail, layout, p, button, details, esc };
