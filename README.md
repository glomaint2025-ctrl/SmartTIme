# SmartTime – digital products store with agents & commissions

**Something is wrong, or you are taking over this site?** Start with [HANDOVER.md](HANDOVER.md).

Sell **software subscriptions** (Photoshop, CapCut, Canva...), **websites** you build for customers, and **downloads**
(templates, presets). Agents share products and earn commission.

| Who | Pages | What they can do |
| --- | --- | --- |
| Customers | `/`, `/shop`, `/product`, `/checkout`, `/order`, `/track` | Watch the preview video and photos, pick a plan, pay by bank transfer, upload the slip, get keys / links / website details on their private order page |
| Agents | `/register`, `/login`, `/agent` | Apply to become an agent; after admin approval, see every plan's price and commission, share product links, and follow sales and earnings. |
| Admin | `/admin` | Add products with photos, preview video, plans and details; keep a list of keys / links; check slips and confirm payments; deliver websites; manage agents, custom pricing, payouts and profit |

Needs Node.js 22.13 or newer. Data is kept in **PostgreSQL**:
- **Online:** Supabase. Put `DATABASE_URL` (and the Supabase Storage keys) in a `.env` file. See **[SUPABASE_SETUP.md](SUPABASE_SETUP.md)**
  for making the database. The live site runs on Vercel (HANDOVER.md, part 5).
- **On this PC with no `.env`:** a built-in Postgres (PGlite) stored in `data/pg`. Nothing else to install.

## Run it

```bash
npm install
npm start
```

Open http://localhost:3000. On the very first run (empty database), only an admin account is created and its password
is written to `ADMIN_LOGIN.txt`. The shop starts empty: add categories, products and agents in the admin panel.
For testing only, `npm run seed` wipes the database and loads a sample team and products (logins in `LOGINS.txt`).

### Accounts

Anyone can apply to become an agent at `/register`. Applications remain pending until the admin approves them in **Admin → Agents**; applicants can sign in with their chosen password after approval. The admin creates team-member accounts and assigns their leader. Everyone signs in at `/login`.

Start over with an empty database:

```bash
npm run reset
```

## How a sale works

1. **Admin adds a product** (Admin → Products → Add product): type (Software / Website / Download), photos, a preview video
   (YouTube link, or an MP4 up to 50 MB), what you get, details, and one or more **plans** (e.g. 1 Month / 1 Year).
   Each plan has its own price, your cost and the agent commission.
2. **Delivery type**
   - *Automatic from key list*: paste keys, account details or download links (one per line) under **Keys**.
     When you confirm a payment, the customer gets the next free line. A plan with no keys left shows "Sold out".
   - *I deliver it* (websites): the customer answers your questions at checkout. After payment you write the website
     link / logins in the order and mark it delivered.
3. **Customer orders**: name, WhatsApp number, email. They pay by bank transfer and upload the slip (at checkout or
   later on their order page). They get a private order link, also saved under **My orders** on their device.
4. **Admin checks the slip** (Admin → Orders → "Slip to check") and clicks **Payment received**.
   Keys are delivered at once; website orders move to **To deliver**. The order screen has a WhatsApp button
   that sends the customer their order link.
5. **Agent commission** is *pending* until the order is **delivered**, then it is *earned*.
   **Agent balance = earned − payouts.** Record payouts in Admin → Payouts.

### Agent teams

- A **Business Development Manager** (level 1) can have up to **10 Team Leaders**, and each **Team Leader** (level 2) up to **5 Sales Partners**.
  Sales Partners (level 3) cannot have a team. The admin builds the teams by picking the leader in **Add agent**.
- A district can have any number of managers. A team is made by its leaders, not by its district, so its people can live anywhere.
  The map in **Admin → Districts** counts each active person once, in the district where they live.
- A sale's commission is **split**: the seller's direct leader gets **20%** of it and the top leader **10%**; the seller keeps
  the rest. The customer price and your cost don't change. Change the % and the 10 / 5 limits in **Admin → Settings → Agent teams**.
- The split is saved with each order, so changing the settings later does not change past orders.
  A suspended leader gets no share; it stays with the seller.

Commission rules for an agent, strongest first: a custom rule for that plan (Admin → Agents → Manage, which can also set a
special price) → the agent's "commission on all items" → the plan's default.
**Profit = price − your cost − agent commission.**

## Files

```
frontend/              Website (HTML, CSS, JS)
  js/common.js          Shared: cart, icons, API, header/footer, video player
  js/shell.js           Dashboard layout used by agent + admin
  js/agent.js           Agent dashboard
  js/admin.js           Admin panel
backend/
  server.js             HTTP server + all API routes
  src/db.js             Postgres connection (Supabase or built-in), schema, first-run admin
  src/storage.js        Uploaded files: Supabase Storage, or the local uploads/ folder
  src/catalog.js        The 12 sample products
  seed-demo.js          Wipe and load the demo team + products (npm run seed)
  copy-to-postgres.js   One-time copy of the old SQLite data into Postgres (npm run copy-data)
data/pg/                Built-in database (when there is no DATABASE_URL)
uploads/                Photos, videos and payment slips (when Supabase Storage is not set up)
```

### The money that really came

"Payment received" asks for the amount in your bank. Less than the price: wait for the rest (nothing is delivered and nothing is earned yet), or
accept it, and commission, reports and refunds count with what was paid. More than the price pays no extra commission. Each transfer is a line in `order_payments`.

### Discounts

Products -> Discounts has the codes customers type at the checkout (percent or rupees, one product or all, last day, how many orders, once for each phone).
A discount for one order is given in the order's window, before the payment. Commission is counted from the lower price, and never over the limit after the cost.
A monthly plan keeps its price, so the next payment is without the discount. The code box shows at the checkout only while a code is on.

## Payments from other products (OnlineXco)

A product that bills its own customers can send its payments to SmartTime. Each payment becomes an order with its commission.
- **Admin → Settings → Connections**: connect the product (it needs a product code, and codes on its monthly or yearly plans), give the secret key to its developer, test, then **Go live**.
- The developer's guide is the page `/integration` (`frontend/integration.html`). The code is `backend/src/events.js`.
- The secret keys are kept encrypted. Set `INTEGRATION_KEY` (32 or more random characters) in the server's environment first, and do not change it later.
- Events that wait for another one are tried again after each new event and once a day with the reminders (`CRON_SECRET`).

## Backups

Every night (`/api/cron/backup`, needs `CRON_SECRET`) the server makes one locked file with every table, puts it back into empty test tables
(in a transaction that is always undone), compares every row, and sends the file to the store's own Gmail. A failure is emailed to the admins and shows on the bell.
- Set `BACKUP_KEY` first: **Admin → Settings → Backup** shows how. **Keep the key in two safe places outside Vercel.** No key, no restore.
- Photos and videos are not in the email. Download a backup with photos on the same page about once a month.
- Not in a backup: sign-ins, password links and phone codes. After a restore everybody signs in again with the same password.
- The other keys in Vercel (`INTEGRATION_KEY`, Gmail, SMS, `CRON_SECRET`) are not in it either. Keep a note of them too.

Test a file on your PC, at any time (it uses a temporary database and never the live one):

    npm run restore-test -- ~/Downloads/smarttime-2026-12-30-02-00.stbackup

### Getting the shop back

1. Make a new, empty Supabase project, and copy its database address (SUPABASE_SETUP.md).
2. Run this with the newest file. It refuses a database that has people, products or orders in it, and it never uses `DATABASE_URL`:

       RESTORE_DATABASE_URL="postgresql://..." npm run restore -- ~/Downloads/smarttime-....stbackup

   With photos in Supabase Storage, add `RESTORE_SUPABASE_URL` and `RESTORE_SUPABASE_KEY` of the new project.
3. In Vercel, put the new address in `DATABASE_URL` (and `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`), and redeploy.
4. Orders made after the backup are not in it: look for them in your bank and in the order emails.

## When something breaks

Errors are caught by themselves: on the server, in the nightly jobs, on visitors' screens (`frontend/js/watch.js`), and emails or SMS that can't be sent.
**Admin → Settings → Errors** shows each one once, with a count and the place in the code. The admins get an email the first time, then at most once a day.
Errors on visitors' screens count from the third time. Customer details, keys and links are taken out before anything is saved. The code is `backend/src/problems.js`.
- When the database does not answer, the email goes to the store's own Gmail.
- When the whole site is down it can't send anything. Let a free watcher (UptimeRobot, every 5 minutes) open `/api/health`: 200 = the site and its database answer.

## The test site

A second copy of the site with its own database and made-up people, to try orders, refunds and new versions without touching the shop.
It runs the same code; three settings make it a test site (`backend/src/test-site.js`). Never put them on the live project.

What keeps the two apart:
- The test database carries a mark, written when it is made. A test site opens no other database, and the live site never opens that one. A wrong address stops the site; nothing is changed.
- Every email goes to `TEST_EMAIL`, with the real receiver in the subject. SMS come as emails too, so Dialog is not used. Photos stay in the test database.
- Preview deployments (other branches) of the live project never open the live database.

Set it up once:
1. **Branch**: push a branch called `test`. New work goes there first, then to `main`.
2. **Supabase**: New project, name `smarttime-test`, region West Europe (Ireland) like the live one. Connect → Session pooler → copy the address.
3. **Vercel**: Add New → Project, the same repository, name `smarttime-test`. Press Deploy **without any variables**: the first deployment is made from `main`,
   and with a database address it would make the tables without the mark. Its pages open, but say that the database is not reachable.
4. In that project: Settings → Environments → Production → Branch Tracking: `test`. Then add these Environment Variables:
   - `DATABASE_URL`: the address of the **new** database
   - `TEST_SITE`: `1`
   - `TEST_EMAIL`: the address that gets every email and SMS (also the admin's sign-in)
   - `TEST_PASSWORD`: a new password, 10 letters or more (for the admin and every made-up agent)
   - `GMAIL_USER` and `GMAIL_APP_PASSWORD`: to get the emails
   - `INTEGRATION_KEY` and `BACKUP_KEY`: only to test those parts, and **new** ones, not the live keys

   Then Deployments → ⋯ → Create Deployment → `test`. (Do not press Redeploy on the first one: that is the code of `main` again.)
5. Sign in with `TEST_EMAIL` and `TEST_PASSWORD`, open **Settings → Test data**, press **Make test data**. It makes 64 people, the Gloma products and 8 orders,
   and compares the commission with the numbers of the specification. "Start again" deletes it all and makes it new.

Never restore a backup of the real shop into the test database: it has real customers in it, and the test site refuses to open it.

## Before going live

- **Change the admin password** (Admin → Settings), or add an admin with your real email and remove the default one.
- Add your bank details, WhatsApp number and hotline in Admin → Settings.
- If you ever loaded the sample data (`npm run seed`), don't use it on the live site: its keys start with `DEMO-`.
- Only sell genuine licenses and subscriptions you are allowed to resell. Shared or cracked accounts break the software
  makers' terms, get banned, and lead to complaints.
- Host it on HTTPS (Vercel does this for you). Turn on backups (above).
