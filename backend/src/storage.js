'use strict';
// Where uploaded files go (product photos, payment slips, videos):
//  - "supabase": Supabase Storage, when SUPABASE_URL and SUPABASE_SERVICE_KEY are set;
//  - "db":       the database's files table, on hosts with no lasting disk (Vercel), or when SHOP_STORAGE=db;
//                served at /api/files/<name>;
//  - "local":    the uploads/ folder on this PC, served at /uploads/<name>.
const fs = require('node:fs');
const path = require('node:path');
const { db, ROOT } = require('./db');

const UPLOAD_DIR = process.env.SHOP_UPLOAD_DIR || path.join(ROOT, 'uploads');

const SB_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || 'uploads';
const MODE = SB_URL && SB_KEY ? 'supabase' : (process.env.VERCEL || process.env.SHOP_STORAGE === 'db') ? 'db' : 'local';
if (MODE === 'local') fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Supabase accepts the secret key in the apikey header; older "service_role" keys (JWTs) also go in Authorization.
const headers = (extra = {}) => ({ apikey: SB_KEY, ...(SB_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SB_KEY}` } : {}), ...extra });

let bucketReady = null;
function ensureBucket() {
  if (!bucketReady) bucketReady = (async () => {
    const r = await fetch(`${SB_URL}/storage/v1/bucket/${BUCKET}`, { headers: headers() });
    if (r.ok) return;
    // Public bucket: files are read by their long random names, like the local /uploads folder.
    const c = await fetch(`${SB_URL}/storage/v1/bucket`, {
      method: 'POST', headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true }),
    });
    if (!c.ok && c.status !== 409) throw new Error(`Supabase Storage: could not create bucket "${BUCKET}" (${c.status} ${await c.text()})`);
  })().catch((e) => { bucketReady = null; throw e; });
  return bucketReady;
}

// Save a file and return the URL the site should use for it.
async function saveFile(name, buf, contentType) {
  if (MODE === 'local') {
    fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
    return `/uploads/${name}`;
  }
  if (MODE === 'db') {
    await db.prepare(`INSERT INTO files (name, content_type, data) VALUES (?, ?, ?)
      ON CONFLICT (name) DO UPDATE SET content_type = excluded.content_type, data = excluded.data`).run(name, contentType, buf);
    return `/api/files/${name}`;
  }
  await ensureBucket();
  const r = await fetch(`${SB_URL}/storage/v1/object/${BUCKET}/${encodeURIComponent(name)}`, {
    method: 'POST', headers: headers({ 'Content-Type': contentType, 'x-upsert': 'true', 'Cache-Control': 'max-age=86400' }), body: buf,
  });
  if (!r.ok) {
    console.error(`Supabase Storage upload failed: ${r.status} ${await r.text()}`);
    throw new Error('Could not save the file. Please try again.');
  }
  return `${SB_URL}/storage/v1/object/public/${BUCKET}/${encodeURIComponent(name)}`;
}

// Delete an uploaded file by the URL saveFile() gave. A file that is already gone is fine.
async function removeFile(url) {
  const name = decodeURIComponent(String(url).split('/').pop());
  if (!/^[\w-]+\.\w+$/.test(name)) return;
  if (MODE === 'local') return void fs.rmSync(path.join(UPLOAD_DIR, name), { force: true });
  if (MODE === 'db') return void await db.prepare('DELETE FROM files WHERE name = ?').run(name);
  const r = await fetch(`${SB_URL}/storage/v1/object/${BUCKET}/${encodeURIComponent(name)}`, { method: 'DELETE', headers: headers() });
  if (!r.ok && r.status !== 404) console.error(`Supabase Storage delete failed: ${r.status}`);
}

// Files kept in the database: size + type, and one piece of the bytes (start is 0-based).
async function fileInfo(name) {
  return db.prepare('SELECT content_type, octet_length(data) AS size FROM files WHERE name = ?').get(name);
}
async function fileChunk(name, start, length) {
  const r = await db.prepare('SELECT substring(data from ? for ?) AS part FROM files WHERE name = ?').get(start + 1, length, name);
  return r ? r.part : Buffer.alloc(0);
}

const storageWhere = MODE === 'supabase' ? `Supabase Storage (bucket "${BUCKET}")` : MODE === 'db' ? 'the database (files table)' : UPLOAD_DIR;
// How the addresses of our own uploads start.
const FILE_BASE = MODE === 'supabase' ? `${SB_URL}/storage/v1/object/public/${BUCKET}/` : MODE === 'db' ? '/api/files/' : '/uploads/';
module.exports = { saveFile, removeFile, FILE_BASE, fileInfo, fileChunk, UPLOAD_DIR, storageMode: MODE, storageOnline: MODE !== 'local', storageWhere };
