'use strict';
/*
 * Wipes all shop data (store settings are kept) and loads sample data:
 *   - 1 admin
 *   - 12 sample products from backend/src/catalog.js (software, websites, downloads)
 *   - the demo video (../platform-demo.mp4, if present) on the Business Website product
 *   - Agent 1 (Kamal) with 10 Business Agents, each of whom has 5 Sales Partners
 *   - Agent 2 (Nimali) with 2 Business Agents
 * Every login has a fixed password. They are all written to LOGINS.txt.
 * Agent codes come from the email, so every database loaded with this script gets the same codes.
 *
 * Works on the built-in database and on Supabase (DATABASE_URL in .env).
 *   Built-in database: stop the server first, then run   node backend/seed-demo.js
 *   Online database:   node backend/seed-demo.js --yes   (it deletes everything in that database)
 */
const fs = require('node:fs');
const path = require('node:path');

process.env.SKIP_SEED = '1';
const { db, tx, init, close, TABLES, hashPassword, defaultSettings } = require('./src/db');
const { saveFile, UPLOAD_DIR: UPLOADS } = require('./src/storage');
const testSite = require('./src/test-site');
const { PRODUCTS, addProducts } = require('./src/catalog');

const ROOT = path.join(__dirname, '..');
const LOGINS_FILE = process.env.LOGINS_FILE || path.join(ROOT, 'LOGINS.txt');

const { ADMIN, sampleAgents, loginsText } = require('./src/sample-team');

// The same email always gets the same 6-character agent code.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const codeFor = (email, salt = '') => [...require('node:crypto').createHash('sha256').update(email + salt).digest()].slice(0, 6)
  .map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');

(async () => {
  if (process.env.DATABASE_URL && !process.argv.includes('--yes')) {
    console.error('\n  This deletes EVERYTHING in the online database (DATABASE_URL). Run again with --yes to continue.\n');
    process.exit(1);
  }
  try {
    await init();
  } catch (e) {
    console.error(`\n  Could not open the database (${e.message}).\n  If the server is running on the built-in database, stop it (Ctrl+C) and run this again.\n`);
    process.exit(1);
  }

  // A shop that is in use is never wiped, not even with --yes.
  if (process.env.DATABASE_URL && !testSite.on() && (await db.prepare('SELECT 1 FROM orders LIMIT 1').get())) {
    console.error('\n  This online database has orders in it, so it is a real shop. Nothing was changed.\n');
    await close();
    process.exit(1);
  }

  // ---- wipe (store settings such as bank details are kept)
  await db.exec(`TRUNCATE ${TABLES.filter((t) => t !== 'settings').join(', ')} RESTART IDENTITY CASCADE`);
  if (!process.env.SUPABASE_URL && fs.existsSync(UPLOADS)) for (const f of fs.readdirSync(UPLOADS)) fs.rmSync(path.join(UPLOADS, f), { recursive: true, force: true });
  fs.rmSync(path.join(ROOT, 'ADMIN_LOGIN.txt'), { force: true });
  await defaultSettings();

  const insUser = db.prepare(`INSERT INTO users (role, name, email, phone, city, password_hash, status, agent_code, parent_id, level)
    VALUES (?,?,?,?,?,?, 'active', ?, ?, ?)`);
  const logins = [];
  const usedCodes = new Set();
  async function addUser(role, u, parentId = null, level = 1, label = '') {
    let code = null;
    if (role === 'agent') {
      for (let salt = 0; !code || usedCodes.has(code); salt++) code = codeFor(u.email, salt ? String(salt) : '');
      usedCodes.add(code);
    }
    const id = Number((await insUser.run(role, u.name, u.email, u.phone || '', u.city || '', hashPassword(u.password), code, parentId, role === 'agent' ? level : 1)).lastInsertRowid);
    logins.push({ label, name: u.name, email: u.email, password: u.password, code });
    return id;
  }

  await tx(async () => {
    // ---- users
    await addUser('admin', ADMIN, null, 1, 'Admin');
    const ids = new Map();
    for (const u of sampleAgents()) ids.set(u.email, await addUser('agent', u, u.parent ? ids.get(u.parent) : null, u.level, u.label));

    // ---- products: the 12 sample items in backend/src/catalog.js (with 10 sample keys per plan)
    await addProducts(db, PRODUCTS);
  });

  // ---------------------------------------------------------------- demo video
  // If the demo video sits in Downloads, attach it to Business Website so its page plays it.
  const DEMO_VIDEO = path.join(ROOT, '..', 'platform-demo.mp4');
  if (fs.existsSync(DEMO_VIDEO) && fs.statSync(DEMO_VIDEO).size < 60 * 1024 * 1024) {
    const url = await saveFile('platform-demo.mp4', fs.readFileSync(DEMO_VIDEO), 'video/mp4');
    await db.prepare("UPDATE products SET video = ? WHERE name = 'Business Website'").run(url);
  }

  // ---------------------------------------------------------------- LOGINS.txt
  fs.writeFileSync(LOGINS_FILE, loginsText(logins, [`Products (${PRODUCTS.length}): ${PRODUCTS.map((p) => p.name).join(', ')}.`,
    'Software and download plans have 10 sample keys / links each (replace them with real ones).', '']));
  await close();

  const agents = logins.filter((l) => l.code).length;
  console.log(`\n  Done. 1 admin, ${agents} agents, ${PRODUCTS.length} products.\n  Logins written to ${LOGINS_FILE}\n  Start the server: npm start\n`);
})().catch((e) => { console.error(e); process.exit(1); });
