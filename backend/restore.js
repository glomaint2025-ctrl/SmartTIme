'use strict';
/*
 * Open a SmartTime backup file (.stbackup) on this PC.
 *
 *   npm run restore-test -- <file>      Test: puts the backup into a new, empty database in a temporary folder on this PC,
 *                                       compares every row, shows what is in it, and deletes the folder. The live shop is not touched.
 *   npm run restore -- <file>           After an accident: fills a NEW, empty online database. Its address must be in RESTORE_DATABASE_URL.
 *                                       A database that already has people or orders in it is refused, and DATABASE_URL is never used.
 *                                       Photos in the file go there too, or to RESTORE_SUPABASE_URL + RESTORE_SUPABASE_KEY when those are set.
 *
 * The backup key is asked for, or read from BACKUP_KEY.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const real = process.argv.includes('--into-new-database');
const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
const stop = (msg) => { console.error(`\n  ${msg}\n`); process.exit(1); };
if (!file || !fs.existsSync(file)) stop(file ? `File not found: ${file}` : `Give the backup file: npm run ${real ? 'restore' : 'restore-test'} -- ~/Downloads/smarttime-....stbackup`);

// Set before db.js reads .env (which keeps what is already set): the live database and the live photos can't be reached from here.
const target = real ? String(process.env.RESTORE_DATABASE_URL || '').trim() : '';
if (real && !/^postgres(ql)?:\/\//.test(target)) stop('Put the address of the NEW, empty database in RESTORE_DATABASE_URL first.');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'smarttime-restore-'));
Object.assign(process.env, { DATABASE_URL: target, POSTGRES_URL: '', VERCEL: '', SKIP_SEED: '1', SHOP_DATA_DIR: temp, LOCAL_PG_PORT: '', SHOP_STORAGE: 'db',
  SUPABASE_URL: real ? process.env.RESTORE_SUPABASE_URL || '' : '', SUPABASE_SERVICE_KEY: real ? process.env.RESTORE_SUPABASE_KEY || '' : '' });
const clean = () => fs.rmSync(temp, { recursive: true, force: true });

function ask(text, hidden) {
  return new Promise((resolve) => {
    const rl = require('node:readline').createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    rl.question(text, (a) => { rl.close(); if (hidden) console.log(''); resolve(a.trim()); });
    if (hidden) rl._writeToOutput = () => {}; // what is typed is not shown
  });
}

(async () => {
  const { init, close, db, ownClient, query } = require('./src/db');
  const backup = require('./src/backup');
  const { saveFile, FILE_BASE } = require('./src/storage');
  const key = String(process.env.BACKUP_KEY || '').trim() || await ask('  Backup key: ', true);
  const b = backup.open(fs.readFileSync(file), key);
  // The photos get another address in the new place, so the rows that point to them do too.
  const from = b.start.files_at;
  if (real && b.files.length && from && from !== FILE_BASE) {
    const crypto = require('node:crypto');
    const esc = (s) => JSON.stringify(s).slice(1, -1);
    const names = b.files.map((f) => f.name);
    const same = (row) => JSON.stringify(Object.keys(row).sort().map((k) => [k, row[k]]));
    for (const [t, rows] of b.rows) {
      if (!rows.some((r) => r.includes(from))) continue;
      // Twice: addresses inside a list of images are JSON text inside JSON.
      const next = rows.map((r) => names.reduce((x, n) => (x.includes(from + n) ? x.replaceAll(esc(from + n), esc(FILE_BASE + n)) : x), r));
      const h = crypto.createHash('sha256');
      for (const x of next.map((r) => same(JSON.parse(r))).sort()) h.update(x).update('\n');
      b.rows.set(t, next);
      b.end.tables[t].sum = h.digest('hex');
    }
  }
  if (real) {
    const host = new URL(target).hostname;
    console.log(`\n  Backup of ${b.start.at.slice(0, 16).replace('T', ' ')} UTC, with ${b.files.length} photos and videos.\n  It goes into the database at ${host}.`);
    if (await ask('  Type RESTORE to go on: ') !== 'RESTORE') { clean(); stop('Nothing was changed.'); }
  }
  await init();
  if (real) {
    for (const t of ['users', 'orders', 'products']) if ((await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).n) { await close(); clean(); stop('That database is not empty. Nothing was changed. Use a new one.'); }
  }
  const { client, done } = await ownClient();
  let report;
  try {
    await client.query('BEGIN');
    report = await backup.load(client, b);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { await done(); }
  for (const f of b.files) await saveFile(f.name, f.data, f.type);
  const one = async (sql) => (await query(sql)).rows[0].n;
  const show = { 'Agents and admins': await one('SELECT COUNT(*)::int AS n FROM users'), Products: await one('SELECT COUNT(*)::int AS n FROM products'), Orders: await one('SELECT COUNT(*)::int AS n FROM orders'),
    'Commission lines': await one('SELECT COUNT(*)::int AS n FROM ledger'), 'Photos and videos': b.files.length, 'Rows in all': report.rows };
  await close();
  clean();
  console.log(`\n  ${real ? 'Restored' : 'The backup is good'}: every row is the same as in the file.\n  Made on ${b.start.at.slice(0, 16).replace('T', ' ')} UTC\n`);
  for (const [k, n] of Object.entries(show)) console.log(`    ${k.padEnd(20)} ${n}`);
  if (report.left_out.length) console.log(`\n  Not used any more, so left out: ${report.left_out.join(', ')}`);
  console.log(real ? '\n  Now put the new address in DATABASE_URL in Vercel and redeploy. Everybody signs in again.\n' : '\n  Nothing in the live shop was changed.\n');
})().catch(async (e) => { await require('./src/db').close().catch(() => {}); clean(); stop(e.message); });
