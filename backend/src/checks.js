'use strict';
// An order for a customer who is the lead of another agent. It is found when the order is made (CHECK_SALE in db.js) and its commission waits (ledger.CHECKING),
// also for the later payments of the same plan, until the office decides:
//   seller  the agent of the order keeps the sale
//   owner   the sale and its commission go to the agent who has the lead, with the leaders of that agent
// A decision is made after the customer paid: before that there is no commission to move.
const { db, tx, SALE_TEAM, sqlTime } = require('./db');
const ledger = require('./ledger');
const { NOW } = sqlTime;

// The order itself and the later payments of its plans.
const FAMILY = '(o.id = k.order_id OR o.sub_id IN (SELECT s.id FROM subs s WHERE s.order_id = k.order_id))';
const PAID = "o.status IN ('paid','in_progress','delivered')";
const OPEN = `k.closed_at = '' AND EXISTS (SELECT 1 FROM orders o WHERE o.id = k.order_id AND o.sub_id IS NULL) AND EXISTS (SELECT 1 FROM ${ledger.OC} oc JOIN orders o ON o.id = oc.order_id WHERE ${FAMILY} AND ${PAID} AND NOT oc.ok AND oc.amount > 0)`;

module.exports = ({ route, HttpError, bad, str, splitCommission, agentRow, syncLedger, startPlans }) => {
  const count = async () => (await db.prepare(`SELECT COUNT(*) n FROM order_checks k WHERE ${OPEN}`).get()).n;
  const family = (id) => db.prepare(`SELECT o.* FROM orders o, (SELECT ?::int AS order_id) k WHERE ${FAMILY} AND ${PAID} ORDER BY o.id`).all(id);
  // The whole commission of an order as it was sold. The lines also have a share that stayed with the company because there was no leader.
  const whole = async (o) => {
    const split = await db.prepare('SELECT c.agent_id, c.role, c.amount FROM order_commissions c WHERE c.order_id = ? AND c.moved = 0 ORDER BY c.id').all(o.id);
    const items = await db.prepare('SELECT SUM(qty * unit_commission)::int AS sum, SUM(qty)::int AS n FROM order_items WHERE order_id = ?').get(o.id);
    const gross = split.reduce((t, x) => t + x.amount, 0);
    return { split, total: items.sum > gross + items.n ? items.sum : gross };
  };
  const ROW = `SELECT k.order_id, k.created_at AS found_at, k.decision, k.reason, k.who, k.closed_at, o.order_no, o.customer_name, o.phone, o.total, o.refunded, o.status, o.created_at AS ordered_at, o.agent_id AS now_id,
      s.id AS seller_id, s.name AS seller, s.agent_code AS seller_code, w.id AS owner_id, w.name AS owner, w.agent_code AS owner_code, w.status AS owner_status,
      l.business, l.person, l.phone AS lead_phone, l.product_name, l.created_at AS lead_at, l.first_day, l.status AS lead_status, l.protected_until,
      (SELECT COUNT(*) FROM lead_events e WHERE e.lead_id = l.id AND e.office = 0 AND e.kind IN ('call','whatsapp','demo','quotation','note','met')) AS follows,
      (SELECT MAX(e.created_at) FROM lead_events e WHERE e.lead_id = l.id AND e.office = 0 AND e.kind IN ('call','whatsapp','demo','quotation','note','met')) AS last_follow,
      (SELECT COUNT(DISTINCT i.product_id) FROM order_items i WHERE i.order_id = o.id) AS products
    FROM order_checks k JOIN orders o ON o.id = k.order_id JOIN leads l ON l.id = k.lead_id JOIN users w ON w.id = COALESCE(k.owner_id, l.owner_id) LEFT JOIN users s ON s.id = k.seller_id`;

  route('GET', '/api/admin/commissions/checks', { role: 'admin' }, async () => {
    await syncLedger();
    const [open, done] = await Promise.all([db.prepare(`${ROW} WHERE ${OPEN} ORDER BY k.order_id`).all(), db.prepare(`${ROW} WHERE k.closed_at <> '' ORDER BY k.closed_at DESC LIMIT 20`).all()]);
    const names = new Map((await db.prepare("SELECT id, name FROM users WHERE role = 'agent'").all()).map((x) => [x.id, x.name]));
    const named = (list) => { const by = new Map(); for (const x of list) { const k = `${x.agent_id}:${x.role}`; const y = by.get(k) || { name: names.get(x.agent_id) || '', role: x.role, amount: 0 }; y.amount += x.amount; by.set(k, y); } return [...by.values()]; };
    const out = [];
    for (const x of open) {
      const orders = await family(x.order_id);
      const owner = await agentRow(x.owner_id);
      const a = [], b = [];
      for (const o of orders) {
        const { split, total } = await whole(o);
        const left = (list) => list.map((y) => ({ ...y, amount: y.amount - Math.round(y.amount * o.refunded / o.total) }));
        a.push(...left(split));
        if (total > 0) b.push(...left(await splitCommission(owner, total)));
      }
      out.push({ ...x, late: x.lead_status === 'open' && x.protected_until <= x.ordered_at, renewals: orders.filter((o) => o.sub_id).length, seller_split: named(a), owner_split: named(b) });
    }
    return { open: out, done };
  });

  // Give one order to another agent: what the first ones earned is taken back with new ledger lines, and the same commission starts again as pending.
  // Money that already went back to the customer lowers it in the same way.
  async function move(o, agent, note, who) {
    const { total } = await whole(o);
    for (const x of await db.prepare(`SELECT oc.id, oc.agent_id, oc.amount FROM ${ledger.OC} oc WHERE oc.order_id = ? ORDER BY oc.id`).all(o.id)) {
      if (x.amount > 0) await ledger.add({ agent_id: x.agent_id, oc_id: x.id, order_id: o.id, kind: 'reverse', amount: -x.amount, note, who });
    }
    await db.prepare('UPDATE order_commissions SET moved = 1 WHERE order_id = ?').run(o.id);
    const split = total > 0 ? await splitCommission(agent, total) : [];
    for (const x of split) {
      const id = Number((await db.prepare('INSERT INTO order_commissions (order_id, agent_id, role, amount) VALUES (?,?,?,?)').run(o.id, x.agent_id, x.role, x.amount)).lastInsertRowid);
      await ledger.add({ agent_id: x.agent_id, oc_id: id, order_id: o.id, kind: 'earn', amount: x.amount });
    }
    let back = 0, taken = 0;
    for (const r of await db.prepare('SELECT * FROM refunds WHERE order_id = ? ORDER BY id').all(o.id)) {
      back += r.amount;
      const part = await ledger.reverse(o.id, back, o.total, { refundId: r.id, note: r.reason, who: r.who });
      taken += part;
      await db.prepare('UPDATE refunds SET commission = ? WHERE id = ?').run(part, r.id);
    }
    await db.prepare("UPDATE orders SET agent_id = ?, team = '', total_commission = ?, comm_back = ? WHERE id = ?").run(agent.id, split.reduce((t, x) => t + x.amount, 0), taken, o.id);
    await db.prepare(`${SALE_TEAM} AND o.id = ?`).run(o.id);
  }

  route('POST', '/api/admin/commissions/checks/:id', { role: 'admin' }, async ({ params, body, user, log }) => {
    if (body.decision !== 'seller' && body.decision !== 'owner') throw bad('Choose who gets the commission');
    const why = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const id = Number(params.id) || 0;
    const out = await tx(async () => {
      await syncLedger();
      const x = await db.prepare(`${ROW} WHERE k.order_id = ?`).get(id);
      if (!x) throw new HttpError(404, 'This order has nothing to check');
      if (x.closed_at) throw bad('This order was decided a moment ago. Open the page again to see it.');
      // The lead was given to somebody else while the window was open.
      if (body.owner_id !== undefined && Number(body.owner_id) !== x.owner_id) throw bad('The lead has another agent now. Open the page again to see it.');
      const orders = await family(id);
      if (!orders.length) throw bad('The customer has not paid for this order');
      const owner = await agentRow(x.owner_id);
      if (body.decision === 'owner') {
        if (x.owner_id === x.now_id) throw bad(`${x.owner} has this order already`);
        if (!owner || owner.status !== 'active') throw bad(`${x.owner} is not active and cannot get a sale`);
        await startPlans(id);
        for (const o of orders) await move(o, owner, 'The office gave this sale to another agent', user.name);
        const parent = await agentRow(owner.parent_id);
        await db.prepare('UPDATE subs SET seller_id = ?, parent_id = ?, grand_id = ? WHERE order_id = ?').run(owner.id, owner.parent_id, parent ? parent.parent_id : null, id);
      }
      await db.prepare(`UPDATE order_checks SET decision = ?, reason = ?, who = ?, owner_id = ?, closed_at = ${NOW} WHERE order_id = ?`).run(body.decision, why, user.name, x.owner_id, id);
      await syncLedger();
      return x;
    });
    const to = body.decision === 'owner' ? out.owner : out.seller;
    await log({ kind: 'payouts', what: `Decided who gets the commission of order ${out.order_no}`, old: out.seller, now: `${to} (${why})`, level: body.decision === 'owner' ? 'warn' : undefined });
    return { ok: true, order_no: out.order_no, to };
  });

  // For the bell of an agent. The other agent is not named.
  const feed = async (userId, since) => (await db.prepare(`SELECT o.order_no AS "order", k.decision, k.seller_id = ? AS sold, k.closed_at t FROM order_checks k JOIN orders o ON o.id = k.order_id
      WHERE k.closed_at >= ? AND (k.seller_id = ? OR (k.owner_id = ? AND k.decision = 'owner')) ORDER BY k.closed_at DESC LIMIT 20`).all(userId, since, userId, userId))
    .map((x) => ({ kind: x.decision === 'seller' ? 'check_kept' : x.sold ? 'check_moved' : 'check_got', order: x.order, t: x.t }));
  return { count, feed };
};
