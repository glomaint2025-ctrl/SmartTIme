# SmartTime: rollback and handover

For the person who looks after smarttime.lk. How the site works is in [README.md](README.md). No password or key is written in this file, and none should be.

## 1. Something is wrong: start here

| What you see | First look at | Then |
| --- | --- | --- |
| It broke right after a new version | Vercel → Deployments | Go back to the version before: part 2 |
| Pages open, but no products and nobody can sign in | `https://smarttime.lk/api/health` (it should say `{"ok":true}`), then Supabase: is the project paused or full? | Resume it in Supabase. The site goes on by itself |
| Nothing opens | Vercel → Deployments, and the domain (Vercel → Settings → Domains) | Part 2, or the company where the domain is registered |
| One thing does not work | Admin → Settings → Errors | "Copy" and send it to the developer |
| Data was deleted or is wrong | Do not press anything more | Part 3 |
| Emails or SMS do not arrive | Admin → Settings → Errors | The Gmail app password, or the credit in Dialog eSMS |
| A key or password got out | Part 6 | Change that one key at once |

## 2. Go back to the version before (rollback)

This changes the program only. Orders, agents and money stay as they are.

**In Vercel (about a minute)**
1. Vercel → project `smarttime` → the current Production Deployment → **Instant Rollback**.
2. Choose the version before, and confirm. On the free (Hobby) plan only the one just before can be chosen; on Pro, older ones too.
3. Open `/api/health`, the shop and the admin panel.

Good to know:
- **After a rollback, new pushes do not go live by themselves.** When the fixed version is ready: Deployments → that version → ⋯ → **Promote to Production**. After that, pushes go live again.
- The old version comes back with the environment variables it had then. If a key or the database address was changed after it, the old version still has the old one: then use the way with git.

**With git (older versions, or to make it permanent)**

```bash
git log --oneline -10
git revert --no-edit <the bad commit>
git push origin main
```

`git revert` makes a new commit that takes the old one back, so nothing is lost. For more than one commit, revert the newest first. Never use `git push --force` on `main`.

**The database does not need to go back.** New versions only add tables and columns, so an older version works with today's database.
On 30 December 2026 the versions back to `1c4b5c2` were each run on a copy of a database made by the newest one: sign in, a new order, payment, commission and the admin pages all worked.
What a newer version added is not used meanwhile (before `aa223b5`, for example, there are no discount codes).
Do not go back further than `1c4b5c2` once a product like OnlineXco is connected: older versions can not read its locked secret key.

Whoever changes the database later: only add. A version that renames or deletes a column can not be rolled back this way.

## 3. Get lost data back

The steps are in [README.md](README.md) → Backups → "Getting the shop back". In short: a **new**, empty Supabase database, `npm run restore` with the newest file from Gmail, then the new address in Vercel.
- `BACKUP_KEY` is needed. Without it no backup can be opened, not even by us.
- What came in after the last backup (about 2 at night) is not in it: compare with the bank account and the order emails.
- Keep the old database until everything is checked.
- Supabase makes no backups of its own on its free plan, so these files are the only ones.

## 4. Put a new version online

1. Run it on your PC with its built-in database: a copy of the folder **without** the `.env` file, then `npm install` and `npm start`.
   With the `.env` file, the program on your PC works on the **live** database.
2. Best: push it to the branch `test` first and try it on the test site (README → "The test site"; it is prepared, but not set up yet).
3. Before a big change: Admin → Settings → Backup → **Back up now**.
4. Push to `main`. Vercel puts it online in about half a minute.
5. Check: Vercel says Ready, `/api/health`, the shop, one product, sign in, Admin → Orders. If something is wrong: part 2 first, look for the reason after.

## 5. What the site is made of

| What | Where | Used for |
| --- | --- | --- |
| Code | GitHub, `glomaint2025-ctrl/SmartTIme` (private) | Every push to `main` goes live |
| Hosting | Vercel, project `smarttime` | The site, and the two daily jobs in `vercel.json` |
| Database | Supabase, West Europe (Ireland) | All data, and the photos when Storage is on |
| Email | Gmail with an app password | Order emails, alerts, the nightly backup |
| SMS | Dialog eSMS, sender `Gloma` | Codes and order messages |
| Domain | `smarttime.lk` | |

All of these accounts should belong to Gloma International, with a company email address, two-step sign in, and at least two people who can get in.

**Environment variables** (Vercel → Settings → Environment Variables). After a change: redeploy.

| Name | For | If it is lost or changed |
| --- | --- | --- |
| `DATABASE_URL` | The database | New password in Supabase, then the new address here |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET` | Photos and slips | New key in Supabase |
| `SITE_URL` | Links in emails and SMS | `https://smarttime.lk` |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Emails | New app password in the Google account |
| `DIALOG_ESMS_KEY`, `DIALOG_ESMS_MASK` | SMS | New key in Dialog eSMS |
| `CRON_SECRET` | The daily jobs | Any new random text |
| `BACKUP_KEY` | Opens the backups | **Can not be replaced for old files.** Keep every old key |
| `INTEGRATION_KEY` | Locks the keys of connected products | **After a change every connected product needs a new secret key** |
| `GOOGLE_CLIENT_ID`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Google sign in, robot check | Optional |

Never put `TEST_SITE` on the live project: the shop then stops (the data is safe).

**Every day by itself** (Sri Lanka time): the backup at about 2 at night, and at about 9 in the morning payment reminders, waiting events and tidying old errors.

## 6. A key or password got out

1. Make a new one at its owner (Supabase, Google, Dialog). For `CRON_SECRET`: `openssl rand -hex 16`.
2. Put it in Vercel and redeploy. Check that it works, then delete the old one at its owner.
3. A person's account: Admin → Settings → Security → Users → sign out, and a new password.
4. Look at Admin → Settings → Security → Audit log for things nobody of you did.

## 7. Look after it

- **Every day:** the bell in the admin panel.
- **Every week:** Settings → Backup (last night is there), Settings → Errors.
- **Every month:** download a backup **with photos**, and test one file: `npm run restore-test -- <file>`. Check the SMS credit, and who has an admin account.
- **Every year:** the domain. When it runs out, the site and its links stop.

## 8. When somebody new takes over

- [ ] Own accounts in GitHub, Vercel and Supabase (no shared passwords), and an admin account with the code at sign in turned on
- [ ] Knows where `BACKUP_KEY` and the other keys are kept: two places outside Vercel
- [ ] Has tested one backup file with `npm run restore-test`
- [ ] Has done one rollback together with the person who leaves
- [ ] Gets the alert emails, and the emails of the outside watcher (UptimeRobot on `/api/health`)
- [ ] The person who leaves is removed everywhere, and the keys they knew are changed (part 6)

**Contacts** (fill in, no passwords)

| Who | Name | Phone / email |
| --- | --- | --- |
| Owner at Gloma | | |
| Developer | | |
| OnlineXco developer | | |
| Domain, and the date it runs out | | |
