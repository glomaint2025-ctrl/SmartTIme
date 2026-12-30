'use strict';
/*
 * Adds any missing sample agents (see backend/src/sample-team.js) to a running shop, through the admin's own "Add agent".
 * Nothing is deleted: existing agents, orders and settings stay. Then writes LOGINS.txt with every sample login.
 *   node backend/add-sample-team.js https://technest-indol.vercel.app
 *   node backend/add-sample-team.js http://localhost:3000
 * Signs in with the admin password in LOGINS.txt (or ADMIN_PASSWORD).
 */
const fs = require('node:fs');
const path = require('node:path');
const { ADMIN, sampleAgents, loginsText } = require('./src/sample-team');

const BASE = String(process.argv[2] || 'http://localhost:3000').replace(/\/+$/, '');
const LOGINS_FILE = process.env.LOGINS_FILE || path.join(__dirname, '..', 'LOGINS.txt');

(async () => {
  let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    for (const c of r.headers.getSetCookie()) { const kv = c.split(';')[0]; if (kv.startsWith('sid=')) cookie = kv; }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${method} ${url}: ${data.error || r.status}`);
    return data;
  };
  await call('POST', '/api/auth/login', { email: ADMIN.email, password: process.env.ADMIN_PASSWORD || ADMIN.password });

  let agents = await call('GET', '/api/admin/agents');
  const byEmail = () => new Map(agents.map((a) => [a.email.toLowerCase(), a]));
  let added = 0;
  for (const s of sampleAgents()) {
    const have = byEmail();
    if (have.has(s.email)) continue;
    const parent = s.parent ? have.get(s.parent) : null;
    if (s.parent && !parent) throw new Error(`Team leader ${s.parent} is missing for ${s.email}`);
    await call('POST', '/api/admin/agents', { name: s.name, email: s.email, phone: s.phone, city: s.city, password: s.password,
      parent_id: parent ? parent.id : null });
    agents = await call('GET', '/api/admin/agents');
    added++;
    process.stdout.write(added % 10 ? '.' : `${added}`);
  }
  // Report the team shape and write LOGINS.txt.
  const have = byEmail();
  const rows = [{ ...ADMIN, label: 'Admin', code: null }, ...sampleAgents().map((s) => ({ ...s, code: (have.get(s.email) || {}).agent_code }))];
  const products = await call('GET', '/api/admin/products');
  fs.writeFileSync(LOGINS_FILE, loginsText(rows, [`Products (${products.length}): ${products.map((p) => p.name).join(', ')}.`, '']));
  const lvl = (n) => agents.filter((a) => a.level === n).length;
  const k = have.get('agent1@technest.lk');
  const n = have.get('agent2@technest.lk');
  console.log(`\n  Added ${added} agents. Now: ${agents.length} agents (${lvl(1)} Business Development Managers, ${lvl(2)} Team Leaders, ${lvl(3)} Sales Partners).`);
  console.log(`  ${k.name}: team of ${k.team_size}. ${n.name}: team of ${n.team_size}.`);
  console.log(`  Logins written to ${LOGINS_FILE}`);
  await call('POST', '/api/auth/logout', {});
})().catch((e) => { console.error(`\n  ${e.message}\n`); process.exit(1); });
