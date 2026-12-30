'use strict';
// Payments from other Gloma products (OnlineXco first). They bill their customers themselves and tell SmartTime with signed events:
//   POST /api/v1/integrations/events      one event (a payment, a refund, a cancelled subscription ...)
//   POST /api/v1/integrations/reconcile   once a day: the list of that day's payments and refunds, to find lost events
// The guide for their developers is frontend/integration.html. Every payment becomes an ordinary order here, so commission,
// approval, refunds and reports follow the same rules as any sale. An event never earns anything without a payment ID.
//
// Never paid twice: one line per payment ID and per refund ID in ext_money, one row per event ID in ext_events, and tx() lets one in at a time.
// Out of order: an event that needs another one first (a refund before its payment) is kept as "waiting" and tried again after each new event.
const crypto = require('node:crypto');
const { db, tx, markSale } = require('./db');
const subs = require('./subs');

const EVENTS = ['subscription.created', 'payment.success', 'payment.failed', 'subscription.renewed', 'subscription.cancelled', 'subscription.expired',
  'subscription.reactivated', 'subscription.upgraded', 'payment.refunded'];
const MINUTES = 5; // how old a signed request may be
const MAX_DAYS = 90; // how old the payment itself may be
const newSecret = () => `st_${crypto.randomBytes(32).toString('hex')}`;
const sign = (secret, stamp, raw) => crypto.createHmac('sha256', secret).update(`${stamp}.`).update(raw).digest('hex');
// The secret keys are kept locked (AES-256-GCM) in the database. What opens them, INTEGRATION_KEY, is only in the server's environment,
// so a copy of the database is not enough to report sales. The product ID is part of the lock: a key can't be moved to another product.
const lockKey = () => { const s = String(process.env.INTEGRATION_KEY || '').trim(); return s.length >= 32 ? crypto.createHash('sha256').update(`smarttime:ext_links:${s}`).digest() : null; };
const ready = () => !!lockKey();
function lock(productId, secret) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', lockKey(), iv).setAAD(Buffer.from(String(productId)));
  const data = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return `v1:${Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url')}`;
}
// '' = it can't be opened: INTEGRATION_KEY is missing or another one, or the row was changed.
function unlock(productId, stored) {
  try {
    if (!String(stored).startsWith('v1:')) return '';
    const b = Buffer.from(stored.slice(3), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', lockKey(), b.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(String(productId))).setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}
const same = (a, b) => { const h = (v) => crypto.createHash('sha256').update(String(v)).digest(); return crypto.timingSafeEqual(h(a), h(b)); };

// kit = what this needs from server.js: { HttpError, localTime, today, priceFor, agentPlan, splitFor, newOrderNo, paidPlanName, startPlans, renewalOrder, changeOrder, refundOrder, planChoices, syncLedger, rupees, failed }
module.exports = (kit) => {
  const { HttpError } = kit;
  const wrong = (msg) => new HttpError(422, msg);
  const linkBy = (code) => db.prepare('SELECT l.*, p.name, p.code FROM ext_links l JOIN products p ON p.id = l.product_id WHERE p.code = ?').get(code);

  // Who is calling? The signature covers the time and the exact bytes of the body.
  async function caller(req, raw, body) {
    const no = new HttpError(401, 'The signature is not valid');
    const stamp = String(req.headers['x-smarttime-timestamp'] || '');
    const link = await linkBy(String(body.product_code || '').slice(0, 40).toUpperCase());
    const secret = link ? unlock(link.product_id, link.secret) : 'none';
    // Our problem, not theirs: 503 makes the sender keep the event and try again.
    if (!secret) { console.error(`The secret key of ${link.name} can't be opened. Check INTEGRATION_KEY.`); throw new HttpError(503, 'SmartTime is not ready for events yet. Try again later.'); }
    // Checked in the same way when the product is unknown, so the answer does not tell which products exist.
    const good = same(sign(secret, stamp, raw), String(req.headers['x-smarttime-signature'] || '').replace(/^sha256=/, '').toLowerCase());
    if (!link || !good || !/^\d{10}$/.test(stamp)) throw no;
    if (Math.abs(Date.now() / 1000 - Number(stamp)) > MINUTES * 60) throw new HttpError(401, 'The timestamp is too old or too new. Sign each try again with the time now.');
    if (link.mode === 'off') throw new HttpError(403, 'This connection is turned off in SmartTime');
    return link;
  }

  // ---------- reading an event
  const id = (v, name, must = true) => {
    const s = v == null ? '' : String(v).trim();
    if (!s && !must) return '';
    if (!/^[\w.:@/+-]{1,80}$/.test(s)) throw wrong(s ? `${name} may have up to 80 letters, numbers and . _ - : @ / +` : `${name} is missing`);
    return s;
  };
  const money = (v, name) => {
    const n = typeof v === 'string' && v.trim() ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 1e8) throw wrong(`${name} must be whole rupees, like 2999`);
    return n;
  };
  const words = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  function read(b) {
    const e = { event_id: id(b.event_id, 'event_id'), event: String(b.event || '') };
    if (!EVENTS.includes(e.event)) throw wrong(`event must be one of: ${EVENTS.join(', ')}`);
    const refund = e.event === 'payment.refunded';
    const t = String(b.occurred_at || '');
    e.ms = Date.parse(t);
    if (!/T.+(Z|[+-]\d\d:?\d\d)$/.test(t) || Number.isNaN(e.ms)) throw wrong('occurred_at must be a time with a time zone, like 2027-01-01T10:00:00+05:30');
    if (e.ms > Date.now() + 15 * 60000) throw wrong('occurred_at is in the future');
    if (e.ms < Date.now() - MAX_DAYS * 864e5) throw wrong(`occurred_at is more than ${MAX_DAYS} days ago. Ask SmartTime to add it by hand.`);
    e.at = kit.localTime(new Date(e.ms));
    e.sub = id(b.subscription_id, 'subscription_id');
    e.customer = id(b.customer_id, 'customer_id', !refund);
    const paid = e.event === 'payment.success';
    e.payment = id(b.payment_id, 'payment_id', paid || refund);
    e.plan = String(b.plan_code || '').trim().toUpperCase().slice(0, 40);
    if (!e.plan && (paid || ['subscription.created', 'subscription.upgraded'].includes(e.event))) throw wrong('plan_code is missing');
    e.referral = id(b.referral_id, 'referral_id', false).toUpperCase();
    if (refund) { e.refund = id(b.refund_id, 'refund_id'); e.amount = money(b.refund_amount, 'refund_amount'); }
    else if (e.payment && (paid || ['subscription.renewed', 'subscription.upgraded'].includes(e.event))) e.amount = money(b.amount, 'amount');
    if (e.amount && String(b.currency || '').toUpperCase() !== 'LKR') throw wrong('currency must be LKR');
    if (e.amount && !refund && e.event !== 'subscription.upgraded') {
      e.cycle = Number(b.billing_cycle);
      if (!Number.isInteger(e.cycle) || e.cycle < 1 || e.cycle > 1200) throw wrong('billing_cycle must be 1 for the first payment, 2 for the next one, and so on');
    }
    e.name = words(b.customer_name, 80); e.phone = words(b.customer_phone, 20); e.email = words(b.customer_email, 120);
    return e;
  }

  // ---------- what each event does (inside tx). Returns { status: 'done' | 'waiting' | 'ignored', result, order_id }
  const done = (result, order_id = null) => ({ status: 'done', result, order_id });
  const wait = (result) => ({ status: 'waiting', result, order_id: null });
  const skip = (result) => ({ status: 'ignored', result, order_id: null });
  const findSub = (link, e) => db.prepare('SELECT * FROM ext_subs WHERE product_id = ? AND subscription_id = ?').get(link.product_id, e.sub);
  const subRow = (x) => (x.sub_id ? db.prepare('SELECT * FROM subs WHERE id = ?').get(x.sub_id) : null);
  async function planOf(link, code) {
    const pl = await db.prepare("SELECT * FROM plans WHERE product_id = ? AND code = ? ORDER BY active DESC, id LIMIT 1").get(link.product_id, code);
    if (!pl) throw wrong(`${link.name} has no plan with the code ${code} in SmartTime`);
    if (pl.billing === 'ask') throw wrong(`The plan ${code} has no price in SmartTime yet`);
    if (!subs.MONTHS[pl.billing]) throw wrong(`The plan ${code} is not a monthly or yearly plan in SmartTime`);
    return pl;
  }
  // The referral is saved with the first event of a subscription and never changes after that.
  async function remember(link, e, plan) {
    const old = await findSub(link, e);
    if (old) return old;
    let agent = null;
    if (e.referral) {
      agent = await db.prepare("SELECT id FROM users WHERE role = 'agent' AND agent_code = ?").get(e.referral);
      if (!agent) throw wrong(`No agent has the code ${e.referral}`);
    }
    await db.prepare(`INSERT INTO ext_subs (product_id, subscription_id, customer_id, referral_id, agent_id, plan_id, customer_name, phone, email) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(link.product_id, e.sub, e.customer, e.referral, agent && agent.id, plan.id, e.name || `${link.name} customer ${e.customer}`, e.phone, e.email);
    return findSub(link, e);
  }
  const saveMoney = (link, kind, ref, e, orderId) => db.prepare('INSERT INTO ext_money (product_id, kind, ref_id, order_id, amount, day) VALUES (?,?,?,?,?,?)').run(link.product_id, kind, ref, orderId, e.amount, e.at.slice(0, 10));
  const known = (link, kind, ref) => db.prepare('SELECT m.*, o.order_no FROM ext_money m JOIN orders o ON o.id = m.order_id WHERE m.product_id = ? AND m.kind = ? AND m.ref_id = ?').get(link.product_id, kind, ref);
  // The same payment again, in another event or in another try.
  async function again(link, kind, ref, amount) {
    const m = await known(link, kind, ref);
    if (m && m.amount !== amount) throw wrong(`${kind === 'refund' ? 'refund_id' : 'payment_id'} ${ref} was already sent with the amount ${m.amount}`);
    return m ? { status: 'done', duplicate: true, result: `Already counted in order ${m.order_no}`, order_id: m.order_id } : null;
  }
  const ENDED = { cancelled: 'Cancelled', expired: 'Expired' };
  const stopNow = (link, x, day) => db.prepare("UPDATE subs SET status = 'stopped', ended_at = ?, end_note = ?, ext_state = '' WHERE id = ? AND status = 'active'").run(day, `${ENDED[x.status]} in ${link.name}`, x.sub_id);

  async function payment(link, e) {
    const seen = await again(link, 'payment', e.payment, e.amount);
    if (seen) return seen;
    let x = await findSub(link, e);
    const plan = e.plan ? await planOf(link, e.plan) : null;
    if (!x && !plan) return wait('Waits for the first payment of this subscription');
    // A price in cents would pay a hundred times too much.
    const has = plan || (x && await db.prepare('SELECT price FROM plans WHERE id = ?').get(x.plan_id));
    const usual = has ? has.price : 0;
    if (usual && e.amount > usual * 2) throw wrong(`amount ${e.amount} is far more than the price ${usual}. Send whole rupees, not cents.`);
    if (e.cycle > 1 && !(x && x.sub_id)) return wait(`Waits for payment 1 of this subscription`);
    x = x || await remember(link, e, plan);
    const note = `${link.name} payment ${e.payment}\nSubscription ${e.sub}`;
    let out;
    if (!x.sub_id) {
      const order = await firstOrder(link, x, plan, e, note);
      await kit.startPlans(order.id);
      // A first month at a lower price does not make the next ones cheaper.
      const s = await db.prepare('UPDATE subs SET ext = ?, price = ? WHERE order_id = ? RETURNING id').get(e.sub, plan.price, order.id);
      await db.prepare('UPDATE ext_subs SET sub_id = ?, plan_id = ? WHERE id = ?').run(s.id, plan.id, x.id);
      x.sub_id = s.id;
      out = order;
    } else {
      const sub = await subRow(x);
      if (e.cycle <= sub.cycles) throw wrong(`Payment ${e.cycle} of this subscription was already sent with another payment_id. The next billing_cycle is ${sub.cycles + 1}.`);
      if (e.cycle > sub.cycles + 1) return wait(`Waits for payment ${sub.cycles + 1} of this subscription`);
      if (plan && plan.id !== sub.plan_id) return wait(`Waits for the subscription.upgraded event to ${e.plan}`);
      // Paid more than a week late: the next payment is counted from this day.
      const late = sub.next_at < new Date(Date.parse(e.at.slice(0, 10)) - 7 * 864e5).toISOString().slice(0, 10);
      out = await kit.renewalOrder(sub, 1, e.amount, { note, at: e.at, fromToday: late });
    }
    await saveMoney(link, 'payment', e.payment, e, out.id);
    // Older than a cancellation that is already here: the money counts, but the plan stays stopped.
    if (ENDED[x.status] && x.state_ms > e.ms) await stopNow(link, x, kit.localTime(new Date(x.state_ms)).slice(0, 10));
    else if (x.state_ms <= e.ms) {
      await db.prepare("UPDATE ext_subs SET status = 'active', state_ms = ? WHERE id = ?").run(e.ms, x.id);
      await db.prepare("UPDATE subs SET ext_state = '' WHERE id = ?").run(x.sub_id);
    }
    await kit.syncLedger(out.id);
    return done(`${e.cycle === 1 ? 'First payment' : `Payment ${e.cycle}`}: order ${out.order_no}, commission ${await kit.rupees(out.commission)}`, out.id);
  }
  async function firstOrder(link, x, plan, e, note) {
    const deal = await kit.agentPlan(x.agent_id, plan, e.amount);
    const split = await kit.splitFor(x.agent_id, deal.commission);
    const total = split.reduce((t, s) => t + s.amount, 0);
    const p = await db.prepare('SELECT p.*, c.icon AS category_icon FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?').get(link.product_id);
    let image = ''; try { image = JSON.parse(p.images)[0] || ''; } catch { /* none */ }
    const no = await kit.newOrderNo();
    const orderId = Number((await db.prepare(`INSERT INTO orders (order_no, token, agent_id, customer_name, phone, email, notes, payment_method, subtotal, total, total_cost, total_commission, status, created_at, updated_at, paid_at, delivered_at)
      VALUES (?,?,?,?,?,?,?,'bank',?,?,?,?,'delivered',?,?,?,?)`).run(no, crypto.randomBytes(16).toString('hex'), x.agent_id, x.customer_name, x.phone, x.email, note, e.amount, e.amount, plan.cost_price, total, e.at, e.at, e.at, e.at)).lastInsertRowid);
    await db.prepare(`INSERT INTO order_items (order_id, product_id, plan_id, product_name, plan_name, image, icon, type, delivery_mode, qty, unit_price, unit_cost, cost_free, unit_commission, billing, renew_type, renew_value)
      VALUES (?,?,?,?,?,?,?,?,'manual',1,?,?,?,?,?,?,?)`).run(orderId, p.id, plan.id, p.name, kit.paidPlanName(plan), image, p.category_icon || 'box', p.type, e.amount, plan.cost_price, plan.cost_free, total, plan.billing, ...deal.renew);
    for (const s of split) await db.prepare('INSERT INTO order_commissions (order_id, agent_id, role, amount) VALUES (?,?,?,?)').run(orderId, s.agent_id, s.role, s.amount);
    await markSale(orderId); // OnlineXco does not send the district of the customer
    return { id: orderId, order_no: no, commission: total };
  }

  async function refunded(link, e) {
    const seen = await again(link, 'refund', e.refund, e.amount);
    if (seen) return seen;
    const m = await known(link, 'payment', e.payment);
    if (!m) return wait(`Waits for the payment ${e.payment}`);
    const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(m.order_id);
    if (e.amount > o.total - o.refunded) throw wrong(`Only ${o.total - o.refunded} of payment ${e.payment} is left to give back`);
    const r = await kit.refundOrder(o, e.amount, { reason: `Refund ${e.refund} in ${link.name}`, ref: e.refund.slice(0, 60), who: link.name });
    await saveMoney(link, 'refund', e.refund, e, o.id);
    return done(`Refund on order ${o.order_no}, ${await kit.rupees(r.commission)} commission taken back`, o.id);
  }

  async function upgraded(link, e) {
    const seen = e.payment && await again(link, 'payment', e.payment, e.amount);
    if (seen) return seen;
    const plan = await planOf(link, e.plan);
    const x = await findSub(link, e);
    if (!x) return wait('Waits for the first event of this subscription');
    if (!x.sub_id) {
      if (e.payment) return wait('Waits for payment 1 of this subscription');
      await db.prepare('UPDATE ext_subs SET plan_id = ? WHERE id = ?').run(plan.id, x.id);
      return done(`Plan is now ${plan.name}`);
    }
    const sub = await subRow(x);
    if (sub.plan_id === plan.id && !e.payment) return skip(`The plan is already ${plan.name}`);
    if (plan.billing !== sub.billing) throw wrong('A change between monthly and yearly is a new subscription: cancel this one and send a new subscription_id');
    if (e.payment && e.amount > plan.price * 2) throw wrong(`amount ${e.amount} is far more than the price ${plan.price}. Send whole rupees, not cents.`);
    const choice = (await kit.planChoices(sub)).plans.find((p) => p.id === plan.id);
    if (!choice) throw wrong('This subscription already has that plan');
    const o = await kit.changeOrder(sub, choice, { now: true, amount: e.payment ? e.amount : 0, note: `${link.name} payment ${e.payment}\nSubscription ${e.sub}`, at: e.at });
    await db.prepare('UPDATE ext_subs SET plan_id = ? WHERE id = ?').run(plan.id, x.id);
    if (!o) return done(`Plan is now ${plan.name}`);
    await saveMoney(link, 'payment', e.payment, e, o.id);
    return done(`Plan is now ${plan.name}: order ${o.order_no}, commission ${await kit.rupees(o.commission)}`, o.id);
  }

  // Cancelled, expired, reactivated, renewed without a payment, payment failed: only the status changes.
  async function state(link, e) {
    const x = await findSub(link, e);
    if (!x) return wait('Waits for the first event of this subscription');
    if (e.ms < x.state_ms) return skip('A newer event of this subscription is already here');
    const to = { 'subscription.cancelled': 'cancelled', 'subscription.expired': 'expired', 'payment.failed': 'failed' }[e.event] || 'active';
    if (to === 'failed' && ENDED[x.status]) return skip('The subscription has already ended');
    await db.prepare('UPDATE ext_subs SET status = ?, state_ms = ? WHERE id = ?').run(to, e.ms, x.id);
    if (x.sub_id) {
      if (ENDED[to]) await stopNow(link, { ...x, status: to }, e.at.slice(0, 10));
      else if (to === 'failed') await db.prepare("UPDATE subs SET ext_state = 'failed' WHERE id = ?").run(x.sub_id);
      else if (e.event === 'subscription.reactivated') await db.prepare("UPDATE subs SET status = 'active', ended_at = '', end_note = '', ext_state = '' WHERE id = ?").run(x.sub_id);
    }
    return done({ cancelled: 'Subscription stopped. Earlier commission stays.', expired: 'Subscription stopped. Earlier commission stays.', failed: 'Marked as not paid. No commission.', active: 'Subscription is active. Commission comes with the next payment.' }[to]);
  }

  async function apply(link, e) {
    if (e.event === 'subscription.created') {
      if (await findSub(link, e)) return skip('This subscription is already known');
      const x = await remember(link, e, await planOf(link, e.plan));
      return done(x.agent_id ? `Saved with the agent ${x.referral_id}` : 'Saved without an agent');
    }
    if (e.event === 'payment.refunded') return refunded(link, e);
    if (e.event === 'subscription.upgraded') return upgraded(link, e);
    if (e.event === 'payment.success' || (e.event === 'subscription.renewed' && e.payment)) return payment(link, e);
    return state(link, e);
  }

  // ---------- receiving
  const TEST_OVER = Symbol('test');
  // In test mode everything is worked out and then rolled back.
  async function run(link, e) {
    if (link.mode !== 'test') return tx(() => apply(link, e));
    let out;
    try { await tx(async () => { out = await apply(link, e); throw TEST_OVER; }); } catch (x) { if (x !== TEST_OVER) throw x; }
    return { ...out, order_id: null };
  }
  // A bad event never writes over a good one with the same event_id.
  const saveEvent = (link, e, raw, r) => db.prepare(`INSERT INTO ext_events (product_id, test, event_id, event, subscription_id, ms, body, status, result, order_id, tries) VALUES (?,?,?,?,?,?,?,?,?,?,1)
    ON CONFLICT (product_id, test, event_id) DO UPDATE SET event = excluded.event, subscription_id = excluded.subscription_id, ms = excluded.ms, body = excluded.body, status = excluded.status, result = excluded.result,
      order_id = excluded.order_id, tries = ext_events.tries + 1, updated_at = excluded.updated_at ${r.status === 'failed' ? "WHERE ext_events.test = 1 OR ext_events.status = 'failed'" : ''}`)
    .run(link.product_id, link.mode === 'test' ? 1 : 0, e.event_id, e.event, e.sub || '', e.ms || 0, raw, r.status, r.result, r.order_id || null);
  const answer = (link, r) => ({ ...(r.status === 'waiting' ? { $status: 202 } : {}), ok: true, status: r.status, ...(r.duplicate ? { duplicate: true } : {}), ...(link.mode === 'test' ? { test: true } : {}), message: r.result });

  async function receive(req, rawBody, body) {
    const link = await caller(req, rawBody, body);
    await db.prepare('UPDATE ext_links SET last_at = ? WHERE product_id = ?').run(kit.localTime(new Date()), link.product_id);
    if (body.event === 'test.ping') return { ok: true, message: `SmartTime can read events from ${link.name}`, mode: link.mode };
    const raw = rawBody.toString('utf8');
    let e = { event_id: String(body.event_id || '').slice(0, 80), event: String(body.event || '').slice(0, 40) };
    try {
      e = read(body);
      const print = (t) => { try { return JSON.stringify(JSON.parse(t)); } catch { return t; } };
      const r = await tx(async () => {
        const old = await db.prepare('SELECT * FROM ext_events WHERE product_id = ? AND test = 0 AND event_id = ?').get(link.product_id, e.event_id);
        if (link.mode === 'live' && old && old.status !== 'failed') {
          if (print(old.body) !== print(raw)) throw new HttpError(409, `event_id ${e.event_id} was already used for another event`);
          if (old.status !== 'waiting') return { status: old.status, result: old.result, duplicate: true };
        }
        if (link.mode === 'test') return null; // rolled back on its own, below
        const x = await run(link, e);
        await saveEvent(link, e, raw, x);
        return x;
      }) || await run(link, e).then(async (x) => { await saveEvent(link, e, raw, x); return x; });
      if (link.mode === 'live' && r.status === 'done' && !r.duplicate) await retry(link).catch((x) => { console.error('Waiting events:', x.message); return kit.problem(x, link.name); });
      return answer(link, r);
    } catch (x) {
      const status = x.status || 500;
      if (status === 500) console.error(x);
      // Kept, so an admin can see it and try it again. (Not a used event_id: that would overwrite the good one.)
      if (status !== 409 && e.event_id) {
        try {
          await saveEvent(link, e, raw, { status: 'failed', result: status === 500 ? 'SmartTime had a problem. The sender tries again.' : x.message });
          if (link.mode === 'live') await kit.failed(req, link, e, x.message, status);
        } catch (y) { console.error(y); }
      }
      throw x;
    }
  }

  // Events that waited for another one, the oldest first, until nothing moves any more.
  async function again1(link, row) {
    let r;
    try { const e = read(JSON.parse(row.body)); r = await tx(async () => { const x = await apply(link, e); await mark(row, x); return x; }); } catch (x) {
      if (!x.status) throw x;
      r = { status: 'failed', result: x.message };
      await mark(row, r);
    }
    return r;
  }
  const mark = (row, r) => db.prepare('UPDATE ext_events SET status = ?, result = ?, order_id = ?, tries = tries + 1, updated_at = ? WHERE id = ?').run(r.status, r.result, r.order_id || null, kit.localTime(new Date()), row.id);
  async function retry(link) {
    for (let moved = true, n = 0; moved && n < 20; n++) {
      moved = false;
      for (const row of await db.prepare("SELECT * FROM ext_events WHERE product_id = ? AND test = 0 AND status = 'waiting' ORDER BY ms, id LIMIT 200").all(link.product_id)) {
        if ((await again1(link, row)).status === 'done') { moved = true; break; }
      }
    }
  }
  async function retryAll() {
    for (const l of await db.prepare("SELECT l.*, p.name, p.code FROM ext_links l JOIN products p ON p.id = l.product_id WHERE l.mode = 'live'").all()) await retry(l);
  }
  // The "Try again" button.
  async function replay(eventId) {
    const row = await db.prepare('SELECT * FROM ext_events WHERE id = ? AND test = 0').get(eventId);
    if (!row) throw new HttpError(404, 'Event not found');
    if (!['failed', 'waiting'].includes(row.status)) throw new HttpError(400, 'This event is already done');
    const link = await db.prepare('SELECT l.*, p.name, p.code FROM ext_links l JOIN products p ON p.id = l.product_id WHERE l.product_id = ?').get(row.product_id);
    if (!link || link.mode !== 'live') throw new HttpError(400, 'This connection is not live');
    const r = await again1(link, row);
    if (r.status === 'done') await retry(link);
    return { status: r.status, result: r.result, event: row.event, product: link.name };
  }

  // { product_code, date, payments: [{ payment_id, amount }], refunds: [{ refund_id, amount }] }
  async function reconcile(req, rawBody, body) {
    const link = await caller(req, rawBody, body);
    if (link.mode !== 'live') throw new HttpError(403, 'This connection is in test mode, so there is nothing to compare');
    const day = String(body.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || day > kit.today()) throw wrong('date must be a day like 2027-01-01, today or earlier');
    const out = { missing: [], different: [], extra: [] };
    let sent = 0;
    for (const [kind, list, key] of [['payment', body.payments, 'payment_id'], ['refund', body.refunds, 'refund_id']]) {
      if (!Array.isArray(list) || list.length > 5000) throw wrong(`${kind}s must be a list with at most 5000 lines (an empty list is fine)`);
      const ids = new Map(list.map((x) => [id(x && x[key], key), money(x.amount, 'amount')]));
      sent += ids.size;
      const ours = new Map((await db.prepare('SELECT ref_id, amount, day FROM ext_money WHERE product_id = ? AND kind = ? AND (day = ? OR ref_id = ANY(?))').all(link.product_id, kind, day, [...ids.keys()])).map((m) => [m.ref_id, m]));
      for (const [ref, amount] of ids) {
        if (!ours.has(ref)) out.missing.push({ [key]: ref, amount });
        else if (ours.get(ref).amount !== amount) out.different.push({ [key]: ref, amount, smarttime: ours.get(ref).amount });
      }
      for (const [ref, m] of ours) if (!ids.has(ref)) out.extra.push({ [key]: ref, amount: m.amount });
    }
    await db.prepare(`INSERT INTO ext_checks (product_id, day, sent, missing, different, extra, at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (product_id, day) DO UPDATE SET sent = excluded.sent, missing = excluded.missing,
      different = excluded.different, extra = excluded.extra, at = excluded.at`).run(link.product_id, day, sent, JSON.stringify(out.missing), JSON.stringify(out.different), JSON.stringify(out.extra), kit.localTime(new Date()));
    return { ok: !out.missing.length && !out.different.length && !out.extra.length, date: day, ...out };
  }

  return { receive, reconcile, retryAll, replay };
};
Object.assign(module.exports, { newSecret, sign, ready, lock, unlock, EVENTS });
