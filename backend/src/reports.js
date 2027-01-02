// The numbers of Admin -> Reports.
//
//   A sale counts on the day its payment was confirmed. A refund counts on the day the money went back, so a month that is over
//   does not change later (only a missing cost that is typed in later still changes its profit). Orders that are not paid, or were cancelled, do not count.
//   profit = sales - refunds - cost - commission (less the commission taken back with a refund)
//
// districts = where the customer was on the day of the sale (saved with the order). teams = the manager's team that sold it on that day,
// next to the people and the talks with customers (leads) the team has now.
//
// An order with more than one product is divided by the price of each line. The parts always add up to the order.
const { db } = require('./db');
const ledger = require('./ledger');
const subs = require('./subs');
const { codeOf } = require('./shop-team');

const PAID_DAY = 'substr(COALESCE(o.paid_at, o.created_at), 1, 10)';
const REFUND_DAY = 'substr(r.created_at, 1, 10)';

// Divide a whole number by weights; the parts add up to the number.
function divide(total, weights) {
  const all = weights.reduce((t, w) => t + w, 0);
  if (!all) return weights.map((w, i) => (i ? 0 : total));
  let sum = 0, given = 0;
  return weights.map((w) => { sum += w; const upTo = Math.round(total * sum / all); const part = upTo - given; given = upTo; return part; });
}
const blank = () => ({ orders: 0, sales: 0, refunds: 0, cost: 0, commission: 0 });
const finish = (x) => ({ ...x, net: x.sales - x.refunds, profit: x.sales - x.refunds - x.cost - x.commission });
// The last n months up to this one: ['2026-01', '2026-02', ...]
const lastMonths = (today, n) => Array.from({ length: n }, (_, i) => subs.addMonths(`${today.slice(0, 7)}-01`, i - n + 1).slice(0, 7));

// money, cost = the SQL of server.js for "this order's money counts" and its cost. from, to = 'YYYY-MM-DD' or ''.
async function build({ from, to, today, money, cost, cap }) {
  const months = lastMonths(today, 12);
  // The month table always needs the last 12 months, so everything from the earlier of the two days is read once.
  const start = from && from < `${months[0]}-01` ? from : from ? `${months[0]}-01` : '';
  const inside = (day) => (!from || day >= from) && (!to || day <= to);
  const [orders, refunds, payouts, plans, agents, wallets, talks, owners] = await Promise.all([
    db.prepare(`SELECT o.id, ${PAID_DAY} AS day, o.agent_id, o.customer_district, o.team, o.sub_id, o.subtotal, ${cost} AS cost, o.total_commission AS commission FROM orders o WHERE ${money} AND ${PAID_DAY} >= ?`).all(start),
    db.prepare(`SELECT r.id, r.order_id, ${REFUND_DAY} AS day, r.amount, r.commission, r.reason, r.ref, r.who, o.order_no, o.customer_name, o.agent_id, o.customer_district, o.team
      FROM refunds r JOIN orders o ON o.id = r.order_id WHERE ${money} AND ${REFUND_DAY} >= ? ORDER BY r.id DESC`).all(start),
    db.prepare('SELECT p.id, p.agent_id, substr(p.created_at, 1, 10) AS day, p.amount, p.method, p.ref, p.who FROM payouts p WHERE p.undone_at IS NULL AND substr(p.created_at, 1, 10) >= ? ORDER BY p.id DESC').all(start),
    db.prepare('SELECT product_id, plan_id, product_name, plan_name, billing, price, status, start_at, next_at, ended_at FROM subs').all(),
    db.prepare("SELECT id, name, agent_code, level, district, status, parent_id FROM users WHERE role = 'agent'").all(),
    ledger.wallets(),
    db.prepare("SELECT user_id, substr(created_at, 1, 10) AS day, kind, COUNT(*) n FROM lead_events WHERE office = 0 AND kind IN ('call', 'whatsapp', 'demo', 'quotation') GROUP BY 1, 2, 3").all(),
    db.prepare(`SELECT u.id, u.name, ${codeOf('u')} AS agent_code FROM users u WHERE u.role = 'dealer'`).all(), // owners of dealer shops: they get commission too, but are in no team
  ]);
  const ids = [...new Set([...orders.map((o) => o.id), ...refunds.map((r) => r.order_id)])];
  const [items, shares, backs] = await Promise.all([
    db.prepare('SELECT i.order_id, i.product_id, COALESCE(p.name, i.product_name) AS name, i.qty, i.setup, i.unit_price, i.unit_cost, i.cost_free, i.unit_commission FROM order_items i LEFT JOIN products p ON p.id = i.product_id WHERE i.order_id = ANY(?) ORDER BY i.id').all(ids),
    db.prepare('SELECT order_id, agent_id, amount FROM order_commissions WHERE moved = 0 AND order_id = ANY(?)').all(orders.map((o) => o.id)),
    db.prepare("SELECT refund_id, agent_id, amount FROM ledger WHERE kind = 'reverse' AND refund_id = ANY(?) AND NOT EXISTS (SELECT 1 FROM order_commissions c WHERE c.id = oc_id AND c.moved = 1)").all(refunds.map((r) => r.id)),
  ]);
  const itemsOf = new Map();
  for (const it of items) { if (!itemsOf.has(it.order_id)) itemsOf.set(it.order_id, []); itemsOf.get(it.order_id).push(it); }
  const agentOf = new Map(agents.map((a) => [a.id, a]));
  const payeeOf = new Map([...owners, ...agents].map((a) => [a.id, a]));

  const total = { ...blank(), renewals: 0, renewal_sales: 0, paid_out: 0, no_cost: 0 };
  const byMonth = new Map(months.map((m) => [m, { month: m, ...blank(), renewals: 0, renewal_sales: 0, paid_out: 0 }]));
  const group = () => { const map = new Map(); return { map, get: (k, first) => { if (!map.has(k)) map.set(k, { ...first, ...blank() }); return map.get(k); } }; };
  const products = group(), sellers = group(), districts = group(), teams = group();
  const seller = (id) => { const a = agentOf.get(id); return sellers.get(id || 0, { id: id || 0, name: a ? a.name : 'No agent', code: a ? a.agent_code : '', level: a ? a.level : 0, district: a ? a.district : '' }); };
  const district = (o) => districts.get(o.customer_district, { name: o.customer_district || 'Unknown' });
  const team = (id, name) => { const a = agentOf.get(id); return teams.get(id, { id, name: a ? a.name : name, code: a ? a.agent_code : '', leaders: 0, partners: 0, follow: 0, demos: 0, renewals: 0 }); };
  const teamOf = (o) => { let top; try { top = JSON.parse(o.team).at(-1); } catch { /* no team */ } return top ? team(top.id, top.name) : team(0, 'No agent'); };
  const product = (it) => products.get(it.product_id || it.name, { name: it.name, units: 0 });

  for (const o of orders) {
    const add = (x) => { x.orders += 1; x.sales += o.subtotal; x.cost += o.cost; x.commission += o.commission; };
    const again = (x) => { if (o.sub_id) { x.renewals += 1; x.renewal_sales += o.subtotal; } };
    const m = byMonth.get(o.day.slice(0, 7));
    if (m) { add(m); again(m); }
    if (!inside(o.day)) continue;
    add(total); again(total); add(seller(o.agent_id)); add(district(o));
    const t = teamOf(o); add(t); if (o.sub_id) t.renewals += o.subtotal;
    const list = itemsOf.get(o.id) || [];
    const sales = divide(o.subtotal, list.map((i) => i.qty * i.unit_price));
    const costs = divide(o.cost, list.map((i) => i.qty * i.unit_cost));
    const comm = divide(o.commission, list.map((i) => i.qty * i.unit_commission));
    const seen = new Set();
    list.forEach((it, i) => {
      const x = product(it);
      if (!seen.has(x)) { x.orders += 1; seen.add(x); }
      x.units += it.setup ? 0 : it.qty; x.sales += sales[i]; x.cost += costs[i]; x.commission += comm[i];
      if (it.unit_price > 0 && !it.unit_cost && !it.cost_free) total.no_cost += sales[i];
    });
  }
  for (const r of refunds) {
    const add = (x) => { x.refunds += r.amount; x.commission -= r.commission; };
    const m = byMonth.get(r.day.slice(0, 7));
    if (m) add(m);
    if (!inside(r.day)) continue;
    add(total); add(seller(r.agent_id)); add(district(r)); add(teamOf(r));
    const list = itemsOf.get(r.order_id) || [];
    const money2 = divide(r.amount, list.map((i) => i.qty * i.unit_price));
    const comm = divide(r.commission, list.map((i) => i.qty * i.unit_commission));
    list.forEach((it, i) => { const x = product(it); x.refunds += money2[i]; x.commission -= comm[i]; });
  }
  for (const p of payouts) {
    const m = byMonth.get(p.day.slice(0, 7));
    if (m) m.paid_out += p.amount;
    if (inside(p.day)) total.paid_out += p.amount;
  }

  // The people and the talks of each team now. A manager without sales is in the list too, so the empty places can be seen.
  const topNow = (id) => { let a = agentOf.get(id); for (let i = 0; a && agentOf.get(a.parent_id) && i < 5; i++) a = agentOf.get(a.parent_id); return a; };
  for (const a of agents) {
    if (a.status !== 'active') continue;
    const top = topNow(a.id);
    if (top === a) { if (a.level === 1) team(a.id, a.name); } else if (a.level === 2) team(top.id, top.name).leaders += 1; else team(top.id, top.name).partners += 1;
  }
  for (const e of talks) {
    const top = inside(e.day) && topNow(e.user_id);
    if (!top) continue;
    const x = team(top.id, top.name);
    if (e.kind === 'demo') x.demos += e.n; else x.follow += e.n;
  }

  // Commission of each agent: earned and paid in the period, and what waits now.
  const commission = new Map();
  const who = (id) => { if (!commission.has(id)) { const a = payeeOf.get(id) || {}; commission.set(id, { id, name: a.name || '', code: a.agent_code || '', earned: 0, paid: 0, pending: 0, soon: 0, available: 0, back: 0 }); } return commission.get(id); };
  const dayOf = new Map(orders.map((o) => [o.id, o.day]));
  const refundDay = new Map(refunds.map((r) => [r.id, r.day]));
  for (const s of shares) if (inside(dayOf.get(s.order_id))) who(s.agent_id).earned += s.amount;
  for (const b of backs) if (inside(refundDay.get(b.refund_id))) who(b.agent_id).earned += b.amount; // below 0 in the ledger
  for (const p of payouts) if (inside(p.day)) who(p.agent_id).paid += p.amount;
  for (const [id, w] of wallets) if (w.pending || w.soon || w.available) Object.assign(who(id), { pending: w.pending, soon: w.soon, available: Math.max(0, w.available), back: Math.max(0, -w.available) });

  // Monthly and yearly plans. The income of a month counts a yearly plan as one twelfth.
  const planRows = new Map();
  const now = { active: 0, overdue: 0, monthly: 0 };
  for (const s of plans) {
    const key = `${s.plan_id || s.plan_name}|${s.product_id || s.product_name}`;
    if (!planRows.has(key)) planRows.set(key, { name: s.product_name, plan: s.plan_name.replace(/, 1 (month|year)$/, ''), billing: s.billing, active: 0, overdue: 0, started: 0, stopped: 0, monthly: 0 });
    const x = planRows.get(key);
    if (inside(s.start_at.slice(0, 10))) x.started += 1;
    if (s.status !== 'active') { if (inside(s.ended_at.slice(0, 10))) x.stopped += 1; continue; }
    const late = s.next_at < today ? 'overdue' : 'active';
    const month = s.price / (s.billing === 'year' ? 12 : 1);
    x[late] += 1; now[late] += 1; x.monthly += month; now.monthly += month;
  }
  const bySales = (a, b) => b.sales - a.sales || b.refunds - a.refunds || String(a.name).localeCompare(String(b.name));
  const name = (id) => (payeeOf.get(id) || {}).name || '';
  return {
    from, to, today, total: finish(total), plans_now: { ...now, monthly: Math.round(now.monthly) },
    months: [...byMonth.values()].map(finish),
    products: [...products.map.values()].map(finish).sort(bySales),
    agents: [...sellers.map.values()].map(finish).sort(bySales),
    districts: [...districts.map.values()].map(finish).sort(bySales),
    teams: [...teams.map.values()].map(finish).sort(bySales), cap,
    plans: [...planRows.values()].map((x) => ({ ...x, monthly: Math.round(x.monthly) })).sort((a, b) => b.monthly - a.monthly || a.name.localeCompare(b.name)),
    commission: [...commission.values()].sort((a, b) => b.earned - a.earned || a.name.localeCompare(b.name)),
    refunds: refunds.filter((r) => inside(r.day)).map((r) => ({ day: r.day, order_no: r.order_no, customer: r.customer_name, agent: name(r.agent_id), amount: r.amount, commission: r.commission, reason: r.reason, ref: r.ref, who: r.who })),
    payouts: payouts.filter((p) => inside(p.day)).map((p) => ({ day: p.day, agent: name(p.agent_id), code: (payeeOf.get(p.agent_id) || {}).agent_code || '', amount: p.amount, method: p.method, ref: p.ref, who: p.who })),
  };
}

module.exports = { build, divide, lastMonths };
