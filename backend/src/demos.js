'use strict';
// Demos at a dealer shop (V5). An agent asks a shop to show a product to their customer, or a customer books one on the "Find a dealer shop" page.
//   new -> accepted -> booked -> done. Also: declined, cancelled, and noshow (nobody came; it can be booked again).
// A demo never changes who a customer belongs to, and nobody earns anything for it. The shop sees the phone number only after it accepts.
const crypto = require('node:crypto');
const { db, tx } = require('./db');

const OPEN = ['new', 'accepted', 'booked', 'noshow'];
const OPEN_SQL = "('new', 'accepted', 'booked', 'noshow')";
// What a shop can do, and from where.
const MOVES = { accepted: ['new'], declined: ['new'], booked: ['accepted', 'booked', 'noshow'], done: ['booked'], noshow: ['booked'], cancelled: ['accepted', 'booked', 'noshow'] };
const SAY = { new: 'New', accepted: 'Accepted', booked: 'Booked', done: 'Done', noshow: 'Nobody came', declined: 'Declined', cancelled: 'Cancelled' };
const LEAD_KIND = { new: 'demo_ask', accepted: 'demo_yes', declined: 'demo_no', booked: 'demo_book', done: 'demo_done', noshow: 'demo_miss', cancelled: 'demo_stop' };
const phoneKey = (s) => String(s || '').replace(/\D/g, '').slice(-9);
const isTime = (v) => /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(v) && !Number.isNaN(Date.parse(`${v.slice(0, 10)}T00:00:00Z`)) && new Date(`${v.slice(0, 10)}T00:00:00Z`).toISOString().slice(0, 10) === v.slice(0, 10);
const addDays = (now, n) => { const d = new Date(`${now.replace(' ', 'T')}Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 19).replace('T', ' '); };

const ALL = `SELECT m.*, d.name AS shop, d.owner_id AS shop_owner, d.owner_name AS shop_person, COALESCE(o.email, d.owner_email) AS shop_email, b.city, b.district AS shop_district, b.phone AS shop_phone, b.state AS shop_state,
    l.owner_id AS agent_id, l.business AS lead_business, a.name AS agent, a.agent_code AS agent_code, a.phone AS agent_phone, a.email AS agent_email
  FROM demos m JOIN dealer_branches b ON b.id = m.branch_id JOIN dealers d ON d.id = b.dealer_id LEFT JOIN users o ON o.id = d.owner_id LEFT JOIN leads l ON l.id = m.lead_id LEFT JOIN users a ON a.id = l.owner_id`;
// user = who did it. from: 0 the agent or the customer, 1 the office, 2 the shop.
async function note(m, state, who, { userId = null, from = 0, at = '', text = '' } = {}) {
  await db.prepare('INSERT INTO demo_events (demo_id, state, at, note, who) VALUES (?,?,?,?,?)').run(m.id, state, at, text, who);
  if (m.lead_id) await db.prepare('INSERT INTO lead_events (lead_id, kind, note, new_value, user_id, who, office) VALUES (?,?,?,?,?,?,?)').run(m.lead_id, LEAD_KIND[state], text, at || `${m.shop}, ${m.city}`, userId, who, from);
}
// For the page of one customer of an agent, and of the office.
const ofLead = async (id) => (await db.prepare(`${ALL} WHERE m.lead_id = ? ORDER BY m.id DESC`).all(id)).map((m) => ({ id: m.id, state: m.state, shop: m.shop, city: m.city, shop_phone: m.shop_phone, shop_ok: m.shop_state === 'active', wish: m.wish, at: m.at, note: m.note, result: m.result, next_step: m.next_step, reason: m.reason, created_at: m.created_at }));
// The customer is sold or not sold: nobody waits for a demo any more.
async function endForLead(id, who, now) {
  for (const m of await db.prepare(`${ALL} WHERE m.lead_id = ? AND m.state IN ${OPEN_SQL}`).all(id)) {
    await db.prepare("UPDATE demos SET state = 'cancelled', reason = ?, updated_at = ? WHERE id = ?").run('The customer is closed', now, m.id);
    await note(m, 'cancelled', who, { text: 'The customer is closed' });
  }
}

const make = ({ route, HttpError, bad, str, int, localNow, countTry, clientIp, notRobot, mail, storeName }) => {
  const one = async (id) => { const m = await db.prepare(`${ALL} WHERE m.id = ?`).get(Number(id) || 0); if (!m) throw new HttpError(404, 'Demo not found'); return m; };
  const wishOf = (v) => {
    const at = String(v || '').replace('T', ' ');
    if (!at) return '';
    const now = localNow();
    if (!isTime(at) || at < now.slice(0, 16) || at > addDays(now, 120)) throw bad('Choose a day and time from now on');
    return at;
  };
  const keyOf = (body) => str(body.request_key, { min: 16, max: 60, name: 'Request key' });
  // A shop that works and sells this product.
  const shopFor = async (id, productId) => {
    const b = await db.prepare("SELECT b.id, b.services, b.city, d.name AS shop FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.id = ? AND b.state = 'active'").get(int(id, { min: 1, name: 'Shop' }));
    if (!b) throw new HttpError(409, 'This shop is not active now. Choose another shop.');
    if (!JSON.parse(b.services || '[]').includes(productId)) throw new HttpError(409, 'This shop does not sell this product. Choose another shop.');
    return b;
  };
  const insert = (x) => db.prepare(`INSERT INTO demos (branch_id, lead_id, product_id, product_name, business, person, phone, phone_key, district, wish, note, same_lead, consent_at, request_key, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`).get(x.branch_id, x.lead_id || null, x.product_id, x.product_name, x.business, x.person, x.phone, phoneKey(x.phone), x.district || '', x.wish || '', x.note || '', x.same_lead || null, x.consent_at, x.request_key, localNow(), localNow());

  async function send(to, name, title, text, rows, link, label) {
    try {
      const store = await storeName();
      await mail.sendMail({ to, fromName: store, subject: `${title} | ${store}`, html: mail.layout(store, title, mail.p(`Dear ${mail.esc(name)},`) + mail.p(mail.esc(text)) + mail.details(rows) + mail.button(link, label)),
        text: [`Dear ${name},`, '', text, ...rows.map(([k, v]) => `${k}: ${v}`), '', `${label}: ${link}`].join('\n') });
    } catch (e) { console.error('Demo email:', e.message); }
  }
  // The phone number of the customer is never in an email.
  const facts = (m) => [['Product', m.product_name], ['Customer', m.business], ...(m.at || m.wish ? [[m.at ? 'Day and time' : 'Wanted day and time', m.at || m.wish]] : [])];
  const tellShop = (m, title, text) => send(m.shop_email, m.shop_person, title, text, facts(m), `${mail.siteUrl()}/dealer#demos`, 'Open the demos');
  const tellAgent = (m, title, text) => (m.agent_email ? send(m.agent_email, m.agent, title, text, [['Shop', `${m.shop}, ${m.city}`], ...facts(m)], `${mail.siteUrl()}/agent#leads`, 'Open my customers') : null);
  const asked = (m) => tellShop(m, 'A new demo request', `${m.lead_id ? `${m.agent} asks you to show ${m.product_name} to a customer` : `A customer wants to see ${m.product_name}`} at ${m.shop}, ${m.city}. Accept it or decline it on your shop page.`);

  // ---------------------------------------------------------------- agents
  const myLead = async (id, user) => { const l = await db.prepare('SELECT * FROM leads WHERE id = ? AND owner_id = ?').get(Number(id) || 0, user.id); if (!l) throw new HttpError(404, 'This customer is not in your list'); return l; };
  route('POST', '/api/agent/leads/:id/demos', { role: 'agent' }, async ({ params, body, user, log }) => {
    const key = keyOf(body);
    if (body.consent !== true) throw bad('Ask the customer first, and tick the box');
    const wish = wishOf(body.wish);
    const text = str(body.note, { max: 500, name: 'Note' });
    const id = await tx(async () => {
      const l = await myLead(params.id, user);
      const again = await db.prepare('SELECT id, lead_id FROM demos WHERE request_key = ?').get(key);
      if (again) { if (again.lead_id !== l.id) throw bad('Please try again'); return 0; }
      if (l.status === 'review') throw bad('The office is still checking this customer');
      if (l.status !== 'open') throw bad('This customer is already closed');
      const b = await shopFor(body.branch_id, l.product_id);
      if (await db.prepare(`SELECT 1 FROM demos WHERE lead_id = ? AND state IN ${OPEN_SQL}`).get(l.id)) throw new HttpError(409, 'A shop has this demo already. Cancel it first to choose another shop.');
      const r = await insert({ branch_id: b.id, lead_id: l.id, product_id: l.product_id, product_name: l.product_name, business: l.business, person: l.person, phone: l.phone, district: l.district, wish, note: text, consent_at: localNow(), request_key: key });
      await note({ id: r.id, lead_id: l.id, shop: b.shop, city: b.city }, 'new', user.name, { userId: user.id, text });
      await db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(localNow(), l.id);
      return r.id;
    });
    if (id) { const m = await one(id); await log({ kind: 'orders', what: `Asked ${m.shop}, ${m.city} for a demo of ${m.product_name} for ${m.business}`, now: SAY.new }); await asked(m); }
    return { ok: true };
  });
  route('POST', '/api/agent/leads/:id/demos/:did', { role: 'agent' }, async ({ params, body, user }) => {
    const reason = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const m = await tx(async () => {
      const l = await myLead(params.id, user);
      const x = await one(params.did);
      if (x.lead_id !== l.id) throw new HttpError(404, 'Demo not found');
      if (!OPEN.includes(x.state)) throw new HttpError(409, `This demo is "${SAY[x.state]}" now. Open it again.`);
      await db.prepare("UPDATE demos SET state = 'cancelled', reason = ?, updated_at = ? WHERE id = ?").run(reason, localNow(), x.id);
      await note(x, 'cancelled', user.name, { userId: user.id, text: reason });
      return x;
    });
    await tellShop(m, 'A demo is cancelled', `${user.name} cancelled this demo. Reason: ${reason}`);
    return { ok: true };
  });

  // ---------------------------------------------------------------- customers
  route('POST', '/api/demos', async ({ body, req, log }) => {
    const key = keyOf(body);
    const person = str(body.person, { min: 2, max: 80, name: 'Name' });
    const phone = str(body.phone, { max: 20, name: 'Phone number' });
    if (phoneKey(phone).length < 9) throw bad('Please enter a valid phone number');
    const business = str(body.business, { max: 100, name: 'Business name' }) || person;
    const wish = wishOf(body.wish);
    const text = str(body.note, { max: 500, name: 'Note' });
    if (body.consent !== true) throw bad('Please tick the box, so the shop can call you');
    if (await db.prepare('SELECT 1 FROM demos WHERE request_key = ?').get(key)) return { ok: true };
    await notRobot(req, body);
    if (!await countTry('demo', clientIp(req), { account: phoneKey(phone), max: 8, accountMax: 4 })) throw new HttpError(429, 'Too many at once. Wait 15 minutes and try again.');
    const p = await db.prepare('SELECT id, name FROM products WHERE id = ? AND active = 1').get(int(body.product_id, { min: 1, name: 'Product' }));
    if (!p) throw bad('Choose a product from the list');
    const id = await tx(async () => {
      if (await db.prepare('SELECT 1 FROM demos WHERE request_key = ?').get(key)) return 0;
      const b = await shopFor(body.branch_id, p.id);
      // Asked twice: the shop has it already.
      if (await db.prepare(`SELECT 1 FROM demos WHERE branch_id = ? AND product_id = ? AND phone_key = ? AND lead_id IS NULL AND state IN ${OPEN_SQL}`).get(b.id, p.id, phoneKey(phone))) return 0;
      // An agent talks to this customer about the same product: only the office sees that.
      const same = await db.prepare("SELECT id FROM leads WHERE product_id = ? AND phone_key = ? AND status IN ('open', 'review') ORDER BY id LIMIT 1").get(p.id, phoneKey(phone));
      const r = await insert({ branch_id: b.id, product_id: p.id, product_name: p.name, business, person, phone, wish, note: text, same_lead: same && same.id, consent_at: localNow(), request_key: key });
      await note({ id: r.id, shop: b.shop, city: b.city }, 'new', person, { text });
      return r.id;
    });
    if (id) { const m = await one(id); await log({ kind: 'orders', who: person, what: `Booked a demo of ${p.name} at ${m.shop}, ${m.city}`, now: SAY.new }); await asked(m); }
    return { ok: true };
  });

  // ---------------------------------------------------------------- the shop
  const shopUser = (user) => { if (!['dealer', 'agent'].includes(user.role)) throw new HttpError(403, 'You do not have access to this'); };
  route('GET', '/api/dealer/demos', { role: 'any' }, async ({ user }) => {
    shopUser(user);
    const rows = await db.prepare(`${ALL} WHERE d.owner_id = ? ORDER BY m.id DESC LIMIT 500`).all(user.id);
    return { now: localNow(), demos: rows.map((m) => { const seen = ['accepted', 'booked', 'noshow', 'done'].includes(m.state); return { id: m.id, state: m.state, shop: m.shop, city: m.city, can: m.shop_state === 'active', product: m.product_name, business: m.business, person: m.person, district: m.district, phone: seen ? m.phone : '', wish: m.wish, at: m.at, note: m.note, result: m.result, next_step: m.next_step, reason: m.reason, created_at: m.created_at,
      agent: m.agent || '', agent_phone: m.agent_phone || '' }; }) };
  });
  route('POST', '/api/dealer/demos/:id', { role: 'any' }, async ({ params, body, user, log }) => {
    shopUser(user);
    const to = String(body.state || '');
    if (!Object.hasOwn(MOVES, to)) throw bad('Unknown action');
    const now = localNow();
    const at = to === 'booked' ? String(body.at || '').replace('T', ' ') : '';
    if (to === 'booked' && (!isTime(at) || at < now.slice(0, 16) || at > addDays(now, 366))) throw bad('Choose a day and time from now on');
    const reason = ['declined', 'cancelled'].includes(to) ? str(body.reason, { min: 3, max: 300, name: 'Reason' }) : '';
    const result = to === 'done' ? str(body.result, { min: 2, max: 1000, name: 'Result' }) : '';
    const next = to === 'done' ? str(body.next_step, { max: 300, name: 'Next step' }) : '';
    const m = await tx(async () => {
      const x = await one(params.id);
      if (x.shop_owner !== user.id) throw new HttpError(403, 'This demo is not for your shop');
      if (x.shop_state !== 'active') throw new HttpError(409, 'Your shop is not active now. Please contact us.');
      if (!MOVES[to].includes(x.state)) throw new HttpError(409, `This demo is "${SAY[x.state]}" now. Open it again.`);
      if (to === 'done' && x.at.slice(0, 10) > now.slice(0, 10)) throw bad('The day of the demo is not here yet');
      if (to === 'noshow' && x.at > now) throw bad('The time of the demo is not here yet');
      await db.prepare('UPDATE demos SET state = ?, at = ?, reason = ?, result = ?, next_step = ?, updated_at = ? WHERE id = ?').run(to, at || x.at, reason, result, next, now, x.id);
      await note(x, to, x.shop, { userId: user.id, from: 2, at, text: reason || [result, next && `Next: ${next}`].filter(Boolean).join('\n') });
      return { ...x, at: at || x.at, before: x.state };
    });
    await log({ kind: 'orders', what: `${m.shop}, ${m.city}: demo of ${m.product_name} for ${m.business}`, old: SAY[m.before], now: at ? `${SAY[to]}, ${at}` : SAY[to] });
    if (to === 'booked') await tellAgent(m, 'The demo is booked', `${m.shop} will show ${m.product_name} to your customer.`);
    if (to === 'declined') await tellAgent(m, 'The shop cannot show the demo', `Reason: ${reason}. You can choose another shop. The customer stays with you.`);
    if (to === 'cancelled') await tellAgent(m, 'The shop cancelled the demo', `Reason: ${reason}. You can choose another shop. The customer stays with you.`);
    return { ok: true, state: to };
  });

  // ---------------------------------------------------------------- the office
  // What needs somebody here: a shop that is not active any more, no answer for 2 days, or a customer without an agent whom the shop turned down.
  const why = (m, late) => (OPEN.includes(m.state) ? (m.shop_state !== 'active' ? 'shop' : m.state === 'new' && m.created_at <= late ? 'late' : '') : !m.lead_id && !m.handled && ['declined', 'cancelled'].includes(m.state) ? 'free' : '');
  const toCheck = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM demos m JOIN dealer_branches b ON b.id = m.branch_id WHERE (m.state IN ${OPEN_SQL} AND (b.state <> 'active' OR (m.state = 'new' AND m.created_at <= ?)))
    OR (m.lead_id IS NULL AND m.handled = 0 AND m.state IN ('declined', 'cancelled'))`).get(addDays(localNow(), -2))).n;
  route('GET', '/api/admin/demos', { role: 'admin' }, async () => {
    const late = addDays(localNow(), -2);
    const [rows, events] = await Promise.all([db.prepare(`SELECT z.*, s.business AS same_business, su.name AS same_agent, su.agent_code AS same_code FROM (${ALL}) z LEFT JOIN leads s ON s.id = z.same_lead LEFT JOIN users su ON su.id = s.owner_id ORDER BY z.id DESC LIMIT 500`).all(),
      db.prepare('SELECT demo_id, state, at, note, who, created_at FROM demo_events WHERE demo_id > (SELECT COALESCE(MAX(id), 0) - 500 FROM demos) ORDER BY id DESC').all()]);
    const by = Map.groupBy(events, (e) => e.demo_id);
    return { demos: rows.map((m) => ({ id: m.id, state: m.state, open: OPEN.includes(m.state), check: why(m, late), branch_id: m.branch_id, shop: m.shop, city: m.city, shop_phone: m.shop_phone, product_id: m.product_id, product: m.product_name, business: m.business, person: m.person, phone: m.phone, wish: m.wish, at: m.at, note: m.note,
      result: m.result, next_step: m.next_step, reason: m.reason, created_at: m.created_at, consent_at: m.consent_at, lead_id: m.lead_id, agent: m.agent || '', agent_code: m.agent_code || '', same: m.same_agent ? { agent: m.same_agent, code: m.same_code, business: m.same_business } : null, events: by.get(m.id) || [] })) };
  });
  // move: another shop gets it as a new request. cancel: nobody shows it. handled: a request the shop turned down is finished.
  route('POST', '/api/admin/demos/:id', { role: 'admin' }, async ({ params, body, user, log }) => {
    const reason = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    if (!['move', 'cancel', 'handled'].includes(body.action)) throw bad('Choose what to do');
    if (body.action === 'move' && body.consent !== true) throw bad('Ask the customer first, and tick the box');
    const now = localNow();
    const r = await tx(async () => {
      const x = await one(params.id);
      const wasOpen = OPEN.includes(x.state);
      if (!wasOpen && (x.lead_id || x.handled || !['declined', 'cancelled'].includes(x.state) || body.action === 'cancel')) throw new HttpError(409, `This demo is "${SAY[x.state]}" now. Open it again.`);
      if (wasOpen && body.action === 'handled') throw bad('Cancel it, or give it to another shop');
      const b = body.action === 'move' ? await shopFor(body.branch_id, x.product_id) : null;
      if (b && b.id === x.branch_id) throw bad('This shop has it already. Choose another shop.');
      const text = b ? `${reason} (now with ${b.shop}, ${b.city})` : reason;
      await db.prepare('UPDATE demos SET state = ?, handled = 1, reason = ?, updated_at = ? WHERE id = ?').run(wasOpen ? 'cancelled' : x.state, wasOpen ? text : x.reason, now, x.id);
      if (wasOpen) await note(x, 'cancelled', user.name, { userId: user.id, from: 1, text });
      else await db.prepare('INSERT INTO demo_events (demo_id, state, note, who) VALUES (?,?,?,?)').run(x.id, 'handled', text, user.name);
      if (!b) return { x, wasOpen };
      const n = await insert({ ...x, branch_id: b.id, wish: x.wish > now ? x.wish : '', consent_at: now, request_key: crypto.randomUUID() });
      await note({ id: n.id, lead_id: x.lead_id, shop: b.shop, city: b.city }, 'new', user.name, { userId: user.id, from: 1, text: reason });
      return { x, wasOpen, to: n.id };
    });
    await log({ kind: 'orders', what: `Demo of ${r.x.product_name} for ${r.x.business}`, old: `${r.x.shop}, ${SAY[r.x.state]}`, now: `${r.to ? 'Given to another shop' : body.action === 'cancel' ? SAY.cancelled : 'Finished by the office'} (${reason})` });
    if (r.wasOpen) await tellShop(r.x, 'A demo is cancelled', 'The office cancelled this demo at your shop.');
    if (r.to) await asked(await one(r.to));
    return { ok: true };
  });
  return { toCheck };
};
module.exports = Object.assign(make, { ofLead, endForLead });
