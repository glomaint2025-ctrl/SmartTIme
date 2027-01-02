'use strict';
// The branding and training package of a dealer shop (V5, pages 10-12 and 16): an outdoor board, a printed certificate, an A5 stand and training, paid once.
//   A shop does not need it. Being a dealer, the QR and the sales stay the same with or without it.
//   It is not an order of the store: no commission, no points, no renewal, and it is not in the sales.
//
// The office writes the terms and the price first (settings key "kit"), and switches the package on. The server decides the price.
// kit_orders.state: open, cancelled (no money was kept) or refunded (all the money went back). A branch has one open package.
//   The money and the delivery are separate. paid_at is set once, when exactly the price is here.
// kit_proofs   the artwork of the board and the stand. The owner approves one version. Only that version is printed.
// kit_items    each part: pending -> printing -> ready -> dispatched or collected -> received. Training: pending -> booked -> done.
// dealer_certs a certificate with a serial number that anybody can check on /verify. A new one stops the one before.
const crypto = require('node:crypto');
const { db, tx, sqlTime } = require('./db');
const { NOW } = sqlTime;

const SKU = 'ST-KIT-01';
const PRICE = 24900;
// What the management has to write before the package can be sold.
const TERMS = { board: 'Outdoor board', certificate: 'Printed certificate', stand: 'A5 counter stand', training: 'Training', delivery: 'Delivery', fitting: 'Fitting the board', tax: 'Tax', cancel: 'Cancelling and refunds' };
const FIRST = { board: '4 x 2 feet, for outside, 5 mm Forex', certificate: 'Printed, with a serial number', stand: 'A5 page in a clear acrylic stand' }; // from the V5 document, to be checked by the office
const ITEMS = { board: 'Outdoor board', certificate: 'Certificate', stand: 'A5 stand', training: 'Training' };
const LAST = ['received', 'done'];
const SAY = { pending: 'Not started', printing: 'Printing', ready: 'Ready', dispatched: 'Sent', collected: 'Collected', received: 'Received', booked: 'Booked', done: 'Done' };
// Where a part can go, and from where. Printing again needs a reason.
const FROM = { printing: ['pending', 'ready', 'dispatched', 'collected', 'received'], ready: ['printing'], dispatched: ['ready'], collected: ['ready'], received: ['dispatched', 'collected'] };
const TRAIN = { booked: ['pending', 'booked', 'done'], done: ['pending', 'booked'] };

const code = (prefix, id) => `${prefix}${String(id).padStart(3, '0')}`;
const json = (t, or) => { try { return JSON.parse(t) || or; } catch { return or; } };
const refKey = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

module.exports = ({ route, HttpError, bad, str, int, localNow, clientIp, countTry, saveFile, mail, storeName, getSettings, rupees, ownerOnly }) => {
  const plan = async () => { const k = json((await getSettings()).kit, {}); return { on: k.on === true, sku: SKU, price: k.price || PRICE, version: k.version || 0, terms: k.terms || { ...FIRST } }; };

  // ---------- reading ----------
  const ROW = `SELECT k.*, b.dealer_id, b.state AS branch_state, b.city, b.district, b.address, b.phone, b.services, b.public_code, d.name AS shop, d.owner_id, d.owner_name, d.owner_email, d.owner_phone
    FROM kit_orders k JOIN dealer_branches b ON b.id = k.branch_id JOIN dealers d ON d.id = b.dealer_id`;
  const artOf = (k, names) => ({ shop: k.shop, city: k.city, address: k.address, phone: k.phone, dealer: code('DL-', k.dealer_id), branch: code('BR-', k.branch_id), code: k.public_code, link: `${mail.siteUrl()}/?shop=${encodeURIComponent(k.public_code)}`,
    products: json(k.services, []).map((i) => names.get(i)).filter(Boolean) });
  // The shop changed its name, place or code after the owner approved the artwork.
  const changed = (art, k) => [[art.shop, k.shop], [art.city, k.city], [art.address, k.address], [art.code, k.public_code]].some(([x, y]) => x !== y);
  function money(pays, k) {
    const sum = (kind) => pays.filter((p) => p.kind === kind && !p.undone_at).reduce((t, p) => t + p.amount, 0);
    const got = sum('in'); const back = sum('refund'); const net = got - back;
    const pay = k.state !== 'open' ? k.state : k.paid_at ? 'paid' : net > k.price ? 'over' : k.slip ? 'slip' : net > 0 ? 'part' : k.slip_note ? 'refused' : 'unpaid';
    return { got, back, net, due: k.state === 'open' && !k.paid_at ? Math.max(0, k.price - net) : 0, over: k.state === 'open' && !k.paid_at ? Math.max(0, net - k.price) : 0, pay };
  }
  async function load(where, ...args) {
    const rows = await db.prepare(`${ROW} WHERE ${where} ORDER BY k.id DESC`).all(...args);
    const ids = rows.map((k) => k.id);
    const all = (sql) => (ids.length ? db.prepare(sql).all(ids) : []);
    const [pays, proofs, items, certs] = await Promise.all([all('SELECT * FROM kit_payments WHERE kit_id = ANY(?) ORDER BY id'), all('SELECT * FROM kit_proofs WHERE kit_id = ANY(?) ORDER BY version DESC'),
      all('SELECT * FROM kit_items WHERE kit_id = ANY(?)'), rows.length ? db.prepare("SELECT * FROM dealer_certs WHERE state = 'valid' AND branch_id = ANY(?)").all(rows.map((k) => k.branch_id)) : []]);
    const of = (list, id) => list.filter((x) => x.kit_id === id);
    return rows.map((k) => {
      const mine = of(pays, k.id); const [proof] = of(proofs, k.id); const cert = k.state === 'open' ? certs.find((c) => c.branch_id === k.branch_id) : null; // of the branch, also when an earlier package made it
      const parts = Object.keys(ITEMS).map((i) => of(items, k.id).find((x) => x.item === i)).filter(Boolean);
      return { ...k, ...money(mine, k), payments: mine, proof: proof ? { ...proof, art: json(proof.art, {}), changed: changed(json(proof.art, {}), k) } : null, versions: of(proofs, k.id), parts, cert, done: k.state === 'open' && parts.every((p) => LAST.includes(p.state)) };
    });
  }
  const one = async (id) => { const [k] = await load('k.id = ?', Number(id) || 0); if (!k) throw new HttpError(404, 'This package is not found'); return k; };
  const verifyLink = (serial) => `${mail.siteUrl()}/verify?c=${encodeURIComponent(serial)}`;
  const show = (k) => ({ id: k.id, no: code('KIT-', k.id), invoice: code('INV-KIT-', k.id), receipt: k.paid_at ? code('RCPT-KIT-', k.id) : '', branch_id: k.branch_id, dealer: code('DL-', k.dealer_id), branch: code('BR-', k.branch_id), shop: k.shop, city: k.city, district: k.district, address: k.address, active: k.branch_state === 'active',
    owner: k.owner_name, sku: k.sku, price: k.price, version: k.terms_version, terms: json(k.terms, {}), agreed_by: k.agreed_by, agreed_at: k.agreed_at, created_at: k.created_at, state: k.state, reason: k.reason,
    pay: k.pay, got: k.got, back: k.back, net: k.net, due: k.due, over: k.over, paid_at: k.paid_at, slip: k.slip, slip_note: k.slip_note,
    payments: k.payments.filter((p) => !p.undone_at).map(({ kind, amount, ref, created_at }) => ({ kind, amount, ref, created_at })),
    issue: k.issue, issue_at: k.issue_at, issue_open: !!k.issue_open, issue_reply: k.issue_reply,
    proof: k.proof && { version: k.proof.version, art: k.proof.art, note: k.proof.note, state: k.proof.state, reply: k.proof.reply, created_at: k.proof.created_at, closed_at: k.proof.closed_at },
    parts: k.parts.map(({ item, state, at, track, updated_at }) => ({ item, state, at, track, updated_at })), cert: k.cert ? { serial: k.cert.serial, link: verifyLink(k.cert.serial), created_at: k.cert.created_at, shop: k.cert.shop, city: k.cert.city } : null, done: k.done });
  // What the office has to do next. '' = we wait for the owner, or it is finished.
  const todo = (k) => (k.state !== 'open' ? '' : k.issue_open ? 'issue' : k.pay === 'over' ? 'over' : k.pay === 'slip' ? 'slip' : !k.paid_at ? '' : !k.proof || k.proof.state === 'changes' || (k.proof.changed && k.parts.some((p) => ['board', 'stand'].includes(p.item) && p.state === 'pending')) ? 'proof'
    : k.proof.state === 'approved' && k.parts.some((p) => p.item !== 'training' && ['pending', 'printing', 'ready'].includes(p.state)) ? 'print' : k.parts.some((p) => p.item === 'training' && !LAST.includes(p.state)) ? 'training' : '');
  const office = (k) => ({ ...show(k), phone: k.owner_phone, email: k.owner_email, todo: todo(k), changed: !!(k.proof && k.proof.changed), payments: k.payments, versions: k.versions.map(({ version, state, note, reply, who, created_at, closed_at }) => ({ version, state, note, reply, who, created_at, closed_at })), parts: k.parts });

  // ---------- writing ----------
  const note = (k, who, what, o = {}) => db.prepare('INSERT INTO dealer_notes (branch_id, kind, old_value, new_value, note, who) VALUES (?,?,?,?,?,?)').run(k.branch_id, `${code('KIT-', k.id)} ${what}`, o.old || '', o.now || '', o.note || '', who);
  // Everything that changes a package goes through here: one at a time, and only while it is open.
  const change = (id, fn) => tx(async () => {
    const r = await db.prepare('SELECT state FROM kit_orders WHERE id = ? FOR UPDATE').get(Number(id) || 0);
    if (!r) throw new HttpError(404, 'This package is not found');
    const k = await one(id);
    if (k.state !== 'open') throw new HttpError(409, `This package is ${k.state}`);
    return { k, out: await fn(k) };
  });
  const own = async (user, id) => { await ownerOnly(user); const k = await one(id); if (k.owner_id !== user.id) throw new HttpError(404, 'This package is not found'); return k; };
  async function tell(k, title, text, rows = []) {
    const store = await storeName(); const link = `${mail.siteUrl()}/dealer#package`;
    return mail.sendMail({ to: k.owner_email, fromName: store, subject: `${title} | ${store}`, html: mail.layout(store, title, mail.p(`Dear ${mail.esc(k.owner_name)},`) + mail.p(mail.esc(text)) + (rows.length ? mail.details(rows) : '') + mail.button(link, 'Open my package')),
      text: [`Dear ${k.owner_name},`, '', text, ...rows.map(([a, b]) => `${a}: ${b}`), '', `Open my package: ${link}`].join('\n') });
  }
  const names = async () => new Map((await db.prepare('SELECT id, name FROM products WHERE active = 1').all()).map((p) => [p.id, p.name]));

  // ---------- the owner ----------
  route('GET', '/api/dealer/kits', { role: 'any' }, async ({ user }) => {
    await ownerOnly(user);
    const [p, kits, rows, s] = await Promise.all([plan(), load('d.owner_id = ?', user.id), db.prepare("SELECT b.id, b.city, d.name AS shop FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE d.owner_id = ? AND b.state = 'active' ORDER BY b.id").all(user.id), getSettings()]);
    return { plan: p.on && rows.length ? { sku: p.sku, price: p.price, version: p.version, terms: p.terms } : null, branches: rows, kits: kits.map(show), bank: kits.length ? s.bank_details || '' : '', company: { name: s.company || '', address: s.address || '', phone: s.contact_phone || '' } };
  });

  route('POST', '/api/dealer/kits', { role: 'any' }, async ({ body, user, log }) => {
    await ownerOnly(user);
    const key = str(body.request_key, { min: 16, max: 60, name: 'Request key' });
    const again = async () => { const [x] = await load('k.request_key = ? AND d.owner_id = ?', key, user.id); return x && { ok: true, id: x.id }; };
    const sent = await again();
    if (sent) return sent; // the same order, sent again after a lost connection
    const p = await plan();
    if (!p.on || String(body.sku || '') !== p.sku) throw bad('This package is not sold now');
    if (Number(body.terms_version) !== p.version) throw new HttpError(409, 'The price or the terms changed just now. Read them again.');
    if (body.agree !== true) throw bad('Please agree to the terms of the package');
    let id;
    try {
      id = await tx(async () => {
        const b = await db.prepare("SELECT b.id FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.id = ? AND d.owner_id = ? AND b.state = 'active' FOR UPDATE OF b").get(Number(body.branch_id) || 0, user.id);
        if (!b) throw bad('Choose one of your active branches');
        if (await db.prepare("SELECT 1 FROM kit_orders WHERE branch_id = ? AND state = 'open'").get(b.id)) throw new HttpError(409, 'This branch already has a package');
        const k = await db.prepare('INSERT INTO kit_orders (branch_id, sku, price, terms_version, terms, agreed_by, agreed_at, request_key) VALUES (?,?,?,?,?,?,?,?) RETURNING id, branch_id').get(b.id, p.sku, p.price, p.version, JSON.stringify(p.terms), user.name, localNow(), key);
        for (const i of Object.keys(ITEMS)) await db.prepare('INSERT INTO kit_items (kit_id, item) VALUES (?,?)').run(k.id, i);
        await note(k, user.name, 'order', { now: await rupees(p.price), note: `Agreed to version ${p.version} of the terms` });
        return k.id;
      });
    } catch (e) {
      const twin = ['23505', 409].includes(e.code || e.status) && await again();
      if (twin) return twin;
      if (e.code === '23505') throw new HttpError(409, 'This branch already has a package');
      throw e;
    }
    const k = await one(id);
    await log({ kind: 'orders', what: `${k.shop}, ${k.city} ordered the dealer package ${code('KIT-', id)}`, now: await rupees(k.price) });
    await tell(k, 'Your package order', 'We got your order for the Branding and Training package. Pay by bank transfer and add the slip on your package page. We start when we see the full payment.', [['Invoice', code('INV-KIT-', id)], ['Shop', `${k.shop}, ${k.city}`], ['To pay, once', await rupees(k.price)]]);
    return { ok: true, id };
  });

  route('POST', '/api/dealer/kits/:id/slip', { role: 'any', bodyLimit: 7 * 1024 * 1024 }, async ({ params, body, user }) => {
    const k = await own(user, params.id);
    if (k.state !== 'open' || k.paid_at) throw bad('There is nothing to pay for this package');
    const url = await saveFile(body.data, 5 * 1024 * 1024, 'kit-');
    await change(k.id, async (x) => {
      if (x.paid_at) throw bad('There is nothing to pay for this package');
      await db.prepare(`UPDATE kit_orders SET slip = ?, slip_at = ${NOW}, slip_note = '' WHERE id = ?`).run(url, x.id);
      await note(x, user.name, 'payment', { now: 'Slip sent' });
    });
    return { ok: true };
  });
  // Nothing was paid, so the owner can still change their mind.
  route('DELETE', '/api/dealer/kits/:id', { role: 'any' }, async ({ params, user, log }) => {
    await own(user, params.id);
    const { k } = await change(params.id, async (x) => {
      if (x.got || x.slip) throw bad('You already sent a payment. Write to us and we help you.');
      await db.prepare("UPDATE kit_orders SET state = 'cancelled', reason = 'Cancelled by the owner' WHERE id = ?").run(x.id);
      await note(x, user.name, 'order', { now: 'Cancelled by the owner' });
    });
    await log({ kind: 'orders', what: `${k.shop} cancelled the dealer package ${code('KIT-', k.id)}` });
    return { ok: true };
  });
  route('POST', '/api/dealer/kits/:id/proof', { role: 'any' }, async ({ params, body, user, log }) => {
    await own(user, params.id);
    const yes = body.ok === true;
    const reply = yes ? '' : str(body.reply, { min: 3, max: 500, name: 'What to change' });
    const { k } = await change(params.id, async (x) => {
      if (!x.proof || x.proof.state !== 'sent' || x.proof.version !== Number(body.version)) throw new HttpError(409, 'There is a newer artwork. Open the page again.');
      if (yes && x.proof.changed) throw bad('The shop details changed after we made this artwork. Ask for changes and we make a new one.');
      await db.prepare(`UPDATE kit_proofs SET state = ?, reply = ?, closed_at = ${NOW} WHERE kit_id = ? AND version = ?`).run(yes ? 'approved' : 'changes', reply, x.id, x.proof.version);
      await note(x, user.name, `artwork ${x.proof.version}`, { now: yes ? 'Approved by the owner' : 'The owner wants changes', note: reply });
    });
    await log({ kind: 'orders', what: `${k.shop}: artwork ${k.proof.version} of ${code('KIT-', k.id)}`, now: yes ? 'Approved' : `Changes: ${reply}` });
    return { ok: true };
  });
  route('POST', '/api/dealer/kits/:id/received', { role: 'any' }, async ({ params, body, user }) => {
    await own(user, params.id);
    await change(params.id, async (x) => {
      const p = x.parts.find((i) => i.item === body.item);
      if (!p || !FROM.received.includes(p.state)) throw new HttpError(409, 'This part is not on the way. Open the page again.');
      await db.prepare(`UPDATE kit_items SET state = 'received', who = ?, updated_at = ${NOW} WHERE kit_id = ? AND item = ?`).run(user.name, x.id, p.item);
      await note(x, user.name, ITEMS[p.item], { old: SAY[p.state], now: 'Received, the owner says so' });
    });
    return { ok: true };
  });
  route('POST', '/api/dealer/kits/:id/issue', { role: 'any' }, async ({ params, body, user, log }) => {
    await own(user, params.id);
    const text = str(body.text, { min: 5, max: 1000, name: 'Message' });
    const { k } = await change(params.id, async (x) => {
      if (x.issue_open) throw new HttpError(409, 'We already have your message. Please wait for our answer.');
      await db.prepare(`UPDATE kit_orders SET issue = ?, issue_at = ${NOW}, issue_open = 1, issue_reply = '' WHERE id = ?`).run(text, x.id);
      await note(x, user.name, 'problem', { now: 'Open', note: text });
    });
    await log({ kind: 'orders', what: `${k.shop} told us about a problem with ${code('KIT-', k.id)}`, now: text, level: 'warn' });
    return { ok: true };
  });

  // ---------- the office: money (finance too) ----------
  route('GET', '/api/admin/kits', { role: 'admin', finance: true }, async () => ({ plan: await plan(), labels: TERMS, kits: (await load('TRUE')).map(office) }));

  route('POST', '/api/admin/kits/:id/pay', { role: 'admin', finance: true }, async ({ params, body, user, log }) => {
    const amount = int(body.amount, { min: 1, max: 100000000, name: 'Amount' });
    const ref = str(body.ref, { min: 3, max: 60, name: 'Bank reference' });
    const key = refKey(ref);
    if (key.length < 3) throw bad('Write the reference number from the bank');
    const more = str(body.note, { max: 300, name: 'Note' });
    const used = () => bad('This bank reference was used before. One transfer counts once.');
    let r;
    try {
      r = await change(params.id, async (x) => {
        if (x.paid_at) throw new HttpError(409, 'This package is already paid');
        if (await db.prepare("SELECT 1 FROM kit_payments WHERE ref_key = ? AND kind = 'in' AND undone_at = ''").get(key)) throw used();
        if (await db.prepare("SELECT 1 FROM order_payments WHERE ref <> '' AND lower(regexp_replace(ref, '[^[:alnum:]]+', '', 'g')) = ?").get(key)) throw used();
        await db.prepare("INSERT INTO kit_payments (kit_id, kind, amount, ref, ref_key, slip, note, who) VALUES (?, 'in', ?,?,?,?,?,?) RETURNING id").get(x.id, amount, ref, key, x.slip, more, user.name);
        const full = x.net + amount === x.price;
        await db.prepare(`UPDATE kit_orders SET slip = '', slip_at = '', slip_note = ''${full ? `, paid_at = ${NOW}` : ''} WHERE id = ?`).run(x.id);
        await note(x, user.name, 'payment', { old: `${await rupees(x.net)} here`, now: `${await rupees(amount)} came in, ref ${ref}${full ? '. Paid in full' : ''}`, note: more });
        return { full, due: x.price - x.net - amount };
      });
    } catch (e) { if (e.code === '23505') throw used(); throw e; }
    const { k, out } = r;
    await log({ kind: 'payouts', what: `Payment for the dealer package ${code('KIT-', k.id)} of ${k.shop}`, old: `${await rupees(k.net)} here`, now: `${await rupees(amount)}, ref ${ref}${out.full ? ', paid in full' : ''}` });
    if (out.full) await tell(k, 'We got your payment', 'Your package is paid. Next we make the artwork of your board and ask you to check it.', [['Receipt', code('RCPT-KIT-', k.id)], ['Paid', await rupees(k.price)], ['Still to pay', await rupees(0)]]);
    else if (out.due > 0) await tell(k, 'A part of the payment is here', `We got ${await rupees(amount)}. Please transfer the rest and add the new slip on your package page.`, [['Still to pay', await rupees(out.due)]]);
    return { ok: true, pay: out.full ? 'paid' : out.due > 0 ? 'part' : 'over' };
  });
  route('POST', '/api/admin/kits/:id/refuse', { role: 'admin', finance: true }, async ({ params, body, user, log }) => {
    const reason = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const { k } = await change(params.id, async (x) => {
      if (!x.slip || x.paid_at || x.slip !== String(body.slip || '')) throw new HttpError(409, 'This slip is not waiting any more. Open the page again.');
      await db.prepare("UPDATE kit_orders SET slip = '', slip_at = '', slip_note = ? WHERE id = ?").run(reason, x.id);
      await note(x, user.name, 'payment', { old: 'Slip sent', now: 'Slip not accepted', note: reason });
    });
    await log({ kind: 'payouts', what: `Did not accept the slip for ${code('KIT-', k.id)} of ${k.shop}`, now: reason });
    await tell(k, 'Please check your payment slip', `We could not accept the slip for your package. Reason: ${reason}. You can add a new slip on your package page.`);
    return { ok: true };
  });
  // A payment that was typed wrong. Not after the printing started.
  route('POST', '/api/admin/kits/:id/undo', { role: 'admin', finance: true }, async ({ params, body, user, log }) => {
    const reason = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const { k, out } = await change(params.id, async (x) => {
      const p = x.payments.find((y) => y.id === Number(body.payment_id) && y.kind === 'in' && !y.undone_at);
      if (!p) throw new HttpError(409, 'This payment is not here any more. Open the page again.');
      if (x.parts.some((i) => i.state !== 'pending')) throw bad('The work already started. Give the money back with a refund instead.');
      if (x.net - p.amount < 0) throw bad('Money of this payment was already given back');
      await db.prepare(`UPDATE kit_payments SET undone_at = ${NOW}, undone_why = ? WHERE id = ?`).run(reason, p.id);
      const full = x.net - p.amount === x.price;
      await db.prepare(`UPDATE kit_orders SET paid_at = ${full ? `CASE WHEN paid_at = '' THEN ${NOW} ELSE paid_at END` : "''"}, slip = CASE WHEN slip = '' THEN ? ELSE slip END WHERE id = ?`).run(full ? '' : p.slip, x.id);
      await note(x, user.name, 'payment', { old: `${await rupees(p.amount)}, ref ${p.ref}`, now: 'Undone, it was a mistake', note: reason });
      return p;
    });
    await log({ kind: 'payouts', what: `Undid a payment for ${code('KIT-', k.id)} of ${k.shop}`, old: `${await rupees(out.amount)}, ref ${out.ref}`, now: reason, level: 'warn' });
    return { ok: true };
  });
  // Money back to the bank account of the shop. It never touches the wallet. before = what the office saw on the screen, so the same refund is not saved twice.
  route('POST', '/api/admin/kits/:id/refund', { role: 'admin', finance: true }, async ({ params, body, user, log }) => {
    const amount = int(body.amount, { min: 1, name: 'Amount' });
    const ref = str(body.ref, { min: 3, max: 60, name: 'Bank reference' });
    const reason = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const { k, out } = await change(params.id, async (x) => {
      if (x.net !== Number(body.before)) throw new HttpError(409, 'The money of this package changed just now. Open it again.');
      if (amount > x.net) throw bad(x.net ? `You can give back at most ${await rupees(x.net)}` : 'There is no money to give back');
      const left = x.net - amount;
      await db.prepare("INSERT INTO kit_payments (kit_id, kind, amount, ref, ref_key, note, who) VALUES (?, 'refund', ?,?,?,?,?) RETURNING id").get(x.id, amount, ref, refKey(ref), reason, user.name);
      if (!left) await db.prepare("UPDATE kit_orders SET state = 'refunded', reason = ?, issue_open = 0, slip = '', slip_at = '' WHERE id = ?").run(reason, x.id);
      else if (!x.paid_at && left === x.price) await db.prepare(`UPDATE kit_orders SET paid_at = ${NOW}, slip = '', slip_at = '' WHERE id = ?`).run(x.id);
      await note(x, user.name, 'payment', { old: `${await rupees(x.net)} here`, now: `${await rupees(amount)} given back, ref ${ref}`, note: reason });
      return { left };
    });
    await log({ kind: 'payouts', what: `Refund for the dealer package ${code('KIT-', k.id)} of ${k.shop}`, old: await rupees(k.net), now: `${await rupees(amount)} given back, ref ${ref} (${reason})`, level: 'warn' });
    await tell(k, 'We gave money back', `We sent ${await rupees(amount)} back for your package. Reason: ${reason}`, [['Bank reference', ref]]);
    return { ok: true, closed: !out.left };
  });

  // ---------- the office: the package ----------
  route('PUT', '/api/admin/kits/plan', { role: 'admin' }, async ({ body, log }) => {
    const r = await tx(async () => {
      await db.prepare("INSERT INTO settings (key, value) VALUES ('kit', '{}') ON CONFLICT (key) DO NOTHING").run();
      await db.prepare("SELECT 1 FROM settings WHERE key = 'kit' FOR UPDATE").get();
      const old = await plan();
      const price = int(body.price, { min: 1, max: 10000000, name: 'Price' });
      const terms = Object.fromEntries(Object.entries(TERMS).map(([k, label]) => [k, str((body.terms || {})[k], { max: 400, name: label })]));
      const on = body.on === true;
      const empty = Object.keys(TERMS).filter((k) => terms[k].length < 2);
      if (on && empty.length) throw bad(`Write this before you sell the package: ${empty.map((k) => TERMS[k]).join(', ')}`);
      // Who ordered before keeps the price and the terms they agreed to.
      const other = !old.version || price !== old.price || Object.keys(TERMS).some((k) => terms[k] !== (old.terms[k] || ''));
      const now = { on, price, version: other ? old.version + 1 : old.version, terms };
      await db.prepare("UPDATE settings SET value = ? WHERE key = 'kit'").run(JSON.stringify(now));
      return { old, now };
    });
    const say = async (p) => `${p.on ? 'For sale' : 'Not for sale'}, ${await rupees(p.price)}, terms version ${p.version}`;
    await log({ kind: 'settings', what: 'Dealer package: price and terms', old: await say(r.old), now: await say(r.now) });
    return { ok: true, plan: await plan() };
  });
  route('POST', '/api/admin/kits/:id/cancel', { role: 'admin' }, async ({ params, body, user, log }) => {
    const reason = str(body.reason, { min: 3, max: 300, name: 'Reason' });
    const { k } = await change(params.id, async (x) => {
      if (x.net) throw bad(`Give the money back first: ${await rupees(x.net)}`);
      if (x.slip) throw bad('A slip is waiting. Check it first.');
      await db.prepare("UPDATE kit_orders SET state = 'cancelled', reason = ?, issue_open = 0 WHERE id = ?").run(reason, x.id);
      await note(x, user.name, 'order', { now: 'Cancelled by the office', note: reason });
    });
    await log({ kind: 'orders', what: `Cancelled the dealer package ${code('KIT-', k.id)} of ${k.shop}`, now: reason, level: 'warn' });
    await tell(k, 'Your package is cancelled', `We cancelled your package order. Reason: ${reason}. Your shop stays a dealer as before.`);
    return { ok: true };
  });
  route('POST', '/api/admin/kits/:id/proof', { role: 'admin' }, async ({ params, body, user, log }) => {
    const text = str(body.note, { max: 500, name: 'Note' });
    const { k, out } = await change(params.id, async (x) => {
      if (!x.paid_at) throw bad('The package is not paid yet');
      if (x.branch_state !== 'active') throw bad('This shop is not active now');
      if (x.parts.some((p) => ['board', 'stand'].includes(p.item) && p.state === 'printing')) throw bad('It is being printed now');
      const version = (x.proof ? x.proof.version : 0) + 1;
      if (Number(body.version) !== version) throw new HttpError(409, 'Somebody sent an artwork just now. Open the page again.');
      await db.prepare("UPDATE kit_proofs SET state = 'old' WHERE kit_id = ? AND state IN ('sent', 'approved')").run(x.id);
      await db.prepare('INSERT INTO kit_proofs (kit_id, version, art, note, who) VALUES (?,?,?,?,?)').run(x.id, version, JSON.stringify(artOf(x, await names())), text, user.name);
      await note(x, user.name, `artwork ${version}`, { now: 'Sent to the owner', note: text });
      return { version };
    });
    await log({ kind: 'orders', what: `Sent artwork ${out.version} of ${code('KIT-', k.id)} to ${k.shop}` });
    await tell(k, 'Please check your board', `The artwork of your board and your A5 stand is ready. Check the shop name, the address and the QR. We print it only after you approve it.${text ? ` ${text}` : ''}`);
    return { ok: true, version: out.version };
  });
  // The certificate. A new one stops the old one, and needs a reason.
  route('POST', '/api/admin/kits/:id/certificate', { role: 'admin' }, async ({ params, body, user, log }) => {
    const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const stop = body.stop === true;
    const { k, out } = await change(params.id, async (x) => {
      if (!x.paid_at) throw bad('The package is not paid yet');
      if (!stop && x.branch_state !== 'active') throw bad('This shop is not active now. Only an active shop gets a certificate.');
      const before = await db.prepare("SELECT * FROM dealer_certs WHERE branch_id = ? AND state = 'valid'").get(x.branch_id);
      if ((before ? before.serial : '') !== String(body.before || '')) throw new HttpError(409, 'The certificate changed just now. Open the page again.');
      if (stop && !before) throw bad('There is no certificate to stop');
      const reason = before ? str(body.reason, { min: 3, max: 300, name: 'Reason' }) : '';
      if (before) await db.prepare(`UPDATE dealer_certs SET state = 'revoked', reason = ?, revoked_at = ${NOW} WHERE id = ?`).run(reason, before.id);
      let serial = '';
      if (!stop) {
        serial = `${code('STC-', x.branch_id)}-${Array.from({ length: 6 }, () => letters[crypto.randomInt(letters.length)]).join('')}`;
        await db.prepare('INSERT INTO dealer_certs (serial, branch_id, kit_id, shop, city, who) VALUES (?,?,?,?,?,?) RETURNING id').get(serial, x.branch_id, x.id, x.shop, x.city, user.name);
      }
      // The paper that was printed has the old number, so this part starts again.
      if (before) await db.prepare(`UPDATE kit_items SET state = 'pending', track = '', note = ?, who = ?, updated_at = ${NOW} WHERE kit_id = ? AND item = 'certificate'`).run(reason, user.name, x.id);
      await note(x, user.name, 'certificate', { old: before ? before.serial : '', now: serial || 'Stopped', note: reason });
      return { serial, old: before ? before.serial : '', reason };
    });
    await log({ kind: 'orders', what: `Certificate of ${k.shop}, ${k.city}`, old: out.old, now: out.serial || `Stopped (${out.reason})`, level: out.old ? 'warn' : '' });
    return { ok: true, serial: out.serial };
  });
  // Move one or more parts. A board or stand is printed only from the version the owner approved.
  route('POST', '/api/admin/kits/:id/parts', { role: 'admin' }, async ({ params, body, user, log }) => {
    const list = [...new Set(Array.isArray(body.items) ? body.items.map(String) : [])];
    if (!list.length || list.some((i) => !Object.hasOwn(ITEMS, i))) throw bad('Choose what you want to change');
    const to = String(body.state || '');
    const track = to === 'dispatched' ? str(body.track, { min: 2, max: 100, name: 'Delivery number' }) : '';
    const text = str(body.note, { max: 300, name: 'Note' });
    let at = '';
    if (to === 'booked') {
      at = String(body.at || '').replace('T', ' ').slice(0, 16);
      if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(at) || Number.isNaN(Date.parse(at.replace(' ', 'T')))) throw bad('Choose the day and time');
      if (at < localNow().slice(0, 16)) throw bad('Choose a time that is not over');
    }
    const { k } = await change(params.id, async (x) => {
      if (!x.paid_at) throw bad('The package is not paid yet');
      for (const i of list) {
        const p = x.parts.find((y) => y.item === i); const way = i === 'training' ? TRAIN : FROM;
        if (!Object.hasOwn(way, to)) throw bad('Unknown action');
        if (!way[to].includes(p.state)) throw new HttpError(409, `${ITEMS[i]} is "${SAY[p.state]}" now. Open the page again.`);
        const again = (to === 'printing' && p.state !== 'pending') || (to === 'booked' && p.state === 'done');
        if ((again || ['collected', 'received', 'done'].includes(to)) && text.length < 3) throw bad(again ? 'Write why it has to be done again' : to === 'done' ? 'Write who did the training, and who was there' : 'Write who took it');
        if (to === 'printing' && i === 'certificate') {
          if (!x.cert) throw bad('Make the certificate first');
          if (x.branch_state !== 'active') throw bad('This shop is not active now');
        } else if (to === 'printing') {
          if (!x.proof || x.proof.state !== 'approved') throw bad('The owner has not approved the artwork yet');
          if (x.proof.changed) throw bad('The shop name, place or code changed after the owner approved the artwork. Send a new one.');
        }
        if (to === 'ready' && body.checked !== true) throw bad('Scan the QR on the print with a phone first, and check the name');
        await db.prepare(`UPDATE kit_items SET state = ?, at = CASE WHEN ? <> '' THEN ? ELSE at END, track = CASE WHEN ? = 'printing' THEN '' WHEN ? <> '' THEN ? ELSE track END, note = ?, who = ?, updated_at = ${NOW} WHERE kit_id = ? AND item = ?`).run(to, at, at, to, track, track, text, user.name, x.id, i);
        await note(x, user.name, ITEMS[i], { old: SAY[p.state], now: `${SAY[to]}${track ? `, ${track}` : at ? `, ${at}` : ''}`, note: text });
      }
    });
    const what = list.map((i) => ITEMS[i]).join(', ');
    await log({ kind: 'orders', what: `${code('KIT-', k.id)} of ${k.shop}: ${what}`, now: `${SAY[to]}${track ? `, ${track}` : at ? `, ${at}` : ''}` });
    if (to === 'dispatched') await tell(k, 'Your package is on the way', `We sent this to your shop: ${what}. Tell us on your package page when you have it.`, [['Delivery number', track]]);
    if (to === 'booked') await tell(k, 'Your training', `Your training is on ${at}. Please call us if this time does not work for you.`);
    return { ok: true };
  });
  route('POST', '/api/admin/kits/:id/issue', { role: 'admin' }, async ({ params, body, user, log }) => {
    const reply = str(body.reply, { min: 3, max: 1000, name: 'Answer' });
    const { k } = await change(params.id, async (x) => {
      if (!x.issue_open) throw new HttpError(409, 'This problem is already closed');
      await db.prepare('UPDATE kit_orders SET issue_open = 0, issue_reply = ? WHERE id = ?').run(reply, x.id);
      await note(x, user.name, 'problem', { old: 'Open', now: 'Closed', note: reply });
    });
    await log({ kind: 'orders', what: `Answered the problem of ${k.shop} with ${code('KIT-', k.id)}`, now: reply });
    await tell(k, 'About your package', reply);
    return { ok: true };
  });
  route('GET', '/api/admin/kits/:id/history', { role: 'admin' }, async ({ params }) => { const k = await one(params.id); return db.prepare('SELECT id, kind, old_value, new_value, note, who, created_at FROM dealer_notes WHERE branch_id = ? AND starts_with(kind, ?) ORDER BY id DESC LIMIT 200').all(k.branch_id, `${code('KIT-', k.id)} `); });

  // ---------- anybody: is this certificate real? ----------
  route('GET', '/api/verify', async ({ query, req }) => {
    const serial = str(query.get('c'), { max: 40, name: 'Number' }).toUpperCase().replace(/\s+/g, '');
    if (!await countTry('verify', clientIp(req), { max: 60 })) throw new HttpError(429, 'Too many tries. Please wait 15 minutes and try again.');
    const c = serial && await db.prepare('SELECT c.serial, c.state, c.created_at, c.branch_id, b.state AS now, b.city, d.name AS shop FROM dealer_certs c JOIN dealer_branches b ON b.id = c.branch_id JOIN dealers d ON d.id = b.dealer_id WHERE c.serial = ?').get(serial);
    if (!c) return { found: false };
    return { found: true, serial: c.serial, shop: c.shop, city: c.city, branch: code('BR-', c.branch_id), issued: c.created_at.slice(0, 10), status: c.state !== 'valid' ? 'stopped' : c.now === 'active' ? 'valid' : 'hold' };
  });

  // ---------- the bell and the report ----------
  const count = async () => (await load("k.state = 'open'")).filter((k) => todo(k)).length;
  // Money of the packages in these dates, next to what is still to pay and to deliver today. It is never part of the sales.
  async function report({ from, to }) {
    const inside = (t) => { const d = t.slice(0, 10); return (!from || d >= from) && (!to || d <= to); };
    const kits = (await load('TRUE')).map((k) => {
      const sum = (kind) => k.payments.filter((p) => p.kind === kind && !p.undone_at && inside(p.created_at)).reduce((t, p) => t + p.amount, 0);
      const got = sum('in'); const back = sum('refund');
      return { no: code('KIT-', k.id), day: k.created_at.slice(0, 10), shop: k.shop, city: k.city, branch: code('BR-', k.branch_id), invoice: code('INV-KIT-', k.id), price: k.price, got, back, net: got - back, due: k.due, pay: k.pay, delivery: k.state !== 'open' ? 'none' : k.done ? 'done' : 'open' };
    });
    return { kits: kits.filter((k) => k.got || k.back || inside(k.day) || k.due || k.delivery === 'open') };
  }
  return { count, report };
};
