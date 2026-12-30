'use strict';
// Sending SMS through Dialog eSMS (e-sms.dialog.lk, the "URL message" way: one key, no sign-in).
//   DIALOG_ESMS_KEY=...          (the URL message key from the eSMS portal; keep it secret, it spends the SMS money)
//   DIALOG_ESMS_MASK=SmartTime   (the sender name Dialog registered for you, with exactly the same capital letters)
// Put them in Vercel -> Project -> Settings -> Environment Variables. Without them no phone codes are asked for.
// For testing without Dialog: SMS_OUTBOX=<folder> saves each SMS there as a .json file instead of sending it.
const fs = require('node:fs');
const path = require('node:path');
const testSite = require('./test-site');
const mail = require('./mail');

const URL_SEND = 'https://e-sms.dialog.lk/api/v1/message-via-url/create/url-campaign';
const env = (k) => String(process.env[k] || '').trim();

function smsStatus() {
  // The test site never uses Dialog: its SMS come as emails to TEST_EMAIL.
  if (testSite.on()) return mail.mailStatus().configured ? { configured: true, via: 'email', from: 'test site' } : { configured: false, via: '', from: '' };
  if (env('SMS_OUTBOX')) return { configured: true, via: 'outbox', from: 'test outbox' };
  if (env('DIALOG_ESMS_KEY') && env('DIALOG_ESMS_MASK')) return { configured: true, via: 'dialog', from: env('DIALOG_ESMS_MASK') };
  return { configured: false, via: '', from: '' };
}

// Dialog always answers "200 OK"; the text of the answer is the result. 1 = sent.
const REASONS = {
  2005: 'Dialog did not accept the phone number', 2009: 'Dialog did not accept the phone number (it may block SMS)',
  2006: 'This Dialog account is not allowed to send by URL. Ask Dialog to turn it on',
  2007: 'Dialog did not accept the key. Check DIALOG_ESMS_KEY', 2008: 'The Dialog account has no credit left',
  2010: 'The Dialog package cannot be used for this', 2012: 'Dialog does not know the sender name "{from}". In Vercel, set DIALOG_ESMS_MASK to an approved name from your Dialog eSMS account, with the same capital letters, then redeploy',
};

const hooks = { failed: null }; // called with the reason when Dialog does not take an SMS (set in server.js)
// Send one SMS to a Sri Lankan mobile (9 digits, like 771234567). Never throws: { sent: true } or { sent: false, error }.
// The key is part of the address, so the address is never written to the log.
async function sendSms(mobile, text) {
  const st = smsStatus();
  if (!st.configured) return { sent: false, error: 'Sending SMS is not set up' };
  if (st.via === 'email') return mail.sendMail({ to: `0${mobile}`, fromName: 'SMS', subject: 'SMS', text, html: mail.layout('SmartTime', 'SMS', mail.p(mail.esc(text).replace(/\n/g, '<br>'))) });
  try {
    if (st.via === 'outbox') {
      fs.mkdirSync(env('SMS_OUTBOX'), { recursive: true });
      fs.writeFileSync(path.join(env('SMS_OUTBOX'), `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`), JSON.stringify({ to: `94${mobile}`, text }));
      return { sent: true };
    }
    const q = new URLSearchParams({ esmsqk: env('DIALOG_ESMS_KEY'), list: `94${mobile}`, source_address: st.from, message: text });
    const r = await fetch(`${URL_SEND}?${q}`, { signal: AbortSignal.timeout(10000) });
    const code = (await r.text()).trim().replace(/^"|"$/g, '');
    if (r.ok && code === '1') return { sent: true };
    console.error('SMS not sent. Dialog answered', r.status, /^\d{1,6}$/.test(code) ? code : '(not a code)');
    const error = (REASONS[code] || '').replace('{from}', st.from) || `Dialog could not send the SMS${/^\d{1,6}$/.test(code) ? ` (code ${code})` : ''}`;
    if (hooks.failed) await hooks.failed(error);
    return { sent: false, error };
  } catch (e) {
    console.error('SMS not sent:', e.name);
    if (hooks.failed) await hooks.failed('Could not reach Dialog');
    return { sent: false, error: 'Could not reach Dialog. Try again later' };
  }
}

// Dialog charges for each part: 160 letters in plain English (153 when there are more parts), 70 (67) with Sinhala, Tamil or emoji.
const plain = (t) => /^[\n\r\x20-\x5f\x61-\x7e]*$/.test(t);
function parts(t) {
  const [one, more] = plain(t) ? [160, 153] : [70, 67];
  const n = t.length + (plain(t) ? (t.match(/[[\]\\^{}|~]/g) || []).length : 0); // these letters count twice
  return n <= one ? 1 : Math.ceil(n / more);
}
// The same message written in several ways, the best one first: the first that costs the fewest SMS.
const cheapest = (ways) => { const least = Math.min(...ways.map(parts)); return ways.find((t) => parts(t) === least); };

module.exports = { hooks, smsStatus, sendSms, plain, parts, cheapest };
