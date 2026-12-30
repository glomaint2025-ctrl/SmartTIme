'use strict';
// Plans a customer pays again and again (every month or every year). A row in "subs" starts when the first payment is confirmed.
// It only remembers what was agreed: the plan, the original seller and their leaders, and what a renewal pays. It never earns
// anything by itself: each new payment is an order of its own (orders.sub_id), so the ledger, refunds and reports treat it like any other sale.
const { db } = require('./db');

const MONTHS = { month: 1, year: 12 };
const commMonths = (s) => { const n = Number(s.renewal_months); return s.renewal_months === '' || !Number.isFinite(n) ? 12 : Math.max(0, Math.trunc(n)); };

// The same day some months later; 31 January + 1 month = 28 (or 29) February.
function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
// The day the next payment is due. Counted from the first day each time, so a short month does not move the later ones.
const nextAt = (s) => addMonths(s.anchor_at, (s.cycles - s.anchor_cycles) * MONTHS[s.billing]);

// What is left of the time already paid, in periods: 0.5 = half a month, 2 = paid two months ahead.
const daysTo = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
function restOf(s, today) {
  const days = Math.max(0, daysTo(today, s.next_at));
  return { days, part: days / daysTo(addMonths(s.next_at, -MONTHS[s.billing]), s.next_at) };
}

// How many of the next n payments still pay commission: only those that start inside the commission period (0 = no end).
function paidCycles(s, n, limit) {
  if (!limit) return n;
  const all = Math.ceil(limit / MONTHS[s.billing]);
  return Math.max(0, Math.min(n, all - s.cycles));
}
// The commission of one payment of "amount" that covers n months (or years).
// cap = { pct, cost, known }: at most pct % of what is left after the cost, when the cost is known.
function commission(s, amount, n, limit, cap) {
  const k = paidCycles(s, n, limit);
  if (!k) return 0;
  const c = s.renew_type === 'fixed' ? s.renew_value * s.qty * k : (amount * k / n) * s.renew_value / 100;
  const most = cap && cap.pct && cap.known ? Math.floor((amount - cap.cost) * k * cap.pct / (n * 100)) : amount;
  return Math.max(0, Math.min(amount, most, Math.round(c)));
}

// What a renewal pays for this order line. An agent with a rate of their own that is lower than the plan's never gets more for a renewal than for the sale.
function renewRule(plan, price, got, normal) {
  const r = Math.round(plan.renew_type === 'fixed' ? plan.renew_value : price * plan.renew_value / 100);
  return got < normal && r > got ? ['fixed', got] : [plan.renew_type, plan.renew_value];
}

// A plan with no renewal commission of its own yet: half of the first one, at most 10%.
const halfOf = (type, value) => (type === 'fixed' ? ['fixed', Math.round(value / 2)] : ['percent', Math.min(10, value / 2)]);

// "Basic, 1 month" -> "Basic, 3 months"
function planLabel(s, n) {
  if (n === 1) return s.plan_name + (s.qty > 1 ? ` × ${s.qty}` : '');
  return `${s.plan_name.replace(/, 1 (month|year)$/, '')}, ${n} ${s.billing}s${s.qty > 1 ? ` × ${s.qty}` : ''}`;
}

// Start the plans of orders that were paid (all of them, or one order). Call inside tx().
async function start(uplineOf, orderId) {
  const rows = await db.prepare(`SELECT i.*, o.agent_id, o.customer_name, o.phone, o.email, substr(COALESCE(o.paid_at, o.created_at), 1, 10) AS day
    FROM order_items i JOIN orders o ON o.id = i.order_id LEFT JOIN subs s ON s.item_id = i.id
    WHERE i.billing IN ('month','year') AND s.id IS NULL AND o.sub_id IS NULL AND o.status IN ('paid','in_progress','delivered') ${orderId ? 'AND o.id = ?' : ''} ORDER BY i.id`).all(...(orderId ? [orderId] : []));
  for (const x of rows) {
    const up = x.agent_id ? await uplineOf(x.agent_id) : {};
    await db.prepare(`INSERT INTO subs (order_id, item_id, seller_id, parent_id, grand_id, product_id, plan_id, product_name, plan_name, billing, qty, price, renew_type, renew_value,
        customer_name, phone, email, start_at, anchor_at, next_at, last_order_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (item_id) DO NOTHING`)
      .run(x.order_id, x.id, x.agent_id, up.parent ? up.parent.id : null, up.grand ? up.grand.id : null, x.product_id, x.plan_id, x.product_name, x.plan_name, x.billing, x.qty,
        x.unit_price * x.qty, x.renew_type, x.renew_value, x.customer_name, x.phone, x.email, x.day, x.day, addMonths(x.day, MONTHS[x.billing]), x.order_id);
  }
}

module.exports = { restOf, MONTHS, commMonths, addMonths, nextAt, paidCycles, commission, halfOf, renewRule, planLabel, start };
