// The balance check: is every agent's balance what the orders, refunds and payouts say it should be?
// The wallet is the sum of the ledger's lines. Here the same money is counted a second time without the ledger, and the two are compared.
// It only reads and compares. Nothing is put right by itself, because a person has to find out first which of the two is wrong.
const { db, tx } = require('./db');
const ledger = require('./ledger');
const { payee, codeOf } = require('./shop-team');

const CONFIRMED = ['paid', 'in_progress', 'delivered', 'refunded'];
// What must be left of one commission line, the same sum as reverse() in ledger.js. A line that moved to another agent keeps nothing.
function leftOf(c) {
  if (c.moved || !CONFIRMED.includes(c.status) || c.refunded >= c.total) return 0;
  return c.amount - Math.round((c.amount * c.refunded) / c.total);
}

// prepare = writes the ledger lines that are due, so a payment of a moment ago is not a difference.
async function check(prepare) {
  return await tx(async () => { // in one transaction, so nobody saves something between two of the questions
    await prepare();
    const lines = await db.prepare(`SELECT c.id, c.order_id, c.agent_id, c.amount, c.moved, o.order_no, o.status, o.total, o.total_commission, o.comm_back,
        (SELECT COALESCE(SUM(r.amount), 0)::int FROM refunds r WHERE r.order_id = o.id) AS refunded
      FROM order_commissions c JOIN orders o ON o.id = c.order_id ORDER BY c.id`).all();
    const inBook = new Map((await db.prepare(`SELECT oc_id, SUM(amount)::int AS net, BOOL_OR(kind = 'earn') AS earned, MIN(agent_id) AS a, MAX(agent_id) AS b
      FROM ledger WHERE oc_id IS NOT NULL GROUP BY oc_id`).all()).map((x) => [x.oc_id, x]));
    const pays = await db.prepare(`SELECT p.id, p.agent_id, p.amount, p.created_at, p.undone_at IS NOT NULL AS undone, COALESCE(l.net, 0) AS net, COALESCE(l.same, true) AS same
      FROM payouts p LEFT JOIN (SELECT x.payout_id, SUM(x.amount)::int AS net, BOOL_AND(x.agent_id = y.agent_id) AS same FROM ledger x JOIN payouts y ON y.id = x.payout_id GROUP BY x.payout_id) l ON l.payout_id = p.id ORDER BY p.id`).all();
    const settled = new Map((await db.prepare("SELECT agent_id, SUM(amount)::int AS n FROM ledger WHERE kind = 'settle' GROUP BY agent_id").all()).map((x) => [x.agent_id, x.n]));
    const wallets = await ledger.wallets();
    const people = await db.prepare(`SELECT u.id, u.name, u.role, ${codeOf('u')} AS agent_code, u.district FROM users u WHERE ${payee('u')} ORDER BY u.name`).all();

    const by = new Map(people.map((a) => [a.id, { ...a, commission: 0, paid: 0, settled: settled.get(a.id) || 0 }]));
    const problems = [];
    const orders = new Map();
    for (const c of lines) {
      const should = leftOf(c), l = inBook.get(c.id);
      const has = l ? l.net : 0;
      const a = by.get(c.agent_id);
      if (a) a.commission += should;
      if (should !== has) problems.push({ kind: 'order', agent_id: c.agent_id, order_no: c.order_no, should, has });
      else if (l && (l.a !== c.agent_id || l.b !== c.agent_id)) problems.push({ kind: 'agent', agent_id: c.agent_id, order_no: c.order_no, should, has });
      if (!c.moved && l && l.earned) {
        const o = orders.get(c.order_id) || { order_no: c.order_no, agent_id: c.agent_id, should: c.total_commission - c.comm_back, has: 0 };
        o.has += has;
        orders.set(c.order_id, o);
      }
    }
    for (const o of orders.values()) if (o.should !== o.has && !problems.some((p) => p.order_no === o.order_no)) problems.push({ kind: 'total', ...o });
    for (const p of pays) {
      const should = p.undone ? 0 : p.amount;
      const a = by.get(p.agent_id);
      if (a) a.paid += should;
      if (should !== -p.net) problems.push({ kind: 'payout', agent_id: p.agent_id, at: p.created_at, should, has: -p.net });
      else if (!p.same) problems.push({ kind: 'payout_agent', agent_id: p.agent_id, at: p.created_at, should, has: -p.net });
    }
    // A line that belongs to no order and no payout counts in no wallet, but it should not be there.
    for (const l of await db.prepare("SELECT agent_id, amount, at FROM ledger WHERE oc_id IS NULL AND payout_id IS NULL AND kind <> 'settle' ORDER BY id").all()) problems.push({ kind: 'stray', agent_id: l.agent_id, at: l.at, should: 0, has: l.amount });
    const agents = [...by.values()].map((a) => {
      const w = wallets.get(a.id) || ledger.EMPTY;
      const should = a.commission - a.paid + a.settled, has = w.pending + w.balance;
      return { ...a, should, has, diff: has - should };
    });
    const count = async (sql) => (await db.prepare(sql).get()).n;
    return {
      ok: !problems.length && agents.every((a) => !a.diff), lines: lines.length, payouts: pays.length,
      problems, agents: agents.filter((a) => a.commission || a.paid || a.settled || a.has || a.diff),
      // To compare before and after a big change of the shop's data.
      store: { agents: people.filter((a) => a.role === 'agent').length, links: await count("SELECT COUNT(*) n FROM users WHERE role = 'agent' AND parent_id IS NOT NULL"), orders: await count('SELECT COUNT(*) n FROM orders'),
        plans: await count("SELECT COUNT(*) n FROM subs WHERE status = 'active'"), balance: agents.reduce((t, a) => t + a.has, 0) },
    };
  });
}

module.exports = { check, leftOf };
