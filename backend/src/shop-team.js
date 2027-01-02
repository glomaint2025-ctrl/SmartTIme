'use strict';
// The people and the money of a dealer shop (V5).
//   dealer_staff  a helper of a shop, with an own sign-in (users.role is 'dealer', like the owner). The owner chooses one branch and the jobs: customers, demos, orders.
//                 Everything a shop page shows is looked up with the owner, so a helper sees nothing until scope() gives them their branch.
//                 A helper never sees commission, the wallet or bank details.
//   payout_asks   the owner asks for a payout. open = the amount is reserved. Then paid (payout_id), declined, cancelled by the owner,
//                 or undone (the payment was undone, and the money is back in the wallet). Every state is left only once.
const crypto = require('node:crypto');
const { db, tx, sqlTime } = require('./db');
const ledger = require('./ledger');
const { NOW } = sqlTime;

const JOBS = ['customers', 'demos', 'orders'];
const MAX_STAFF = 20;
// Who can get money: every agent, and the owners of dealer shops. Never a helper.
const payee = (u) => `(${u}.role = 'agent' OR (${u}.role = 'dealer' AND NOT EXISTS (SELECT 1 FROM dealer_staff ds WHERE ds.user_id = ${u}.id)))`;
// The code next to the name: the agent code, or the dealer number of an owner.
const codeOf = (u) => `COALESCE(NULLIF(${u}.agent_code, ''), (SELECT 'DL-' || lpad(MIN(dd.id)::text, GREATEST(3, length(MIN(dd.id)::text)), '0') FROM dealers dd WHERE dd.owner_id = ${u}.id), '')`;
const jobsOf = (t) => String(t || '').split(',').filter((x) => JOBS.includes(x));
// The requests that wait, by user id.
const openAsks = async (ids) => new Map((await db.prepare("SELECT id, user_id, amount, created_at FROM payout_asks WHERE state = 'open' AND user_id = ANY(?)").all(ids)).map((x) => [x.user_id, x]));

const make = ({ route, HttpError, bad, str, int, localNow, clientIp, countTry, cleanEmail, mail, storeName, hashPassword, endSessions, newPasswordLink, getSettings, syncLedger, saveBank, mask, ledgerRows, rupees, alertAdmins }) => {
  // ---------- what somebody may see ----------
  // where + arg: the branches, for a query with dealer_branches b and dealers d. staff = a helper. job = what the page is about.
  const helper = (userId) => db.prepare('SELECT s.branch_id, s.jobs, b.state FROM dealer_staff s JOIN dealer_branches b ON b.id = s.branch_id WHERE s.user_id = ?').get(userId);
  async function scope(user, job) {
    if (!['dealer', 'agent'].includes(user.role) || user.status !== 'active') throw new HttpError(403, 'You do not have access to this');
    const s = user.role === 'dealer' ? await helper(user.id) : null;
    if (!s) return { staff: false, where: 'd.owner_id = ?', arg: user.id, can: (m) => m.shop_owner === user.id };
    if (job && !jobsOf(s.jobs).includes(job)) throw new HttpError(403, 'You do not have access to this. Ask the owner of the shop.');
    return { staff: true, where: job ? "b.id = ? AND b.state = 'active'" : 'b.id = ?', arg: s.branch_id, can: (m) => m.branch_id === s.branch_id };
  }
  const ownerOnly = async (user) => { const s = await scope(user); if (s.staff) throw new HttpError(403, 'Only the owner of the shop can open this'); return s; };
  // For the menu of the shop page: null for an owner.
  const jobs = async (user) => { const s = user.role === 'dealer' ? await helper(user.id) : null; return s ? jobsOf(s.jobs) : null; };

  // ---------- helpers ----------
  const STAFF = `SELECT s.user_id AS id, s.branch_id, s.jobs, s.office, s.created_at, u.name, u.email, u.phone, u.status, b.city, d.name AS shop, d.owner_id,
      (SELECT MAX(x.last_at) FROM sessions x WHERE x.user_id = u.id) AS last_at FROM dealer_staff s JOIN users u ON u.id = s.user_id JOIN dealer_branches b ON b.id = s.branch_id JOIN dealers d ON d.id = b.dealer_id`;
  const show = (x) => ({ id: x.id, name: x.name, email: x.email, phone: x.phone, branch_id: x.branch_id, shop: x.shop, city: x.city, jobs: jobsOf(x.jobs), active: x.status === 'active', office: !!x.office, created_at: x.created_at });
  const readJobs = (v) => { const l = JOBS.filter((j) => Array.isArray(v) && v.includes(j)); if (!l.length) throw bad('Choose at least one job'); return l.join(','); };
  const myBranch = async (user, id) => {
    const b = await db.prepare("SELECT b.id, b.city, d.name AS shop FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.id = ? AND d.owner_id = ? AND b.state = 'active'").get(Number(id) || 0, user.id);
    if (!b) throw bad('Choose one of your active branches');
    return b;
  };
  const sayJobs = (t) => jobsOf(t).join(', ');
  async function invite(x, req, owner) {
    if (!await countTry('staff-mail', clientIp(req), { account: String(owner), max: 30, accountMax: 20 })) throw new HttpError(429, 'Too many emails. Please wait 15 minutes and try again.');
    const store = await storeName();
    const link = await newPasswordLink({ id: x.id }, 'invite');
    const text = `${x.shop} made a sign-in for you on ${store}. Choose a password first. The button works once, for 48 hours. Your sign-in email is ${x.email}.`;
    const sent = await mail.sendMail({ to: x.email, fromName: store, subject: `Your sign-in for ${x.shop} | ${store}`, html: mail.layout(store, 'Your shop sign-in', mail.p(`Dear ${mail.esc(x.name)},`) + mail.p(mail.esc(text)) + mail.button(link, 'Choose my password')), text: `Dear ${x.name},\n\n${text}\n\nChoose my password: ${link}` });
    return { ok: true, id: x.id, emailed: Boolean(sent && sent.sent), link: sent && sent.sent ? undefined : link };
  }
  const mine = async (user, id) => { const x = await db.prepare(`${STAFF} WHERE s.user_id = ? AND d.owner_id = ?`).get(Number(id) || 0, user.id); if (!x) throw new HttpError(404, 'This person is not in your shop'); return x; };
  async function stop(id, office) {
    await db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(id);
    await db.prepare('UPDATE dealer_staff SET office = ? WHERE user_id = ?').run(office ? 1 : 0, id);
    await db.prepare('DELETE FROM password_tokens WHERE user_id = ?').run(id);
    await endSessions(id);
  }

  route('GET', '/api/dealer/staff', { role: 'any' }, async ({ user }) => {
    await ownerOnly(user);
    return { staff: (await db.prepare(`${STAFF} WHERE d.owner_id = ? ORDER BY u.status, u.name`).all(user.id)).map(show), max: MAX_STAFF };
  });
  route('POST', '/api/dealer/staff', { role: 'any' }, async ({ body, user, req, log }) => {
    await ownerOnly(user);
    const name = str(body.name, { min: 2, max: 80, name: 'Name' });
    const email = cleanEmail(body.email);
    const phone = str(body.phone, { max: 20, name: 'Phone' });
    const list = readJobs(body.jobs);
    const b = await myBranch(user, body.branch_id);
    const id = await tx(async () => {
      if ((await db.prepare('SELECT COUNT(*) n FROM dealer_staff s JOIN dealer_branches b ON b.id = s.branch_id JOIN dealers d ON d.id = b.dealer_id WHERE d.owner_id = ?').get(user.id)).n >= MAX_STAFF) throw bad(`A shop can have at most ${MAX_STAFF} people`);
      if (await db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?)').get(email)) throw bad('This email already has an account. Use another email.');
      const u = await db.prepare("INSERT INTO users (role, name, email, phone, city, password_hash, status) VALUES ('dealer', ?, ?, ?, ?, ?, 'active') RETURNING id").get(name, email, phone, b.city, hashPassword(crypto.randomBytes(24).toString('base64url')));
      await db.prepare('INSERT INTO dealer_staff (user_id, branch_id, jobs) VALUES (?,?,?)').run(u.id, b.id, list);
      return u.id;
    });
    await log({ kind: 'users', what: `${b.shop}, ${b.city}: added ${name} to the shop staff`, now: `${email}, ${sayJobs(list)}` });
    return invite({ id, name, email, shop: b.shop }, req, user.id);
  });
  route('PUT', '/api/dealer/staff/:id', { role: 'any' }, async ({ params, body, user, log }) => {
    await ownerOnly(user);
    const r = await tx(async () => {
      const x = await mine(user, params.id);
      if (body.active === false) { await stop(x.id, x.office); return { x, now: 'Stopped' }; }
      const list = body.jobs === undefined ? x.jobs : readJobs(body.jobs);
      const move = body.branch_id !== undefined && Number(body.branch_id) !== x.branch_id ? await myBranch(user, body.branch_id) : null;
      await db.prepare('UPDATE dealer_staff SET jobs = ?, branch_id = ? WHERE user_id = ?').run(list, move ? move.id : x.branch_id, x.id);
      if (body.active === true && x.status !== 'active') {
        if (x.office) throw new HttpError(403, 'Our office stopped this person. Please call us.');
        await db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(x.id);
      }
      return { x, now: `${body.active === true && x.status !== 'active' ? 'Started again, ' : ''}${move ? move.city : x.city}, ${sayJobs(list)}` };
    });
    await log({ kind: 'users', what: `${r.x.shop}: changed the shop staff ${r.x.name}`, old: `${r.x.status === 'active' ? '' : 'Stopped, '}${r.x.city}, ${sayJobs(r.x.jobs)}`, now: r.now });
    return { ok: true };
  });
  route('POST', '/api/dealer/staff/:id/link', { role: 'any' }, async ({ params, user, req }) => {
    await ownerOnly(user);
    const x = await mine(user, params.id);
    if (x.status !== 'active') throw bad('This person is stopped. Start them again first.');
    return invite(x, req, user.id);
  });
  // The office sees the people of a shop, and can stop one. Then only the office starts them again.
  route('GET', '/api/admin/dealers/:id/staff', { role: 'admin' }, async ({ params }) => ({ staff: (await db.prepare(`${STAFF} WHERE s.branch_id = ? ORDER BY u.status, u.name`).all(Number(params.id) || 0)).map(show) }));
  route('POST', '/api/admin/dealer-staff/:id', { role: 'admin' }, async ({ params, body, log }) => {
    const on = body.active === true;
    const why = on ? '' : str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const x = await tx(async () => {
      const s = await db.prepare(`${STAFF} WHERE s.user_id = ?`).get(Number(params.id) || 0);
      if (!s) throw new HttpError(404, 'This person is not in a shop');
      if (on) { await db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(s.id); await db.prepare('UPDATE dealer_staff SET office = 0 WHERE user_id = ?').run(s.id); } else await stop(s.id, true);
      return s;
    });
    await log({ kind: 'users', what: `${x.shop}, ${x.city}: shop staff ${x.name}`, old: x.status === 'active' ? 'Active' : 'Stopped', now: on ? 'Active' : `Stopped by the office (${why})`, level: 'warn' });
    return { ok: true };
  });

  // ---------- the wallet of the owner ----------
  // An agent with a shop has one wallet for everything, on the agent page.
  const walletOwner = async (user) => { await ownerOnly(user); if (user.role !== 'dealer') throw new HttpError(409, 'Your money is in your agent wallet'); };
  // The money of an owner: what is reserved for a request is not available any more.
  async function purse(userId) {
    const w = (await ledger.wallets([userId])).get(userId) || ledger.EMPTY;
    const ask = (await openAsks([userId])).get(userId) || null;
    const reserved = ask ? ask.amount : 0;
    return { w, ask, reserved, free: Math.max(0, w.available - reserved) };
  }
  route('GET', '/api/dealer/wallet', { role: 'any' }, async ({ user }) => {
    await walletOwner(user);
    await syncLedger();
    const [p, s, lines, asks, held] = await Promise.all([purse(user.id), getSettings(), db.prepare(`${ledgerRows} WHERE l.agent_id = ? ORDER BY l.at DESC, l.id DESC LIMIT 500`).all(user.id),
      db.prepare("SELECT id, amount, state, reason, created_at, closed_at FROM payout_asks WHERE user_id = ? ORDER BY id DESC LIMIT 50").all(user.id),
      db.prepare(`SELECT COALESCE(SUM(oc.amount), 0)::int AS n FROM ${ledger.OC} oc JOIN orders o ON o.id = oc.order_id JOIN shop_sales k ON k.order_id = o.id AND k.state = 'hold' WHERE oc.agent_id = ? AND NOT oc.ok AND o.status IN ('paid', 'in_progress', 'delivered')`).get(user.id)]);
    const r = ledger.rules(s);
    const { w } = p;
    return { hold: held.n, pending: Math.max(0, w.pending - held.n), soon: w.soon, soon_at: w.soon_at, available: p.free, reserved: p.reserved, paid: w.paid, reversed: w.reversed, owes: Math.max(0, -w.balance),
      bank: mask(user.bank_details), payday: ledger.nextPayday(localNow().slice(0, 10), r.payday), min: r.min, max: r.max, ask: p.ask && { id: p.ask.id, amount: p.ask.amount, created_at: p.ask.created_at }, asks,
      lines: lines.map(({ who, order_id, agent_id, role, ...x }) => x) }; // eslint-disable-line no-unused-vars
  });
  route('PUT', '/api/dealer/bank', { role: 'any' }, async (c) => { await walletOwner(c.user); const r = await saveBank(c); return { ok: true, bank: mask(r.bank_details) }; });

  route('POST', '/api/dealer/payouts', { role: 'any' }, async ({ body, user, req, log }) => {
    await walletOwner(user);
    const amount = int(body.amount, { min: 1, name: 'Amount' });
    const r = ledger.rules(await getSettings());
    await syncLedger();
    const id = await tx(async () => {
      const bank = (await db.prepare('SELECT bank_details FROM users WHERE id = ?').get(user.id)).bank_details;
      if (!bank) throw bad('Add your bank details first');
      const p = await purse(user.id);
      if (p.ask) throw new HttpError(409, 'You already asked for a payout. Wait for it, or cancel it first.');
      if (amount > p.free) throw bad(p.free ? `You can ask for at most ${await rupees(p.free)}` : 'Nothing to pay out yet');
      if (amount < r.min) throw bad(`The smallest payout is ${await rupees(r.min)}`);
      if (r.max && amount > r.max) throw bad(`The largest payout is ${await rupees(r.max)}`);
      return (await db.prepare('INSERT INTO payout_asks (user_id, amount) VALUES (?,?) RETURNING id').get(user.id, amount)).id;
    });
    await log({ kind: 'payouts', what: `${user.name} asked for a payout`, now: await rupees(amount) });
    await alertAdmins('alert_money', req, `${user.name} asked for a payout`, [['Amount', await rupees(amount)], ['Who', 'Owner of a dealer shop']], 'Open Payouts to pay it, or to say no.');
    return { ok: true, id };
  });
  // Ends an open request once. Returns it, or throws when somebody ended it before.
  const close = async (id, state, { userId = 0, reason = '', who = '', payoutId = null } = {}) => {
    const x = await db.prepare(`UPDATE payout_asks SET state = ?, reason = ?, who = ?, payout_id = ?, closed_at = ${NOW} WHERE id = ? AND state = 'open' ${userId ? 'AND user_id = ?' : ''} RETURNING *`).get(state, reason, who, payoutId, Number(id) || 0, ...(userId ? [userId] : []));
    if (!x) throw new HttpError(409, 'This request is not open any more. Open the page again.');
    return x;
  };
  route('DELETE', '/api/dealer/payouts/:id', { role: 'any' }, async ({ params, user, log }) => {
    await walletOwner(user);
    const x = await tx(() => close(params.id, 'cancelled', { userId: user.id, who: user.name }));
    await log({ kind: 'payouts', what: `${user.name} cancelled their payout request`, old: await rupees(x.amount) });
    return { ok: true };
  });
  route('POST', '/api/admin/payouts/asks/:id/decline', { role: 'admin', finance: true }, async ({ params, body, user, log }) => {
    const reason = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const x = await tx(() => close(params.id, 'declined', { reason, who: user.name }));
    const name = (await db.prepare('SELECT name FROM users WHERE id = ?').get(x.user_id)).name;
    await log({ kind: 'payouts', what: `Declined the payout request of ${name}`, old: await rupees(x.amount), now: reason, level: 'warn' });
    return { ok: true };
  });
  // Inside the transaction that saves a payout: an open request is paid as it was asked, or declined first.
  async function pay(userId, amount, payoutId, who) {
    const ask = (await openAsks([userId])).get(userId);
    if (!ask) return;
    if (ask.amount !== amount) throw bad(`They asked for a payout of ${await rupees(ask.amount)}. Pay that amount, or decline the request first.`);
    await close(ask.id, 'paid', { who, payoutId });
  }
  const undone = (payoutId, why) => db.prepare("UPDATE payout_asks SET state = 'undone', reason = ? WHERE payout_id = ? AND state = 'paid'").run(why, payoutId);
  const count = async () => (await db.prepare("SELECT COUNT(*) n FROM payout_asks WHERE state = 'open'").get()).n;
  const isStaff = async (userId) => !!(await db.prepare('SELECT 1 FROM dealer_staff WHERE user_id = ?').get(userId));
  return { scope, ownerOnly, jobs, pay, undone, count, isStaff };
};
module.exports = Object.assign(make, { payee, codeOf, openAsks });
