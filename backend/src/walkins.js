'use strict';
// Customers who walk into a dealer shop (V5), and the WhatsApp clicks of customers who came with the link of a shop.
//   shop_customers  the shop writes down who came in, for one product. The shop has the customer for some days (setting lead_days, the same as an agent).
//   When an agent or another shop already talks to this customer, the office decides (state "review"). The shop never sees who it is.
//   Nothing here changes a commission: an order belongs to the shop when the customer uses the link of the shop (shop-sales.js). When such an order is paid, the customer becomes "won" by itself.
//   wa_clicks       one row for each phone and product. A click is not a customer.
const { db, tx, getSettings } = require('./db');

const KINDS = ['call', 'whatsapp', 'visit', 'note'];
const PAID = "('paid', 'in_progress', 'delivered')";
const phoneKey = (s) => String(s || '').replace(/\D/g, '').slice(-9);
const bizKey = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\b(pvt|private|ltd|limited)\b/g, ' ').replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
const addDays = (now, n) => { const d = new Date(`${now.replace(' ', 'T')}Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 19).replace('T', ' '); };
const realDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

const ALL = `SELECT c.*, d.name AS shop, d.owner_id AS shop_owner, b.city, b.state AS shop_state, b.phone AS shop_phone, o.order_no
  FROM shop_customers c JOIN dealer_branches b ON b.id = c.branch_id JOIN dealers d ON d.id = b.dealer_id LEFT JOIN orders o ON o.id = c.order_id`;

// A shop that has this customer now. For an agent who adds the same one (leads.js). own = an agent does not wait for their own shop.
const kept = (productId, phone, now, own = 0) => db.prepare(`${ALL} WHERE c.product_id = ? AND c.phone_key = ? AND c.state = 'open' AND c.kept_until > ? AND COALESCE(d.owner_id, 0) <> ? ORDER BY c.id LIMIT 1`).get(productId, phoneKey(phone), now, own);
// The same number at a shop, for the page of one agent's customer at the office.
const like = async (productId, key) => (await db.prepare(`${ALL} WHERE c.product_id = ? AND c.phone_key = ? AND c.state IN ('open', 'review') ORDER BY c.id DESC LIMIT 5`).all(productId, key))
  .map((c) => ({ id: c.id, shop: c.shop, city: c.city, business: c.business, state: c.state, created_at: c.created_at }));
const toCheck = async () => (await db.prepare("SELECT COUNT(*) AS n FROM shop_customers WHERE state = 'review'").get()).n;

const make = ({ route, HttpError, bad, str, int, cleanDistrict, localNow, countTry, clientIp, scope, visitor }) => {
  const days = async () => { const n = Number((await getSettings()).lead_days); return Number.isInteger(n) && n > 0 ? n : 3; };
  const event = (id, user, kind, note = '', office = 0) => db.prepare('INSERT INTO shop_customer_events (customer_id, kind, note, who, office) VALUES (?,?,?,?,?)').run(id, kind, note, user ? user.name : '', office);
  const nextDay = (v) => {
    const d = String(v || '');
    if (!d) return '';
    if (!realDay(d) || d < localNow().slice(0, 10)) throw bad('The next day cannot be in the past');
    return d;
  };
  // A paid order of this number, for this product, that came through this shop.
  async function syncWon() {
    const rows = await db.prepare(`SELECT DISTINCT ON (c.id) c.id, o.id AS order_id, o.order_no FROM shop_customers c JOIN shop_sales k ON k.branch_id = c.branch_id JOIN orders o ON o.id = k.order_id JOIN order_items i ON i.order_id = o.id AND i.product_id = c.product_id
      WHERE c.state IN ('open', 'review') AND o.sub_id IS NULL AND o.status IN ${PAID} AND o.created_at >= c.created_at AND right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 9) = c.phone_key ORDER BY c.id, o.id`).all();
    for (const r of rows) {
      const done = await db.prepare("UPDATE shop_customers SET state = 'won', order_id = ?, next_at = '', closed_at = ?, updated_at = ? WHERE id = ? AND state IN ('open', 'review')").run(r.order_id, localNow(), localNow(), r.id);
      if (done.changes) await event(r.id, null, 'won', r.order_no);
    }
  }
  const historyOf = async (ids) => {
    const by = new Map();
    if (ids.length) for (const { customer_id, ...e } of await db.prepare('SELECT customer_id, kind, note, who, office, created_at FROM shop_customer_events WHERE customer_id = ANY(?) ORDER BY id DESC').all(ids)) by.set(customer_id, [...(by.get(customer_id) || []), e]);
    return by;
  };
  const row = (c) => ({ id: c.id, branch_id: c.branch_id, shop: c.shop, city: c.city, product_id: c.product_id, product: c.product_name, business: c.business, person: c.person, phone: c.phone, district: c.district, needs: c.needs, state: c.state,
    kept_until: c.state === 'open' ? c.kept_until : '', next_at: c.next_at, order_no: c.order_no || '', reason: c.reason, created_at: c.created_at });

  // ---------------------------------------------------------------- the shop
  route('GET', '/api/dealer/customers', { role: 'any' }, async ({ user }) => {
    const s = await scope(user, 'customers');
    await syncWon();
    const rows = await db.prepare(`${ALL} WHERE ${s.where} ORDER BY c.id DESC LIMIT 500`).all(s.arg);
    const H = await historyOf(rows.map((c) => c.id));
    // What the office wrote stays at the office, except the reason of a closed customer.
    return { now: localNow(), days: await days(), customers: rows.map((c) => ({ ...row(c), can: c.shop_state === 'active', events: (H.get(c.id) || []).map(({ office, who, note, ...e }) => ({ ...e, who: office ? '' : who, office: !!office, note: office ? '' : note })) })) };
  });
  route('POST', '/api/dealer/customers', { role: 'any' }, async ({ body, user, log }) => {
    const s = await scope(user, 'customers');
    const key = str(body.request_key, { min: 16, max: 60, name: 'Request key' });
    const person = str(body.person, { min: 2, max: 80, name: 'Customer name' });
    const business = str(body.business, { max: 100, name: 'Business name' }) || person;
    if (!bizKey(business)) throw bad('Please enter the business name');
    const phone = str(body.phone, { max: 20, name: 'Phone number' });
    if (phoneKey(phone).length < 9) throw bad('Please enter a valid phone number');
    const district = body.district ? cleanDistrict(body.district) : '';
    const needs = str(body.needs, { max: 1000, name: 'What they need' });
    const next = nextDay(body.next_at);
    if (body.consent !== true) throw bad('Ask the customer first, and tick the box');
    const b = await db.prepare(`SELECT b.id, b.services, b.state, b.city, b.district, d.name AS shop, d.owner_id FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.id = ? AND ${s.where}`).get(int(body.branch_id, { min: 1, name: 'Branch' }), s.arg);
    if (!b) throw new HttpError(403, 'This is not your shop');
    if (b.state !== 'active') throw new HttpError(409, 'Your shop is not active now. Please contact us.');
    const p = await db.prepare('SELECT id, name FROM products WHERE id = ? AND active = 1').get(int(body.product_id, { min: 1, name: 'Product' }));
    if (!p || !JSON.parse(b.services || '[]').includes(p.id)) throw bad('Choose a product from the list');
    // Also stops somebody who types numbers only to find out which customers we have.
    if (!await countTry('shop-customer', `user:${user.id}`, { max: 25 })) throw new HttpError(429, 'Too many at once. Wait 15 minutes and try again.');
    // One at a time (tx takes a lock), so an agent and a shop never get the same customer at the same moment.
    const out = await tx(async () => {
      const again = await db.prepare('SELECT id, branch_id, state FROM shop_customers WHERE request_key = ?').get(key);
      if (again) { if (again.branch_id !== b.id) throw bad('Please try again'); return { id: again.id, state: again.state, again: true }; }
      const now = localNow();
      if (await db.prepare("SELECT 1 FROM shop_customers WHERE branch_id = ? AND product_id = ? AND phone_key = ? AND state IN ('open', 'review')").get(b.id, p.id, phoneKey(phone))) throw new HttpError(409, 'You already have this customer for this product');
      const agent = await db.prepare("SELECT l.id FROM leads l WHERE l.product_id = ? AND l.status IN ('open', 'review') AND (l.phone_key = ? OR l.biz_key = ?) AND l.owner_id <> ? ORDER BY l.id LIMIT 1").get(p.id, phoneKey(phone), bizKey(business), b.owner_id || 0);
      const shop = agent ? null : await kept(p.id, phone, now);
      const state = agent || shop ? 'review' : 'open';
      const r = await db.prepare(`INSERT INTO shop_customers (branch_id, product_id, product_name, business, person, phone, phone_key, biz_key, district, needs, state, kept_until, next_at, consent_at, request_key, user_id, who, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`).get(b.id, p.id, p.name, business, person, phone, phoneKey(phone), bizKey(business), district || b.district, needs, state, state === 'open' ? addDays(now, await days()) : '', next, now, key, user.id, user.name, now, now);
      await event(r.id, user, 'new');
      return { id: r.id, state };
    });
    if (!out.again) await log({ kind: 'orders', what: `${b.shop}, ${b.city}: added the customer ${business} for ${p.name}`, now: out.state === 'review' ? 'To check' : 'Open' });
    return { id: out.id, state: out.state };
  });
  route('POST', '/api/dealer/customers/:id', { role: 'any' }, async ({ params, body, user, log }) => {
    const s = await scope(user, 'customers');
    const lost = body.action === 'lost';
    if (!lost && body.action !== 'note') throw bad('Choose what to do');
    if (!lost && !KINDS.includes(body.kind)) throw bad('Choose what you did');
    const text = lost ? str(body.reason, { min: 3, max: 300, name: 'Reason' }) : str(body.note, { min: 2, max: 1000, name: 'Result' });
    const c = await tx(async () => {
      const x = await db.prepare(`${ALL} WHERE c.id = ?`).get(Number(params.id) || 0);
      if (!x || !s.can(x)) throw new HttpError(404, 'This customer is not in your list');
      if (x.shop_state !== 'active') throw new HttpError(409, 'Your shop is not active now. Please contact us.');
      if (!['open', 'review'].includes(x.state)) throw new HttpError(409, 'This customer is already closed');
      // A day that was saved before may be over now; only a new one has to be today or later.
      const next = lost ? '' : body.next_at === undefined || body.next_at === x.next_at ? x.next_at : nextDay(body.next_at);
      await db.prepare('UPDATE shop_customers SET state = ?, reason = ?, next_at = ?, closed_at = ?, updated_at = ? WHERE id = ?').run(lost ? 'lost' : x.state, lost ? text : x.reason, next, lost ? localNow() : '', localNow(), x.id);
      await event(x.id, user, lost ? 'lost' : body.kind, text);
      return x;
    });
    if (lost) await log({ kind: 'orders', what: `${c.shop}, ${c.city}: closed the customer ${c.business}`, now: 'Did not buy' });
    return { ok: true };
  });

  // ---------------------------------------------------------------- the office
  route('GET', '/api/admin/shop-customers', { role: 'admin' }, async () => {
    await syncWon();
    const rows = await db.prepare(`${ALL} ORDER BY (c.state = 'review') DESC, c.id DESC LIMIT 1000`).all();
    const open = rows.filter((c) => c.state === 'review');
    const [H, leads] = await Promise.all([historyOf(rows.map((c) => c.id)), open.length ? db.prepare(`SELECT l.id, l.product_id, l.phone_key, l.biz_key, l.business, l.phone, l.status, l.created_at, u.name AS agent, u.agent_code AS code FROM leads l JOIN users u ON u.id = l.owner_id
      WHERE l.status IN ('open', 'review') AND (l.phone_key = ANY(?) OR l.biz_key = ANY(?)) ORDER BY l.id`).all(open.map((c) => c.phone_key), open.map((c) => c.biz_key)) : []]);
    return { days: await days(), customers: rows.map((c) => ({ ...row(c), shop_phone: c.shop_phone, consent_at: c.consent_at, events: H.get(c.id) || [],
      agents: c.state !== 'review' ? [] : leads.filter((l) => l.product_id === c.product_id && (l.phone_key === c.phone_key || l.biz_key === c.biz_key)).map((l) => ({ name: l.agent, code: l.code, business: l.business, phone: l.phone, same_phone: l.phone_key === c.phone_key, created_at: l.created_at })),
      shops: c.state !== 'review' ? [] : rows.filter((y) => y.id !== c.id && y.product_id === c.product_id && y.phone_key === c.phone_key && y.state === 'open').map((y) => ({ shop: y.shop, city: y.city, created_at: y.created_at })) })) };
  });
  // accept: the shop has the customer for the normal number of days from now. lost: the shop does not get the customer.
  route('POST', '/api/admin/shop-customers/:id', { role: 'admin' }, async ({ params, body, user, log }) => {
    if (!['accept', 'lost'].includes(body.action)) throw bad('Choose what to do');
    const why = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const n = await days();
    const c = await tx(async () => {
      const x = await db.prepare(`${ALL} WHERE c.id = ?`).get(Number(params.id) || 0);
      if (!x) throw new HttpError(404, 'Customer not found');
      if (!['open', 'review'].includes(x.state)) throw new HttpError(409, 'This customer is already closed');
      const now = localNow();
      if (body.action === 'accept') {
        // An agent with an open lead for this number would get the order, so the office closes that one first.
        const l = await db.prepare("SELECT u.name FROM leads l JOIN users u ON u.id = l.owner_id WHERE l.product_id = ? AND l.phone_key = ? AND l.status = 'open' AND l.owner_id <> ? LIMIT 1").get(x.product_id, x.phone_key, x.shop_owner || 0);
        if (l) throw new HttpError(409, `${l.name} has this customer. Close it in the list of the agents first, or close this one.`);
        const o = await db.prepare(`${ALL} WHERE c.id <> ? AND c.product_id = ? AND c.phone_key = ? AND c.state = 'open' AND c.kept_until > ? LIMIT 1`).get(x.id, x.product_id, x.phone_key, now);
        if (o) throw new HttpError(409, `${o.shop}, ${o.city} has this customer. Close that one first.`);
        await db.prepare("UPDATE shop_customers SET state = 'open', kept_until = ?, updated_at = ? WHERE id = ?").run(addDays(now, n), now, x.id);
      } else await db.prepare("UPDATE shop_customers SET state = 'lost', reason = ?, next_at = '', closed_at = ?, updated_at = ? WHERE id = ?").run(why, now, now, x.id);
      await event(x.id, user, body.action === 'lost' ? 'lost' : 'accept', why, 1);
      return x;
    });
    await log({ kind: 'orders', what: `${body.action === 'accept' ? 'Gave' : 'Closed'} the customer ${c.business} (${c.product_name}) ${body.action === 'accept' ? 'to' : 'of'} the shop ${c.shop}, ${c.city}`, now: `${body.action === 'accept' ? `Kept for ${n} days` : 'Closed'} (${why})` });
    return { ok: true };
  });

  // ---------------------------------------------------------------- WhatsApp
  // A customer who came with the link of a shop tapped a WhatsApp button. The same phone counts once for each product (0 = the button at the bottom of the page).
  route('POST', '/api/shop/whatsapp', async ({ body, req }) => {
    const v = await visitor(req);
    if (!v) return { ok: true };
    const id = Number(body.product_id) || 0;
    if (id && !(Number.isSafeInteger(id) && await db.prepare('SELECT 1 FROM products WHERE id = ?').get(id))) throw bad('Product not found');
    if (!await countTry('wa-click', clientIp(req), { max: 60 })) return { ok: true };
    await db.prepare('INSERT INTO wa_clicks (branch_id, product_id, visitor, ref) VALUES (?,?,?,?) ON CONFLICT (branch_id, visitor, product_id) DO NOTHING').run(v.branch_id, id, v.key, v.ref);
    return { ok: true };
  });
  return { syncWon };
};
module.exports = Object.assign(make, { kept, like, toCheck });
