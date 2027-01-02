'use strict';
// Database: PostgreSQL.
//  - Online: Supabase (or any Postgres). Put DATABASE_URL=postgresql://... in the project-root .env file.
//  - On this PC with no DATABASE_URL: a built-in Postgres (PGlite) that keeps its data in data/pg.
// Queries use "?" placeholders; prepare(sql).get/all/run are async and return promises.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { Pool, types } = require('pg');

const testSite = require('./test-site');

const ROOT = path.join(__dirname, '../..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env file */ }
// Lines still holding the example text from .env.example count as empty.
for (const k of ['DATABASE_URL', 'POSTGRES_URL', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY']) {
  if (/YOUR-PROJECT-REF|YOUR-PASSWORD|your-secret-or-service-role-key/i.test(process.env[k] || '')) delete process.env[k];
}

// COUNT() and SUM() come back as bigint; the shop's numbers are small, so read them as plain numbers.
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

// Dates are stored as text "YYYY-MM-DD HH:MM:SS" in the shop's own time zone (Sri Lanka by default).
const TZ = /^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(process.env.SHOP_TIMEZONE || '') ? process.env.SHOP_TIMEZONE : 'Asia/Colombo';
const LOCAL = `(now() AT TIME ZONE '${TZ}')`;
const sqlTime = {
  NOW: `to_char(${LOCAL}, 'YYYY-MM-DD HH24:MI:SS')`,
  TODAY: `to_char(${LOCAL}, 'YYYY-MM-DD')`,
  MONTH: `to_char(${LOCAL}, 'YYYY-MM')`,
  daysAgo: (n) => `to_char(${LOCAL} - interval '${Math.trunc(Number(n)) || 0} days', 'YYYY-MM-DD')`,
  monthsAgo: (n) => `to_char(date_trunc('month', ${LOCAL}) - interval '${Math.trunc(Number(n)) || 0} months', 'YYYY-MM')`,
};

const DATA_DIR = process.env.SHOP_DATA_DIR || path.join(ROOT, 'data');
let pool = null;
let local = null; // { pg, server } when running the built-in database
const als = new AsyncLocalStorage();

// "?" placeholders -> $1, $2, ... (the shop's SQL never uses a literal "?").
const toPg = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
// Tables with an id column: INSERTs return it as lastInsertRowid.
const ID_TABLES = new Set(['users', 'categories', 'products', 'plans', 'license_keys', 'orders', 'order_items', 'payouts', 'order_commissions', 'conversations', 'messages', 'tries', 'refunds', 'subs', 'materials', 'backups', 'problems', 'agent_notes', 'leads', 'lead_events', 'lead_asks', 'meetings']);

const isTransientPoolErr = (e) => !!e && (
  e.code === '53300' || e.code === 'ECONNRESET' || e.code === 'ETIMEDOUT'
  || /EMAXCONNSESSION|max clients reached|too many clients/i.test(String(e.message || ''))
);

async function query(text, params = []) {
  if (!pool) throw new Error('Database is not started yet');
  const inTx = als.getStore();
  const clean = params.map((p) => (p === undefined ? null : p));
  if (inTx) return inTx.query(text, clean);
  for (let attempt = 0; ; attempt++) {
    try {
      return await pool.query(text, clean);
    } catch (e) {
      if (attempt < 3 && isTransientPoolErr(e)) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1) + Math.floor(Math.random() * 150)));
        continue;
      }
      throw e;
    }
  }
}

const db = {
  prepare(sql) {
    const text = toPg(sql);
    const m = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(sql);
    const runText = m && ID_TABLES.has(m[1].toLowerCase()) && !/\bRETURNING\b/i.test(sql) ? `${text} RETURNING id` : text;
    return {
      get: async (...p) => (await query(text, p)).rows[0],
      all: async (...p) => (await query(text, p)).rows,
      run: async (...p) => {
        const r = await query(runText, p);
        return { changes: r.rowCount, lastInsertRowid: r.rows && r.rows[0] ? r.rows[0].id : undefined };
      },
    };
  },
  exec: (sql) => query(sql),
};

// Run fn inside a transaction (one writer at a time, like before). Queries inside use the same connection.
async function tx(fn) {
  if (als.getStore()) return fn();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(73021)');
    const out = await als.run(client, fn);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* connection lost */ }
    throw e;
  } finally {
    client.release();
  }
}

// ---------- schema ----------
const T = sqlTime.NOW;
const ADD_WORDS = "ALTER TABLE products ADD COLUMN IF NOT EXISTS words TEXT NOT NULL DEFAULT '{}'";
// Codes that name a product and its plans for other systems, and how a plan is paid: once, every month, every year, or 'ask' (price on request).
const ADD_CODES = "ALTER TABLE products ADD COLUMN IF NOT EXISTS code TEXT NOT NULL DEFAULT ''; ALTER TABLE plans ADD COLUMN IF NOT EXISTS code TEXT NOT NULL DEFAULT ''; ALTER TABLE plans ADD COLUMN IF NOT EXISTS billing TEXT NOT NULL DEFAULT 'once'";
// The person of the store's team (an admin account) who takes care of an order.
const ADD_ASSIGNED = 'ALTER TABLE orders ADD COLUMN IF NOT EXISTS assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL';
// When the person ticked that they agree to the Terms and the Privacy Policy ('' = before there was a tick, or added by an admin).
const ADD_AGREED = "ALTER TABLE orders ADD COLUMN IF NOT EXISTS agreed_at TEXT NOT NULL DEFAULT ''; ALTER TABLE users ADD COLUMN IF NOT EXISTS agreed_at TEXT NOT NULL DEFAULT ''";
// What somebody asked for on the sign-up form: the role (1 Business Development Manager, 2 Team Leader, 3 Sales Partner, 0 = not said) and their leader's agent code.
const ADD_WISH = "ALTER TABLE users ADD COLUMN IF NOT EXISTS want_level INTEGER NOT NULL DEFAULT 0; ALTER TABLE users ADD COLUMN IF NOT EXISTS want_code TEXT NOT NULL DEFAULT ''";
// The commission ledger (backend/src/ledger.js), refunds, and what a payout needs: the bank's reference, who paid, and undoing it without deleting it.
// LEDGER_FILL writes the lines for what was earned and paid before the ledger existed, so nobody's balance changes.
const LEDGER_FILL = `
INSERT INTO ledger (agent_id, kind, amount, oc_id, order_id, at) SELECT c.agent_id, 'earn', c.amount, c.id, c.order_id, COALESCE(o.paid_at, o.created_at)
  FROM order_commissions c JOIN orders o ON o.id = c.order_id WHERE o.status IN ('paid','in_progress','delivered') ORDER BY c.id;
INSERT INTO ledger (agent_id, kind, base, oc_id, order_id, at) SELECT c.agent_id, 'approve', c.amount, c.id, c.order_id, COALESCE(o.delivered_at, o.updated_at)
  FROM order_commissions c JOIN orders o ON o.id = c.order_id WHERE o.status = 'delivered' ORDER BY c.id;
INSERT INTO ledger (agent_id, kind, amount, payout_id, note, at) SELECT agent_id, 'payout', -amount, id, note, created_at FROM payouts ORDER BY id;`;
const ADD_LEDGER = `
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS comm_back INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bank_checked TEXT NOT NULL DEFAULT '';
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS ref TEXT NOT NULL DEFAULT '';
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS who TEXT NOT NULL DEFAULT '';
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS undone_at TEXT;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS undone_note TEXT NOT NULL DEFAULT '';
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS receipt TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS refunds (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  commission INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  ref TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id);
ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION ledger_locked() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $f$
  BEGIN RAISE EXCEPTION 'A ledger line cannot be changed or deleted. Add a new line that puts it right.'; END $f$;
DO $do$ BEGIN
IF to_regclass('ledger') IS NULL THEN
CREATE TABLE ledger (
  id SERIAL PRIMARY KEY,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('earn','approve','reverse','payout','payout_back','settle')),
  amount INTEGER NOT NULL DEFAULT 0,
  base INTEGER NOT NULL DEFAULT 0,
  oc_id INTEGER REFERENCES order_commissions(id),
  order_id INTEGER REFERENCES orders(id),
  refund_id INTEGER REFERENCES refunds(id),
  payout_id INTEGER REFERENCES payouts(id),
  ready_at TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT (${T})
);
CREATE UNIQUE INDEX ledger_once ON ledger (oc_id, kind, COALESCE(refund_id, 0)) WHERE oc_id IS NOT NULL;
CREATE UNIQUE INDEX ledger_payout ON ledger (payout_id, kind) WHERE payout_id IS NOT NULL;
CREATE INDEX idx_ledger_agent ON ledger (agent_id, id);
ALTER TABLE ledger ENABLE ROW LEVEL SECURITY;
${LEDGER_FILL}
CREATE TRIGGER ledger_locked BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION ledger_locked();
END IF; END $do$`;
// Plans paid every month or year (backend/src/subs.js). A renewal starts at half the commission of the first payment, at most 10% (20% -> 10%, 10% -> 5%).
const ADD_SUBS = `
DO $do$ BEGIN
IF to_regclass('subs') IS NULL THEN
ALTER TABLE plans ADD COLUMN IF NOT EXISTS renew_type TEXT NOT NULL DEFAULT 'percent' CHECK (renew_type IN ('percent','fixed'));
ALTER TABLE plans ADD COLUMN IF NOT EXISTS renew_value DOUBLE PRECISION NOT NULL DEFAULT 10;
UPDATE plans SET renew_type = commission_type, renew_value = CASE WHEN commission_type = 'fixed' THEN round(commission_value / 2) ELSE LEAST(10, commission_value / 2) END;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS billing TEXT NOT NULL DEFAULT 'once';
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS renew_type TEXT NOT NULL DEFAULT 'percent';
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS renew_value DOUBLE PRECISION NOT NULL DEFAULT 0;
UPDATE order_items i SET billing = p.billing, renew_type = p.renew_type, renew_value = p.renew_value FROM plans p WHERE p.id = i.plan_id AND p.billing IN ('month','year');
ALTER TABLE orders ADD COLUMN IF NOT EXISTS sub_id INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS sub_cycle INTEGER NOT NULL DEFAULT 0;
CREATE TABLE subs (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE CASCADE,
  seller_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  parent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  grand_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  plan_name TEXT NOT NULL DEFAULT '',
  billing TEXT NOT NULL CHECK (billing IN ('month','year')),
  qty INTEGER NOT NULL DEFAULT 1,
  price INTEGER NOT NULL,
  renew_type TEXT NOT NULL,
  renew_value DOUBLE PRECISION NOT NULL,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  cycles INTEGER NOT NULL DEFAULT 1,
  anchor_at TEXT NOT NULL,
  anchor_cycles INTEGER NOT NULL DEFAULT 0,
  next_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped')),
  ended_at TEXT NOT NULL DEFAULT '',
  end_note TEXT NOT NULL DEFAULT '',
  last_order_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX idx_subs_seller ON subs (seller_id);
CREATE INDEX idx_orders_sub ON orders (sub_id) WHERE sub_id IS NOT NULL;
ALTER TABLE subs ENABLE ROW LEVEL SECURITY;
END IF; END $do$`;
// Is your cost known? cost_free = the admin said it costs nothing; 0 without that means nobody typed a cost yet.
// cost_units = how many plan costs one piece of an order line holds (a renewal of 3 months is one line with 3).
const ADD_COST = `
DO $do$ BEGIN
IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'order_items' AND column_name = 'cost_units') THEN
ALTER TABLE plans ADD COLUMN IF NOT EXISTS cost_free INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS cost_free INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN cost_units INTEGER NOT NULL DEFAULT 1;
UPDATE order_items i SET cost_units = COALESCE(substring(i.plan_name from ', ([0-9]+) (?:month|year)s(?: × [0-9]+)?$')::int, 1) * COALESCE(substring(i.plan_name from ' × ([0-9]+)$')::int, 1)
  FROM orders o WHERE o.id = i.order_id AND o.sub_id IS NOT NULL AND o.notes LIKE 'Renewal of %';
END IF; END $do$`;
// A customer can move to another plan of the same product. was_plan = the plan they still have until the next payment ('' = none);
// orders.sub_change = 1 for the payment of the difference.
const ADD_CHANGE = `ALTER TABLE orders ADD COLUMN IF NOT EXISTS sub_change INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subs ADD COLUMN IF NOT EXISTS was_plan TEXT NOT NULL DEFAULT ''`;
// The last reminder a customer got before a payment (backend/src/remind.js), and why the last try failed.
const ADD_REMIND = `ALTER TABLE subs ADD COLUMN IF NOT EXISTS remind_for TEXT NOT NULL DEFAULT '';
ALTER TABLE subs ADD COLUMN IF NOT EXISTS remind_at TEXT NOT NULL DEFAULT '';
ALTER TABLE subs ADD COLUMN IF NOT EXISTS remind_error TEXT NOT NULL DEFAULT ''`;
// Training lessons and marketing files for the agents, and which agent has finished which lesson.
const ADD_MATERIALS = `CREATE TABLE IF NOT EXISTS materials (
  id SERIAL PRIMARY KEY,
  section TEXT NOT NULL CHECK (section IN ('training', 'marketing')),
  name TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT '',
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  shown_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE TABLE IF NOT EXISTS material_done (
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (${T}),
  PRIMARY KEY (material_id, user_id)
);
ALTER TABLE materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE material_done ENABLE ROW LEVEL SECURITY`;
// A video lesson everybody can watch on the home page: 1 = the admin put it there, -1 = took it off, 0 = never chosen (homeLessons in backend/server.js).
const ADD_HOME = 'ALTER TABLE materials ADD COLUMN IF NOT EXISTS home INTEGER NOT NULL DEFAULT 0';
// The last day to pay an order, told to the customer when they order (setting pay_days). '' = an order from before this.
const ADD_PAY_BY = "ALTER TABLE orders ADD COLUMN IF NOT EXISTS pay_by TEXT NOT NULL DEFAULT ''";
// Phone codes sent by SMS: one waiting code for each number.
const ADD_PHONE = `CREATE TABLE IF NOT EXISTS phone_codes (
  phone TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  at BIGINT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE phone_codes ENABLE ROW LEVEL SECURITY`;
// Code at sign in for admins: the phone it goes to ('' = off), codes for when the phone is not there, and sign-ins that
// passed the password and still wait for the code.
const ADD_TWO_STEP = `ALTER TABLE users ADD COLUMN IF NOT EXISTS two_step_phone TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS backup_codes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS signin_steps (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  how TEXT NOT NULL DEFAULT '',
  expires_at BIGINT NOT NULL
);
ALTER TABLE backup_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE signin_steps ENABLE ROW LEVEL SECURITY`;
// Other Gloma products that send their payments here (backend/src/events.js): the connection of a product, its subscriptions,
// the events, one line for each payment and refund (so none is counted twice), and the daily comparison.
// subs.ext = the subscription ID in that product ('' = a plan paid to the store); ext_state = 'failed' after a payment that failed.
const ADD_EVENTS = `ALTER TABLE subs ADD COLUMN IF NOT EXISTS ext TEXT NOT NULL DEFAULT '';
ALTER TABLE subs ADD COLUMN IF NOT EXISTS ext_state TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS ext_links (
  product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE RESTRICT,
  secret TEXT NOT NULL,
  secret_at TEXT NOT NULL DEFAULT (${T}),
  mode TEXT NOT NULL DEFAULT 'test' CHECK (mode IN ('test','live','off')),
  signup_url TEXT NOT NULL DEFAULT '',
  last_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE TABLE IF NOT EXISTS ext_subs (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  subscription_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  referral_id TEXT NOT NULL DEFAULT '',
  agent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  sub_id INTEGER REFERENCES subs(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'new',
  state_ms BIGINT NOT NULL DEFAULT 0,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  UNIQUE (product_id, subscription_id)
);
CREATE TABLE IF NOT EXISTS ext_money (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('payment','refund')),
  ref_id TEXT NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (product_id, kind, ref_id)
);
CREATE TABLE IF NOT EXISTS ext_checks (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  sent INTEGER NOT NULL,
  missing TEXT NOT NULL DEFAULT '[]',
  different TEXT NOT NULL DEFAULT '[]',
  extra TEXT NOT NULL DEFAULT '[]',
  at TEXT NOT NULL,
  PRIMARY KEY (product_id, day)
);
CREATE TABLE IF NOT EXISTS ext_events (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  test INTEGER NOT NULL DEFAULT 0,
  event_id TEXT NOT NULL,
  event TEXT NOT NULL,
  subscription_id TEXT NOT NULL DEFAULT '',
  ms BIGINT NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT '',
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (${T}),
  updated_at TEXT NOT NULL DEFAULT (${T}),
  UNIQUE (product_id, test, event_id)
);
CREATE INDEX IF NOT EXISTS idx_ext_events_open ON ext_events (product_id, status) WHERE status IN ('waiting','failed');
ALTER TABLE ext_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE ext_subs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ext_money ENABLE ROW LEVEL SECURITY;
ALTER TABLE ext_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE ext_events ENABLE ROW LEVEL SECURITY`;
// The money that really came for an order, one line for each transfer. orders.received = their sum (NULL = an older order, or paid in another
// product). asked = the first total of an order that was accepted for less (0 = never changed); subtotal and total are then what was paid.
const ADD_RECEIVED = `ALTER TABLE orders ADD COLUMN IF NOT EXISTS received INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS asked INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS order_payments (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  ref TEXT NOT NULL DEFAULT '',
  slip TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_order_payments_order ON order_payments (order_id);
ALTER TABLE order_payments ENABLE ROW LEVEL SECURITY`;
// Discounts. orders.discount is a part of orders.asked, so asked - discount - total is what was accepted less later. price_before (JSON) = the
// commission for the full price, so a changed discount is always counted from there. A code is used by every order that has it, except cancelled ones.
const ADD_DISCOUNTS = `ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_code TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_note TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS price_before TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS discounts (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('percent','fixed')),
  value INTEGER NOT NULL CHECK (value > 0),
  product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
  last_day TEXT NOT NULL DEFAULT '',
  max_uses INTEGER NOT NULL DEFAULT 0,
  once INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_orders_discount ON orders (discount_code) WHERE discount_code <> '';
ALTER TABLE discounts ENABLE ROW LEVEL SECURITY`;
// Each backup that was made (backend/src/backup.js): how = 'daily', 'hand' (Back up now) or 'download'. ok = it was put back in a test and every row was the same.
const ADD_BACKUPS = `CREATE TABLE IF NOT EXISTS backups (
  id SERIAL PRIMARY KEY,
  how TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  size INTEGER NOT NULL DEFAULT 0,
  row_count INTEGER NOT NULL DEFAULT 0,
  key_id TEXT NOT NULL DEFAULT '',
  sent_to TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
ALTER TABLE backups ENABLE ROW LEVEL SECURITY`;
// Applicants: how far the office is with them, the day to call again, and the other districts somebody works in (JSON list; "district" is where they live).
// agent_notes = the notes about one person, and every step and move: kind is note, stage, call, approved or move.
const ADD_APPLICANTS = `ALTER TABLE users ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'new';
ALTER TABLE users ADD COLUMN IF NOT EXISTS next_call TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS work_districts TEXT NOT NULL DEFAULT '[]';
CREATE TABLE IF NOT EXISTS agent_notes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_agent_notes ON agent_notes (user_id, id);
ALTER TABLE agent_notes ENABLE ROW LEVEL SECURITY`;
// Where the customer of an order is ('' = not known), and who sold it with their leaders on that day: [{id, name, level}, ...], the seller first.
// Both stay as they were on the day of the sale, also when somebody moves later. Orders from before get the team of the day this was added.
const SALE_TEAM = `UPDATE orders o SET team = (SELECT json_agg(json_build_object('id', x.id, 'name', x.name, 'level', x.level) ORDER BY x.n)::text
    FROM (VALUES (1, a.id, a.name, a.level), (2, p.id, p.name, p.level), (3, g.id, g.name, g.level)) x (n, id, name, level) WHERE x.id IS NOT NULL)
  FROM users a LEFT JOIN users p ON p.id = a.parent_id LEFT JOIN users g ON g.id = p.parent_id WHERE a.id = o.agent_id AND o.team = ''`;
const ADD_PLACE = `ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_district TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS team TEXT NOT NULL DEFAULT '';
${SALE_TEAM}`;
// The shares nobody had when the order was sold (splitCommission in server.js): JSON { of, list: [{ role, amount }] }, of = the commission that did go to agents.
// They stay with the company, or go to one agent who really helped with the sale (helper = 1 on that commission line).
const ADD_OPEN = `ALTER TABLE orders ADD COLUMN IF NOT EXISTS open_share TEXT NOT NULL DEFAULT '';
ALTER TABLE order_commissions ADD COLUMN IF NOT EXISTS helper INTEGER NOT NULL DEFAULT 0`;
// A finance account only pays the agents (the routes marked finance: true in backend/server.js). It is a role of its own, so anything made for
// admins stays closed to it.
const ADD_FINANCE = `ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','finance','agent','dealer'))`;
// The commission rules, one row for each time they changed in Settings. A row is never changed; an order keeps the number of the rules its commission was made with
// (null = made before this was saved). See policyNow in server.js.
const ADD_POLICIES = `CREATE TABLE IF NOT EXISTS policies (
  id SERIAL PRIMARY KEY,
  rules TEXT NOT NULL,
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
ALTER TABLE policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS policy_id INTEGER REFERENCES policies(id)`;
// A plan paid every month or year can have a setup fee, paid once with the first payment. In an order it is a line of its own (setup = 1), so the plan
// that starts from the order, and its renewals, only know the price of the month or year.
const ADD_SETUP = `ALTER TABLE plans ADD COLUMN IF NOT EXISTS setup_fee INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS setup_cost INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS setup_cost_free INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS setup_type TEXT NOT NULL DEFAULT 'percent' CHECK (setup_type IN ('percent','fixed'));
ALTER TABLE plans ADD COLUMN IF NOT EXISTS setup_value DOUBLE PRECISION NOT NULL DEFAULT 10;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS setup INTEGER NOT NULL DEFAULT 0`;
// An order for a customer who is the lead of another agent waits for a decision of the office (backend/src/checks.js). moved = that commission went to another agent.
const ADD_CHECKS = `ALTER TABLE order_commissions ADD COLUMN IF NOT EXISTS moved INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS order_checks (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  seller_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decision TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  closed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_order_checks_lead ON order_checks (lead_id);
ALTER TABLE order_checks ENABLE ROW LEVEL SECURITY`;
// The same product and the same number as a lead of another agent. Not when the seller has an open lead for it too: the office accepted both.
const CHECK_SALE = `INSERT INTO order_checks (order_id, lead_id, seller_id) SELECT o.id, l.id, o.agent_id FROM orders o JOIN leads l ON l.status IN ('open', 'review') AND l.owner_id <> o.agent_id
    AND l.phone_key = right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 9) AND l.product_id IN (SELECT i.product_id FROM order_items i WHERE i.order_id = o.id)
  WHERE o.id = ? AND o.sub_id IS NULL AND NOT EXISTS (SELECT 1 FROM leads m WHERE m.owner_id = o.agent_id AND m.status = 'open' AND m.product_id = l.product_id AND m.phone_key = l.phone_key)
  ORDER BY (l.status = 'open') DESC, l.id LIMIT 1 ON CONFLICT DO NOTHING`;
// An agent who ordered with their own code: the phone number or the email of the customer is the agent's own. own = what is the same (phone, email or both).
// Such an order waits for the office too. It can also be for the lead of another agent, so lead_id is filled in when there is one.
const OWN_SALE = `INSERT INTO order_checks (order_id, lead_id, seller_id, own) SELECT x.id, x.lead_id, x.agent_id, CASE WHEN x.p AND x.e THEN 'both' WHEN x.p THEN 'phone' ELSE 'email' END
  FROM (SELECT o.id, o.agent_id, o.status, o.sub_id, (SELECT k.lead_id FROM order_checks k WHERE k.order_id = o.id) AS lead_id,
      length(regexp_replace(o.phone, '[^0-9]', '', 'g')) >= 9 AND right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 9) = right(regexp_replace(u.phone, '[^0-9]', '', 'g'), 9) AS p,
      trim(o.email) <> '' AND lower(trim(o.email)) = lower(trim(u.email)) AS e
    FROM orders o JOIN users u ON u.id = o.agent_id) x WHERE x.sub_id IS NULL AND (x.p OR x.e)`;
const OWN_SAVE = 'ON CONFLICT (order_id) DO UPDATE SET own = excluded.own';
// The orders that were made before this check are looked at once. What the office decided already stays as it is.
const ADD_OWN = `ALTER TABLE order_checks ALTER COLUMN lead_id DROP NOT NULL;
ALTER TABLE order_checks ADD COLUMN IF NOT EXISTS own TEXT NOT NULL DEFAULT '';
${OWN_SALE} AND x.status IN ('awaiting_payment','paid','in_progress','delivered') ${OWN_SAVE} WHERE order_checks.closed_at = ''`;
// Dealer shops (backend/src/dealers.js): the business, its places, and what happened with each place. The numbers DL-001, BR-001 and DA-001 are made from the id.
// fix_hash = the link the owner got to correct the application. request_key = one sent form makes one application, also when it is sent twice.
const ADD_DEALERS = `CREATE TABLE IF NOT EXISTS dealers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  reg_no TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL,
  owner_phone TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE TABLE IF NOT EXISTS dealer_branches (
  id SERIAL PRIMARY KEY,
  dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
  public_code TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'submitted' CHECK (state IN ('submitted','review','needs_info','approved','rejected','active','suspended','closed')),
  reason TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL,
  city TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  hours TEXT NOT NULL DEFAULT '',
  services TEXT NOT NULL DEFAULT '[]',
  spot TEXT NOT NULL DEFAULT '',
  docs TEXT NOT NULL DEFAULT '[]',
  manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  leader_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  agent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  phone_ok INTEGER NOT NULL DEFAULT 0,
  docs_ok INTEGER NOT NULL DEFAULT 0,
  not_double INTEGER NOT NULL DEFAULT 0,
  trained INTEGER NOT NULL DEFAULT 0,
  request_key TEXT UNIQUE,
  fix_hash TEXT NOT NULL DEFAULT '',
  agreed_at TEXT NOT NULL DEFAULT '',
  active_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_dealer_branches ON dealer_branches (state, district);
CREATE TABLE IF NOT EXISTS dealer_notes (
  id SERIAL PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_dealer_notes ON dealer_notes (branch_id, id);
ALTER TABLE dealers ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer_notes ENABLE ROW LEVEL SECURITY`;
// The National Identity Card of the owner of a dealer shop. The photos are private: they are kept here, never with the other uploads, and only an admin gets them.
// nic_key = the 12-digit form of the number, so an old and a new card of one person are found as the same. ok = the office checked it. Both are deleted when the shop is rejected.
const ADD_IDS = `CREATE TABLE IF NOT EXISTS dealer_ids (
  dealer_id INTEGER PRIMARY KEY REFERENCES dealers(id) ON DELETE CASCADE,
  nic TEXT NOT NULL,
  nic_key TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE TABLE IF NOT EXISTS id_photos (
  dealer_id INTEGER NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('front','back')),
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (${T}),
  PRIMARY KEY (dealer_id, side)
);
ALTER TABLE dealer_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE id_photos ENABLE ROW LEVEL SECURITY`;
// The identity card of an agent, kept apart like the card of a shop owner. It goes when the agent is deleted or not accepted.
const ADD_AGENT_IDS = `CREATE TABLE IF NOT EXISTS agent_ids (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  nic TEXT NOT NULL,
  nic_key TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE TABLE IF NOT EXISTS agent_id_photos (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('front','back')),
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (${T}),
  PRIMARY KEY (user_id, side)
);
ALTER TABLE agent_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_id_photos ENABLE ROW LEVEL SECURITY`;
// The link of a shop (/?shop=ST001). dealer_codes = codes that do not work any more; they are never given to another shop.
// shop_sessions = the shop of one customer's phone (only a hash of its cookie). dealer_visits = one row for each phone that opened the link of a shop.
// A dealer is a login of its own, so anything made for the office or for agents stays closed to it.
const ADD_SHOP_LINKS = `CREATE TABLE IF NOT EXISTS dealer_codes (
  code TEXT PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '',
  revoked_at TEXT NOT NULL DEFAULT (${T})
);
CREATE TABLE IF NOT EXISTS shop_sessions (
  token_hash TEXT PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS dealer_visits (
  id SERIAL PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id) ON DELETE CASCADE,
  visitor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (${T}),
  UNIQUE (branch_id, visitor)
);
ALTER TABLE dealer_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','finance','agent','dealer'))`;
// Demos at a dealer shop (backend/src/demos.js). lead_id = the customer of an agent; empty when the customer booked it. same_lead = an agent talks to that number already (only the office sees it).
// Only one shop at a time has the demo of a customer.
const ADD_DEMOS = `CREATE TABLE IF NOT EXISTS demos (
  id SERIAL PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id) ON DELETE CASCADE,
  lead_id INTEGER REFERENCES leads(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  business TEXT NOT NULL,
  person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  phone_key TEXT NOT NULL,
  district TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'new',
  wish TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL DEFAULT '',
  next_step TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  same_lead INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  handled INTEGER NOT NULL DEFAULT 0,
  consent_at TEXT NOT NULL,
  request_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (${T}),
  updated_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_demos_branch ON demos (branch_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_demos_one ON demos (lead_id) WHERE state IN ('new', 'accepted', 'booked', 'noshow');
CREATE TABLE IF NOT EXISTS demo_events (
  id SERIAL PRIMARY KEY,
  demo_id INTEGER NOT NULL REFERENCES demos(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_demo_events ON demo_events (demo_id, id);
ALTER TABLE demos ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_events ENABLE ROW LEVEL SECURITY`;
// Orders that came through a dealer shop (backend/src/shop-sales.js). pct = the shop's part of the seller's commission; pct_ok = the management had approved it when the order was made.
const ADD_SHOP_SALES = `CREATE TABLE IF NOT EXISTS shop_sales (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('assisted','direct')),
  via TEXT NOT NULL DEFAULT 'link',
  demo_id INTEGER REFERENCES demos(id) ON DELETE SET NULL,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  pct DOUBLE PRECISION NOT NULL,
  pct_ok INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'hold' CHECK (state IN ('hold','shared','alone')),
  reason TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  closed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shop_sales ON shop_sales (branch_id);
ALTER TABLE shop_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_commissions DROP CONSTRAINT IF EXISTS order_commissions_role_check;
ALTER TABLE order_commissions ADD CONSTRAINT order_commissions_role_check CHECK (role IN ('seller','parent','grandparent','shop'))`;
// The helpers of a dealer shop, and the payouts its owner asks for (backend/src/shop-team.js). office = 1: our office stopped this person.
const ADD_SHOP_TEAM = `CREATE TABLE IF NOT EXISTS dealer_staff (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id),
  jobs TEXT NOT NULL DEFAULT 'demos',
  office INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_dealer_staff ON dealer_staff (branch_id);
CREATE TABLE IF NOT EXISTS payout_asks (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','paid','declined','cancelled','undone')),
  payout_id INTEGER UNIQUE REFERENCES payouts(id),
  reason TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  closed_at TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payout_asks_one ON payout_asks (user_id) WHERE state = 'open';
ALTER TABLE dealer_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE payout_asks ENABLE ROW LEVEL SECURITY`;
// Customers who walk into a dealer shop, with what the shop did, and the WhatsApp clicks of customers who came with the link of a shop (backend/src/walkins.js).
// materials.for_who: '' = a lesson for agents and shops, 'agent' or 'dealer' = only for them.
const ADD_PHOTO = "ALTER TABLE users ADD COLUMN IF NOT EXISTS photo TEXT NOT NULL DEFAULT ''"; // the picture of an agent, for their customer page
const ADD_WALKINS = `CREATE TABLE IF NOT EXISTS shop_customers (
  id SERIAL PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  business TEXT NOT NULL,
  person TEXT NOT NULL,
  phone TEXT NOT NULL,
  phone_key TEXT NOT NULL,
  biz_key TEXT NOT NULL,
  district TEXT NOT NULL DEFAULT '',
  needs TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,
  kept_until TEXT NOT NULL DEFAULT '',
  next_at TEXT NOT NULL DEFAULT '',
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT '',
  consent_at TEXT NOT NULL,
  request_key TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  who TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  updated_at TEXT NOT NULL DEFAULT (${T}),
  closed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shop_customers_branch ON shop_customers (branch_id);
CREATE INDEX IF NOT EXISTS idx_shop_customers_phone ON shop_customers (product_id, phone_key);
CREATE TABLE IF NOT EXISTS shop_customer_events (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES shop_customers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  office INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_shop_customer_events ON shop_customer_events (customer_id);
ALTER TABLE materials ADD COLUMN IF NOT EXISTS for_who TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS wa_clicks (
  id SERIAL PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL DEFAULT 0,
  visitor TEXT NOT NULL,
  ref TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (${T}),
  UNIQUE (branch_id, visitor, product_id)
);
${['shop_customers', 'shop_customer_events', 'wa_clicks'].map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`).join(';\n')}`;
// The one-time branding and training package of a dealer shop (backend/src/kits.js). It is not an order: nothing here makes commission, a renewal or a sale.
// kit_payments keeps every amount that came in or went back. One bank reference counts once. dealer_certs: one valid certificate for each branch.
const ADD_KITS = `CREATE TABLE IF NOT EXISTS kit_orders (
  id SERIAL PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id),
  sku TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price > 0),
  terms_version INTEGER NOT NULL,
  terms TEXT NOT NULL,
  agreed_by TEXT NOT NULL,
  agreed_at TEXT NOT NULL,
  request_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','cancelled','refunded')),
  slip TEXT NOT NULL DEFAULT '',
  slip_at TEXT NOT NULL DEFAULT '',
  slip_note TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL DEFAULT '',
  issue TEXT NOT NULL DEFAULT '',
  issue_at TEXT NOT NULL DEFAULT '',
  issue_reply TEXT NOT NULL DEFAULT '',
  issue_open INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_kit_one ON kit_orders (branch_id) WHERE state = 'open';
CREATE TABLE IF NOT EXISTS kit_payments (
  id SERIAL PRIMARY KEY,
  kit_id INTEGER NOT NULL REFERENCES kit_orders(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','refund')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  ref TEXT NOT NULL,
  ref_key TEXT NOT NULL,
  slip TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL,
  undone_at TEXT NOT NULL DEFAULT '',
  undone_why TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_kit_payments ON kit_payments (kit_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_kit_ref ON kit_payments (ref_key) WHERE kind = 'in' AND undone_at = '';
CREATE TABLE IF NOT EXISTS kit_proofs (
  kit_id INTEGER NOT NULL REFERENCES kit_orders(id),
  version INTEGER NOT NULL,
  art TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'sent' CHECK (state IN ('sent','approved','changes','old')),
  reply TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL,
  closed_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  PRIMARY KEY (kit_id, version)
);
CREATE TABLE IF NOT EXISTS kit_items (
  kit_id INTEGER NOT NULL REFERENCES kit_orders(id),
  item TEXT NOT NULL CHECK (item IN ('board','certificate','stand','training')),
  state TEXT NOT NULL DEFAULT 'pending',
  at TEXT NOT NULL DEFAULT '',
  track TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (kit_id, item)
);
CREATE TABLE IF NOT EXISTS dealer_certs (
  id SERIAL PRIMARY KEY,
  serial TEXT NOT NULL UNIQUE,
  branch_id INTEGER NOT NULL REFERENCES dealer_branches(id),
  kit_id INTEGER NOT NULL REFERENCES kit_orders(id),
  shop TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'valid' CHECK (state IN ('valid','revoked')),
  reason TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL,
  revoked_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cert_one ON dealer_certs (branch_id) WHERE state = 'valid';
${['kit_orders', 'kit_payments', 'kit_proofs', 'kit_items', 'dealer_certs'].map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`).join(';\n')}`;
// Customer leads (backend/src/leads.js): a business somebody talks to about one product. status is open, review (looks like another one), won or lost.
// biz_key and phone_key are the name and the number in one form. Only one open lead for the same business, number and product.
const ADD_LEADS = `CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  business TEXT NOT NULL,
  person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  district TEXT NOT NULL DEFAULT '',
  needs TEXT NOT NULL DEFAULT '',
  first_day TEXT NOT NULL,
  status TEXT NOT NULL,
  protected_until TEXT NOT NULL DEFAULT '',
  next_at TEXT NOT NULL DEFAULT '',
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  lost_reason TEXT NOT NULL DEFAULT '',
  like_id INTEGER,
  biz_key TEXT NOT NULL,
  phone_key TEXT NOT NULL,
  warned_for TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  updated_at TEXT NOT NULL DEFAULT (${T}),
  closed_at TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_one ON leads (product_id, phone_key, biz_key) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_leads_owner ON leads (owner_id);
CREATE TABLE IF NOT EXISTS lead_events (
  id SERIAL PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  who TEXT NOT NULL DEFAULT '',
  office INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_lead_events ON lead_events (lead_id, id);
CREATE TABLE IF NOT EXISTS lead_asks (
  id SERIAL PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  answer TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  closed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_lead_asks ON lead_asks (lead_id);
CREATE TABLE IF NOT EXISTS meetings (
  id SERIAL PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  online INTEGER NOT NULL DEFAULT 0,
  district TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  people TEXT NOT NULL DEFAULT '',
  helper_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'planned',
  result TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_meetings ON meetings (lead_id);
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_asks ENABLE ROW LEVEL SECURITY;
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY`;
// Errors of the site (backend/src/problems.js): the same error is one row with a count.
const ADD_PROBLEMS = `CREATE TABLE IF NOT EXISTS problems (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  what TEXT NOT NULL,
  spot TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  n INTEGER NOT NULL DEFAULT 1,
  back INTEGER NOT NULL DEFAULT 0,
  fixed INTEGER NOT NULL DEFAULT 0,
  mail_ms BIGINT NOT NULL DEFAULT 0,
  last_ms BIGINT NOT NULL DEFAULT 0,
  first_at TEXT NOT NULL DEFAULT (${T}),
  last_at TEXT NOT NULL DEFAULT (${T})
);
ALTER TABLE problems ENABLE ROW LEVEL SECURITY`;
// Security: who is signed in (device, place, last use), the audit log, and counted tries (wrong passwords and so on).
// Row Level Security is switched on here too, so Supabase's public API can never read these tables.
const ADD_SECURITY = `
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS device TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS place TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tries (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  ip TEXT NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tries ON tries(kind, at);
ALTER TABLE tries ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (${T}),
  ms BIGINT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  who TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  what TEXT NOT NULL,
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  n INTEGER NOT NULL DEFAULT 1,
  level TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id, id);
CREATE INDEX IF NOT EXISTS idx_audit_code ON audit_log(code, ms);
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
`;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin','agent')),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended')),
  agent_code TEXT UNIQUE,
  commission_rate DOUBLE PRECISION,
  bank_details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  -- Agent teams: parent_id = the agent who brought them in; level 1 = Business Development Manager, 2 = Team Leader, 3 = Sales Partner.
  parent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  level INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email));
-- District (one of Sri Lanka's 25, see backend/src/districts.js); '' = not set.
ALTER TABLE users ADD COLUMN IF NOT EXISTS district TEXT NOT NULL DEFAULT '';
-- A team member an agent asked for: their note to the admin (shown with the request until it is approved).
ALTER TABLE users ADD COLUMN IF NOT EXISTS request_note TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_users_district ON users(district);
CREATE INDEX IF NOT EXISTS idx_users_parent ON users(parent_id);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  icon TEXT NOT NULL DEFAULT 'box',
  sort INTEGER NOT NULL DEFAULT 0
);
-- type: software (licenses / subscriptions), website (built for the customer), digital (files, templates)
-- delivery_mode: auto = a key from the key list is given when payment is confirmed; manual = admin delivers
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'software' CHECK (type IN ('software','website','digital')),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  tagline TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  features TEXT NOT NULL DEFAULT '[]',
  specs TEXT NOT NULL DEFAULT '[]',
  images TEXT NOT NULL DEFAULT '[]',
  video TEXT NOT NULL DEFAULT '',
  delivery_mode TEXT NOT NULL DEFAULT 'auto' CHECK (delivery_mode IN ('auto','manual')),
  delivery_time TEXT NOT NULL DEFAULT '',
  requirements_prompt TEXT NOT NULL DEFAULT '',
  featured INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (${T}),
  updated_at TEXT NOT NULL DEFAULT (${T})
);
-- The same texts in Sinhala and Tamil: {"si":{"tagline","description","features","requirements_prompt"},"ta":{...}}.
${ADD_WORDS};
CREATE INDEX IF NOT EXISTS idx_products_cat ON products(category_id);
CREATE TABLE IF NOT EXISTS plans (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL,
  compare_price INTEGER,
  cost_price INTEGER NOT NULL DEFAULT 0,
  commission_type TEXT NOT NULL DEFAULT 'percent' CHECK (commission_type IN ('percent','fixed')),
  commission_value DOUBLE PRECISION NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_plans_product ON plans(product_id);
CREATE TABLE IF NOT EXISTS agent_overrides (
  agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  price INTEGER,
  commission_type TEXT CHECK (commission_type IN ('percent','fixed')),
  commission_value DOUBLE PRECISION,
  PRIMARY KEY (agent_id, plan_id)
);
-- status: awaiting_payment -> paid -> in_progress -> delivered, or cancelled
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  token TEXT NOT NULL,
  agent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL DEFAULT 'bank',
  slip TEXT NOT NULL DEFAULT '',
  slip_at TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting_payment',
  subtotal INTEGER NOT NULL,
  total INTEGER NOT NULL,
  total_cost INTEGER NOT NULL DEFAULT 0,
  total_commission INTEGER NOT NULL DEFAULT 0,
  delivery_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T}),
  updated_at TEXT NOT NULL DEFAULT (${T}),
  paid_at TEXT,
  delivered_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_agent ON orders(agent_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  plan_name TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'box',
  type TEXT NOT NULL DEFAULT 'software',
  delivery_mode TEXT NOT NULL DEFAULT 'auto',
  qty INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  unit_commission INTEGER NOT NULL DEFAULT 0,
  requirements TEXT NOT NULL DEFAULT '',
  delivered TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS license_keys (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  plan_id INTEGER REFERENCES plans(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  order_item_id INTEGER REFERENCES order_items(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (${T}),
  assigned_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_keys_free ON license_keys(product_id, plan_id, order_item_id);
CREATE TABLE IF NOT EXISTS payouts (
  id SERIAL PRIMARY KEY,
  agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- How an order's agent commission is shared: the seller, their parent agent and their grandparent agent.
CREATE TABLE IF NOT EXISTS order_commissions (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('seller','parent','grandparent')),
  amount INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oc_agent ON order_commissions(agent_id);
CREATE INDEX IF NOT EXISTS idx_oc_order ON order_commissions(order_id);
-- Uploaded files, on hosts with no lasting disk (see backend/src/storage.js). Stored uncompressed so pieces can be read quickly.
-- One-time links sent by email: set your password (new account) or reset it. Only a hash of the token is kept.
CREATE TABLE IF NOT EXISTS password_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  used_at BIGINT,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_pwtokens_user ON password_tokens(user_id);
-- Messages. A conversation is an agent with the store (kind 'store', b_id empty; any admin answers), or two agents in
-- the same team (kind 'team', a_id < b_id). Admins can read every conversation.
CREATE TABLE IF NOT EXISTS conversations (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  a_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  last_at TEXT NOT NULL DEFAULT (${T}),
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_pair ON conversations (kind, a_id, COALESCE(b_id, 0));
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (${T})
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
-- The newest message each person has seen in a conversation (for unread counts).
CREATE TABLE IF NOT EXISTS message_reads (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  last_read INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, conversation_id)
);
CREATE TABLE IF NOT EXISTS files (
  name TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  data BYTEA NOT NULL,
  created_at TEXT NOT NULL DEFAULT (${T})
);
ALTER TABLE files ALTER COLUMN data SET STORAGE EXTERNAL;
${ADD_ASSIGNED};
${ADD_AGREED};
${ADD_CODES};
${ADD_PHONE};
${ADD_TWO_STEP};
${ADD_LEDGER};
${ADD_SUBS};
${ADD_COST};
${ADD_CHANGE};
${ADD_REMIND};
${ADD_MATERIALS};
${ADD_HOME};
${ADD_PAY_BY};
${ADD_EVENTS};
${ADD_RECEIVED};
${ADD_DISCOUNTS};
${ADD_BACKUPS};
${ADD_PROBLEMS};
${ADD_WISH};
${ADD_APPLICANTS};
${ADD_LEADS};
${ADD_PLACE};
${ADD_CHECKS};
${ADD_OWN};
${ADD_OPEN};
${ADD_FINANCE};
${ADD_POLICIES};
${ADD_SETUP};
${ADD_DEALERS};
${ADD_SHOP_LINKS};
${ADD_DEMOS};
${ADD_SHOP_SALES};
${ADD_SHOP_TEAM};
${ADD_KITS};
${ADD_IDS};
${ADD_AGENT_IDS};
${ADD_WALKINS};
${ADD_PHOTO};
${ADD_SECURITY}`;
const TABLES = ['users', 'sessions', 'categories', 'products', 'plans', 'agent_overrides', 'orders', 'order_items', 'license_keys', 'payouts', 'settings', 'order_commissions', 'files', 'password_tokens', 'conversations', 'messages', 'message_reads', 'tries', 'audit_log', 'phone_codes', 'refunds', 'ledger', 'subs', 'materials', 'material_done'];
// Every table of the shop, in the order they are made. Read from the schema itself, so a backup can't forget a new one.
const ALL_TABLES = [...new Set([...SCHEMA.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+)/g)].map((m) => m[1]))];

// ---------- start / stop ----------
function poolFor(url) {
  let host = '';
  try {
    const u = new URL(url);
    host = u.hostname;
    // "sslmode=..." in the link would override the SSL setting below; drop it.
    for (const k of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'channel_binding']) u.searchParams.delete(k);
    url = u.toString();
  } catch { /* not a URL: let pg report it */ }
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(host);
  // Supabase Session Pooler allows ~15 total clients; keep per-instance pool tiny (1 on Vercel) and release idle clients fast.
  const defaultMax = process.env.VERCEL ? 1 : 2;
  const defaultIdle = process.env.VERCEL ? 5000 : 15000;
  return new Pool({ connectionString: url, ssl: isLocal || process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX) || defaultMax, connectionTimeoutMillis: 15000, idleTimeoutMillis: defaultIdle, allowExitOnIdle: true });
}

// Supabase's session pooler (port 5432) lets in about 15 connections in all, and every running copy of the site on Vercel
// keeps one, so a busy minute locks everybody out. Its transaction pooler (same address, port 6543) shares them out per
// query and takes hundreds. Nothing here needs a connection of its own between queries: tx() stays on one until COMMIT.
function sharedUrl(url) {
  try {
    const u = new URL(url);
    if (!/\.pooler\.supabase\.com$/i.test(u.hostname) || (u.port && u.port !== '5432')) return '';
    u.port = '6543';
    return u.toString();
  } catch { return ''; }
}
// The transaction pooler when it answers, otherwise the address as it was given.
async function hostedPool(url) {
  const shared = sharedUrl(url);
  if (shared) {
    const p = poolFor(shared);
    try { await p.query('SELECT 1'); return p; } catch (e) {
      console.error('Transaction pooler not available, using the given address:', e.code || e.message);
      p.end().catch(() => {});
    }
  }
  return poolFor(url);
}

async function startLocal() {
  const { PGlite } = require('@electric-sql/pglite');
  const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Only one program may open the built-in database at a time; two at once can damage it.
  const lock = path.join(DATA_DIR, 'pg.lock');
  try {
    const other = Number(fs.readFileSync(lock, 'utf8'));
    if (other && other !== process.pid) {
      let alive = true;
      try { process.kill(other, 0); } catch { alive = false; }
      if (alive) throw new Error(`the built-in database is already open in another running copy of the shop (process ${other}). Stop that one first`);
    }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  fs.writeFileSync(lock, String(process.pid));
  const unlock = () => { try { if (fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.rmSync(lock); } catch { /* already gone */ } };
  process.once('exit', unlock);
  // Ctrl+C / stop: close the database properly first, so it is not left half-written.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, async () => {
      try { await close(); } catch { /* closing anyway */ }
      unlock();
      process.exit(0);
    });
  }
  const pg = new PGlite(path.join(DATA_DIR, 'pg'));
  await pg.waitReady;
  const port = Number(process.env.LOCAL_PG_PORT) || await freePort();
  const server = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port });
  await server.start();
  local = { pg, server };
  // One connection: PGlite runs one query at a time anyway.
  return new Pool({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres', ssl: false, max: 1 });
}
// Ask the system for a free local port (Windows reserves some ranges, so guessing can fail).
function freePort() {
  return new Promise((resolve, reject) => {
    const s = require('node:net').createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// Vercel's Neon database sets DATABASE_URL (and POSTGRES_URL); either works.
if (!process.env.DATABASE_URL && process.env.POSTGRES_URL) process.env.DATABASE_URL = process.env.POSTGRES_URL;

let started = null;
function init() {
  if (!started) started = (async () => {
    testSite.checkEnv();
    // A host like Vercel has no lasting disk, so the built-in database would lose everything.
    if (process.env.VERCEL && !process.env.DATABASE_URL) throw new Error('No DATABASE_URL: add a Postgres database to this Vercel project');
    pool = !process.env.DATABASE_URL ? await startLocal() : process.env.VERCEL ? await hostedPool(process.env.DATABASE_URL) : poolFor(process.env.DATABASE_URL);
    const fresh = await testSite.checkDatabase(query); // stops here when this is the other site's database
    let ready = false;
    if (process.env.VERCEL) {
      try {
        await query('SELECT 1 FROM settings LIMIT 1');
        ready = true;
      } catch (e) {
        // Only fall through to schema creation if the table does not exist yet (42P01); rethrow connection/auth errors.
        if (e.code !== '42P01') throw e;
      }
      if (ready) {
        // Columns added after the online database was made (42703 = the column is not there yet).
        try { await query('SELECT words FROM products LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(ADD_WORDS); }
        try { await query('SELECT assigned_to FROM orders LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(ADD_ASSIGNED); }
        try { await query('SELECT o.agreed_at, u.agreed_at FROM orders o, users u LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(ADD_AGREED); }
        try { await query('SELECT want_level, want_code FROM users LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(ADD_WISH); }
        try { await query('SELECT p.code, pl.code, pl.billing FROM products p, plans pl LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(ADD_CODES); }
        // Tables added later (42P01 = not there yet). The lock lets one copy of the site do it at a time.
        try { await query('SELECT 1 FROM audit_log LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_SECURITY}`); }
        try { await query('SELECT 1 FROM phone_codes LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_PHONE}`); }
        try { await query('SELECT 1 FROM ledger LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_LEDGER}`); }
        try { await query('SELECT 1 FROM subs LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_SUBS}`); }
        try { await query('SELECT cost_units FROM order_items LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_COST}`); }
        try { await query('SELECT was_plan FROM subs LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_CHANGE}`); }
        try { await query('SELECT remind_error FROM subs LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_REMIND}`); }
        try { await query('SELECT 1 FROM material_done LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_MATERIALS}`); }
        try { await query('SELECT 1 FROM signin_steps LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_TWO_STEP}`); }
        try { await query('SELECT 1 FROM ext_events LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_EVENTS}`); }
        try { await query('SELECT 1 FROM order_payments LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_RECEIVED}`); }
        try { await query('SELECT 1 FROM discounts LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_DISCOUNTS}`); }
        try { await query('SELECT 1 FROM backups LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_BACKUPS}`); }
        try { await query('SELECT 1 FROM problems LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_PROBLEMS}`); }
        try { await query('SELECT 1 FROM agent_notes LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_APPLICANTS}`); }
        try { await query('SELECT 1 FROM meetings LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_LEADS}`); }
        try { await query('SELECT customer_district, team FROM orders LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_PLACE}`); }
        try { await query('SELECT 1 FROM order_checks LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_CHECKS}`); }
        try { await query('SELECT own FROM order_checks LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_OWN}`); }
        try { await query('SELECT helper FROM order_commissions LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_OPEN}`); }
        if (!(await query("SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check' AND pg_get_constraintdef(oid) LIKE '%finance%'")).rows.length) await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_FINANCE}`);
        try { await query('SELECT policy_id FROM orders LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_POLICIES}`); }
        try { await query('SELECT home FROM materials LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_HOME}`); }
        try { await query('SELECT pay_by FROM orders LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_PAY_BY}`); }
        try { await query('SELECT setup FROM order_items LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_SETUP}`); }
        try { await query('SELECT 1 FROM dealer_notes LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_DEALERS}`); }
        try { await query('SELECT 1 FROM dealer_visits LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_SHOP_LINKS}`); }
        try { await query('SELECT 1 FROM demo_events LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_DEMOS}`); }
        try { await query('SELECT 1 FROM shop_sales LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_SHOP_SALES}`); }
        try { await query('SELECT 1 FROM payout_asks LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_SHOP_TEAM}`); }
        try { await query('SELECT 1 FROM dealer_certs LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_KITS}`); }
        try { await query('SELECT 1 FROM id_photos LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_IDS}`); }
        try { await query('SELECT 1 FROM agent_id_photos LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_AGENT_IDS}`); }
        try { await query('SELECT 1 FROM wa_clicks LIMIT 1'); } catch (e) { if (e.code !== '42P01') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_WALKINS}`); }
        try { await query('SELECT photo FROM users LIMIT 1'); } catch (e) { if (e.code !== '42703') throw e; await query(`SELECT pg_advisory_xact_lock(73021); ${ADD_PHOTO}`); }
      }
    }
    if (!ready) {
      await query(fresh && testSite.on() ? `${SCHEMA};\n${testSite.MARK}` : SCHEMA);
      // Supabase also serves tables through its public API. With Row Level Security on and no policies, that API
      // cannot read or change them; the shop itself connects as the table owner, which is not limited.
      for (const t of TABLES) await query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await defaultSettings();
      await fillDistricts();
      await seed();
    }
    if (testSite.on()) await testAdmin();
    return { where: process.env.DATABASE_URL ? 'online database (DATABASE_URL)' : `built-in database (${path.join(DATA_DIR, 'pg')})` };
  })();
  // A failed start (e.g. database asleep) is retried on the next request instead of being remembered.
  started.catch(() => { started = null; });
  return started;
}

// A connection of its own for long work (backups), so the shop's few connections stay free. { client, done }.
async function ownClient() {
  if (!process.env.DATABASE_URL) { const client = await pool.connect(); return { client, done: async () => client.release() }; } // the built-in database has only one
  const p = process.env.VERCEL ? await hostedPool(process.env.DATABASE_URL) : poolFor(process.env.DATABASE_URL);
  try {
    const client = await p.connect();
    client.on('error', (e) => console.error('Backup connection:', e.message));
    return { client, done: async () => { client.release(); await p.end().catch(() => {}); } };
  } catch (e) { p.end().catch(() => {}); throw e; }
}

async function close() {
  if (pool) await pool.end().catch(() => {});
  if (local) { await local.server.stop().catch(() => {}); await local.pg.close().catch(() => {}); }
  pool = null; local = null; started = null;
}

// ---------- passwords ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 64);
  const real = Buffer.from(hash, 'hex');
  return real.length === test.length && crypto.timingSafeEqual(real, test);
}
function randomPassword() {
  return crypto.randomBytes(9).toString('base64url');
}
const AGENT_CODE_PREFIX = { 1: 'ST-BDM-', 2: 'ST-TL-', 3: 'ST-SP-' };
function agentCodePrefix(level) {
  return AGENT_CODE_PREFIX[Number(level)] || 'ST-AGT-';
}
async function newAgentCode(level = 1) {
  const prefix = agentCodePrefix(level);
  const rows = await db.prepare('SELECT agent_code FROM users WHERE agent_code LIKE ?').all(`${prefix}%`);
  let max = 0;
  for (const r of rows) {
    const m = String(r.agent_code || '').slice(prefix.length).match(/^(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  for (let n = max + 1; ; n++) {
    const code = `${prefix}${String(n).padStart(3, '0')}`;
    if (!(await db.prepare('SELECT 1 FROM users WHERE agent_code = ?').get(code))) return code;
  }
}

// ---------- settings ----------
const DEFAULT_SETTINGS = {
  store_name: 'SmartTime',
  tagline: 'Your Network. Your Business. Your Future.',
  currency: 'Rs.',
  whatsapp: '',
  hotline: '',
  // Who signs the emails and SMS, under each message. An empty one is left out.
  company: 'Gloma International (Pvt) Ltd',
  address: 'No. 15/1/8, Mathagoda Junction,\nKottawa, Pannipitiya',
  contact_phone: '+94 77 065 4639',
  bank_details: '',
  // Asked at the checkout. Managed per-product in Admin -> Products -> Delivery.
  questions: '[]',
  // Agent teams: share of a seller's commission that goes up the team, and how many people each level may add.
  team_parent_pct: '20',
  team_grand_pct: '10',
  team_limit_l1: '10',
  team_limit_l2: '5',
  // Commission: when it is approved (days after the delivery, by itself or by an admin), when it is paid (see RULES in ledger.js) and how much
  // at a time (0 = no limit), and who gets the share of an empty post above the seller: 'company', or 'seller' as it was before (then it was the setting vacant_share).
  refund_days: '7',
  commission_approval: 'auto',
  payout_days: '15,last',
  payout_min: '0',
  payout_max: '0',
  empty_share: 'company',
  // Plans paid every month or year: renewals pay commission for this many months after the first payment (0 = no end).
  renewal_months: '12',
  // Reminders before the next payment of a plan: how many days before ('' = off), and by 'both' (email and SMS) or 'email'.
  remind_days: '3',
  remind_by: 'both',
  // The most commission one sale can pay, as % of the price less your cost (0 = no limit): the first sale and a renewal.
  comm_cap_first: '30',
  comm_cap_renew: '15',
  // How many days a new customer lead stays with the agent who wrote it down first.
  lead_days: '3',
  // How many days a customer has to pay after they order. A late order is not cancelled by itself.
  pay_days: '3',
  // Automatic reply in the Store chat when an agent messages and no admin replies within N minutes (0 = off).
  chat_auto_reply_mins: '5',
  chat_auto_reply: 'Thank you for your message! Our team has received it and will reply to you shortly.\n\nඔබගේ පණිවිඩය අප වෙත ලැබුණි. අපගේ කණ්ඩායම හැකි ඉක්මනින් ඔබට පිළිතුරු ලබා දෙනු ඇත.\n\nஉங்கள் செய்தி எங்களுக்குக் கிடைத்துள்ளது. எங்கள் குழு விரைவில் உங்களுக்குப் பதிலளிக்கும்.',
  // Colour theme for the whole site: forest (the default, Gloma navy and gold), indigo, ocean, sunset, berry or royal.
  palette: 'forest',
  // Emails to the admins: a new device signed in, wrong passwords for an admin, bank details or payouts changed.
  alert_device: '1',
  alert_tries: '1',
  alert_money: '1',
  alert_errors: '1',
};

// Agents saved before districts existed: fill the district in from their city when it is clear (e.g. Negombo -> Gampaha).
async function fillDistricts() {
  const { districtFromCity } = require('./districts');
  const rows = await db.prepare("SELECT id, city FROM users WHERE role = 'agent' AND district = '' AND city != ''").all();
  for (const r of rows) {
    const d = districtFromCity(r.city);
    if (d) await db.prepare('UPDATE users SET district = ? WHERE id = ?').run(d, r.id);
  }
}

// Add any missing setting with its default value (existing ones are kept).
async function defaultSettings() {
  const ins = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) await ins.run(k, v);
  // Settings from older versions that no longer exist (demo sign-in, public sign-up).
  await db.prepare("DELETE FROM settings WHERE key IN ('demo_mode', 'agent_auto_approve')").run();
}

async function getSettings() {
  const out = {};
  for (const r of await db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  // The shop was called TechNest / Gloma Nest before. A database that still has an old name shows SmartTime.
  if (out.store_name === 'TechNest' || out.store_name === 'Gloma Nest') out.store_name = 'SmartTime';
  // The first version had a shorter company name and no address: a save from then gets the full ones.
  if (out.company === 'Gloma International') { delete out.company; if (!out.address) delete out.address; }
  for (const k of ['company', 'address', 'contact_phone', 'questions', 'refund_days', 'commission_approval', 'payout_days', 'payout_min', 'payout_max', 'empty_share', 'renewal_months', 'comm_cap_first', 'comm_cap_renew', 'remind_days', 'remind_by', 'lead_days', 'pay_days']) if (out[k] === undefined) out[k] = DEFAULT_SETTINGS[k]; // added later
  // Same for the first tagline, unless the admin typed their own.
  if (out.tagline === 'Software, websites and digital tools. Delivered fast.') out.tagline = DEFAULT_SETTINGS.tagline;
  return out;
}

// The test site makes its own admin: TEST_EMAIL and TEST_PASSWORD.
async function testAdmin() {
  if (await db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) return;
  await db.prepare("INSERT INTO users (role, name, email, password_hash, status) VALUES ('admin', 'Test Admin', ?, ?, 'active') ON CONFLICT DO NOTHING")
    .run(testSite.emails()[0].toLowerCase(), hashPassword(testSite.password()));
}

// ---------- first-run seed: just an admin with a random password (no sample products; add your own in Admin) ----------
async function seed() {
  // backend/seed-demo.js and the data copy script load their own data instead. On Vercel the login file could not be saved,
  // so an empty online database is filled from this PC (npm run copy-data / npm run seed).
  if (process.env.SKIP_SEED || process.env.VERCEL || testSite.on()) return;
  if (await db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) return;
  const adminPw = randomPassword();
  await db.prepare(`INSERT INTO users (role, name, email, password_hash, status) VALUES ('admin', 'Store Admin', 'admin@technest.lk', ?, 'active')`)
    .run(hashPassword(adminPw));
  const file = path.join(ROOT, 'ADMIN_LOGIN.txt');
  fs.writeFileSync(file, ['SmartTime - first-run admin login (change the password after you sign in)', '',
    'Email:    admin@technest.lk', `Password: ${adminPw}`, '', 'Delete this file once you have saved the password somewhere safe.', ''].join('\n'));
  console.log(`\n  First run: the admin login was written to ${file}\n`);
}

// Save the place and the team with a new order. from = an order of the same plan: a renewal belongs to the same team, and to the place the customer has now.
async function markSale(id, { district = '', from = null } = {}) {
  if (from) {
    await db.prepare(`UPDATE orders SET team = f.team, customer_district = f.customer_district FROM (SELECT (SELECT team FROM orders WHERE id = ?) AS team,
      (SELECT customer_district FROM orders WHERE id = ? OR (sub_id = ? AND id <> ?) ORDER BY id DESC LIMIT 1) AS customer_district) f WHERE orders.id = ?`).run(from.order_id, from.order_id, from.id, id, id);
  } else {
    await db.prepare('UPDATE orders SET customer_district = ? WHERE id = ?').run(district, id);
    await db.prepare(CHECK_SALE).run(id);
    await db.prepare(`${OWN_SALE} AND x.id = ? ${OWN_SAVE}`).run(id);
  }
  await db.prepare(`${SALE_TEAM} AND o.id = ?`).run(id);
}

module.exports = { markSale, SALE_TEAM, db, tx, init, close, query, sqlTime, TABLES, SCHEMA, ALL_TABLES, ownClient, LEDGER_FILL, hashPassword, verifyPassword, newAgentCode, agentCodePrefix, getSettings, defaultSettings, ROOT, DATA_DIR };
