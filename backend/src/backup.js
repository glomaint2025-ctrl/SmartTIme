'use strict';
/* Backups of the whole shop: one locked file with every table (and, when asked, every uploaded photo and video).
 *
 * The file: a first line "SMARTTIME-BACKUP 1 <key id>", 12 bytes, then gzip data locked with AES-256-GCM, then its 16-byte seal.
 * Inside are lines of JSON: ["#start", {...}], [table, row], ["#file", {...}], ["#part", base64], ["#end", { tables: { name: { n, sum } } }].
 * BACKUP_KEY (32 or more random characters) opens it. It is only in the server's environment and with the owner, never in the file or in an email.
 *
 * test() puts a backup back into an empty copy of the tables, inside a transaction that is always undone, and compares every row.
 * backend/restore.js does the same on a PC, or fills a new, empty database after an accident. */
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { Readable } = require('node:stream');
const { SCHEMA, ALL_TABLES, ownClient } = require('./db');

const MAGIC = 'SMARTTIME-BACKUP 1';
// Sign-ins, codes and counted tries only live for a short time: after a restore everybody signs in again. The photos (files) have their own lines.
const SKIP = new Set(['sessions', 'password_tokens', 'phone_codes', 'signin_steps', 'tries', 'files', 'id_photos', 'agent_id_photos']);
const PART = 512 * 1024;
const q = (name) => `"${String(name).replace(/"/g, '""')}"`;

const keyText = () => { const s = String(process.env.BACKUP_KEY || '').trim(); return s.length >= 32 ? s : ''; };
const ready = () => !!keyText();
const lockKey = (text) => crypto.createHash('sha256').update(`smarttime:backup:${text}`).digest();
// A short name for the key, to see which key a file needs. It does not help to open it.
const keyId = (text = keyText()) => (text ? crypto.createHash('sha256').update(lockKey(text)).digest('hex').slice(0, 8) : '');

// A row as text that is the same for the same values, whatever the order of the columns.
const same = (row, without = []) => JSON.stringify(Object.keys(row).filter((k) => !without.includes(k)).sort().map((k) => [k, row[k]]));
const sumOf = (list) => { const h = crypto.createHash('sha256'); for (const x of list.sort()) h.update(x).update('\n'); return h.digest('hex'); };

const tableRows = async (c, t) => (await c.query(`SELECT to_jsonb(t)::text AS r FROM ${q(t)} t`)).rows.map((x) => x.r);

// Everything as it was at one moment, also when people buy while it is read.
async function* lines({ files = null, store = '' } = {}) {
  const { client: c, done } = await ownClient();
  try {
    await c.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    yield `${JSON.stringify(['#start', { at: new Date().toISOString(), store, files: !!files, files_at: files ? files.base : '' }])}\n`;
    const tables = {};
    for (const t of ALL_TABLES) {
      if (SKIP.has(t) && !(files && t.endsWith('id_photos'))) continue; // private photos go where the other pictures go: only in the big backup
      const rows = await tableRows(c, t);
      tables[t] = { n: rows.length, sum: sumOf(rows.map((r) => same(JSON.parse(r)))) };
      for (let i = 0; i < rows.length; i += 500) yield rows.slice(i, i + 500).map((r) => `[${JSON.stringify(t)},${r}]\n`).join('');
    }
    let n = 0;
    if (files) for await (const f of files.list(c)) {
      n++;
      yield `${JSON.stringify(['#file', { name: f.name, type: f.type }])}\n`;
      for await (const part of f.parts()) yield `${JSON.stringify(['#part', part.toString('base64')])}\n`;
    }
    yield `${JSON.stringify(['#end', { tables, files: n }])}\n`;
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    await done();
  }
}

// Lock the lines, piece by piece, so a big backup never has to fit in memory.
async function* seal(source) {
  const head = Buffer.from(`${MAGIC} ${keyId()}\n`);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', lockKey(keyText()), iv).setAAD(head);
  yield Buffer.concat([head, iv]);
  const from = Readable.from(source, { objectMode: false });
  const gz = zlib.createGzip();
  from.on('error', (e) => gz.destroy(e));
  from.pipe(gz);
  for await (const x of gz) yield cipher.update(x);
  yield Buffer.concat([cipher.final(), cipher.getAuthTag()]);
}
const whole = async (source) => { const out = []; for await (const x of source) out.push(x); return Buffer.concat(out); };

// Open a file: { start, end, rows: Map(table -> [row text]), files: [{ name, type, data }] }. Says plainly what is wrong with it.
function open(buf, text = keyText()) {
  const nl = buf.indexOf(10);
  const head = nl > 0 && nl < 80 ? buf.subarray(0, nl + 1) : Buffer.alloc(0);
  const [, id] = /^SMARTTIME-BACKUP 1 ([0-9a-f]{8})\n$/.exec(head.toString('latin1')) || [];
  if (!id) throw new Error('This is not a SmartTime backup file');
  if (id !== keyId(text)) throw new Error(`This file needs another backup key (key ${id})`);
  if (buf.length < head.length + 28) throw new Error('The file is cut off. Download it again');
  let plain;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', lockKey(text), buf.subarray(head.length, head.length + 12)).setAAD(head).setAuthTag(buf.subarray(buf.length - 16));
    plain = zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(head.length + 12, buf.length - 16)), d.final()]));
  } catch { throw new Error('The file is damaged or cut off. Use another one'); }
  const out = { start: null, end: null, rows: new Map(), files: [] };
  for (let i = 0; i < plain.length;) {
    let j = plain.indexOf(10, i);
    if (j < 0) j = plain.length;
    const line = plain.toString('utf8', i, j);
    i = j + 1;
    const [k, v] = JSON.parse(line);
    if (k === '#start') out.start = v;
    else if (k === '#end') out.end = v;
    else if (k === '#file') out.files.push({ ...v, data: [] });
    else if (k === '#part') out.files.at(-1).data.push(Buffer.from(v, 'base64'));
    else { if (!out.rows.has(k)) out.rows.set(k, []); out.rows.get(k).push(line.slice(JSON.stringify(k).length + 2, -1)); }
  }
  if (!out.start || !out.end || out.end.files !== out.files.length) throw new Error('The file is not complete');
  for (const f of out.files) f.data = Buffer.concat(f.data);
  return out;
}

// Put a backup into the tables of the schema that c works in, inside its transaction, and compare every row with the file. The tables must be there and are emptied first.
async function load(c, b) {
  const here = (await c.query('SELECT current_schema() AS s')).rows[0].s;
  await c.query(`TRUNCATE ${ALL_TABLES.map((t) => `${q(here)}.${q(t)}`).join(', ')} RESTART IDENTITY`);
  // The links between tables are taken off while the rows go in, and put back at the end: that also proves that no row points to a missing one.
  const links = (await c.query(`SELECT c.conname AS name, t.relname AS tab, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
    WHERE c.contype = 'f' AND c.connamespace = $1::regnamespace`, [q(here)])).rows;
  if (links.length) await c.query(links.map((l) => `ALTER TABLE ${q(l.tab)} DROP CONSTRAINT ${q(l.name)}`).join('; '));
  const columns = new Map();
  for (const x of (await c.query('SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = $1', [here])).rows) columns.set(x.t, [...(columns.get(x.t) || []), x.c]);
  const report = { tables: {}, rows: 0, left_out: [] };
  for (const [t, want] of Object.entries(b.end.tables)) {
    const rows = b.rows.get(t) || [];
    if (rows.length !== want.n) throw new Error(`The table ${t} is not complete in the file`);
    if (!ALL_TABLES.includes(t)) { report.left_out.push(t); continue; }
    if (!rows.length) { report.tables[t] = 0; continue; }
    const parsed = rows.map((r) => JSON.parse(r));
    if (sumOf(parsed.map((r) => same(r))) !== want.sum) throw new Error(`The table ${t} was changed in the file`);
    const has = Object.keys(parsed[0]);
    const cols = has.filter((x) => columns.get(t).includes(x)); // an older backup has fewer columns: the new ones get their default
    const gone = has.filter((x) => !cols.includes(x));
    report.left_out.push(...gone.map((x) => `${t}.${x}`));
    for (let i = 0; i < rows.length; i += 500) {
      await c.query(`INSERT INTO ${q(t)} (${cols.map(q).join(', ')}) SELECT ${cols.map(q).join(', ')} FROM jsonb_populate_recordset(NULL::${q(here)}.${q(t)}, $1::jsonb)`, [`[${rows.slice(i, i + 500).join(',')}]`]);
    }
    const added = columns.get(t).filter((x) => !has.includes(x));
    const back = (await tableRows(c, t)).map((r) => same(JSON.parse(r), added));
    if (back.length !== rows.length || sumOf(back) !== sumOf(parsed.map((r) => same(r, gone)))) throw new Error(`The table ${t} is not the same after the restore`);
    report.tables[t] = rows.length;
    report.rows += rows.length;
  }
  if (links.length) await c.query(links.map((l) => `ALTER TABLE ${q(l.tab)} ADD CONSTRAINT ${q(l.name)} ${l.def}`).join('; '));
  // New rows go on after the highest number.
  const ids = ALL_TABLES.filter((t) => (columns.get(t) || []).includes('id'));
  const seq = (await c.query(`SELECT t, pg_get_serial_sequence(format('%I.%I', $1::text, t), 'id') AS s FROM unnest($2::text[]) t`, [here, ids])).rows.filter((x) => x.s);
  if (seq.length) await c.query(seq.map((x) => `SELECT setval('${x.s.replace(/'/g, "''")}', COALESCE((SELECT MAX(id) FROM ${q(x.t)}), 1), EXISTS (SELECT 1 FROM ${q(x.t)}))`).join('; '));
  return report;
}

// The restore test: a schema of its own with fresh tables, everything put back and compared, and then all of it undone. The shop's own tables are out of reach.
async function test(b) {
  const { client: c, done } = await ownClient();
  const name = `restore_test_${crypto.randomBytes(6).toString('hex')}`;
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL lock_timeout = '5s'");
    await c.query(`CREATE SCHEMA ${name}`);
    await c.query(`SET LOCAL search_path TO ${name}`);
    const at = (await c.query("SELECT current_schema() AS s, current_setting('search_path') AS p, to_regclass('users') AS u")).rows[0];
    if (at.s !== name || at.p !== name || at.u) throw new Error('The test could not get a place of its own');
    await c.query(SCHEMA);
    const n = (await c.query('SELECT COUNT(*)::int AS n FROM pg_tables WHERE schemaname = $1 AND tablename = ANY($2)', [name, ALL_TABLES])).rows[0].n;
    if (n !== ALL_TABLES.length) throw new Error('The test tables could not be made');
    return await load(c, b);
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    await done();
  }
}

const fileName = (at) => `smarttime-${at.slice(0, 16).replace(/[ :]/g, '-')}.stbackup`;
module.exports = { ready, keyId, lines, seal, whole, open, load, test, fileName, SKIP };
