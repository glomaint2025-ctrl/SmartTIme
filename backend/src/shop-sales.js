'use strict';
// Orders that come through a dealer shop (V5). One row in shop_sales for each order:
//   assisted  an agent sold it and the shop helped (a demo, or the customer came with the link of the shop). The seller's commission is shared, 60/40 at first.
//   direct    nobody else talks to this customer, so the shop is the seller. Its manager and leader have their normal shares.
// The commission of such an order waits (state hold, see ledger.CHECKING) until the office decides:
//   shared  the shop gets its share. Only possible after the management approved the share (setting shop_split_on).
//   alone   the shop did not help: the agent keeps the whole share. For a direct order: nobody gets commission.
// A scan never changes who owns a customer: when an agent has the customer as an open lead, that agent is the seller.
const { db, tx, sqlTime } = require('./db');
const ledger = require('./ledger');
const { NOW } = sqlTime;

const PAID = ['paid', 'in_progress', 'delivered'];
const DEMO_DAYS = 60; // a demo counts as help for an order this long
const branchNo = (id) => `BR-${String(id).padStart(3, '0')}`;
const dealerNo = (id) => `DL-${String(id).padStart(3, '0')}`;
const list = (t) => { try { const x = JSON.parse(t); return Array.isArray(x) ? x : []; } catch { return []; } };
const phoneKey = (p) => String(p || '').replace(/\D/g, '').slice(-9);

// What happened with the shop's part of an order.
const money = (x) => (['cancelled', 'refunded'].includes(x.status) ? 'none' : x.status === 'awaiting_payment' ? 'unpaid' : x.state === 'hold' ? 'hold' : x.state === 'alone' ? 'alone' : !x.amount ? 'none' : x.ok ? 'approved' : 'pending');

module.exports = ({ route, HttpError, bad, str, num, getSettings, splitCommission, agentRow, syncLedger, policyNow, alertAdmins, scope, ownerOnly, isDay, startPlans, planState, localNow }) => {
  const rule = (s) => ({ on: s.shop_split_on === '1', pct: s.shop_pct === undefined || s.shop_pct === '' ? 40 : Number(s.shop_pct) });
  const OWNER = `(SELECT u.id FROM users u WHERE u.id = d.owner_id AND u.status = 'active' AND u.role IN ('dealer', 'agent'))`;
  const branch = (id) => db.prepare(`SELECT b.id, b.state, b.manager_id, b.leader_id, d.name AS shop, b.city, ${OWNER} AS owner_id FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.id = ?`).get(id);
  // Can this shop sell without an agent? It needs somebody who can get the commission.
  const canSell = async (id) => { const b = id && await branch(id); return !!(b && b.state === 'active' && b.owner_id); };

  // Who sells this order, and which shop has a part in it. agent = the agent of the code (or the one who is signed in), shopId = the shop of the customer's phone.
  async function find({ agent, shopId, phone, products }) {
    const key = phoneKey(phone);
    const lead = (await db.prepare(`SELECT l.id, l.owner_id FROM leads l JOIN users u ON u.id = l.owner_id AND u.role = 'agent' AND u.status = 'active'
      WHERE l.status = 'open' AND l.phone_key = ? AND l.product_id = ANY(?) ORDER BY (l.owner_id = ?) DESC, l.id LIMIT 1`).get(key, products, agent ? agent.id : 0)) || null;
    const found = !agent && lead ? await agentRow(lead.owner_id) : null;
    const seller = agent || found;
    const demo = seller && await db.prepare(`SELECT d.id, d.branch_id FROM demos d JOIN dealer_branches b ON b.id = d.branch_id AND b.state <> 'closed'
      WHERE d.state IN ('booked', 'done') AND d.phone_key = ? AND d.product_id = ANY(?) AND d.created_at >= ${sqlTime.daysAgo(DEMO_DAYS)} ORDER BY (d.state = 'done') DESC, d.id DESC LIMIT 1`).get(key, products);
    const id = demo ? demo.branch_id : shopId;
    if (!id) return { agent: seller, found: !!found, sale: null };
    const r = rule(await getSettings());
    const b = await branch(id);
    return { agent: seller, found: !!found, sale: { ...b, branch_id: b.id, kind: seller ? 'assisted' : 'direct', via: demo ? 'demo' : 'link', demo_id: demo ? demo.id : null, lead_id: lead && seller && lead.owner_id === seller.id ? lead.id : null, pct: r.pct, pct_ok: r.on ? 1 : 0 } };
  }

  // The shop's part comes out of the seller's share only. Somebody who already has a part of the order is never paid twice.
  function share(split, sale) {
    if (!sale || sale.kind !== 'assisted' || sale.state_of === 'alone' || !sale.owner_id || split.some((x) => x.agent_id === sale.owner_id)) return split;
    const seller = split.find((x) => x.role === 'seller');
    const part = seller ? Math.round(seller.amount * sale.pct / 100) : 0;
    if (!(part > 0)) return split;
    const out = split.map((x) => (x === seller ? { ...x, amount: x.amount - part } : x)).filter((x) => x.amount > 0);
    out.splice(1, 0, { agent_id: sale.owner_id, role: 'shop', amount: part });
    out.open = split.open;
    return out;
  }
  // The shop is the seller. The manager and the leader of the shop have their posts, like above an agent.
  async function direct(sale, total) {
    const split = await splitCommission({ id: sale.owner_id, level: 3 }, total, null, { parent: await agentRow(sale.leader_id), grand: await agentRow(sale.manager_id) });
    const open = [...(split.open || [])];
    const out = split.map((x) => (x.role === 'seller' ? { ...x, role: 'shop' } : x)).filter((x) => { const twice = x.role !== 'shop' && x.agent_id === sale.owner_id; if (twice) open.push({ role: x.role, amount: x.amount }); return !twice; });
    out.open = open;
    return out;
  }
  const save = (orderId, s) => db.prepare('INSERT INTO shop_sales (order_id, branch_id, kind, via, demo_id, lead_id, pct, pct_ok) VALUES (?,?,?,?,?,?,?,?)').run(orderId, s.branch_id, s.kind, s.via, s.demo_id, s.lead_id, s.pct, s.pct_ok);
  // The same order with another agent as the seller (backend/src/checks.js): the shop keeps its part.
  async function again(orderId, split) {
    const s = await db.prepare(`SELECT k.kind, k.pct, k.state AS state_of, ${OWNER} AS owner_id FROM shop_sales k JOIN dealer_branches b ON b.id = k.branch_id JOIN dealers d ON d.id = b.dealer_id WHERE k.order_id = ?`).get(orderId);
    return s ? share(split, s) : split;
  }

  // ---------- the office ----------
  const ROW = `SELECT k.*, o.order_no, o.customer_name, o.phone, o.total, o.refunded, o.status, o.created_at AS ordered_at, o.agent_id, a.name AS agent, a.agent_code, b.city, b.dealer_id, b.state AS branch_state, b.services, b.phone AS shop_phone,
      d.name AS shop, d.owner_phone, d.owner_email, o.email, ${OWNER} AS owner_id, m.state AS demo_state, m.at AS demo_at, m.result AS demo_result,
      (SELECT string_agg(DISTINCT i.product_name, ', ') FROM order_items i WHERE i.order_id = o.id) AS products, (SELECT json_agg(DISTINCT i.product_id)::text FROM order_items i WHERE i.order_id = o.id) AS product_ids
    FROM shop_sales k JOIN orders o ON o.id = k.order_id JOIN dealer_branches b ON b.id = k.branch_id JOIN dealers d ON d.id = b.dealer_id LEFT JOIN users a ON a.id = o.agent_id LEFT JOIN demos m ON m.id = k.demo_id`;
  const WAITS = `k.state = 'hold' AND o.status IN ('paid', 'in_progress', 'delivered')`;
  const count = async () => (await db.prepare(`SELECT COUNT(*) n FROM shop_sales k JOIN orders o ON o.id = k.order_id WHERE ${WAITS}`).get()).n;
  const linesOf = (orderId) => db.prepare(`SELECT oc.*, u.name FROM ${ledger.OC} oc JOIN users u ON u.id = oc.agent_id WHERE oc.order_id = ? ORDER BY oc.id`).all(orderId);

  // How the lines of an order would be after a decision. Amounts are before refunds (gross). No list = nothing to share.
  function plan(x, lines, decision, pct) {
    const keep = lines.filter((l) => !['seller', 'shop'].includes(l.role) || l.helper);
    const own = lines.filter((l) => !keep.includes(l));
    const sum = own.reduce((t, l) => t + l.gross, 0);
    if (x.kind === 'direct') return decision === 'alone' ? [] : [{ agent_id: x.owner_id, role: 'shop', amount: sum }, ...keep.map((l) => ({ ...l, amount: l.gross }))];
    const part = decision === 'shared' ? Math.round(sum * pct / 100) : 0;
    return [{ agent_id: x.agent_id, role: 'seller', amount: sum - part }, { agent_id: x.owner_id, role: 'shop', amount: part }].filter((l) => l.amount > 0).concat(keep.map((l) => ({ ...l, amount: l.gross })));
  }
  const twice = (x, lines) => x.kind === 'assisted' && !!x.owner_id && lines.some((l) => l.role !== 'shop' && l.agent_id === x.owner_id);

  route('GET', '/api/admin/shop-sales', { role: 'admin' }, async () => {
    await syncLedger();
    const r = rule(await getSettings());
    const [open, done] = await Promise.all([db.prepare(`${ROW} WHERE ${WAITS} ORDER BY k.order_id`).all(), db.prepare(`${ROW} WHERE k.state <> 'hold' ORDER BY k.closed_at DESC, k.order_id DESC LIMIT 20`).all()]);
    const names = new Map((await db.prepare("SELECT id, name FROM users WHERE role IN ('agent', 'dealer')").all()).map((u) => [u.id, u.name]));
    const out = [];
    for (const x of open) {
      const lines = await linesOf(x.order_id);
      const pct = x.pct_ok ? x.pct : r.pct;
      const left = (l) => l.map((y) => ({ name: y.role === 'shop' ? x.shop : names.get(y.agent_id) || '', role: y.helper ? 'helper' : y.role, amount: y.amount - Math.round(y.amount * x.refunded / x.total) }));
      const sold = JSON.parse(x.product_ids || '[]'); const sells = list(x.services);
      const same = [x.owner_phone, x.shop_phone].some((p) => phoneKey(p) === phoneKey(x.phone)) ? 'phone' : String(x.email).toLowerCase() === String(x.owner_email).toLowerCase() ? 'email' : '';
      const { owner_phone, owner_email, email, services, product_ids, owner_id, shop_phone, ...rest } = x; // eslint-disable-line no-unused-vars
      out.push({ ...rest, pct, dealer: dealerNo(x.dealer_id), branch: branchNo(x.branch_id), now: lines.reduce((t, l) => t + l.amount, 0), shared: left(plan(x, lines, 'shared', pct)), alone: left(plan(x, lines, 'alone', pct)),
        no_login: !x.owner_id, twice: twice(x, lines), own: same, off_list: sold.some((p) => !sells.includes(p)) });
    }
    return { rule: r, open: out, done: done.map((x) => ({ order_id: x.order_id, order_no: x.order_no, kind: x.kind, state: x.state, shop: x.shop, agent: x.agent, reason: x.reason, who: x.who, closed_at: x.closed_at, pct: x.pct })) };
  });

  // The management approves the share (or stops it). Orders that were decided already stay as they are.
  route('PUT', '/api/admin/shop-sales/rule', { role: 'admin' }, async ({ body, user, req, log }) => {
    const on = body.on === true;
    const pct = num(body.pct, { min: 1, max: 99, name: "The shop's share" });
    const why = str(body.reason, { min: 3, max: 300, name: 'Who approved it' });
    const say = (r) => (r.on ? `Approved: shop ${r.pct}%, agent ${100 - r.pct}%` : `Not approved (shop ${r.pct}%)`);
    const before = rule(await getSettings());
    await tx(async () => {
      await policyNow();
      const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
      await up.run('shop_split_on', on ? '1' : '0'); await up.run('shop_pct', String(pct));
      await policyNow(user.name);
    });
    const now = say({ on, pct });
    await log({ kind: 'settings', what: `Changed the commission share of dealer shops (${why})`, old: say(before), now, level: 'warn' });
    await alertAdmins('alert_money', req, `${user.name} changed the commission share of dealer shops`, [['Before', say(before)], ['Now', now], ['Approved by', why]], 'If this was not you or your team, open Security and check who did it.');
    return { ok: true, rule: { on, pct } };
  });

  // Put new lines in place of old ones. What the old ones earned is taken back with new ledger lines; a refund from before lowers the new ones too.
  async function swap(o, old, fresh, note, who) {
    for (const l of old) {
      if (l.amount > 0) await ledger.add({ agent_id: l.agent_id, oc_id: l.id, order_id: o.id, kind: 'reverse', amount: -l.amount, note, who });
      await db.prepare('UPDATE order_commissions SET moved = 1 WHERE id = ?').run(l.id);
    }
    for (const l of fresh) await db.prepare('INSERT INTO order_commissions (order_id, agent_id, role, amount) VALUES (?,?,?,?)').run(o.id, l.agent_id, l.role, l.amount);
    await syncLedger(o.id);
    const was = await db.prepare('SELECT id, commission FROM refunds WHERE order_id = ?').all(o.id);
    await ledger.catchUp(o);
    const sum = await db.prepare(`SELECT COALESCE(SUM(oc.gross), 0)::int AS gross, COALESCE(SUM(oc.gross - oc.amount), 0)::int AS back FROM ${ledger.OC} oc WHERE oc.order_id = ?`).get(o.id);
    for (const r of was) await db.prepare('UPDATE refunds SET commission = ? WHERE id = ?').run(sum.gross ? r.commission : 0, r.id); // the same money, only with other people
    await db.prepare('UPDATE orders SET total_commission = ?, comm_back = ? WHERE id = ?').run(sum.gross, sum.back, o.id);
  }

  route('POST', '/api/admin/shop-sales/:id', { role: 'admin' }, async ({ params, body, user, log }) => {
    const decision = body.decision;
    if (!['shared', 'alone'].includes(decision)) throw bad('Choose who gets the commission');
    const why = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const id = Number(params.id) || 0;
    const x = await tx(async () => {
      if (!await db.prepare('SELECT 1 FROM shop_sales WHERE order_id = ? FOR UPDATE').get(id)) throw new HttpError(404, 'This order did not come through a shop');
      await syncLedger(id);
      const s = await db.prepare(`${ROW} WHERE k.order_id = ?`).get(id);
      if (s.state !== 'hold') throw new HttpError(409, 'This order was decided a moment ago. Open the page again to see it.');
      if (!PAID.includes(s.status)) throw bad('The customer has not paid for this order');
      const r = rule(await getSettings());
      const lines = await linesOf(id);
      if (decision === 'shared') {
        if (!r.on) throw bad('The management has not approved the share of the shops yet. Approve it first, on this page.');
        if (!s.owner_id) throw bad('This shop has no active sign-in, so it cannot get commission. Make one first (Dealer shops).');
        if (twice(s, lines)) throw bad('The owner of this shop already has a part of this commission, so there is nothing to share');
      }
      const pct = s.pct_ok ? s.pct : r.pct;
      const next = plan(s, lines, decision, pct);
      const same = next.length === lines.length && next.every((n) => lines.some((l) => l.agent_id === n.agent_id && l.role === n.role && l.gross === n.amount));
      await db.prepare(`UPDATE shop_sales SET state = ?, pct = ?, reason = ?, who = ?, closed_at = ${NOW} WHERE order_id = ?`).run(decision, pct, why, user.name, id);
      const o = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      if (!same) {
        const nobody = s.kind === 'direct' && decision === 'alone';
        await swap(o, nobody ? lines : lines.filter((l) => ['seller', 'shop'].includes(l.role) && !l.helper), nobody ? [] : next.filter((n) => ['seller', 'shop'].includes(n.role) && !n.helper), 'The office decided how this sale is shared', user.name);
        if (nobody) {
          await db.prepare('UPDATE order_items SET unit_commission = 0 WHERE order_id = ?').run(id); // so the profit of the product is right
          await db.prepare("UPDATE orders SET open_share = '', price_before = '' WHERE id = ?").run(id);
        }
      }
      await syncLedger(id);
      return { ...s, pct };
    });
    const to = decision === 'shared' ? (x.kind === 'direct' ? x.shop : `${x.agent} ${100 - x.pct}%, ${x.shop} ${x.pct}%`) : x.kind === 'direct' ? 'nobody' : x.agent;
    await log({ kind: 'payouts', what: `Decided the shop commission of order ${x.order_no}`, old: 'On hold', now: `${to} (${why})`, level: 'warn' });
    return { ok: true, order_no: x.order_no, to };
  });

  // ---------- the shop ----------
  // Only its own orders and its own part. No phone number, and nothing about what the others get.
  route('GET', '/api/dealer/orders', { role: 'any' }, async ({ user }) => {
    const mine = await scope(user, 'orders');
    await syncLedger();
    const rows = await db.prepare(`SELECT o.id, o.order_no, o.customer_name AS customer, o.status, o.total - o.refunded AS total, o.created_at, k.kind, k.state, k.reason, d.name AS shop, b.city, a.name AS agent,
        (SELECT string_agg(i.product_name || CASE WHEN i.plan_name <> '' THEN ', ' || i.plan_name ELSE '' END, '; ' ORDER BY i.id) FROM order_items i WHERE i.order_id = o.id AND i.setup = 0) AS product,
        COALESCE(c.amount, 0) AS amount, COALESCE(c.ok, false) AS ok
      FROM dealers d JOIN dealer_branches b ON b.dealer_id = d.id JOIN shop_sales k ON k.branch_id = b.id JOIN orders o ON o.id = k.order_id LEFT JOIN users a ON a.id = o.agent_id
        LEFT JOIN ${ledger.OC} c ON c.order_id = o.id AND c.agent_id = d.owner_id AND c.role = 'shop' WHERE ${mine.where} ORDER BY o.id DESC LIMIT 500`).all(mine.arg);
    const orders = rows.map(({ state, ok, ...x }) => ({ ...x, money: money({ state, ok, ...x }), reason: state === 'alone' ? x.reason : '' }));
    // A helper of the shop sees the orders of the branch, and nothing about the commission.
    if (mine.staff) return { staff: true, orders: orders.map(({ money: m, amount, reason, ...x }) => x), sold: orders.filter((x) => PAID.includes(x.status)).length }; // eslint-disable-line no-unused-vars
    const sum = (k) => orders.filter((x) => x.money === k).reduce((t, x) => t + x.amount, 0);
    return { orders, sold: orders.filter((x) => PAID.includes(x.status)).length, hold: sum('hold'), pending: sum('pending'), approved: sum('approved') };
  });

  // ---------- reports ----------
  // Every paid order of the shops in some days (by the day of the payment), each one once. Direct and assisted together are all of them.
  // refund = what was given back up to now. amount = the shop's part that is left. No phone numbers and no bank details.
  async function sales({ from, to, ownerId = 0, branchId = 0, productId = 0, branches = null }) {
    const day = 'substr(COALESCE(o.paid_at, o.created_at), 1, 10)';
    const and = [`o.status IN ('paid', 'in_progress', 'delivered', 'refunded')`]; const args = [];
    for (const [on, sql] of [[from, `${day} >= ?`], [to, `${day} <= ?`], [ownerId, 'd.owner_id = ?'], [branchId, 'b.id = ?'], [productId, 'EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.product_id = ?)'], [branches, 'b.id = ANY(?)']]) if (on) { and.push(sql); args.push(on); }
    const rows = await db.prepare(`SELECT o.order_no, ${day} AS day, o.status, o.total AS gross, o.refunded AS refund, o.customer_district AS district, k.kind, k.state, b.id AS branch_id, b.dealer_id, b.city, d.name AS shop, a.name AS agent, a.agent_code,
        (SELECT string_agg(DISTINCT i.product_name, '; ') FROM order_items i WHERE i.order_id = o.id) AS product, COALESCE(c.amount, 0) AS amount, COALESCE(c.ok, false) AS ok
      FROM shop_sales k JOIN orders o ON o.id = k.order_id JOIN dealer_branches b ON b.id = k.branch_id JOIN dealers d ON d.id = b.dealer_id LEFT JOIN users a ON a.id = o.agent_id
        LEFT JOIN ${ledger.OC} c ON c.order_id = o.id AND c.role = 'shop' WHERE ${and.join(' AND ')} ORDER BY day DESC, o.id DESC`).all(...args);
    return rows.map(({ ok, state, status, dealer_id, agent, ...x }) => ({ ...x, net: x.gross - x.refund, dealer: dealerNo(dealer_id), branch: branchNo(x.branch_id), seller: agent || x.shop, money: money({ ok, state, status, amount: x.amount }) }));
  }
  const sumUp = (rows) => { const t = { orders: rows.length, direct_n: 0, direct: 0, assisted_n: 0, assisted: 0, gross: 0, refund: 0, net: 0, commission: 0, hold: 0 }; for (const x of rows) { t[`${x.kind}_n`] += 1; t[x.kind] += x.gross; t.gross += x.gross; t.refund += x.refund; t.net += x.net; if (x.money === 'hold') t.hold += x.amount; else t.commission += x.amount; } return t; };
  const days = (query) => { const [a, b] = ['from', 'to'].map((k) => (isDay(query.get(k)) ? query.get(k) : '')); return a && b && a > b ? { from: b, to: a } : { from: a, to: b }; };
  // For Reports of the office: one line for each branch, and every order.
  async function report(span) {
    await syncLedger();
    const rows = await sales(span);
    return { shop_orders: rows, shops: [...Map.groupBy(rows, (x) => x.branch_id).values()].map((l) => ({ name: l[0].shop, city: l[0].city, dealer: l[0].dealer, branch: l[0].branch, ...sumUp(l) })).sort((a, b) => b.net - a.net || a.name.localeCompare(b.name)) };
  }
  // The same for the owner of a shop: only the own branches.
  route('GET', '/api/dealer/report', { role: 'any' }, async ({ user, query }) => {
    await ownerOnly(user);
    const span = days(query); const branchId = Number(query.get('branch')) || 0; const productId = Number(query.get('product')) || 0;
    await syncLedger();
    const rows = await sales({ ...span, ownerId: user.id, branchId, productId });
    const count = async (table, on, extra = '', args = []) => (await db.prepare(`SELECT COUNT(*) n FROM ${table} v JOIN dealer_branches b ON b.id = v.branch_id JOIN dealers d ON d.id = b.dealer_id WHERE d.owner_id = ? ${branchId ? 'AND b.id = ?' : ''} ${span.from ? `AND ${on} >= ?` : ''} ${span.to ? `AND ${on} <= ?` : ''} ${extra}`)
      .get(user.id, ...(branchId ? [branchId] : []), ...(span.from ? [span.from] : []), ...(span.to ? [span.to] : []), ...args)).n;
    const own = productId ? [' AND v.product_id = ?', [productId]] : ['', []];
    const [whatsapp, customers, visits, demos, shown] = await Promise.all([count('wa_clicks', 'substr(v.created_at, 1, 10)', ...own), count('shop_customers', 'substr(v.created_at, 1, 10)', ...own),
      count('dealer_visits', 'substr(v.created_at, 1, 10)'), count('demos', 'substr(v.created_at, 1, 10)', ...own), count('demos', 'substr(v.at, 1, 10)', `AND v.state = 'done'${own[0]}`, own[1])]);
    return { ...span, total: sumUp(rows), visits, whatsapp, customers, demos, demos_done: shown, rows: rows.map(({ agent_code, branch_id, ...x }) => x) }; // eslint-disable-line no-unused-vars
  });

  // ---------- plans the customers of the shop pay again ----------
  // It starts with an order of the shop. Only to look at: a renewal pays nothing to the shop. The phone number is there only when the shop
  // itself sold it, and only for the owner; the customer of an agent belongs to the agent.
  route('GET', '/api/dealer/subs', { role: 'any' }, async ({ user }) => {
    const mine = await scope(user, 'orders');
    await tx(() => startPlans());
    const today = localNow().slice(0, 10);
    const rows = await db.prepare(`SELECT s.id, s.customer_name AS customer, s.phone, s.product_name AS product, s.plan_name AS plan, s.billing, s.price, s.start_at, s.next_at, s.ended_at, s.status, s.ext_state,
        k.kind, o.order_no, a.name AS agent, d.name AS shop, b.city
      FROM dealers d JOIN dealer_branches b ON b.dealer_id = d.id JOIN shop_sales k ON k.branch_id = b.id JOIN subs s ON s.order_id = k.order_id JOIN orders o ON o.id = s.order_id LEFT JOIN users a ON a.id = o.agent_id
      WHERE ${mine.where} ORDER BY (s.status = 'active') DESC, s.next_at, s.id LIMIT 500`).all(mine.arg);
    return { subs: rows.map(({ status, ext_state, phone, ...x }) => ({ ...x, phone: x.kind === 'direct' && !mine.staff ? phone : '', state: planState({ status, ext_state, next_at: x.next_at }, today) })) };
  });

  // ---------- the shops of a team ----------
  // A manager or a leader sees the approved shops the office gave to them, with totals. No customers, no commission of the shop and no bank details.
  const TEAM = "(b.manager_id = ? OR b.leader_id = ?) AND b.state IN ('approved', 'active', 'suspended')";
  const hasTeamShops = async (user) => user.level < 3 && !!(await db.prepare(`SELECT 1 FROM dealer_branches b WHERE ${TEAM} LIMIT 1`).get(user.id, user.id));
  route('GET', '/api/agent/shops', { role: 'agent' }, async ({ user, query }) => {
    if (!(user.level < 3)) throw new HttpError(403, 'You do not have access to this');
    const span = days(query);
    const rows = await db.prepare(`SELECT b.id, b.dealer_id, b.state, b.district, b.city, b.address, b.phone, b.active_at, d.name AS shop, b.manager_id, l.name AS leader
      FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id LEFT JOIN users l ON l.id = b.leader_id WHERE ${TEAM} ORDER BY (b.state = 'active') DESC, d.name, b.id`).all(user.id, user.id);
    const ids = rows.map((x) => x.id);
    const count = async (table, on, extra = '') => new Map((ids.length ? await db.prepare(`SELECT v.branch_id, COUNT(*) n FROM ${table} v WHERE v.branch_id = ANY(?) ${span.from ? `AND substr(${on}, 1, 10) >= ?` : ''} ${span.to ? `AND substr(${on}, 1, 10) <= ?` : ''} ${extra} GROUP BY v.branch_id`)
      .all(ids, ...(span.from ? [span.from] : []), ...(span.to ? [span.to] : [])) : []).map((x) => [x.branch_id, x.n]));
    const [sold, visits, customers, demos, done] = await Promise.all([ids.length ? sales({ ...span, branches: ids }) : [], count('dealer_visits', 'v.created_at'), count('shop_customers', 'v.created_at'),
      count('demos', 'v.created_at'), count('demos', 'v.at', "AND v.state = 'done'")]);
    const by = Map.groupBy(sold, (x) => x.branch_id);
    return { ...span, shops: rows.map(({ dealer_id, manager_id, leader, active_at, ...x }) => {
      const t = sumUp(by.get(x.id) || []);
      return { ...x, dealer: active_at ? dealerNo(dealer_id) : '', branch: active_at ? branchNo(x.id) : '', leader: manager_id === user.id ? leader || '' : '', orders: t.orders, direct: t.direct, assisted: t.assisted, refund: t.refund, net: t.net,
        visits: visits.get(x.id) || 0, customers: customers.get(x.id) || 0, demos: demos.get(x.id) || 0, demos_done: done.get(x.id) || 0 };
    }) };
  });

  // For the lists of the office: the shop of each order.
  const ofOrders = async (ids) => new Map((ids.length ? await db.prepare(`SELECT k.order_id, k.kind, k.via, k.state, k.pct, k.reason, d.name AS shop, b.city, b.id AS branch_id, b.dealer_id FROM shop_sales k JOIN dealer_branches b ON b.id = k.branch_id JOIN dealers d ON d.id = b.dealer_id WHERE k.order_id = ANY(?)`).all(ids) : [])
    .map(({ order_id, branch_id, dealer_id, ...x }) => [order_id, { ...x, dealer: dealerNo(dealer_id), branch: branchNo(branch_id) }]));
  // For the bell of the agent who sold it.
  const feed = async (userId, since) => (await db.prepare(`SELECT o.order_no AS "order", k.state, k.closed_at t FROM shop_sales k JOIN orders o ON o.id = k.order_id WHERE o.agent_id = ? AND k.kind = 'assisted' AND k.closed_at >= ? ORDER BY k.closed_at DESC LIMIT 20`).all(userId, since))
    .map((x) => ({ kind: x.state === 'shared' ? 'shop_shared' : 'shop_alone', order: x.order, t: x.t }));
  return { find, share, direct, save, again, canSell, count, ofOrders, feed, report, hasTeamShops };
};
