'use strict';
/* The test site: the same code as the live site, with its own database and made-up people. See "The test site" in README.md.
 *   TEST_SITE=1
 *   TEST_EMAIL=you@example.com       every email and SMS of the test site comes here, whoever it was for (more than one: with commas)
 *   TEST_PASSWORD=...                the password of every account on it (10 letters or more)
 * What keeps it away from the live shop:
 *   - Its database carries a mark (settings, site_kind = test), written only when the database is made. A test site opens no database without the
 *     mark, and the live site opens none with it, so a wrong DATABASE_URL stops the site instead of mixing the two. Checked before anything is written.
 *   - Emails go only to TEST_EMAIL. SMS come as emails, so Dialog is never used. Photos stay in its own database, never in Supabase Storage.
 *   - A preview of another branch on Vercel never opens the live database. */
const env = (k) => String(process.env[k] || '').trim();
const on = () => !['', '0'].includes(env('TEST_SITE'));
const emails = () => env('TEST_EMAIL').split(',').map((x) => x.trim()).filter(Boolean);
const refuse = (msg) => Object.assign(new Error(msg), { refused: true });

// Before the database is opened: is everything there?
function checkEnv() {
  if (!on()) {
    if (env('VERCEL_ENV') === 'preview') throw refuse('This is a preview, and a preview never opens the live database. Only a test site (TEST_SITE=1) does more.');
    return;
  }
  if (!emails().length || emails().some((x) => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(x))) throw refuse('Set TEST_EMAIL: the address that gets every email and SMS of the test site.');
  if (env('TEST_PASSWORD').length < 10) throw refuse('Set TEST_PASSWORD: 10 letters or more, for every account on the test site.');
}
// Is this the right database? Only reads. Returns true for a new one, without tables.
async function checkDatabase(query) {
  if (!(await query("SELECT to_regclass('settings') AS t")).rows[0].t) return true;
  const row = (await query("SELECT value FROM settings WHERE key = 'site_kind'")).rows[0];
  const marked = !!row && row.value === 'test';
  if (on() && !marked) throw refuse('DATABASE_URL is not a test database. Nothing was changed. Make a new, empty database for the test site.');
  if (!on() && marked) throw refuse('DATABASE_URL is the database of the test site, and TEST_SITE is not set. Nothing was changed.');
  return false;
}
const MARK = "INSERT INTO settings (key, value) VALUES ('site_kind', 'test') ON CONFLICT (key) DO NOTHING";

// Every email goes to TEST_EMAIL, and its subject says who it was for. Nothing is sent while the test data is made.
let quiet = false;
const redirect = (m) => ({ ...m, to: emails().join(', '), subject: `[TEST, for ${[].concat(m.to).join(', ')}] ${m.subject}` });

// The strip on top of every page, and nothing for Google.
const STRIP = '<div class="test-strip" role="note">Test site, not real. Do not pay.</div>';
const page = (html) => html.replace('<html ', '<html data-test-site ').replace('</head>', '  <meta name="robots" content="noindex, nofollow">\n</head>').replace(/<body[^>]*>/, (b) => `${b}\n${STRIP}`);

// ---------- made-up people: one full district, one manager alone, one application, one suspended ----------
const NAMES = 'Kamal Nimali Sunil Dilini Ruwan Imesha Tharindu Nadeesha Chamara Oshadi Pradeep Malsha Lahiru Thilini Ramesh Sanduni Asela Gayani Kalana Hiruni'.split(' ');
const LAST = 'Perera Silva Fernando Bandara Herath Dias Jayasinghe'.split(' ');
function people() {
  const out = [];
  let n = 0;
  const add = (role, level, parent, district, status = 'active') => {
    const name = `${NAMES[n % NAMES.length]} ${LAST[n % LAST.length]}`;
    n++;
    out.push({ name, email: `${role}@test.example`, phone: `077000${String(n).padStart(4, '0')}`, city: district, district, level, parent: parent && `${parent}@test.example`, status, code: `TS${String(n).padStart(4, '0')}` });
    return role;
  };
  const m = add('manager', 1, null, 'Galle');
  for (let i = 1; i <= 10; i++) {
    const a = add(`agent${i}`, 2, m, 'Galle');
    for (let j = 1; j <= 5; j++) add(`partner${i}-${j}`, 3, a, 'Galle');
  }
  add('manager-kandy', 1, null, 'Kandy');
  add('waiting', 1, null, 'Matara', 'pending');
  add('suspended', 1, null, 'Kurunegala', 'suspended');
  return out;
}
// The numbers of the specification (sections 4 and 5): what a sale by partner1-1 pays to the seller, the agent and the district manager.
const SALES = [
  { key: 'loan', code: 'GLOMA-LOAN', plan: 'FULL', title: 'Gloma Loan, paid', want: [7000, 2000, 1000] },
  { key: 'web', code: 'WEB-NORMAL', plan: 'NORMAL', title: 'Normal Website, paid', want: [2100, 600, 300] },
  { key: '3d', code: 'WEB-3D', plan: '3D', title: '3D Website, paid', want: [4193, 1198, 599] },
  { key: 'month', code: 'ONLINEXCO', plan: 'BASIC', title: 'OnlineXco Basic, first month', want: [420, 120, 60] },
];

module.exports = { on, emails, checkEnv, checkDatabase, MARK, redirect, page, people, SALES, password: () => env('TEST_PASSWORD'),
  quiet: () => quiet, setQuiet: (v) => { quiet = v; } };
