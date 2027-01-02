'use strict';
// Customer leads: a business an agent is talking to about one product, before there is an order. Not the same list as the applicants (people who want to be agents).
// The first agent who writes it down keeps it for some days (setting lead_days). After that the office decides: more days, another agent, or closed.
// Nothing here changes a commission, and a lead is never deleted: it ends as won (with its order) or lost (with a reason).
const { db, tx, getSettings } = require('./db');
const demos = require('./demos');
const walkins = require('./walkins');

const KINDS = ['call', 'whatsapp', 'demo', 'quotation', 'note'];
const WHY = { first: 'I talked to them first', asked: 'The customer asked for me', other: 'Another reason' };
const LIVE = "l.status IN ('open', 'review')";
const phoneKey = (s) => String(s || '').replace(/\D/g, '').slice(-9); // 077..., 94 77... and +94 77... are the same number
const bizKey = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\b(pvt|private|ltd|limited)\b/g, ' ').replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
const stamp = (now, days) => { const d = new Date(`${now.replace(' ', 'T')}Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 19).replace('T', ' '); };
const realDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

module.exports = ({ route, HttpError, bad, str, int, cleanDistrict, localNow, countTry, mail, mailWrap }) => {
  const days = async () => { const n = Number((await getSettings()).lead_days); return Number.isInteger(n) && n > 0 ? n : 3; };
  const event = (id, user, kind, o = {}) => db.prepare('INSERT INTO lead_events (lead_id, kind, note, old_value, new_value, user_id, who, office) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, kind, o.note || '', o.old || '', o.now || '', user.id, user.name, user.role === 'admin' ? 1 : 0);
  const touch = (id) => db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(localNow(), id);
  const day = (v, name, { past = false } = {}) => {
    const d = String(v || '');
    if (!d) return '';
    if (!realDay(d)) throw bad(`Choose the ${name}`);
    if (!past && d < localNow().slice(0, 10)) throw bad(`The ${name} cannot be in the past`);
    return d;
  };
  const reason = (body) => str(body.reason, { min: 3, max: 300, name: 'Reason' });
  const activeAgent = async (code) => {
    const a = await db.prepare("SELECT * FROM users WHERE upper(agent_code) = ? AND role = 'agent' AND status = 'active'").get(str(code, { max: 20, name: 'Agent code' }).toUpperCase());
    if (!a) throw bad('That agent code is not valid. Please check it.');
    return a;
  };
  const productOf = async (id) => {
    const p = await db.prepare('SELECT id, name FROM products WHERE id = ? AND active = 1').get(int(id, { min: 1, name: 'Product' }));
    if (!p) throw bad('Choose a product from the list');
    return p;
  };
  const phoneOf = (v) => {
    const phone = str(v, { max: 20, name: 'Phone number' });
    if (phoneKey(phone).length < 9) throw bad('Please enter a valid phone number');
    return phone;
  };
  const bizOf = (v) => {
    const business = str(v, { min: 2, max: 100, name: 'Business name' });
    if (!bizKey(business)) throw bad('Please enter the business name');
    return business;
  };
  // Leads for this product that look like this customer. "same" = the same business and the same number.
  const alike = async (productId, phone, business) => {
    const rows = await db.prepare(`SELECT l.* FROM leads l WHERE l.product_id = ? AND ${LIVE} AND (l.phone_key = ? OR l.biz_key = ?) ORDER BY l.id`).all(productId, phoneKey(phone), bizKey(business));
    const same = (l) => l.phone_key === phoneKey(phone) && l.biz_key === bizKey(business);
    return { rows, same: rows.find((l) => same(l) && l.status === 'open') || rows.find(same) || null };
  };
  // Also stops somebody who types numbers only to find out which customers we have.
  const limit = async (user) => { if (!await countTry('lead', `user:${user.id}`, { max: 25 })) throw new HttpError(429, 'Too many at once. Wait 15 minutes and try again.'); };
  const mine = async (id, user) => {
    const l = await db.prepare('SELECT * FROM leads WHERE id = ? AND owner_id = ?').get(Number(id) || 0, user.id);
    if (!l) throw new HttpError(404, 'This customer is not in your list');
    return l;
  };
  const live = (l) => { if (l.status !== 'open' && l.status !== 'review') throw bad('This customer is already closed'); return l; };
  const stateOf = (l, now) => (l.status === 'open' && l.protected_until <= now ? 'late' : l.status);
  const row = (l, now) => ({ id: l.id, business: l.business, person: l.person, phone: l.phone, district: l.district, product: l.product_name, needs: l.needs, first_day: l.first_day,
    state: stateOf(l, now), protected_until: l.status === 'open' ? l.protected_until : '', next_at: l.next_at, order_no: l.order_no || '', lost_reason: l.lost_reason, created_at: l.created_at, updated_at: l.updated_at });
  const ALL = 'SELECT l.*, o.order_no, u.name owner, u.agent_code owner_code, u.level owner_level, u.status owner_status FROM leads l JOIN users u ON u.id = l.owner_id LEFT JOIN orders o ON o.id = l.order_id';
  const meetRow = (m) => ({ id: m.id, at: m.at, online: !!m.online, district: m.district, place: m.place, people: m.people, helper: m.helper || '', result: m.result, status: m.status });
  const MEET = 'SELECT m.*, h.name helper FROM meetings m LEFT JOIN users h ON h.id = m.helper_id';
  // The orders that can close a lead: of this agent, with this product, not cancelled, and not the order of another lead.
  const ordersFor = (l) => db.prepare(`SELECT DISTINCT o.id, o.order_no, o.customer_name, o.status, o.total, o.created_at, (right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 9) = ?) AS same
    FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.agent_id = ? AND i.product_id = ? AND o.sub_id IS NULL AND o.status NOT IN ('cancelled', 'refunded')
    AND NOT EXISTS (SELECT 1 FROM leads x WHERE x.order_id = o.id AND x.product_id = i.product_id) ORDER BY same DESC, o.id DESC LIMIT 20`).all(l.phone_key, l.owner_id, l.product_id);
  const closeAsks = (leadId, status, answer, exceptAgent = 0) => db.prepare("UPDATE lead_asks SET status = ?, answer = ?, closed_at = ? WHERE lead_id = ? AND status = 'open' AND agent_id <> ?").run(status, answer, localNow(), leadId, exceptAgent);

  // ---------------------------------------------------------------- agents
  route('GET', '/api/agent/leads', { role: 'agent' }, async ({ user }) => {
    const now = localNow();
    const [own, asks, helps, team, products] = await Promise.all([
      db.prepare(`${ALL} WHERE l.owner_id = ? ORDER BY l.id DESC LIMIT 500`).all(user.id),
      db.prepare('SELECT a.id, a.business, a.reason, a.status, a.answer, a.created_at, a.closed_at, l.product_name product FROM lead_asks a JOIN leads l ON l.id = a.lead_id WHERE a.agent_id = ? ORDER BY a.id DESC LIMIT 50').all(user.id),
      // Somebody who only helps at a meeting gets what that meeting needs: not the customer's number, notes or history.
      db.prepare(`SELECT m.id, m.at, m.online, m.district, m.place, m.status, l.business, l.product_name product, u.name owner, u.phone owner_phone FROM meetings m JOIN leads l ON l.id = m.lead_id JOIN users u ON u.id = l.owner_id
        WHERE m.helper_id = ? AND l.owner_id <> ? AND m.status = 'planned' ORDER BY m.at LIMIT 50`).all(user.id, user.id),
      // A leader sees their own branch: which business and how it stands. The person, the number and the notes stay with the agent.
      db.prepare(`${ALL} WHERE (u.parent_id = ? OR u.parent_id IN (SELECT id FROM users WHERE parent_id = ?)) ORDER BY l.id DESC LIMIT 500`).all(user.id, user.id),
      db.prepare('SELECT id, name FROM products WHERE active = 1 ORDER BY name').all(),
    ]);
    const next = new Map((await db.prepare("SELECT m.lead_id, MIN(m.at) at FROM meetings m JOIN leads l ON l.id = m.lead_id WHERE l.owner_id = ? AND m.status = 'planned' GROUP BY m.lead_id").all(user.id)).map((m) => [m.lead_id, m.at]));
    return { now, days: await days(), products, own: own.map((l) => ({ ...row(l, now), meeting: next.get(l.id) || '' })), asks, helps: helps.map((m) => ({ ...m, online: !!m.online })),
      team: team.map((l) => ({ id: l.id, business: l.business, product: l.product_name, district: l.district, state: stateOf(l, now), next_at: l.next_at, protected_until: l.status === 'open' ? l.protected_until : '', owner: l.owner, owner_level: l.owner_level, created_at: l.created_at })) };
  });
  route('GET', '/api/agent/leads/:id', { role: 'agent' }, async ({ params, user }) => {
    const l = await mine(params.id, user);
    const now = localNow();
    const [events, meetings, orders, full, shown] = await Promise.all([
      db.prepare("SELECT kind, note, old_value, new_value, office, user_id, created_at FROM lead_events WHERE lead_id = ? AND kind NOT IN ('ask', 'keep') ORDER BY id DESC LIMIT 200").all(l.id),
      db.prepare(`${MEET} WHERE m.lead_id = ? ORDER BY m.at DESC`).all(l.id), ordersFor(l), db.prepare(`${ALL} WHERE l.id = ?`).get(l.id), demos.ofLead(l.id)]);
    return { ...row(full, now), product_id: l.product_id, demos: shown, events: events.map(({ user_id, office, ...e }) => ({ ...e, by: office === 2 ? 'shop' : office ? 'office' : user_id === user.id ? 'you' : 'before' })), meetings: meetings.map(meetRow),
      orders: orders.map(({ order_no, customer_name, total, created_at, same }) => ({ order_no, customer_name, total, created_at, same: !!same })) };
  });
  route('POST', '/api/agent/leads', { role: 'agent' }, async ({ body, user, log }) => {
    const person = str(body.person, { min: 2, max: 80, name: 'Customer name' });
    const business = bizOf(body.business || person);
    const phone = phoneOf(body.phone);
    const district = cleanDistrict(body.district);
    if (!district) throw bad('Please choose the district');
    const needs = str(body.needs, { max: 1000, name: 'What they need' });
    const today = localNow().slice(0, 10);
    const first = day(body.first_day, 'day you first talked', { past: true }) || today;
    if (first > today) throw bad('The day you first talked cannot be later than today');
    const next = day(body.next_at, 'next day');
    const product = await productOf(body.product_id);
    await limit(user);
    // One at a time (tx takes a lock), so of two agents at the same moment only one gets the customer.
    const out = await tx(async () => {
      const { rows, same } = await alike(product.id, phone, business);
      if (same) {
        if (same.owner_id === user.id) throw bad('You already have this customer for this product');
        return { taken: true };
      }
      // Only the name or only the number is the same: the office looks at it first.
      const like = rows.find((l) => l.owner_id !== user.id);
      const now = localNow();
      const wait = like || await walkins.kept(product.id, phone, now, user.id); // a dealer shop may have this customer too
      const until = wait ? '' : stamp(now, await days());
      const id = Number((await db.prepare(`INSERT INTO leads (owner_id, product_id, product_name, business, person, phone, district, needs, first_day, status, protected_until, next_at, like_id, biz_key, phone_key, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(user.id, product.id, product.name, business, person, phone, district, needs, first, wait ? 'review' : 'open', until, next, like ? like.id : null, bizKey(business), phoneKey(phone), now, now)).lastInsertRowid);
      await event(id, user, 'new', { now: until });
      return { id, status: wait ? 'review' : 'open', protected_until: until };
    });
    if (out.id) await log({ kind: 'orders', what: `Added the customer ${business} for ${product.name}`, now: out.status === 'review' ? 'To check' : `Until ${out.protected_until.slice(0, 10)}` });
    return out;
  });
  // "This customer is with another agent": ask the office to look at it. Who has the customer is not told.
  route('POST', '/api/agent/leads/ask', { role: 'agent' }, async ({ body, user, log }) => {
    const business = bizOf(body.business || body.person);
    const phone = phoneOf(body.phone);
    if (!Object.hasOwn(WHY, String(body.reason))) throw bad('Choose a reason');
    const note = str(body.note, { max: 500, name: 'Note' });
    if (body.reason === 'other' && note.length < 3) throw bad('Please write the reason');
    const product = await productOf(body.product_id);
    await limit(user);
    await tx(async () => {
      const { same } = await alike(product.id, phone, business);
      if (!same || same.owner_id === user.id) throw bad('Nobody else has this customer now. Add them to your list.');
      if (await db.prepare("SELECT 1 FROM lead_asks WHERE lead_id = ? AND agent_id = ? AND status = 'open'").get(same.id, user.id)) throw bad('You already asked. The office will answer you.');
      await db.prepare('INSERT INTO lead_asks (lead_id, agent_id, business, reason, note) VALUES (?,?,?,?,?)').run(same.id, user.id, business, body.reason, note);
      await event(same.id, user, 'ask', { now: WHY[body.reason], note });
    });
    await log({ kind: 'orders', what: `Asked for a review of the customer ${business}`, now: 'To check' });
    return { ok: true };
  });
  route('POST', '/api/agent/leads/:id/follow', { role: 'agent' }, async ({ params, body, user }) => {
    if (!KINDS.includes(body.kind)) throw bad('Choose what you did');
    const note = str(body.note, { min: 2, max: 1000, name: 'Result' });
    await tx(async () => {
      const l = live(await mine(params.id, user));
      const next = body.next_at === undefined || body.next_at === l.next_at ? l.next_at : day(body.next_at, 'next day');
      await event(l.id, user, body.kind, { note, now: next });
      await db.prepare('UPDATE leads SET next_at = ?, updated_at = ? WHERE id = ?').run(next, localNow(), l.id);
    });
    return { ok: true };
  });
  route('POST', '/api/agent/leads/:id/meetings', { role: 'agent' }, async ({ params, body, user }) => {
    const at = String(body.at || '').replace('T', ' ');
    if (!/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(at) || !realDay(at.slice(0, 10))) throw bad('Choose the day and time');
    const now = localNow();
    if (at < stamp(now, -60) || at > stamp(now, 366)) throw bad('Choose the day and time');
    const online = body.online === true;
    const district = online ? '' : cleanDistrict(body.district);
    if (!online && !district) throw bad('Please choose the district');
    const place = str(body.place, { min: online ? 0 : 2, max: 200, name: 'Place' });
    const people = str(body.people, { max: 300, name: 'Who comes' });
    const helper = body.helper_code ? await activeAgent(body.helper_code) : null;
    if (helper && helper.id === user.id) throw bad('You are at the meeting already. Enter the code of another agent.');
    await tx(async () => {
      const l = live(await mine(params.id, user));
      await db.prepare('INSERT INTO meetings (lead_id, at, online, district, place, people, helper_id) VALUES (?,?,?,?,?,?,?)').run(l.id, at, online ? 1 : 0, district, place, people, helper ? helper.id : null);
      await event(l.id, user, 'meeting', { now: at });
      const d = at.slice(0, 10);
      if (d >= now.slice(0, 10) && (!l.next_at || l.next_at > d || l.next_at < now.slice(0, 10))) await db.prepare('UPDATE leads SET next_at = ? WHERE id = ?').run(d, l.id);
      await touch(l.id);
    });
    return { ok: true, helper: helper ? helper.name : '' };
  });
  // After the meeting: what came of it, or that it did not happen.
  route('POST', '/api/agent/leads/:id/meetings/:mid', { role: 'agent' }, async ({ params, body, user }) => {
    const status = body.status === 'cancelled' ? 'cancelled' : 'done';
    const result = str(body.result, { min: 2, max: 1000, name: 'Result' });
    await tx(async () => {
      const l = await mine(params.id, user);
      const m = await db.prepare('SELECT * FROM meetings WHERE id = ? AND lead_id = ?').get(Number(params.mid) || 0, l.id);
      if (!m) throw new HttpError(404, 'Meeting not found');
      if (m.status !== 'planned') throw bad('The result is already saved');
      if (status === 'done' && m.at > localNow()) throw bad('The meeting is not over yet');
      await db.prepare('UPDATE meetings SET status = ?, result = ? WHERE id = ?').run(status, result, m.id);
      await event(l.id, user, status === 'done' ? 'met' : 'unmet', { now: m.at, note: result });
      await touch(l.id);
    });
    return { ok: true };
  });
  const finish = async (l, user, status, { order = null, why = '' }) => {
    await db.prepare('UPDATE leads SET status = ?, order_id = ?, lost_reason = ?, next_at = ?, closed_at = ?, updated_at = ? WHERE id = ?').run(status, order ? order.id : null, why, '', localNow(), localNow(), l.id);
    await db.prepare("UPDATE meetings SET status = 'cancelled' WHERE lead_id = ? AND status = 'planned'").run(l.id);
    await demos.endForLead(l.id, user.name, localNow());
    await event(l.id, user, status, { now: order ? order.order_no : '', note: why });
    await closeAsks(l.id, status === 'won' ? 'kept' : 'free', '');
  };
  route('POST', '/api/agent/leads/:id/close', { role: 'agent' }, async ({ params, body, user, log }) => {
    const l = await tx(async () => {
      const x = live(await mine(params.id, user));
      if (body.status === 'won') {
        if (x.status === 'review') throw bad('The office is still checking this customer');
        const order = (await ordersFor(x)).find((o) => o.order_no === String(body.order_no || ''));
        if (!order) throw bad('Choose the order of this customer');
        await finish(x, user, 'won', { order });
      } else if (body.status === 'lost') await finish(x, user, 'lost', { why: reason(body) });
      else throw bad('Choose won or lost');
      return x;
    });
    await log({ kind: 'orders', what: `Closed the customer ${l.business}`, old: 'Open', now: body.status === 'won' ? `Won, ${body.order_no}` : 'Lost' });
    return { ok: true };
  });

  // ---------------------------------------------------------------- office
  const whyCheck = (l, now, asks) => [l.status === 'review' && 'like', l.status === 'open' && l.protected_until <= now && 'late', LIVEROW(l) && l.owner_status !== 'active' && 'owner', LIVEROW(l) && asks && 'asked'].filter(Boolean);
  const LIVEROW = (l) => l.status === 'open' || l.status === 'review';
  const CHECK = `(l.status = 'review' OR (l.status = 'open' AND (l.protected_until <= ? OR u.status <> 'active' OR EXISTS (SELECT 1 FROM lead_asks a WHERE a.lead_id = l.id AND a.status = 'open'))))`;
  const toCheck = async () => (await db.prepare(`SELECT COUNT(*) n FROM leads l JOIN users u ON u.id = l.owner_id WHERE ${CHECK}`).get(localNow())).n;
  route('GET', '/api/admin/leads', { role: 'admin' }, async () => {
    const now = localNow();
    const [list, asks, meetings] = await Promise.all([db.prepare(`${ALL} ORDER BY (l.status IN ('open', 'review')) DESC, l.id DESC LIMIT 1000`).all(),
      db.prepare("SELECT lead_id, COUNT(*) n FROM lead_asks WHERE status = 'open' GROUP BY lead_id").all(),
      db.prepare(`SELECT m.*, h.name helper, l.business, l.product_name product, u.name owner FROM meetings m JOIN leads l ON l.id = m.lead_id JOIN users u ON u.id = l.owner_id LEFT JOIN users h ON h.id = m.helper_id ORDER BY m.at DESC LIMIT 300`).all()]);
    const A = new Map(asks.map((x) => [x.lead_id, x.n]));
    return { now, days: await days(), leads: list.map((l) => ({ ...row(l, now), owner: l.owner, owner_code: l.owner_code, owner_level: l.owner_level, check: whyCheck(l, now, A.get(l.id)) })),
      meetings: meetings.map((m) => ({ ...meetRow(m), lead_id: m.lead_id, business: m.business, product: m.product, owner: m.owner })) };
  });
  route('GET', '/api/admin/leads/:id', { role: 'admin' }, async ({ params }) => {
    const l = await db.prepare(`${ALL} WHERE l.id = ?`).get(Number(params.id) || 0);
    if (!l) throw new HttpError(404, 'Lead not found');
    const now = localNow();
    const [events, meetings, asks, like, orders] = await Promise.all([
      db.prepare('SELECT kind, note, old_value, new_value, who, created_at FROM lead_events WHERE lead_id = ? ORDER BY id DESC LIMIT 300').all(l.id),
      db.prepare(`${MEET} WHERE m.lead_id = ? ORDER BY m.at DESC`).all(l.id),
      db.prepare('SELECT a.id, a.reason, a.note, a.status, a.created_at, u.name, u.agent_code code, u.status agent_status FROM lead_asks a JOIN users u ON u.id = a.agent_id WHERE a.lead_id = ? ORDER BY a.id DESC').all(l.id),
      // Other leads for this product with the same name or number, and orders this customer placed for it (also through another agent).
      db.prepare('SELECT l.id, l.business, l.phone, l.status, l.created_at, l.phone_key = ? AS same_phone, l.biz_key = ? AS same_name, u.name owner FROM leads l JOIN users u ON u.id = l.owner_id WHERE l.product_id = ? AND l.id <> ? AND (l.phone_key = ? OR l.biz_key = ?) ORDER BY l.id DESC LIMIT 10')
        .all(l.phone_key, l.biz_key, l.product_id, l.id, l.phone_key, l.biz_key),
      db.prepare(`SELECT DISTINCT o.id, o.order_no, o.status, o.created_at, s.name seller, COALESCE(o.agent_id, 0) <> ? AS other FROM orders o JOIN order_items i ON i.order_id = o.id LEFT JOIN users s ON s.id = o.agent_id
        WHERE i.product_id = ? AND o.sub_id IS NULL AND right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 9) = ? ORDER BY o.id DESC LIMIT 10`).all(l.owner_id, l.product_id, l.phone_key)]);
    return { ...row(l, now), demos: await demos.ofLead(l.id), shops: LIVEROW(l) ? await walkins.like(l.product_id, l.phone_key) : [], owner: l.owner, owner_code: l.owner_code, owner_level: l.owner_level, owner_status: l.owner_status, check: whyCheck(l, now, asks.some((a) => a.status === 'open')), events, meetings: meetings.map(meetRow),
      asks: asks.map((a) => ({ ...a, why: WHY[a.reason] || '' })), like: like.map((x) => ({ ...x, same_phone: !!x.same_phone, same_name: !!x.same_name })), orders: orders.map((o) => ({ ...o, other: !!o.other })) };
  });
  // What the office decides: accept (after a check), extend, transfer, keep (a request is answered with no) or lost. Always with a reason.
  route('POST', '/api/admin/leads/:id', { role: 'admin' }, async ({ params, body, user, log }) => {
    const why = reason(body);
    const to = body.action === 'transfer' ? await activeAgent(body.agent_code) : null;
    const more = body.action === 'extend' ? int(body.days, { min: 1, max: 60, name: 'Days' }) : 0;
    const said = await tx(async () => {
      const l = await db.prepare(`${ALL} WHERE l.id = ?`).get(Number(params.id) || 0);
      if (!l) throw new HttpError(404, 'Lead not found');
      live(l);
      const now = localNow();
      const twin = () => db.prepare("SELECT 1 FROM leads WHERE status = 'open' AND id <> ? AND product_id = ? AND phone_key = ? AND biz_key = ?").get(l.id, l.product_id, l.phone_key, l.biz_key);
      const open = async (owner, until) => {
        if (await twin()) throw bad('Another agent has the same customer for this product. Close one of the two first.');
        await db.prepare("UPDATE leads SET owner_id = ?, status = 'open', protected_until = ?, updated_at = ? WHERE id = ?").run(owner, until, now, l.id);
      };
      if (body.action === 'accept') {
        if (l.status !== 'review') throw bad('This customer is accepted already');
        if (l.owner_status !== 'active') throw bad(`${l.owner} is not active. Give the customer to another agent.`);
        const until = stamp(now, await days());
        await open(l.owner_id, until);
        await event(l.id, user, 'accept', { now: until, note: why });
        return ['Accepted', l, `Until ${until.slice(0, 10)}`];
      }
      if (body.action === 'extend') {
        if (l.status !== 'open') throw bad('Accept this customer first');
        if (l.owner_status !== 'active') throw bad(`${l.owner} is not active. Give the customer to another agent.`);
        const until = stamp(l.protected_until > now ? l.protected_until : now, more);
        await db.prepare('UPDATE leads SET protected_until = ?, updated_at = ? WHERE id = ?').run(until, now, l.id);
        await event(l.id, user, 'extend', { old: l.protected_until, now: until, note: why });
        return ['Gave more days for', l, `Until ${until.slice(0, 10)}`];
      }
      if (body.action === 'transfer') {
        if (to.id === l.owner_id) throw bad(`${to.name} has this customer already`);
        const until = stamp(now, await days());
        await open(to.id, until);
        await event(l.id, user, 'transfer', { old: l.owner, now: to.name, note: why });
        await db.prepare("UPDATE lead_asks SET status = 'moved', answer = ?, closed_at = ? WHERE lead_id = ? AND agent_id = ? AND status = 'open'").run(why, now, l.id, to.id);
        await closeAsks(l.id, 'kept', '', to.id);
        // An order of the new agent for this customer waited for a decision: this is the decision (not when it looks like their own order).
        await db.prepare("UPDATE order_checks SET decision = 'seller', reason = ?, who = ?, owner_id = ?, closed_at = ? WHERE lead_id = ? AND closed_at = '' AND own = '' AND seller_id = ?").run(why, user.name, l.owner_id, now, l.id, to.id);
        return ['Moved', l, to.name, ' to another agent'];
      }
      if (body.action === 'keep') {
        if (!(await closeAsks(l.id, 'kept', why)).changes) throw bad('Nobody is waiting for an answer');
        await event(l.id, user, 'keep', { now: l.owner, note: why });
        return ['Answered the request for', l, `Stays with ${l.owner}`];
      }
      if (body.action === 'lost') { await finish(l, user, 'lost', { why }); return ['Closed', l, 'Lost']; }
      throw bad('Choose what to do');
    });
    await log({ kind: 'orders', what: `${said[0]} the customer ${said[1].business} (${said[1].product_name})${said[3] || ''}`, old: said[1].owner, now: `${said[2]} (${why})` });
    return { ok: true };
  });
  route('PUT', '/api/admin/leads/days', { role: 'admin' }, async ({ body, log }) => {
    const n = int(body.days, { min: 1, max: 90, name: 'Days' });
    const old = await days();
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('lead_days', String(n));
    if (n !== old) await log({ kind: 'settings', what: 'Changed how many days a customer stays with the agent', old: `${old} days`, now: `${n} days` });
    return { ok: true, days: n };
  });

  // ---------------------------------------------------------------- bells and the morning email
  const soon = (now) => stamp(now, 2);
  // For the bell of one agent: what to do today, and customers whose days end in 2 days.
  async function forAgent(user, since) {
    const now = localNow();
    const today = now.slice(0, 10);
    const n = await db.prepare(`SELECT (SELECT COUNT(*) FROM leads l WHERE l.owner_id = ? AND ${LIVE} AND l.next_at <> '' AND l.next_at <= ?) follow,
      (SELECT COUNT(*) FROM leads l WHERE l.owner_id = ? AND l.status = 'open' AND l.protected_until > ? AND l.protected_until <= ?) ending,
      (SELECT COUNT(*) FROM meetings m JOIN leads l ON l.id = m.lead_id WHERE m.status = 'planned' AND (l.owner_id = ? OR m.helper_id = ?) AND left(m.at, 10) = ?) meet,
      (SELECT COUNT(*) FROM demos d JOIN leads l ON l.id = d.lead_id WHERE l.owner_id = ? AND d.state = 'booked' AND left(d.at, 10) = ?) demo`).get(user.id, today, user.id, now, soon(now), user.id, user.id, today, user.id, today);
    const feed = [...(await db.prepare(`SELECT e.kind, l.business who, l.product_name what, e.created_at t FROM lead_events e JOIN leads l ON l.id = e.lead_id WHERE l.owner_id = ? AND ((e.office = 1 AND e.kind IN ('accept', 'extend', 'transfer', 'lost')) OR (e.office > 0 AND e.kind IN ('demo_ask', 'demo_yes', 'demo_no', 'demo_book', 'demo_done', 'demo_miss', 'demo_stop')))
        AND e.created_at >= ? ORDER BY e.id DESC LIMIT 20`).all(user.id, since)).map((x) => ({ ...x, kind: `lead_${x.kind}` })),
      ...(await db.prepare("SELECT a.business who, l.product_name what, a.closed_at t FROM lead_asks a JOIN leads l ON l.id = a.lead_id WHERE a.agent_id = ? AND a.status IN ('kept', 'free') AND a.closed_at >= ? ORDER BY a.id DESC LIMIT 20").all(user.id, since)).map((x) => ({ ...x, kind: 'lead_answer' }))];
    return { wait: { lead_follow: n.follow, lead_ending: n.ending, lead_meet: n.meet, lead_demo: n.demo }, feed };
  }
  // One email for each agent, 2 days before the days end. Each lead is taken first, so two runs at the same time send it once.
  async function warn() {
    if (!mail.mailStatus().configured) return 0;
    const now = localNow();
    const rows = await db.prepare(`UPDATE leads l SET warned_for = l.protected_until FROM users u WHERE u.id = l.owner_id AND u.status = 'active' AND l.status = 'open' AND l.protected_until > ? AND l.protected_until <= ?
      AND l.warned_for <> l.protected_until RETURNING l.id, l.business, l.product_name, l.protected_until, u.id uid, u.name, u.email`).all(now, soon(now));
    const by = new Map();
    for (const r of rows) by.set(r.uid, [...(by.get(r.uid) || []), r]);
    let sent = 0;
    const list = [...by.values()];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let g = list.shift(); g; g = list.shift()) {
        let ok = false;
        try { ok = (await mailWrap(g[0], g)).sent; } catch (e) { console.error('Lead email:', e.message); }
        if (ok) sent++; else await db.prepare("UPDATE leads SET warned_for = '' WHERE id = ANY(?)").run(g.map((x) => x.id));
      }
    }));
    return sent;
  }
  return { toCheck, forAgent, warn };
};
module.exports.phoneKey = phoneKey;
module.exports.bizKey = bizKey;
