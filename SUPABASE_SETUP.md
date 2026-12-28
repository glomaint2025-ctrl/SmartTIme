# Put the shop online (Supabase database + Render hosting)

When this is done, the shop has a web address like `https://technest-shop.onrender.com` that works on any PC or phone,
and all data (agents, products, orders) lives in your Supabase database.

You need: a Supabase account, a GitHub account and a Render account (all free).
Takes about 20 minutes.

---

## Part 1: Create the database (Supabase)

1. Go to **supabase.com**, sign in, and click **New project**.
   - Name: `technest`
   - Database password: make a strong one and **save it** (you need it in step 3).
   - Region: **Southeast Asia (Singapore)** (close to Sri Lanka and to the Render server).
2. Wait until the project is ready (1–2 minutes).
3. Click **Connect** (top of the page) → choose **Session pooler** → copy the **URI**.
   It looks like
   `postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`.
   Replace `[YOUR-PASSWORD]` with your database password (no brackets).
   If the password has symbols, write `@` as `%40`, `#` as `%23`, `/` as `%2F`, `?` as `%3F`, `%` as `%25`.
4. Go to **Project Settings → API Keys** and copy:
   - the **Project URL** (`https://abcdefgh.supabase.co`, also shown under Project Settings → Data API)
   - the **secret key** (or the legacy **service_role** key). Keep it secret: it can change everything.
5. In the shop folder, copy `.env.example` to a new file named **`.env`** and paste the three values:
   ```
   DATABASE_URL=postgresql://postgres.abcdefgh:YourPassword@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
   SUPABASE_URL=https://abcdefgh.supabase.co
   SUPABASE_SERVICE_KEY=sb_secret_...
   ```
   Never send this file to anyone and never put it on GitHub (it is already in `.gitignore`).

## Part 2: Put your data into Supabase

Stop the shop server (Ctrl+C in its terminal), then choose **one**:

- **Keep your current data** (all agents, products, keys, the sample sales, the demo video):
  ```
  npm run copy-data
  ```
- **Or start with fresh demo data** (writes new logins to `LOGINS.txt`):
  ```
  npm run seed -- --yes
  ```

Start the shop again:
```
npm start
```
It should say `Database: online database (DATABASE_URL)` and `Uploads: Supabase Storage`.
Open http://localhost:3000 to check. In Supabase you can now see the tables under **Table Editor**.

## Part 3: Put the website online (Render)

1. **GitHub**: create a new **private** repository named `technest-shop` (github.com → New repository, no README).
   Then in the shop folder run (use your own GitHub user name):
   ```
   git remote add origin https://github.com/YOUR-USER/technest-shop.git
   git push -u origin main
   ```
2. **Render**: go to **render.com**, sign in with GitHub, click **New → Blueprint**, and pick the `technest-shop` repository.
   Render reads `render.yaml` and asks for three values: paste the same `DATABASE_URL`, `SUPABASE_URL` and
   `SUPABASE_SERVICE_KEY` as in your `.env`. Click **Apply**.
3. Wait for the deploy to finish (3–5 minutes). Your shop is at the address Render shows,
   for example `https://technest-shop.onrender.com`. Open it on any PC or phone.

When you change the code later: `git add -A`, `git commit -m "what changed"`, `git push`. Render updates the site by itself.

## Before you share the link

- **Change the admin password** (Admin → Settings → Change password), because the sample passwords in `LOGINS.txt` are easy to guess.
- Only the admin creates accounts: Admin → Agents → Add agent.

## Good to know (free plans)

- Render's free server sleeps after 15 minutes with no visitors. The next visit takes about 1 minute to wake it up.
- Supabase pauses a free project after a week with no activity. Open the Supabase dashboard and click **Restore** if that happens.
- Your data is safe in Supabase when Render sleeps or restarts. Photos, slips and videos are in Supabase Storage (bucket `uploads`).
- Without a `.env` file the shop still runs on this PC with its built-in database (`data/pg`), like before.
