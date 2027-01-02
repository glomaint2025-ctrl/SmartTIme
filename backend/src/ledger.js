// The commission ledger. Every change of an agent's money is one new line here; a line is never changed or deleted
// (the database refuses it, see ADD_LEDGER in db.js). A mistake or a refund is put right with a new line.
//
//   earn         + the customer's payment is confirmed. The commission is pending.
//   approve        the order is delivered and the time for refunds is over (or an admin approved it). No money moves;
//                  an order with a product whose cost is not known waits (HELD), so nobody is paid out of a loss,
//                  and one for a customer who is the lead of another agent, or who looks like the agent, or that came through a dealer shop, waits for the office (CHECKING).
//                  ready_at is the payout day it becomes available on ('' = at once).
//   reverse      - the order was refunded, all or in part, or cancelled after the payment.
//   payout       - the store paid the agent.      payout_back  + that payout was undone.
//   settle       + an agent who was paid too much gave the money back, or the store let it go.
const { db, tx, sqlTime } = require('./db');
const { NOW, TODAY } = sqlTime;

const RULES = { '': 'Any day', '15,last': '15th and last day of the month', last: 'Last day of the month', '1,15': '1st and 15th of the month' };
const whole = (v, d) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Math.max(0, Math.trunc(Number(v))));
// The money rules from Settings (a store saved before they existed gets these defaults).
function rules(s) {
  return {
    days: whole(s.refund_days, 7),
    auto: s.commission_approval !== 'admin',
    payday: RULES[s.payout_days] === undefined ? '15,last' : s.payout_days,
    min: whole(s.payout_min, 0), max: whole(s.payout_max, 0),
    vacant: s.empty_share === 'seller' ? 'seller' : 'company',
  };
}

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// The first payout day on or after this day ('' = there are no fixed payout days).
function nextPayday(day, rule) {
  if (!rule) return '';
  for (let i = 0; i < 40; i++) {
    const d = addDays(day, i);
    const last = addDays(d, 1).slice(8) === '01';
    if (rule.split(',').some((x) => (x === 'last' ? last : Number(x) === Number(d.slice(8))))) return d;
  }
  return '';
}

// Use in place of the order_commissions table: amount is what is left after refunds, gross what it was, ok = approved.
const OC = `(SELECT c.id, c.order_id, c.agent_id, c.role, c.helper, c.amount AS gross, (c.amount + COALESCE(SUM(l.amount) FILTER (WHERE l.kind = 'reverse'), 0))::int AS amount,
  COALESCE(BOOL_OR(l.kind = 'approve'), false) AS ok FROM order_commissions c LEFT JOIN ledger l ON l.oc_id = c.id WHERE c.moved = 0 GROUP BY c.id, c.order_id, c.agent_id, c.role, c.helper, c.amount)`;

// An order (o) that still has a commission product without a cost: nothing of it is approved, by itself or by hand.
const HELD = 'EXISTS (SELECT 1 FROM order_items hi WHERE hi.order_id = o.id AND hi.unit_cost = 0 AND hi.cost_free = 0 AND hi.unit_commission > 0)';

// An order (o) that came through a dealer shop, until the office decided about the shop's part (shop-sales.js).
const SHOP_HOLD = "EXISTS (SELECT 1 FROM shop_sales hq WHERE hq.order_id = o.id AND hq.state = 'hold')";
// An order (o) the office still has to look at, because the customer is the lead of another agent or the agent themselves (checks.js). A later payment waits together with its first order.
const CHECKING = `(${SHOP_HOLD} OR EXISTS (SELECT 1 FROM order_checks hk WHERE hk.closed_at = '' AND hk.order_id = CASE WHEN o.sub_id IS NULL THEN o.id ELSE (SELECT hs.order_id FROM subs hs WHERE hs.id = o.sub_id) END))`;

const add = (e) => db.prepare(`INSERT INTO ledger (agent_id, kind, amount, base, oc_id, order_id, refund_id, payout_id, ready_at, note, who, at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,${NOW}) ON CONFLICT DO NOTHING`)
  .run(e.agent_id, e.kind, e.amount || 0, e.base || 0, e.oc_id || null, e.order_id || null, e.refund_id || null, e.payout_id || null, e.ready_at || '', e.note || '', e.who || '');

// Commission lines that are due now: paid orders with no "earn" yet, and delivered orders whose refund time is over.
const DUE_DAY = "substr(COALESCE(o.delivered_at, o.updated_at), 1, 10)";
function due(r, orderId) {
  const ripe = r.auto ? `(NOT c.ok AND o.status = 'delivered' AND ${DUE_DAY} <= to_char(${TODAY}::date - ${r.days}, 'YYYY-MM-DD') AND NOT ${HELD} AND NOT ${CHECKING})` : 'false';
  return db.prepare(`SELECT c.id, c.order_id, c.agent_id, c.amount, c.net, c.earned, o.status, ${DUE_DAY} AS day,
      ${ripe} AS ripe
    FROM (SELECT c.id, c.order_id, c.agent_id, c.amount, c.amount + COALESCE(SUM(l.amount) FILTER (WHERE l.kind = 'reverse'), 0) AS net,
        COALESCE(BOOL_OR(l.kind = 'earn'), false) AS earned, COALESCE(BOOL_OR(l.kind = 'approve'), false) AS ok
      FROM order_commissions c LEFT JOIN ledger l ON l.oc_id = c.id WHERE c.moved = 0 ${orderId ? 'AND c.order_id = ?' : ''} GROUP BY c.id, c.order_id, c.agent_id, c.amount
      HAVING NOT (COALESCE(BOOL_OR(l.kind = 'earn'), false) AND COALESCE(BOOL_OR(l.kind = 'approve'), false))) c
    JOIN orders o ON o.id = c.order_id WHERE o.status IN ('paid','in_progress','delivered')
      AND (NOT c.earned OR ${ripe})
    ORDER BY c.id`).all(...(orderId ? [orderId] : []));
}
// Write the lines that are due. There is no timer: pages that show money call this first.
async function sync(settings, orderId) {
  const r = rules(settings);
  if (!(await due(r, orderId)).length) return;
  await tx(async () => {
    for (const x of await due(r, orderId)) {
      const line = { agent_id: x.agent_id, oc_id: x.id, order_id: x.order_id };
      if (!x.earned) await add({ ...line, kind: 'earn', amount: x.amount });
      if (x.ripe) await add({ ...line, kind: 'approve', base: x.net, ready_at: nextPayday(addDays(x.day, r.days), r.payday) });
    }
  });
}

// An admin approves the commission of delivered orders by hand. Returns how many orders changed.
async function approve(settings, orderIds, who, today) {
  const ready = nextPayday(today, rules(settings).payday);
  return await tx(async () => {
    const rows = await db.prepare(`SELECT oc.id, oc.order_id, oc.agent_id, oc.amount FROM ${OC} oc JOIN orders o ON o.id = oc.order_id
      WHERE oc.order_id = ANY(?) AND NOT oc.ok AND o.status = 'delivered' AND NOT ${HELD} AND NOT ${CHECKING}`).all(orderIds);
    for (const x of rows) await add({ agent_id: x.agent_id, oc_id: x.id, order_id: x.order_id, kind: 'approve', base: x.amount, ready_at: ready, who });
    return new Set(rows.map((x) => x.order_id)).size;
  });
}

// Take commission back so that only the part for the money we kept is left: share = the part given back (0 to 1).
// A full refund takes everything back, so rounding never leaves a rupee behind. Call inside tx(). Returns the amount taken.
async function reverse(orderId, back, total, { refundId, note, who }) {
  const rows = await db.prepare(`SELECT oc.id, oc.agent_id, oc.gross, oc.amount FROM ${OC} oc WHERE oc.order_id = ? ORDER BY oc.id`).all(orderId);
  let sum = 0;
  for (const x of rows) {
    const should = back >= total ? x.gross : Math.round((x.gross * back) / total);
    const now = should - (x.gross - x.amount);
    if (now <= 0) continue;
    await add({ agent_id: x.agent_id, oc_id: x.id, order_id: orderId, kind: 'reverse', amount: -now, refund_id: refundId, note, who });
    sum += now;
  }
  return sum;
}

// A commission line that was added after a refund: take the same part of it back too. Call inside tx(). Returns the amount taken.
async function catchUp(o) {
  let back = 0, taken = 0;
  for (const r of await db.prepare('SELECT * FROM refunds WHERE order_id = ? ORDER BY id').all(o.id)) {
    back += r.amount;
    const part = await reverse(o.id, back, o.total, { refundId: r.id, note: r.reason, who: r.who });
    taken += part;
    if (part) await db.prepare('UPDATE refunds SET commission = commission + ? WHERE id = ?').run(part, r.id);
  }
  return taken;
}

// The shares of an order that nobody had, as they are now (a discount or a smaller payment lowers them like the others). rows = its commission lines.
function openShares(o, rows) {
  let x = null; try { x = JSON.parse(o.open_share || 'null'); } catch { /* none */ }
  if (!x) return [];
  const now = rows.filter((r) => !r.helper).reduce((t, r) => t + (r.gross ?? r.amount), 0);
  return x.list.map((s) => ({ role: s.role, amount: x.of ? Math.round(s.amount * now / x.of) : s.amount, given: rows.some((r) => r.helper && r.role === s.role) }));
}

// The wallet of each agent. pending (paid by the customer, not approved yet) -> soon (approved, waiting for the payout day)
// -> available -> paid. balance = soon + available; below zero = the agent was paid for something that was refunded later.
async function wallets(ids) {
  const rows = await db.prepare(`SELECT agent_id AS id,
      COALESCE(SUM(net) FILTER (WHERE oc AND NOT ok), 0) AS pending, COUNT(*) FILTER (WHERE oc AND NOT ok AND net > 0) AS pending_n,
      COALESCE(SUM(net) FILTER (WHERE oc AND ok), 0) AS earned, COALESCE(SUM(net) FILTER (WHERE oc AND ok AND ready > ${TODAY}), 0) AS soon,
      MIN(ready) FILTER (WHERE oc AND ok AND net > 0 AND ready > ${TODAY}) AS soon_at,
      -COALESCE(SUM(back), 0) AS reversed, -COALESCE(SUM(pay), 0) AS paid, COALESCE(SUM(settled), 0) AS settled
    FROM (SELECT agent_id, oc_id IS NOT NULL AS oc, SUM(amount) AS net, BOOL_OR(kind = 'approve') AS ok, MAX(ready_at) AS ready,
        SUM(amount) FILTER (WHERE kind = 'reverse') AS back, SUM(amount) FILTER (WHERE kind IN ('payout','payout_back')) AS pay,
        SUM(amount) FILTER (WHERE kind = 'settle') AS settled
      FROM ledger ${ids ? 'WHERE agent_id = ANY(?)' : ''} GROUP BY agent_id, oc_id) x GROUP BY agent_id`).all(...(ids ? [ids] : []));
  return new Map(rows.map((r) => {
    const balance = r.earned - r.paid + r.settled;
    const soon = Math.min(r.soon, Math.max(0, balance));
    return [r.id, { pending: r.pending, pending_orders: r.pending_n, earned: r.earned, reversed: r.reversed, paid: r.paid, settled: r.settled,
      balance, soon, soon_at: soon ? r.soon_at : '', available: balance - soon }];
  }));
}
const EMPTY = { pending: 0, pending_orders: 0, earned: 0, reversed: 0, paid: 0, settled: 0, balance: 0, soon: 0, soon_at: '', available: 0 };

module.exports = { HELD, CHECKING, SHOP_HOLD, RULES, OC, EMPTY, rules, nextPayday, addDays, add, sync, approve, reverse, catchUp, openShares, wallets };
