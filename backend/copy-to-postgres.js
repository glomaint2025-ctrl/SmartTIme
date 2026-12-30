'use strict';
/*
 * One-time copy of the old SQLite data (data/shop.db) into the Postgres database:
 *   - Supabase, when DATABASE_URL is set in .env
 *   - otherwise the built-in database in data/pg (stop the server first)
 * Copies every agent, product, plan, key, order, payout and setting with the same ids.
 * With SUPABASE_URL + SUPABASE_SERVICE_KEY set, files in uploads/ are copied to Supabase Storage and their links updated.
 *
 *   node backend/copy-to-postgres.js            (only into an empty database)
 *   node backend/copy-to-postgres.js --force    (deletes what is in the target first)
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

process.env.SKIP_SEED = '1';
const { db, tx, init, close, TABLES, LEDGER_FILL, DATA_DIR } = require('./src/db');
const { saveFile, storageOnline, UPLOAD_DIR } = require('./src/storage');

const SRC = path.join(DATA_DIR, 'shop.db');
// Parents before children, so foreign keys are satisfied.
const ORDER = ['users', 'categories', 'products', 'plans', 'agent_overrides', 'orders', 'order_items', 'license_keys', 'payouts', 'settings', 'order_commissions'];

(async () => {
  if (!fs.existsSync(SRC)) { console.error(`\n  No old database found at ${SRC}\n`); process.exit(1); }
  const src = new DatabaseSync(SRC, { readOnly: true });
  try { await init(); } catch (e) {
    console.error(`\n  Could not open the target database (${e.message}).\n  If the server is running on the built-in database, stop it (Ctrl+C) and run this again.\n`);
    process.exit(1);
  }
  const target = process.env.DATABASE_URL ? 'online database (DATABASE_URL)' : 'built-in database (data/pg)';
  const has = await db.prepare('SELECT COUNT(*) n FROM users').get();
  if (has.n && !process.argv.includes('--force')) {
    console.error(`\n  The ${target} already has ${has.n} users. Run with --force to replace everything in it.\n`);
    await close(); process.exit(1);
  }

  const counts = {};
  await tx(async () => {
    await db.exec(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
    for (const t of ORDER) {
      const pgCols = (await db.prepare('SELECT column_name FROM information_schema.columns WHERE table_name = ? AND table_schema = current_schema()').all(t)).map((r) => r.column_name);
      const srcCols = src.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((r) => r.name);
      const cols = srcCols.filter((c) => pgCols.includes(c));
      let rows = src.prepare(`SELECT ${cols.join(', ')} FROM ${t}${srcCols.includes('id') ? ' ORDER BY id' : ''}`).all();
      // Users point at other users (their team leader): insert without the link, then set it.
      const later = t === 'users' ? rows.map((r) => [r.id, r.parent_id]).filter(([, p]) => p) : [];
      if (t === 'users') rows = rows.map((r) => ({ ...r, parent_id: null }));
      for (let i = 0; i < rows.length; i += 200) {
        const part = rows.slice(i, i + 200);
        await db.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES ${part.map(() => `(${cols.map(() => '?').join(',')})`).join(',')}`)
          .run(...part.flatMap((r) => cols.map((c) => r[c])));
      }
      for (const [id, p] of later) await db.prepare('UPDATE users SET parent_id = ? WHERE id = ?').run(p, id);
      if (pgCols.includes('id')) await db.exec(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 1), (SELECT COUNT(*) > 0 FROM ${t}))`);
      counts[t] = rows.length;
    }
    await db.exec(LEDGER_FILL); // the old shop had no commission ledger
  });
  console.log(`\n  Copied into the ${target}:`);
  for (const [t, n] of Object.entries(counts)) console.log(`    ${t.padEnd(18)} ${n}`);

  // Uploaded files: move them to Supabase Storage and point the links there.
  const upDir = UPLOAD_DIR;
  if (storageOnline && fs.existsSync(upDir)) {
    const files = fs.readdirSync(upDir).filter((f) => fs.statSync(path.join(upDir, f)).isFile());
    const types = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
    for (const f of files) {
      const ct = types[path.extname(f).toLowerCase()];
      if (!ct) continue;
      const url = await saveFile(f, fs.readFileSync(path.join(upDir, f)), ct);
      const old = `/uploads/${f}`;
      await db.prepare('UPDATE products SET video = ? WHERE video = ?').run(url, old);
      await db.prepare('UPDATE products SET images = replace(images, ?, ?) WHERE images LIKE ?').run(JSON.stringify(old).slice(1, -1), url, `%${old}%`);
      await db.prepare('UPDATE orders SET slip = ? WHERE slip = ?').run(url, old);
      await db.prepare('UPDATE order_items SET image = ? WHERE image = ?').run(url, old);
      console.log(`    uploaded ${f}`);
    }
  }
  await close();
  console.log('\n  Done. Start the server with: npm start\n');
})().catch(async (e) => { console.error(e); await close(); process.exit(1); });
