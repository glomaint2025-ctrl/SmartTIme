'use strict';
// "I am not a robot" check on the forms anyone can send (Cloudflare Turnstile, free: dash.cloudflare.com -> Turnstile).
//   TURNSTILE_SITE_KEY=...     (public, the page shows the box with it)
//   TURNSTILE_SECRET_KEY=...   (secret, the server asks Cloudflare with it whether the tick is real)
// Put both in Vercel -> Project -> Settings -> Environment Variables. Without them there is no check; removing them turns it off.
const env = (k) => String(process.env[k] || '').trim();
const siteKey = () => (env('TURNSTILE_SECRET_KEY') ? env('TURNSTILE_SITE_KEY') : '');

// Each tick works once, for 5 minutes. When Cloudflare is down or our key is wrong, people are let in: the limits on
// wrong passwords, codes and orders still work, and nobody (the admin too) gets locked out of the store.
async function isHuman(token, ip) {
  if (!siteKey()) return true;
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ secret: env('TURNSTILE_SECRET_KEY'), response: token, ...(ip ? { remoteip: ip } : {}) }),
    });
    const d = await r.json();
    if (d.success === true) return true;
    const why = Array.isArray(d['error-codes']) ? d['error-codes'] : [];
    if (!why.some((c) => /secret|internal-error/.test(c))) return false;
    console.error('Robot check not working:', why.join(', '));
  } catch (e) { console.error('Robot check not reachable:', e.name); }
  return true;
}

module.exports = { siteKey, isHuman };
