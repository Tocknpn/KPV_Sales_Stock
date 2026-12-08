# KPV Stock Tracking

Mobile-first stock app for KPV's gold desks: daily desk counts, instant moves
between cases, linked transfers between branches, documents and purchase
proposals, replenishment runway, dashboard, movement report and an audit
history. **The Lao user manual (`ຄູ່ມືນຳໃຊ້ — KPV ສະຕັອກ.html`) is the
specification** for everything v2 does not change; where the v2 design
(`docs/superpowers/specs/2026-11-12-khamphouvong-stock-v2-design.md`) differs
(moves, the day flow, roles), v2 wins. `app.md` is the original brief and is
kept for history only.

## Stack

- **Cloudflare Worker, not Pages; no browser Supabase key.** One Worker serves
  the SPA (`/public`, as Static Assets) and the JSON API (`/api/*`), built with
  [Hono](https://hono.dev). Same origin, no CORS. The browser only ever talks
  to the Worker, which checks the session on every request.
- **Supabase (Postgres)**, reached only by the Worker with the service-role key.
  Row Level Security is on with no permissive policies and `anon` /
  `authenticated` are revoked, so a public key would reach nothing (and none is
  shipped). Business rules are checked in the Worker with friendly errors and
  again in Postgres (triggers, RPCs) as hard guarantees.
- **Vanilla ES modules + Tailwind 3** on the frontend (`npm run build:css`).
  No React, no Vite, no `VITE_*` variables.
- **Demo store**: without Supabase credentials the Worker runs on an in-memory
  dataset (`src/demoData.ts`) with the same rules.

## Layout

```
src/
  index.ts            mounts the route modules, maps errors to HTTP
  app.ts              shared route helpers: access scoping, the date rule, day locks
  routes/             auth · meta · stock · moves · transfers · documents · insights
                      · settings · cases · closedDays · replenishment · audit
  dataMode.ts         test / production / demo, and the seed-account rule
  logic.ts            closing, value, dashboard, report
  replenishment.ts    velocity, runway, alert rules
  store.ts            Store interface: SupabaseStore (PostgREST) and DemoStore
  time.ts             Laos business date (UTC+7)
  auth.ts             password hashing, session tokens, role guards
  demoData.ts         demo dataset (relative to today)
supabase/
  schema.sql                       v1 baseline (never edited; its header comment
                                   still mentions seed.sql, which no longer exists)
  migrations/20261112_01 … 20261116_11   v2 changes, additive and idempotent
  users_roles.sql                  roles, role guard triggers, RLS lockdown
  base.sql                         production starting data (generated)
  seed_mock_data.sql               tagged mock data for test projects (optional)
  purge_seed_data.sql              removes every is_seed row, nothing else
  tests/verify_v2.sql              self-check for a real test project
scripts/gen-sql.ts                 generates base.sql; prints first-admin SQL
test/                              vitest: rule tests, API tests, test/sql (PGlite)
public/                            the SPA
docs/GO-LIVE.md                    setup, deploy, switch to production
docs/2026-12-08-handoff.md          current stock-workflow release handoff
```

## Commands

```bash
npm install
npm run dev          # local; demo data unless .dev.vars holds Supabase values
npm test             # everything: logic, API end to end, and the SQL suite
npm run test:sql     # only test/sql: the real SQL files on in-process Postgres (PGlite)
npm run typecheck
npm run deploy       # build CSS, then wrangler deploy
npm run db:sql       # regenerate supabase/base.sql (and only that)
npm run db:admin -- "Owner name" owner 'a-long-password'   # print SQL that creates the first admin
npm run db:pin -- 'a-password'          # print one password hash
```

## SQL files and run order

Fresh Supabase project, in the SQL editor:

1. `supabase/schema.sql`
2. `supabase/migrations/20261112_01_foundation.sql` … `20261116_13_plain_passwords.sql`, in name order
3. `supabase/users_roles.sql`
4. `supabase/base.sql`
5. Test projects only: `supabase/seed_mock_data.sql`, then `supabase/tests/verify_v2.sql` (prints `VERIFY_V2 OK`)

On an existing project always re-run the whole sequence 01 to 15 and then
`users_roles.sql`, never a single earlier migration file (migration 07
redefines a function that migration 01 also defines, so a lone re-run of 01
would put the older body back). Re-run `users_roles.sql` after any future
migration so new tables are locked down too. `supabase/purge_seed_data.sql` deletes only rows tagged `is_seed`.
`schema.sql` is the clean-schema blueprint used by local/test databases. New
production changes always go in a numbered migration, then the blueprint is
kept in sync. Step by step: [docs/GO-LIVE.md](docs/GO-LIVE.md). Current release
handoff: [docs/2026-12-08-handoff.md](docs/2026-12-08-handoff.md).

## Environment

There is no `.env` / `VITE_*` file. Locally the Worker reads `.dev.vars`
(copy `.dev.vars.example`); in Cloudflare the same names are Variables and
Secrets. Do not add a `VITE_` file: nothing in the browser reads one.

| Name | Value | Local | Cloudflare |
|---|---|---|---|
| `SUPABASE_URL` | `https://tpekfhbjbosbeikawkys.supabase.co` (was `VITE_SUPABASE_URL`) | `.dev.vars` | Variable (text) |
| `SUPABASE_SERVICE_ROLE_KEY` | service-role key, server side only. There is no anon key (was `VITE_SUPABASE_ANON_KEY`) | `.dev.vars` | Secret |
| `AUTH_SECRET` | 32+ random bytes; signs sessions | `.dev.vars` | Secret |
| `KPV_DATA_MODE` | `test` or `production`; default `production` when Supabase is set, `demo` otherwise | `.dev.vars` | Variable (text) |

Never commit `.dev.vars` (it is git-ignored) or paste the key or `AUTH_SECRET`
anywhere.

### Data mode

- `test`: a "TEST DATA" strip on every screen. Mock accounts can log in.
- `production`: accounts tagged `is_seed` cannot log in (`403
  SEED_ACCOUNT_DISABLED`), are hidden from the login list, and any session they
  already hold stops working. If mock rows are still in the database, admins
  see a strip saying how many.
- `GET /api/meta` (public) returns `{ dataMode, seedRows }`. `seedRows` is the
  total from the `kpv_seed_counts()` RPC and is shown only to a signed-in admin;
  everyone else gets 0. The signed-in screen data (branches, desks, config,
  today, user) moved to `GET /api/app-meta`.

## Roles

Three roles. Staff and managers see only their own branch; admin sees all.

| Action | staff | manager | admin |
|---|---|---|---|
| Day entries, counts, close, moves, receive transfers (own branch) | yes | yes | yes, all branches |
| Reopen a Done day | no | own branch, latest, within 3 days | latest |
| Avg/day + lead time (per branch), "branch sells it" switch, add a SKU, xlsx import/export | own branch | own branch | any branch, or every branch at once |
| Closed days | read | own branch | all |
| Unlock a locked account | no | own branch staff | yes |
| Users (create, role, branch, username, password reset) | no | no | yes |
| Rename an SKU, change its type or size, deactivate it; types, sizes, exchange rate, config | no (gold price strip is readable) | no (gold price strip is readable) | yes |
| Approve / reject proposals, delete documents | no | no | yes |
| Audit history | own branch | own branch | all |

The Worker returns friendly errors; the database refuses the same actions
through triggers keyed on the acting staff member (the Worker sends
`X-KPV-Actor-Id` on every write).

## The rules

- **Login.** Username + password (stored in Supabase `staff_accounts`:
  `username`, password hash in `pin_hash`); the session lasts 30 days. New
  passwords need 6+ characters; old 4-digit PINs keep working until reset.
  5 wrong passwords lock the account for 15 minutes. Resetting a password,
  moving a branch or deactivating ends that person's sessions.
- **Desk day** (a "case"): Opening (review), Check in, Close, Done, forward
  only (migration 17 added the `opening` status, where a new day now starts;
  the old `check_in` / `final_stock` / `done` states are unchanged).
  1. *Opening*: shows yesterday's closing as today's opening; staff can add a
     SKU with an opening quantity and enter the first stock-in, then confirm
     check-in. A day cannot be worked while an earlier day of that case is not
     Done.
  2. *Check in*: columns Stock-in (running total), Retail, Wholesale, Return
     (= destock, no note) and Withdraw (Easy Gold app to physical gold).
  3. *Close*: no physical count; closing = opening + in - out. Done is locked
     in the database.
  `stock_out` = retail + wholesale + destock (Return) + withdraw + single stock-out.
  Move in/out and Count are gone from the UI (the DB columns are kept for old
  days). Reorder velocity counts retail + wholesale + withdraw + single
  stock-out as sold; Return is not a sale. Manager reopen (up to 3 days back;
  admin any) reopens that day and every later day to `opening`; staff redo them
  in date order. Reopening is written to the audit log.
- **Dates** are Laos dates (UTC+7). The server decides "today"; a phone's clock
  cannot shift a day. Nobody records the future.
- **Transfers** to another branch are *in transit* until the receiving case
  confirms; the gold stays in the company total meanwhile.
- **Quantities** are whole pieces, 0 to 99 999. Stock can never go negative.
- **Replenishment.** Avg/day and lead time come from each branch's own rules
  (SKU, then type; migration 15 retired company-wide rules) or are measured from
  the ledger. The SKU list is shared by the company; `branch_sku` says which
  SKUs each branch sells. The runway tells
  how many days of stock are left; alerts fire inside the lead time plus margin.
- **Value** = Baht weight x gold price; items without gold weight use their unit
  price. The gold price comes from `gold_prices` (the daily fetcher) and is shown
  read-only in Settings; each day's price is kept in `gold_price_history`. Only
  the USD to LAK rate is edited (admin, Settings, Exchange rate).
  `system_config.spot_lak_per_baht` is just the fallback when `gold_prices`
  cannot be read.
- **Case tracking.** Cases have no owner (assignment routes removed; the
  `desk_assignment` table is kept, unused; "Switch user" is gone, use Log out).
  Case info shows the creator, creation date and **original stock** (the
  openings entered when the case was created; SKUs added later are not part of
  it, and it cannot be changed). Cases with no creation record and no first-day
  stock show "—". The case History tab is a day table: a **missed day** is a
  past date with no check-in that is not a closed day; a **chain break** is an
  opening that differs from the previous checked day's count (or its closing
  when it was not counted). The Report has a month grid (cases x days). Closed-day
  routes live in `src/routes/closedDays.ts`.
- **Dashboard** is computed from each case's latest recorded day. Report:
  opening + in - out + count adjustments = closing.
- **Audit history.** Every change is written by a database trigger and cannot
  be edited. `GET /api/audit` pages newest first with a `before` cursor of the
  form `<created_at>|<id>`: pass the `next` value of the previous page as
  `before`. (The v2 spec calls this parameter `cursor`; the code uses `before`.)

Going live: see [docs/GO-LIVE.md](docs/GO-LIVE.md).
