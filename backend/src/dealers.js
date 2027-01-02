'use strict';
// Dealer shops (V5): a shop asks to become a dealer, the office checks it, and only then it is switched on.
// dealers = the business and its owner. dealer_branches = its places. Every place has its own state, people and shop code.
//   submitted -> review -> approved -> active, or needs_info (the owner corrects it with a link from the email) or rejected.
//   An approved place is not public. It becomes active when the whole checklist is done. active -> suspended or closed.
// A dealer is not a member of an agent team, so the places of a team are not touched.
const crypto = require('node:crypto');
const { db, tx, sqlTime } = require('./db');
const { NOW } = sqlTime;

const STATES = { submitted: 'New', review: 'Checking', needs_info: 'Waiting for details', approved: 'Approved', rejected: 'Rejected', active: 'Active', suspended: 'Suspended', closed: 'Closed' };
// What the office can do in each state, and where it leads. why = a reason has to be written.
const MOVES = {
  review: { from: ['submitted', 'needs_info', 'rejected'] },
  needs_info: { from: ['submitted', 'review'], why: true },
  approved: { from: ['submitted', 'review'] },
  rejected: { from: ['submitted', 'review', 'needs_info', 'approved'], why: true },
  active: { from: ['approved', 'suspended'] },
  suspended: { from: ['active'], why: true },
  closed: { from: ['approved', 'active', 'suspended'], why: true },
};
const OVER = ['rejected', 'closed'];
const KINDS = ['Computer and CCTV', 'Mobile phones', 'Electronics', 'Communication and printing', 'Bookshop', 'Other'];
const CHECKS = { phone_ok: 'Mobile number checked', docs_ok: 'Shop documents checked', not_double: 'Not a double of another shop', trained: 'Training done' };
const code = (prefix, id) => `${prefix}${String(id).padStart(3, '0')}`;
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const list = (t) => { try { const x = JSON.parse(t); return Array.isArray(x) ? x : []; } catch { return []; } };
const plain = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

module.exports = ({ route, HttpError, bad, str, int, cleanDistrict, cleanEmail, localNow, normPhone, lkMobile, agreed, notRobot, throttle, clientIp, smsOn, checkPhoneCode, saveFile, getAgentByCode, mail, storeName }) => {
  const note = (id, who, kind, o = {}) => db.prepare('INSERT INTO dealer_notes (branch_id, kind, old_value, new_value, note, who) VALUES (?,?,?,?,?,?)').run(id, kind, o.old || '', o.now || '', o.note || '', who);
  const services = () => db.prepare('SELECT id, name FROM products WHERE active = 1 ORDER BY name').all();
  const ROW = `SELECT b.*, d.name AS shop, d.kind, d.reg_no, d.owner_name, d.owner_phone, d.owner_email, d.owner_id,
      o.name AS owner_agent, o.agent_code AS owner_code, a.name AS agent, a.agent_code AS agent_code, m.name AS manager, m.agent_code AS manager_code, m.status AS manager_status, l.name AS leader, l.agent_code AS leader_code, l.status AS leader_status
    FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id LEFT JOIN users o ON o.id = d.owner_id LEFT JOIN users a ON a.id = b.agent_id
    LEFT JOIN users m ON m.id = b.manager_id LEFT JOIN users l ON l.id = b.leader_id`;

  // The details of a place, from the public form or the office.
  async function place(body) {
    const district = cleanDistrict(body.district);
    if (!district) throw bad('Please choose the district of the shop');
    const phone = str(body.shop_phone, { min: 9, max: 20, name: 'Shop phone number' });
    if (normPhone(phone).length < 9) throw bad('Please enter a valid phone number for the shop');
    const known = new Set((await services()).map((x) => x.id));
    const picked = [...new Set((Array.isArray(body.services) ? body.services : []).map(Number))];
    if (!picked.length) throw bad('Choose at least one product you want to sell');
    if (picked.some((x) => !known.has(x))) throw bad('Please choose the products from the list');
    let spot = '';
    if (body.spot) {
      const m = /^(-?\d{1,3}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(String(body.spot).trim());
      if (!m || +m[1] < 5.7 || +m[1] > 10 || +m[2] < 79.3 || +m[2] > 82.1) throw bad('The place on the map is not in Sri Lanka');
      spot = `${(+m[1]).toFixed(5)},${(+m[2]).toFixed(5)}`;
    }
    return { district, city: str(body.city, { min: 2, max: 60, name: 'City or town' }), address: str(body.address, { min: 5, max: 200, name: 'Address' }), phone, hours: str(body.hours, { max: 120, name: 'Opening hours' }), services: JSON.stringify(picked), spot };
  }
  const shopOf = (body) => {
    const kind = String(body.kind || '');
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
    return { ...out, fix: { shop: b.shop, kind: b.kind, reg_no: b.reg_no, name: b.owner_name, phone: b.owner_phone, email: b.owner_email, district: b.district, city: b.city, address: b.address, shop_phone: b.phone, hours: b.hours, services: list(b.services), spot: b.spot, files: list(b.docs).length, reason: b.reason } };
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
    const p = await place(body);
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
    if (!await db.prepare("SELECT 1 FROM dealer_branches WHERE fix_hash = ? AND state = 'needs_info'").get(h)) throw gone();
    const s = shopOf(body);
    const p = await place(body);
    const docs = await files(body);
    const b = await tx(async () => {
      const x = await db.prepare("SELECT b.*, d.owner_name FROM dealer_branches b JOIN dealers d ON d.id = b.dealer_id WHERE b.fix_hash = ? AND b.state = 'needs_info' FOR UPDATE OF b").get(h);
      if (!x) throw gone();
      await db.prepare('UPDATE dealers SET name = ?, kind = ?, reg_no = ? WHERE id = ?').run(s.shop, s.kind, s.reg_no, x.dealer_id);
      await db.prepare(`UPDATE dealer_branches SET state = 'submitted', fix_hash = '', reason = '', docs_ok = 0, not_double = 0, district = ?, city = ?, address = ?, phone = ?, hours = ?, services = ?, spot = ?, docs = ? WHERE id = ?`)
        .run(p.district, p.city, p.address, p.phone, p.hours, p.services, p.spot, JSON.stringify([...list(x.docs), ...docs].slice(-6)), x.id);
      await note(x.id, x.owner_name, 'state', { old: STATES.needs_info, now: 'Sent again with the details' });
      return x;
    });
    await log({ kind: 'users', who: b.owner_name, what: `${s.shop} sent the missing details of their dealer application`, old: STATES.needs_info, now: STATES.submitted });
    return { application: code('DA-', b.id), status: 'submitted' };
  });

  // ---------- the office ----------
  // Shops that could be the same one: the same registration number or phone, or the same name in the same district. Other places of the same dealer are not doubles.
  const doubles = (b, all) => all.filter((x) => x.dealer_id !== b.dealer_id && !OVER.includes(x.state) && ((b.reg_no && plain(b.reg_no) === plain(x.reg_no))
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
    const { fix_hash, request_key, public_code, ...x } = b; // eslint-disable-line no-unused-vars
    return { ...x, dealer: code('DL-', b.dealer_id), branch: code('BR-', b.id), application: code('DA-', b.id), shop_code: b.active_at ? public_code : '', services: list(b.services), docs: list(b.docs),
      doubles: twins.map((t) => ({ id: t.id, shop: t.shop, city: t.city, district: t.district, state: t.state })), missing: missing(b, twins) };
  };
  const everything = () => db.prepare(`${ROW} ORDER BY b.id DESC`).all();
  const one = async (id) => { const all = await everything(); const b = all.find((x) => x.id === Number(id)); if (!b) throw new HttpError(404, 'Shop not found'); return show(b, all); };

  route('GET', '/api/admin/dealers', { role: 'admin' }, async () => {
    const [all, products, people] = await Promise.all([everything(), db.prepare('SELECT id, name, active FROM products ORDER BY active DESC, name').all(),
      db.prepare("SELECT id, name, agent_code AS code, level, parent_id, district FROM users WHERE role = 'agent' AND status = 'active' AND level IN (1, 2) ORDER BY name").all()]);
    return { shops: all.map((b) => show(b, all)), kinds: KINDS, products, managers: people.filter((x) => x.level === 1), leaders: people.filter((x) => x.level === 2) };
  });
  route('GET', '/api/admin/dealers/:id/history', { role: 'admin' }, async ({ params }) => {
    await one(params.id);
    return db.prepare('SELECT id, kind, old_value, new_value, note, who, created_at FROM dealer_notes WHERE branch_id = ? ORDER BY id DESC LIMIT 200').all(Number(params.id));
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
      for (const [k, label] of Object.entries(CHECKS)) if (body[k] !== undefined) await set(k, body[k] ? 1 : 0, label, b[k] ? 'Yes' : 'No', body[k] ? 'Yes' : 'No');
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
      return x;
    });
    await log({ kind: 'users', what: `Dealer shop ${b.shop}, ${b.city}`, old: STATES[b.state], now: STATES[to], level: ['suspended', 'closed'].includes(to) ? 'warn' : '' });
    const sent = await tell(b, to, reason, key);
    return { ok: true, state: to, emailed: Boolean(sent && sent.sent), email_error: sent && !sent.sent && mail.mailStatus().configured ? sent.error : undefined };
  });

  async function tell(b, to, reason, key) {
    const store = await storeName();
    const link = key ? `${mail.siteUrl()}/register?shop=1&fix=${key}` : '';
    const T = {
      needs_info: ['We need a few more details', `Thank you for asking to become a dealer shop. Before we can go on, we need this from you: ${reason}`],
      approved: ['Your shop is approved', `${b.shop} in ${b.city} is approved. We will call you about the training. After that we switch your shop on.`],
      rejected: ['Your dealer application', `We cannot accept ${b.shop} in ${b.city} as a dealer shop now. Reason: ${reason}`],
      active: b.state === 'suspended' ? ['Your shop is active again', `${b.shop} in ${b.city} is an active dealer shop again.`] : ['Your shop is an active dealer', `${b.shop} in ${b.city} is now an active dealer shop.`],
      suspended: ['Your dealer shop is on hold', `${b.shop} in ${b.city} is on hold. Reason: ${reason}`],
      closed: ['Your dealer shop is closed', `${b.shop} in ${b.city} is closed as a dealer shop. Reason: ${reason}`],
    }[to];
    if (!T) return null;
    const rows = to === 'active' ? [['Dealer number', b.dealer], ['Branch number', b.branch]] : [];
    return mail.sendMail({ to: b.owner_email, fromName: store, subject: `${T[0]} | ${store}`,
      html: mail.layout(store, T[0], mail.p(`Dear ${mail.esc(b.owner_name)},`) + mail.p(mail.esc(T[1])) + (rows.length ? mail.details(rows) : '') + (link ? mail.button(link, 'Send the details') : '')),
      text: [`Dear ${b.owner_name},`, '', T[1], ...rows.map(([k, v]) => `${k}: ${v}`), ...(link ? ['', `Send the details: ${link}`] : [])].join('\n') });
  }

  // For the bell: new ones, the ones being checked, and active shops whose manager is gone.
  const toCheck = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM dealer_branches b LEFT JOIN users m ON m.id = b.manager_id WHERE b.state IN ('submitted', 'review') OR (b.state = 'active' AND (m.id IS NULL OR m.status <> 'active'))`).get()).n;
  return { toCheck };
};
