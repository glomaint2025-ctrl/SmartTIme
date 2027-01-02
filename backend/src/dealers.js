'use strict';
// Dealer shops (V5): a shop asks to become a dealer, the office checks it, and only then it is switched on.
// dealers = the business and its owner. dealer_branches = its places. Every place has its own state, people and shop code.
//   submitted -> review -> approved -> active, or needs_info (the owner corrects it with a link from the email) or rejected.
//   An approved place is not public. It becomes active when the whole checklist is done. active -> suspended or closed.
// The owner gives the number and two photos of their identity card. They are kept apart (dealer_ids, id_photos). Only an admin can open them, and every opening is written down.
// A dealer is not a member of an agent team, so the places of a team are not touched.
const crypto = require('node:crypto');
const { db, tx, sqlTime } = require('./db');
const { readCard } = require('./idcard');
const qrPng = require('./qrpng');
const { NOW } = sqlTime;

const STATES = { submitted: 'New', review: 'Checking', needs_info: 'Waiting for details', approved: 'Approved', rejected: 'Rejected', active: 'Active', suspended: 'Suspended', closed: 'Closed' };
// What the office can do in each state, and where it leads. why = a reason has to be written.
const MOVES = {
  review: { from: ['submitted', 'needs_info', 'rejected'] },
  needs_info: { from: ['submitted', 'review'], why: true },
  approved: { from: ['submitted', 'review', 'needs_info'] },
  rejected: { from: ['submitted', 'review', 'needs_info', 'approved'], why: true },
  active: { from: ['submitted', 'review', 'needs_info', 'approved', 'suspended'] }, // only when nothing is missing
  suspended: { from: ['active'], why: true },
  closed: { from: ['approved', 'active', 'suspended'], why: true },
};
const OVER = ['rejected', 'closed'];
const KINDS = ['Computer and CCTV', 'Mobile phones', 'Electronics', 'Communication and printing', 'Bookshop', 'Other'];
const CHECKS = { phone_ok: 'Mobile number checked', docs_ok: 'Shop documents checked', id_ok: 'Identity card of the owner checked', not_double: 'Not a double of another shop', trained: 'Training done' };
const code = (prefix, id) => `${prefix}${String(id).padStart(3, '0')}`;
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const list = (t) => { try { const x = JSON.parse(t); return Array.isArray(x) ? x : []; } catch { return []; } };
const plain = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

module.exports = ({ route, HttpError, bad, str, int, cleanDistrict, cleanEmail, localNow, normPhone, lkMobile, agreed, notRobot, throttle, clientIp, smsOn, sendText, plainSms, noHttps, checkPhoneCode, saveFile, getAgentByCode, mail, storeName, parseCookies, cookieSecure, hashPassword, endSessions, newPasswordLink, canSell, scope, isStaff }) => {
  const note = (id, who, kind, o = {}) => db.prepare('INSERT INTO dealer_notes (branch_id, kind, old_value, new_value, note, who) VALUES (?,?,?,?,?,?)').run(id, kind, o.old || '', o.now || '', o.note || '', who);
  const services = () => db.prepare('SELECT id, name FROM products WHERE active = 1 ORDER BY name').all();
  const ROW = `SELECT b.*, d.name AS shop, d.kind, d.reg_no, d.owner_name, d.owner_phone, d.owner_email, d.owner_id,
      o.name AS owner_login, o.role AS owner_role, o.agent_code AS owner_code, (SELECT COUNT(*) FROM dealer_visits v WHERE v.branch_id = b.id) AS visits, (SELECT COUNT(*) FROM wa_clicks v WHERE v.branch_id = b.id) AS whatsapp, a.name AS agent, a.agent_code AS agent_code, m.name AS manager, m.agent_code AS manager_code, m.status AS manager_status, l.name AS leader, l.agent_code AS leader_code, l.status AS leader_status,
      i.nic, i.nic_key, COALESCE(i.ok, 0) AS id_ok, (SELECT COUNT(*) FROM id_photos p WHERE p.dealer_id = b.dealer_id)::int AS id_photos
    FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id LEFT JOIN users o ON o.id = d.owner_id LEFT JOIN users a ON a.id = b.agent_id
    LEFT JOIN users m ON m.id = b.manager_id LEFT JOIN users l ON l.id = b.leader_id LEFT JOIN dealer_ids i ON i.dealer_id = b.dealer_id`;

  const shopLink = (c) => `${mail.siteUrl()}/?shop=${encodeURIComponent(c)}`;

  // The details of a place, from the public form or the office. The public form is short: what it does not send stays as it was (have),
  // or is the phone of the owner, the name of the district and all products. The office can change them.
  async function place(body, have = null) {
    const district = cleanDistrict(body.district);
    if (!district) throw bad('Please choose the district of the shop');
    const phone = str(body.shop_phone || (have && have.phone), { min: 9, max: 20, name: 'Shop phone number' });
    if (normPhone(phone).length < 9) throw bad('Please enter a valid phone number for the shop');
    const known = new Set((await services()).map((x) => x.id));
    let picked = [...new Set((Array.isArray(body.services) ? body.services : []).map(Number))];
    if (!picked.length && have) picked = (have.services || []).filter((x) => known.has(x));
    if (!picked.length && have) picked = [...known];
    if (!picked.length) throw bad('Choose at least one product you want to sell');
    if (picked.some((x) => !known.has(x))) throw bad('Please choose the products from the list');
    let spot = '';
    if (body.spot) {
      const m = /^(-?\d{1,3}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(String(body.spot).trim());
      if (!m || +m[1] < 5.7 || +m[1] > 10 || +m[2] < 79.3 || +m[2] > 82.1) throw bad('The place on the map is not in Sri Lanka');
      spot = `${(+m[1]).toFixed(5)},${(+m[2]).toFixed(5)}`;
    }
    const same = have && have.district === district ? have : {}; // the town and the place on the map belong to the old district
    if (!body.spot) spot = same.spot || '';
    const city = have ? str(body.city, { max: 60, name: 'City or town' }) || same.city || district : str(body.city, { min: 2, max: 60, name: 'City or town' });
    return { district, city, address: str(body.address, { min: 5, max: 200, name: 'Address' }), phone, hours: str(body.hours || (have && have.hours), { max: 120, name: 'Opening hours' }), services: JSON.stringify(picked), spot };
  }
  const shopOf = (body, was = 'Other') => {
    const kind = String(body.kind || was);
    if (!KINDS.includes(kind)) throw bad('Please choose the type of shop');
    return { shop: str(body.shop, { min: 2, max: 80, name: 'Shop name' }), kind, reg_no: str(body.reg_no, { max: 40, name: 'Business registration number' }) };
  };
  async function files(body) {
    const docs = Array.isArray(body.docs) ? body.docs : [];
    if (docs.length > 2) throw bad('Please add up to 2 files');
    const out = [];
    for (const d of docs) out.push(await saveFile(d, 2 * 1024 * 1024, 'dealer-'));
    return out;
  }
  // The identity card from a form. may = false: it has to be there. may = true: nothing was sent, so the card we have stays.
  function card(body, may = false) {
    if (may && !body.nic && !body.id_front && !body.id_back) return null;
    return readCard(body, bad, 'Please enter the NIC number of the owner: 12 digits, or 9 digits and V');
  }
  // Inside a transaction. A new card has to be checked again.
  async function keepCard(dealerId, c) {
    await db.prepare('INSERT INTO dealer_ids (dealer_id, nic, nic_key) VALUES (?,?,?) ON CONFLICT (dealer_id) DO UPDATE SET nic = EXCLUDED.nic, nic_key = EXCLUDED.nic_key, ok = 0').run(dealerId, c.nic, c.key);
    for (const side of ['front', 'back']) await db.prepare('INSERT INTO id_photos (dealer_id, side, data) VALUES (?,?,?) ON CONFLICT (dealer_id, side) DO UPDATE SET data = EXCLUDED.data').run(dealerId, side, c[side]);
  }
  async function addBranch(dealerId, p, more = {}) {
    const { id } = await db.prepare("SELECT nextval('dealer_branches_id_seq')::int AS id").get();
    await db.prepare(`INSERT INTO dealer_branches (id, dealer_id, public_code, district, city, address, phone, hours, services, spot, docs, agent_id, phone_ok, request_key, agreed_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, dealerId, code('ST', id), p.district, p.city, p.address, p.phone, p.hours, p.services, p.spot, JSON.stringify(more.docs || []), more.agent_id || null, more.phone_ok ? 1 : 0, more.key || null, more.agreed_at || '');
    return id;
  }
  const byKey = async (key) => key && db.prepare('SELECT id, state FROM dealer_branches WHERE request_key = ?').get(key);
  const answer = (b) => ({ application: code('DA-', b.id), status: b.state });

  // ---------- the public form ----------
  route('GET', '/api/dealer-applications/form', async ({ query }) => {
    const out = { kinds: KINDS, services: await services() };
    const key = String(query.get('fix') || '');
    if (!key) return out;
    const b = await db.prepare(`${ROW} WHERE b.fix_hash = ? AND b.state = 'needs_info'`).get(hash(key));
    if (!b) throw new HttpError(404, 'This link does not work any more. Please contact the store.');
    return { ...out, fix: { shop: b.shop, kind: b.kind, reg_no: b.reg_no, name: b.owner_name, phone: b.owner_phone, email: b.owner_email, district: b.district, city: b.city, address: b.address, shop_phone: b.phone, hours: b.hours, services: list(b.services), spot: b.spot, files: list(b.docs).length, has_id: b.id_photos === 2, reason: b.reason } };
  });

  route('POST', '/api/dealer-applications', { bodyLimit: 7 * 1024 * 1024 }, async ({ body, req, user, log }) => {
    const key = str(body.request_key, { min: 16, max: 60, name: 'Request key' });
    const sent = await byKey(key);
    if (sent) return answer(sent); // the same form, sent again after a lost connection
    agreed(body);
    const checkPhone = smsOn();
    if (!checkPhone) { await notRobot(req, body); throttle(clientIp(req)); }
    const owner = str(body.name, { min: 2, max: 80, name: 'Name' });
    const email = cleanEmail(body.email);
    let phone = str(body.phone, { min: 9, max: 20, name: 'Mobile number' });
    const mobile = lkMobile(phone);
    if (!mobile) throw bad('Please enter a valid mobile number');
    phone = `0${mobile}`;
    const s = shopOf(body);
    const p = await place(body, { phone });
    const id1 = card(body);
    // An agent can bring their own shop, or the shop of somebody else. Nobody earns anything for bringing a shop.
    const agent = user && user.role === 'agent' && user.status === 'active' ? user : null;
    const own = Boolean(agent && body.own === true);
    let by = agent && !own ? agent : null;
    const codeTyped = str(body.leader_code, { max: 20, name: 'Agent code' });
    if (!agent && codeTyped) { by = await getAgentByCode(codeTyped); if (!by) throw bad('This agent code is not valid. Check it, or leave it empty.'); }
    const open = await db.prepare(`SELECT b.id, d.name FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE d.owner_phone = ? AND b.district = ? AND b.state <> ALL(?)`).all(phone, p.district, OVER);
    const again = await byKey(key); // the first of two equal requests can be saved by now
    if (again) return answer(again);
    if (open.some((x) => plain(x.name) === plain(s.shop))) throw bad('We already have this shop. Please wait for our call.');
    let useCode = null;
    if (checkPhone) { if (!body.code) throw bad('Press "Send code" and enter the code from the SMS'); useCode = await checkPhoneCode(mobile, body.code); }
    const docs = await files(body);
    let id;
    try {
      id = await tx(async () => {
        if (useCode) await useCode();
        const d = await db.prepare('INSERT INTO dealers (name, kind, reg_no, owner_name, owner_phone, owner_email, owner_id) VALUES (?,?,?,?,?,?,?) RETURNING id').get(s.shop, s.kind, s.reg_no, owner, phone, email, own ? agent.id : null);
        await keepCard(d.id, id1);
        const b = await addBranch(d.id, p, { docs, agent_id: by && by.id, phone_ok: checkPhone, key, agreed_at: localNow() });
        await note(b, owner, 'state', { now: STATES.submitted });
        return b;
      });
    } catch (e) {
      const twin = e.code === '23505' && await byKey(key);
      if (twin) return answer(twin);
      throw e;
    }
    await log({ kind: 'users', who: owner, what: `${s.shop} in ${p.district} asked to become a dealer shop`, now: STATES.submitted });
    return { application: code('DA-', id), status: 'submitted' };
  });

  // The owner sends the missing details. The link works once: after this the office has it again. Phone and email stay as they were.
  route('POST', '/api/dealer-applications/fix', { bodyLimit: 7 * 1024 * 1024 }, async ({ body, log }) => {
    const h = hash(str(body.fix, { min: 20, max: 100, name: 'Link' }));
    const gone = () => new HttpError(404, 'This link does not work any more. Please contact the store.');
    const now = await db.prepare("SELECT (SELECT COUNT(*) FROM id_photos p WHERE p.dealer_id = b.dealer_id)::int AS photos, b.services, b.district, b.city, b.spot, b.hours, b.phone, d.kind FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.fix_hash = ? AND b.state = 'needs_info'").get(h);
    if (!now) throw gone();
    const s = shopOf(body, now.kind);
    const p = await place(body, { ...now, services: list(now.services) });
    const c = card(body, now.photos === 2);
    const docs = await files(body);
    const b = await tx(async () => {
      const x = await db.prepare("SELECT b.*, d.owner_name FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.fix_hash = ? AND b.state = 'needs_info' FOR UPDATE OF b").get(h);
      if (!x) throw gone();
      await db.prepare('UPDATE dealers SET name = ?, kind = ?, reg_no = ? WHERE id = ?').run(s.shop, s.kind, s.reg_no, x.dealer_id);
      await db.prepare(`UPDATE dealer_branches SET state = 'submitted', fix_hash = '', reason = '', docs_ok = 0, not_double = 0, district = ?, city = ?, address = ?, phone = ?, hours = ?, services = ?, spot = ?, docs = ? WHERE id = ?`)
        .run(p.district, p.city, p.address, p.phone, p.hours, p.services, p.spot, JSON.stringify([...list(x.docs), ...docs].slice(-6)), x.id);
      if (c) await keepCard(x.dealer_id, c);
      await note(x.id, x.owner_name, 'state', { old: STATES.needs_info, now: `Sent again with the details${c ? ' and the NIC' : ''}` });
      return x;
    });
    await log({ kind: 'users', who: b.owner_name, what: `${s.shop} sent the missing details of their dealer application`, old: STATES.needs_info, now: STATES.submitted });
    return { application: code('DA-', b.id), status: 'submitted' };
  });

  // ---------- the office ----------
  // Shops that could be the same one: the same registration number, owner's NIC or phone, or the same name in the same district. Other places of the same dealer are not doubles.
  const sameId = (b, x) => Boolean(b.nic_key && b.nic_key === x.nic_key);
  const doubles = (b, all) => all.filter((x) => x.dealer_id !== b.dealer_id && !OVER.includes(x.state) && (sameId(b, x) || (b.reg_no && plain(b.reg_no) === plain(x.reg_no))
    || [b.owner_phone, b.phone].some((p) => [x.owner_phone, x.phone].some((q) => normPhone(p) === normPhone(q))) || (b.district === x.district && plain(b.shop) === plain(x.shop))));
  // What is still missing before a place can be switched on.
  function missing(b, twins) {
    const out = [];
    for (const [k, label] of Object.entries(CHECKS)) if (!b[k] && !(k === 'not_double' && !twins.length)) out.push(label);
    if (!b.manager_id || b.manager_status !== 'active') out.push('Business Development Manager chosen');
    if (b.leader_id && b.leader_status !== 'active') out.push('An active Team Leader, or none');
    if (!list(b.services).length) out.push('Products chosen');
    return out;
  }
  const show = (b, all) => {
    const twins = doubles(b, all);
    const { fix_hash, request_key, public_code, nic, nic_key, id_photos, ...x } = b; // eslint-disable-line no-unused-vars
    return { ...x, has_id: id_photos === 2, nic_end: nic ? nic.slice(-4) : '', dealer: code('DL-', b.dealer_id), branch: code('BR-', b.id), application: code('DA-', b.id), shop_code: b.active_at ? public_code : '', link: b.active_at ? shopLink(public_code) : '', owner_agent: b.owner_role === 'agent' ? b.owner_login : '', services: list(b.services), docs: list(b.docs),
      doubles: twins.map((t) => ({ id: t.id, shop: t.shop, city: t.city, district: t.district, state: t.state, same_id: sameId(b, t) })), missing: missing(b, twins) };
  };
  const everything = () => db.prepare(`${ROW} ORDER BY b.id DESC`).all();
  const one = async (id) => { const all = await everything(); const b = all.find((x) => x.id === Number(id)); if (!b) throw new HttpError(404, 'Shop not found'); return show(b, all); };

  route('GET', '/api/admin/dealers', { role: 'admin' }, async () => {
    const [all, products, people] = await Promise.all([everything(), db.prepare('SELECT id, name, active FROM products ORDER BY active DESC, name').all(),
      db.prepare("SELECT id, name, agent_code AS code, level, parent_id, district FROM users WHERE role = 'agent' AND status = 'active' AND level IN (1, 2) ORDER BY name").all()]);
    return { sms: smsOn(), shops: all.map((b) => show(b, all)), kinds: KINDS, products, managers: people.filter((x) => x.level === 1), leaders: people.filter((x) => x.level === 2) };
  });
  route('GET', '/api/admin/dealers/:id/history', { role: 'admin' }, async ({ params }) => {
    await one(params.id);
    return db.prepare('SELECT id, kind, old_value, new_value, note, who, created_at FROM dealer_notes WHERE branch_id = ? ORDER BY id DESC LIMIT 200').all(Number(params.id));
  });

  // The identity card of the owner. The list shows only the last 4 letters of the number; this opens all of it, and writes down who opened it.
  route('GET', '/api/admin/dealers/:id/identity', { role: 'admin' }, async ({ params, log }) => {
    const b = await one(params.id);
    const c = await db.prepare('SELECT nic FROM dealer_ids WHERE dealer_id = ?').get(b.dealer_id);
    const photos = await db.prepare('SELECT side, data FROM id_photos WHERE dealer_id = ?').all(b.dealer_id);
    if (!c) throw new HttpError(404, 'We do not have the NIC of this owner');
    await log({ kind: 'users', what: `Opened the NIC of ${b.owner_name}, ${b.shop}` });
    return { $headers: { 'Cache-Control': 'no-store' }, nic: c.nic, ...Object.fromEntries(photos.map((x) => [x.side, x.data])) };
  });
  // The office adds or changes the card: for a shop from before we asked for it, or when the owner brings it.
  route('PUT', '/api/admin/dealers/:id/identity', { role: 'admin', bodyLimit: 4 * 1024 * 1024 }, async ({ params, body, user, log }) => {
    const c = card(body);
    const b = await tx(async () => {
      await db.prepare('SELECT id FROM dealer_branches WHERE id = ? FOR UPDATE').get(Number(params.id));
      const x = await one(params.id);
      if (OVER.includes(x.state)) throw bad(`This shop is ${STATES[x.state].toLowerCase()}`);
      if (x.id_ok && x.state === 'active') throw bad('The NIC of this active shop is checked already. Suspend the shop first.');
      await keepCard(x.dealer_id, c);
      await note(x.id, user.name, 'NIC of the owner', { old: x.nic_end ? `Ends with ${x.nic_end}` : 'None', now: `Ends with ${c.nic.slice(-4)}` });
      return x;
    });
    await log({ kind: 'users', what: `${b.shop}: NIC of the owner`, old: b.nic_end ? `Ends with ${b.nic_end}` : 'None', now: `Ends with ${c.nic.slice(-4)}` });
    return { ok: true };
  });

  // Another place of a dealer we already have. It goes through the same checks.
  route('POST', '/api/admin/dealers/:id/branches', { role: 'admin' }, async ({ params, body, user, log }) => {
    const b = await one(params.id);
    if (!['approved', 'active'].includes(b.state)) throw bad('Add a branch to an approved shop');
    const p = await place(body);
    const id = await tx(async () => {
      const n = await addBranch(b.dealer_id, p, { phone_ok: b.phone_ok });
      await note(n, user.name, 'state', { now: `${STATES.submitted}, added by the office` });
      return n;
    });
    await log({ kind: 'users', what: `Added a branch of ${b.shop} in ${p.district}`, now: STATES.submitted });
    return { id };
  });

  // The checklist, the people and the products of a place.
  route('PUT', '/api/admin/dealers/:id', { role: 'admin' }, async ({ params, body, user, log }) => {
    const id = Number(params.id);
    const text = str(body.note, { max: 1000, name: 'Note' });
    const done = await tx(async () => {
      await db.prepare('SELECT id FROM dealer_branches WHERE id = ? FOR UPDATE').get(id);
      const b = await one(id);
      if (OVER.includes(b.state)) throw bad(`This shop is ${STATES[b.state].toLowerCase()}`);
      const changes = [];
      const set = async (k, v, label, old, now) => { if (String(b[k] ?? '') === String(v ?? '')) return; b[k] = v; await db.prepare(`UPDATE dealer_branches SET ${k} = ? WHERE id = ?`).run(v, id); changes.push([label, old, now]); };
      if (body.id_ok !== undefined && Boolean(body.id_ok) !== Boolean(b.id_ok)) {
        if (body.id_ok && !b.has_id) throw bad('Add the NIC of the owner first');
        await db.prepare('UPDATE dealer_ids SET ok = ? WHERE dealer_id = ?').run(body.id_ok ? 1 : 0, b.dealer_id);
        changes.push([CHECKS.id_ok, b.id_ok ? 'Yes' : 'No', body.id_ok ? 'Yes' : 'No']);
      }
      for (const [k, label] of Object.entries(CHECKS)) if (k !== 'id_ok' && body[k] !== undefined) await set(k, body[k] ? 1 : 0, label, b[k] ? 'Yes' : 'No', body[k] ? 'Yes' : 'No');
      const person = async (k, level, label) => {
        if (body[k] === undefined) return;
        const pid = body[k] ? int(body[k], { min: 1, name: label }) : null;
        if (pid === b[k]) return; // somebody who was suspended later can stay until another one is chosen
        const u = pid && await db.prepare("SELECT id, name, parent_id FROM users WHERE id = ? AND role = 'agent' AND status = 'active' AND level = ?").get(pid, level);
        if (pid && !u) throw bad(`Choose an active ${label}`);
        await set(k, pid, label, b[k.replace('_id', '')] || 'Nobody', u ? u.name : 'Nobody');
      };
      await person('manager_id', 1, 'Business Development Manager');
      await person('leader_id', 2, 'Team Leader');
      if (b.leader_id && (body.manager_id !== undefined || body.leader_id !== undefined)) {
        const l = await db.prepare('SELECT parent_id FROM users WHERE id = ?').get(b.leader_id);
        if (!l || l.parent_id !== b.manager_id) throw bad('This Team Leader is in the team of another manager');
      }
      if (body.services !== undefined) {
        const names = new Map((await db.prepare('SELECT id, name FROM products').all()).map((x) => [x.id, x.name]));
        const ids = [...new Set((Array.isArray(body.services) ? body.services : []).map(Number))];
        if (!ids.length || ids.some((x) => !names.has(x))) throw bad('Choose at least one product from the list');
        const say = (a) => a.map((x) => names.get(x) || 'A deleted product').sort().join(', ');
        if ([...ids].sort().join() !== [...b.services].sort().join()) { await db.prepare('UPDATE dealer_branches SET services = ? WHERE id = ?').run(JSON.stringify(ids), id); changes.push(['Products', say(b.services), say(ids)]); }
      }
      if (!changes.length && !text) throw bad('Nothing is changed yet');
      let left = text;
      for (const [label, old, now] of changes) { await note(id, user.name, label, { old, now, note: left }); left = ''; }
      if (left) await note(id, user.name, 'note', { note: left });
      // An active shop must stay complete.
      const after = await one(id);
      if (b.state === 'active' && after.missing.length > b.missing.length) throw bad(`An active shop needs this: ${after.missing.join(', ')}. Suspend it first.`);
      return { b, changes };
    });
    for (const [label, old, now] of done.changes) await log({ kind: 'users', what: `${done.b.shop}, ${done.b.city}: ${label}`, old, now });
    return { ok: true };
  });

  // The form is short, so the office writes down the rest when it talks to the owner.
  route('PUT', '/api/admin/dealers/:id/details', { role: 'admin' }, async ({ params, body, user, log }) => {
    const id = Number(params.id);
    const kind = String(body.kind || '');
    if (!KINDS.includes(kind)) throw bad('Please choose the type of shop');
    const phone = str(body.phone, { min: 9, max: 20, name: 'Shop phone number' });
    if (normPhone(phone).length < 9) throw bad('Please enter a valid phone number for the shop');
    const want = { kind, phone, hours: str(body.hours, { max: 120, name: 'Opening hours' }), reg_no: str(body.reg_no, { max: 40, name: 'Business registration number' }) };
    if (body.city !== undefined) want.city = str(body.city, { min: 2, max: 60, name: 'City or town' });
    const LABEL = { city: 'City or town', kind: 'Type of shop', phone: 'Shop phone', hours: 'Opening hours', reg_no: 'Registration number' };
    const done = await tx(async () => {
      await db.prepare('SELECT id FROM dealer_branches WHERE id = ? FOR UPDATE').get(id);
      const b = await one(id);
      if (OVER.includes(b.state)) throw bad(`This shop is ${STATES[b.state].toLowerCase()}`);
      const changes = Object.keys(want).filter((k) => want[k] !== b[k]).map((k) => [LABEL[k], b[k] || 'Empty', want[k] || 'Empty']);
      if (!changes.length) throw bad('Nothing is changed yet');
      await db.prepare('UPDATE dealers SET kind = ?, reg_no = ? WHERE id = ?').run(want.kind, want.reg_no, b.dealer_id);
      await db.prepare('UPDATE dealer_branches SET phone = ?, hours = ?, city = ? WHERE id = ?').run(want.phone, want.hours, want.city || b.city, id);
      for (const [label, old, now] of changes) await note(id, user.name, label, { old, now });
      return { b, changes };
    });
    for (const [label, old, now] of done.changes) await log({ kind: 'users', what: `${done.b.shop}, ${done.b.city}: ${label}`, old, now });
    return { ok: true };
  });

  // Move a place to another state.
  route('POST', '/api/admin/dealers/:id/state', { role: 'admin' }, async ({ params, body, user, log }) => {
    const id = Number(params.id);
    const to = String(body.state || '');
    if (!Object.hasOwn(MOVES, to)) throw bad('Unknown action');
    const reason = str(body.reason, { max: 500, name: 'Reason' });
    if (MOVES[to].why && reason.length < 3) throw bad('Please write the reason');
    const key = to === 'needs_info' ? crypto.randomBytes(24).toString('base64url') : '';
    const b = await tx(async () => {
      await db.prepare('SELECT id FROM dealer_branches WHERE id = ? FOR UPDATE').get(id);
      const x = await one(id);
      if (!MOVES[to].from.includes(x.state)) throw new HttpError(409, `This shop is "${STATES[x.state]}" now. Open it again.`);
      if (to === 'approved' && x.doubles.length && !x.not_double) throw bad('Another shop looks the same. Check it and tick "Not a double of another shop" first.');
      if (to === 'active' && x.missing.length) throw bad(`Not ready yet: ${x.missing.join(', ')}`);
      await db.prepare(`UPDATE dealer_branches SET state = ?, reason = ?, fix_hash = ?${to === 'active' && !x.active_at ? `, active_at = ${NOW}` : ''} WHERE id = ?`).run(to, MOVES[to].why ? reason : '', key ? hash(key) : '', id);
      await note(id, user.name, 'state', { old: STATES[x.state], now: STATES[to], note: reason });
      // We do not keep the card of somebody we do not accept, unless another shop of theirs is still with us.
      if (to === 'rejected' && !await db.prepare("SELECT 1 FROM dealer_branches WHERE dealer_id = ? AND state <> 'rejected'").get(x.dealer_id)) {
        await db.prepare('DELETE FROM id_photos WHERE dealer_id = ?').run(x.dealer_id);
        if ((await db.prepare('DELETE FROM dealer_ids WHERE dealer_id = ?').run(x.dealer_id)).changes) await note(id, user.name, 'NIC of the owner', { old: `Ends with ${x.nic_end}`, now: 'Deleted' });
      }
      return x;
    });
    await log({ kind: 'users', what: `Dealer shop ${b.shop}, ${b.city}`, old: STATES[b.state], now: STATES[to], level: ['suspended', 'closed'].includes(to) ? 'warn' : '' });
    // The first time a shop is switched on, its owner gets a sign-in. When the email already has an account, the office decides (see /login below).
    let door = '';
    if (to === 'active' && !b.owner_id) {
      try { const u = await newLogin(b); if (u) { door = await newPasswordLink(u, 'invite'); await log({ kind: 'users', what: `Made a sign-in for the dealer shop ${b.shop}`, now: u.email }); } } catch (e) { console.error('Dealer sign-in:', e.message); }
    }
    const sent = await tell(to === 'active' ? await one(id) : b, to, reason, key, door, b.state);
    return { ok: true, state: to, ...sent };
  });

  // The QR of an active shop inside an email, and as a picture to save and print.
  function qrPart(b) {
    if (!b.link) return { html: '', text: [], files: undefined };
    return { html: mail.p('<b>Your shop QR</b><br>Customers scan this with their phone. Save the attached picture to print it.') + `<p style="margin:0 0 12px"><img src="cid:shop-qr" width="220" height="220" alt="QR code of ${mail.esc(b.shop)}" style="display:block;border:1px solid #e5e7eb;border-radius:12px"></p>` + mail.p(`Your shop link: <a href="${mail.esc(b.link)}">${mail.esc(b.link)}</a>`),
      text: ['', 'Your shop QR is attached as a picture. Customers scan it with their phone.', `Your shop link: ${b.link}`], files: [{ filename: `Shop-QR-${b.shop_code}.png`, content: qrPng(b.link), contentType: 'image/png', cid: 'shop-qr' }] };
  }

  // The owner gets everything by email and by SMS. say(name, link) gives the text; a name that would make the SMS cost more is left out.
  const text = async (b, say, link = '') => {
    if (!smsOn()) return null;
    if (!lkMobile(b.owner_phone)) return { sent: false, error: 'The owner has no Sri Lankan mobile number' };
    const end = link ? [`\n${link}`, `\n${noHttps(link)}`] : [''];
    const names = [...(plainSms(b.shop) ? [b.shop] : []), 'Your shop'];
    try { return await sendText(b.owner_phone, end.flatMap((l) => names.map((n) => `${say(n)}${l}`))); } catch (e) { console.error('Dealer SMS:', e.message); return { sent: false, error: 'The SMS could not be sent' }; }
  };
  const told = (em, sm) => ({ emailed: Boolean(em && em.sent), texted: Boolean(sm && sm.sent), email_error: em && !em.sent && mail.mailStatus().configured ? em.error : undefined, sms_error: sm && !sm.sent ? sm.error : undefined });

  async function tell(b, to, reason, key, door = '', was = '') {
    const store = await storeName();
    const link = key ? `${mail.siteUrl()}/register?shop=1&fix=${key}` : door || (to === 'active' && b.owner_id ? `${mail.siteUrl()}/dealer` : '');
    const label = key ? 'Send the details' : door ? 'Choose my password' : 'Open my shop page';
    const T = {
      needs_info: ['We need a few more details', `Thank you for asking to become a dealer shop. Before we can go on, we need this from you: ${reason}`],
      approved: ['Your shop is approved', `${b.shop} in ${b.city} is approved. We will call you about the training. After that we switch your shop on.`],
      rejected: ['Your dealer application', `We cannot accept ${b.shop} in ${b.city} as a dealer shop now. Reason: ${reason}`],
      active: was === 'suspended' ? ['Your shop is active again', `${b.shop} in ${b.city} is an active dealer shop again.`] : ['Your shop is an active dealer', `${b.shop} in ${b.city} is now an active dealer shop. Your QR code is below, and on your shop page.${door ? ` Choose your password first. The button works once, for 48 hours. Your sign-in email is ${b.owner_email}.` : ''}`],
      suspended: ['Your dealer shop is on hold', `${b.shop} in ${b.city} is on hold. Reason: ${reason}`],
      closed: ['Your dealer shop is closed', `${b.shop} in ${b.city} is closed as a dealer shop. Reason: ${reason}`],
    }[to];
    if (!T) return {};
    const rows = to === 'active' ? [['Dealer number', b.dealer], ['Branch number', b.branch], ['Shop code', b.shop_code]] : [];
    const qr = to === 'active' ? qrPart(b) : { html: '', text: [] };
    const SMS = {
      needs_info: (n) => `${n}: we need more details from you. Send them here:`,
      approved: (n) => `${n} is approved as a dealer shop. We will call you about the training.`,
      rejected: (n) => `${n}: we cannot accept it as a dealer shop now. The reason is in your email.`,
      active: (n) => (was === 'suspended' ? `${n} is an active dealer shop again.` : `${n} is now an active dealer shop.${door ? ' Choose a password (48 hours):' : link ? ' Your shop page:' : ''}`),
      suspended: (n) => `${n} is on hold as a dealer shop. The reason is in your email.`,
      closed: (n) => `${n} is closed as a dealer shop. The reason is in your email.`,
    }[to];
    const [em, sm] = await Promise.all([mail.sendMail({ to: b.owner_email, fromName: store, subject: `${T[0]} | ${store}`, attachments: qr.files,
      html: mail.layout(store, T[0], mail.p(`Dear ${mail.esc(b.owner_name)},`) + mail.p(mail.esc(T[1])) + (rows.length ? mail.details(rows) : '') + (link ? mail.button(link, label) : '') + qr.html),
      text: [`Dear ${b.owner_name},`, '', T[1], ...rows.map(([k, v]) => `${k}: ${v}`), ...(link ? ['', `${label}: ${link}`] : []), ...qr.text].join('\n') }), text(b, SMS, link)]);
    return told(em, sm);
  }

  // ---------- the owner's sign-in ----------
  // A sign-in for the owner of the business, for all its places. Nothing when the email already has an account.
  const newLogin = (b) => tx(async () => {
    const d = await db.prepare('SELECT owner_id FROM dealers WHERE id = ? FOR UPDATE').get(b.dealer_id);
    if (d.owner_id || await db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?)').get(b.owner_email)) return null;
    const u = await db.prepare("INSERT INTO users (role, name, email, phone, city, password_hash, status) VALUES ('dealer', ?, ?, ?, ?, ?, 'active') RETURNING *").get(b.owner_name, b.owner_email, b.owner_phone, b.city, hashPassword(crypto.randomBytes(24).toString('base64url')));
    await db.prepare('UPDATE dealers SET owner_id = ? WHERE id = ?').run(u.id, b.dealer_id);
    return u;
  });

  // Make the sign-in, send the link again, or correct the email. link: true = the account that already has this email belongs to the owner.
  route('POST', '/api/admin/dealers/:id/login', { role: 'admin' }, async ({ params, body, user, log }) => {
    let b = await one(params.id);
    if (!b.active_at) throw bad('Switch the shop on first');
    const email = body.email ? cleanEmail(body.email) : b.owner_email;
    if (email.toLowerCase() !== b.owner_email.toLowerCase()) {
      if (b.owner_role === 'agent') throw bad('This owner signs in as an agent. Change the email on the Agents page.');
      await tx(async () => {
        if (b.owner_id) {
          if (await db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?) AND id <> ?').get(email, b.owner_id)) throw bad('An account with this email already exists');
          await db.prepare("UPDATE users SET email = ? WHERE id = ? AND role = 'dealer'").run(email, b.owner_id);
          await db.prepare('DELETE FROM password_tokens WHERE user_id = ?').run(b.owner_id);
          await endSessions(b.owner_id);
        }
        await db.prepare(b.owner_id ? 'UPDATE dealers SET owner_email = ? WHERE owner_id = ?' : 'UPDATE dealers SET owner_email = ? WHERE id = ?').run(email, b.owner_id || b.dealer_id);
        await note(b.id, user.name, 'Email', { old: b.owner_email, now: email });
      });
      await log({ kind: 'users', what: `${b.shop}: email of the owner`, old: b.owner_email, now: email, level: 'warn' });
      b = await one(params.id);
    }
    if (!b.owner_id) {
      const other = await db.prepare('SELECT id, name, role, phone, agent_code, status FROM users WHERE lower(email) = lower(?)').get(email);
      if (other) {
        if (!['agent', 'dealer'].includes(other.role) || other.status !== 'active' || await isStaff(other.id)) throw bad('This email belongs to another account. Use another email.');
        if (body.link !== true) return { taken: { name: other.name, phone: other.phone, role: other.role, code: other.agent_code || '' } };
        await db.prepare('UPDATE dealers SET owner_id = ? WHERE id = ? AND owner_id IS NULL').run(other.id, b.dealer_id);
        await note(b.id, user.name, 'Sign-in', { now: `The account of ${other.name}` });
        await log({ kind: 'users', what: `${b.shop} opens with the account of ${other.name}`, now: email, level: 'warn' });
        return { ok: true, linked: true };
      }
      if (!await newLogin(b)) throw new HttpError(409, 'Somebody changed this shop just now. Open it again.');
      await note(b.id, user.name, 'Sign-in', { now: email });
      await log({ kind: 'users', what: `Made a sign-in for the dealer shop ${b.shop}`, now: email });
      b = await one(params.id);
    }
    if (b.owner_role !== 'dealer') throw bad('This owner already signs in as an agent');
    const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(b.owner_id);
    const link = await newPasswordLink(u, 'invite');
    const store = await storeName();
    const say = `Choose a password for your shop page. The button works once, for 48 hours. Your sign-in email is ${u.email}.`;
    const qr = qrPart(b.state === 'active' ? b : {});
    const [em, sm] = await Promise.all([mail.sendMail({ to: u.email, fromName: store, subject: `Your sign-in for ${b.shop} | ${store}`, attachments: qr.files, html: mail.layout(store, 'Your shop page', mail.p(`Dear ${mail.esc(u.name)},`) + mail.p(mail.esc(say)) + mail.button(link, 'Choose my password') + qr.html), text: [`Dear ${u.name},`, '', say, '', `Choose my password: ${link}`, ...qr.text].join('\n') }), text(b, (n) => `${n}: choose a password for your shop page (48 hours):`, link)]);
    const out = told(em, sm);
    return { ok: true, ...out, link: out.emailed || out.texted ? undefined : link };
  });

  // A new code when somebody misuses the old one. The old one stops at once, and every printed QR has to be printed again.
  route('POST', '/api/admin/dealers/:id/code', { role: 'admin' }, async ({ params, body, user, log }) => {
    const id = Number(params.id);
    const reason = str(body.reason, { min: 3, max: 500, name: 'Reason' });
    const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const r = await tx(async () => {
      await db.prepare('SELECT id FROM dealer_branches WHERE id = ? FOR UPDATE').get(id);
      const b = await one(id);
      if (!['active', 'suspended'].includes(b.state)) throw bad('Only an active or suspended shop has a code');
      const fresh = `${code('ST', id)}${Array.from({ length: 4 }, () => letters[crypto.randomInt(letters.length)]).join('')}`;
      await db.prepare('INSERT INTO dealer_codes (code, branch_id, reason) VALUES (?,?,?)').run(b.shop_code, id, reason);
      if (await db.prepare('SELECT 1 FROM dealer_codes WHERE code = ?').get(fresh)) throw new HttpError(409, 'Please try again');
      await db.prepare('UPDATE dealer_branches SET public_code = ? WHERE id = ?').run(fresh, id);
      await db.prepare('DELETE FROM shop_sessions WHERE branch_id = ?').run(id);
      await note(id, user.name, 'Shop code', { old: b.shop_code, now: fresh, note: reason });
      return { b, fresh };
    });
    await log({ kind: 'users', what: `New shop code for ${r.b.shop}, ${r.b.city}`, old: r.b.shop_code, now: r.fresh, level: 'warn' });
    return { code: r.fresh };
  });

  // ---------- the owner's own page ----------
  const owns = async (userId) => !!(await db.prepare('SELECT 1 FROM dealers WHERE owner_id = ?').get(userId));
  route('GET', '/api/dealer/home', { role: 'any' }, async ({ user }) => {
    const s = await scope(user);
    const rows = await db.prepare(`SELECT b.id, b.dealer_id, b.state, b.reason, b.district, b.city, b.address, b.phone, b.hours, b.services, b.public_code, b.active_at, b.created_at, d.name AS shop, m.name AS manager, m.phone AS manager_phone,
        (SELECT COUNT(*) FROM dealer_visits v WHERE v.branch_id = b.id) AS visits, (SELECT COUNT(*) FROM dealer_visits v WHERE v.branch_id = b.id AND v.created_at >= ${sqlTime.daysAgo(6)}) AS visits_week,
        (SELECT COUNT(*) FROM demos v WHERE v.branch_id = b.id AND v.state = 'new') AS demos_new, (SELECT COUNT(*) FROM demos v WHERE v.branch_id = b.id AND v.state = 'booked') AS demos_booked,
        (SELECT COUNT(*) FROM wa_clicks v WHERE v.branch_id = b.id) AS whatsapp, (SELECT COUNT(*) FROM shop_customers v WHERE v.branch_id = b.id AND v.state IN ('open', 'review')) AS customers,
        (SELECT COUNT(*) FROM shop_customers v WHERE v.branch_id = b.id AND v.state IN ('open', 'review') AND v.next_at <> '' AND v.next_at <= ?) AS customers_due
      FROM dealers d JOIN dealer_branches b ON b.dealer_id = d.id LEFT JOIN users m ON m.id = b.manager_id AND m.status = 'active' WHERE ${s.where} ORDER BY b.id`).all(localNow().slice(0, 10), s.arg);
    // The code is shown only while it works, so nobody prints a QR that does not open.
    return { shops: rows.map(({ public_code, services: sells, ...b }) => ({ ...b, services: list(sells), dealer: b.active_at ? code('DL-', b.dealer_id) : '', branch: b.active_at ? code('BR-', b.id) : '', application: code('DA-', b.id),
      ...(b.state === 'active' ? { code: public_code, link: shopLink(public_code) } : {}) })) };
  });

  // ---------- customers: the shop of this phone ----------
  // The cookie is a random key. What a customer sees of a shop: its name and place.
  const COOKIE = 'shop';
  const SHOP_DAYS = 30;
  const cookie = (v, days) => `${COOKIE}=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${days * 86400}${cookieSecure ? '; Secure' : ''}`;
  const tokenOf = (req) => { const t = parseCookies(req)[COOKIE] || ''; return /^[\w-]{32}$/.test(t) ? t : ''; };
  const SEEN = 'SELECT b.id, b.public_code, d.name AS shop, b.city, b.district FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id';
  const seen = (b) => ({ shop: b.shop, city: b.city, district: b.district });
  const forget = async (req) => { const t = tokenOf(req); if (t) await db.prepare('DELETE FROM shop_sessions WHERE token_hash = ?').run(hash(t)); return { 'Set-Cookie': cookie('', 0) }; };
  // The short number a customer's WhatsApp message carries: the code of the shop, and 4 letters of this phone.
  const refOf = (b, token) => `${b.public_code}-${hash(`ref:${token}`).slice(0, 4).toUpperCase()}`;
  // The active shop this customer came from, or null. The order uses this (shop-sales.js).
  const shopOfVisitor = async (req) => { const t = tokenOf(req); return (t && await db.prepare(`${SEEN} JOIN shop_sessions s ON s.branch_id = b.id WHERE s.token_hash = ? AND s.expires_at > ? AND b.state = 'active'`).get(hash(t), Date.now())) || null; };

  // For a WhatsApp click (walkins.js).
  const visitorOf = async (req) => { const b = await shopOfVisitor(req); return b && { branch_id: b.id, key: hash(`visit:${tokenOf(req)}`), ref: refOf(b, tokenOf(req)) }; };

  route('GET', '/api/shop', async ({ req }) => {
    const b = await shopOfVisitor(req);
    return b ? { shop: { ...seen(b), ref: refOf(b, tokenOf(req)), sells: await canSell(b.id) } } : { $headers: await forget(req), shop: null };
  });
  route('DELETE', '/api/shop', async ({ req }) => ({ $headers: await forget(req), shop: null }));
  route('POST', '/api/shop', async ({ body, req }) => {
    const c = str(body.code, { max: 40, name: 'Shop code' }).toUpperCase();
    const b = c && await db.prepare(`${SEEN} WHERE b.public_code = ? AND b.state = 'active'`).get(c);
    // A wrong or stopped code also ends the shop from before, so a sale never goes to a shop the customer did not choose.
    if (!b) return { $headers: await forget(req), shop: null, gone: true };
    const before = await shopOfVisitor(req);
    if (before && before.id !== b.id && body.change !== true) return { ask: true, shop: seen(b), now: { ...seen(before), ref: refOf(before, tokenOf(req)) } };
    const token = tokenOf(req) || crypto.randomBytes(24).toString('base64url');
    await db.prepare('DELETE FROM shop_sessions WHERE expires_at < ?').run(Date.now());
    await db.prepare('INSERT INTO shop_sessions (token_hash, branch_id, expires_at) VALUES (?,?,?) ON CONFLICT (token_hash) DO UPDATE SET branch_id = EXCLUDED.branch_id, expires_at = EXCLUDED.expires_at').run(hash(token), b.id, Date.now() + SHOP_DAYS * 86400000);
    await db.prepare('INSERT INTO dealer_visits (branch_id, visitor) VALUES (?,?) ON CONFLICT (branch_id, visitor) DO NOTHING').run(b.id, hash(`visit:${token}`));
    return { $headers: { 'Set-Cookie': cookie(token, SHOP_DAYS) }, shop: { ...seen(b), ref: refOf(b, token) } };
  });

  // Find a dealer: only active shops, and only what is on their sign anyway.
  route('GET', '/api/dealers', async () => {
    const names = new Map((await services()).map((x) => [x.id, x.name]));
    const rows = await db.prepare("SELECT b.id, d.name AS shop, d.kind, b.city, b.district, b.address, b.phone, b.hours, b.services, b.spot FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.state = 'active' ORDER BY d.name, b.city").all();
    return { shops: rows.map((b) => ({ ...b, services: list(b.services).filter((x) => names.has(x)) })), services: [...names].map(([id, name]) => ({ id, name })) };
  });

  // For the bell: new ones, the ones being checked, and active shops whose manager is gone.
  const toCheck = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM dealer_branches b LEFT JOIN users m ON m.id = b.manager_id WHERE b.state IN ('submitted', 'review') OR (b.state = 'active' AND (m.id IS NULL OR m.status <> 'active'))`).get()).n;
  return { toCheck, owns, shopOfVisitor, visitorOf };
};
