# Sales CRM

*Formerly "Marketing Dashboard". The repo, folder, `localStorage` key and Supabase keys still use the old `marketing-dashboard` name on purpose, so existing saved data keeps loading.*

A single-page sales and lead pipeline tracker built for the Dekells/GRiT sales and marketing team. It's a shared dashboard, open only to approved accounts, for logging prospects and clients, tracking deal status and follow-up dates, watching progress against a monthly revenue and lead target, and seeing a running activity feed of who changed what. It is designed to be opened directly as a file or hosted as a static page — anyone with the link can view and edit the shared pipeline instantly. Sales reps can optionally sign in (Supabase Auth) to default to seeing only their own leads; see "Sales rep login" below — this is for individual tracking convenience, not a security boundary.

## Key features

- **Prospect/client pipeline** — add, edit, and soft-delete entries with company, contact person, phone, email, deal value, status (Contacted / Quoted / Follow-up due / Won / Lost), notes, last-contact date, next-follow-up date, and who logged the entry.
- **Search, filter, and sort** — free-text search across company/contact/phone/email, filter by status, and sort by next follow-up date, company, status, or deal value.
- **Due-today/this-week list** — automatically surfaces entries that are overdue or due within the next 7 days, flagged visually (red for overdue, amber for due soon).
- **Monthly targets with progress bars, per role** — separate revenue and lead-count targets for the Sales Manager role and the Sales Officer role, each with its own live progress bar computed from the current month's actual won revenue / logged leads for that role.
- **Stat tiles** — deals won this month, win rate, overdue count, lead target, revenue target, and open-deal count.
- **Trash with undo** — deleting an entry moves it to a trash list (last 20) instead of destroying it, with a one-click restore.
- **Activity feed** — a running, timestamped log (last 50 entries) of adds/edits/deletes/restores, attributed to whoever is logged in the entry's "Logged By" field.
- **Month-over-month history** — on first load each month, the previous month's target vs. actual (revenue and leads) is automatically archived (last 6 months kept).
- **One-click outreach links** — WhatsApp buttons on pipeline rows, due follow-ups, the follow-up window and ad leads open the contact's chat with a pre-filled message: directly in WhatsApp Desktop on a computer (`whatsapp://`), via `wa.me` on a phone. Local Ghana numbers get `233` automatically; leads without a usable number show no button. Pipeline rows also have a `mailto:` link.
- **WhatsApp Broadcast** — one shared, editable message for every WhatsApp button (`{name}`, `{company}`, `{sender}` optional), and a list that opens each contact's chat in turn and ticks them off. A person presses send each time; sending is not automated because WhatsApp blocks numbers that bulk-send that way.
- **Optional live shared sync** — if a Supabase project is configured, all state syncs to a shared `dashboard_state` table so multiple people see the same live data; otherwise it falls back to per-browser `localStorage`.
- **Optional sales rep login** — a rep can sign in (top-right "Sales Rep Sign In") with a Supabase Auth account to have new leads auto-attributed to them and to default the whole dashboard to their own leads only, with per-lead edit/delete restricted to their own entries. Owners keep the unchanged no-login view and get a "filter by rep" dropdown on the Pipeline page to see any rep's numbers individually. See "Sales rep login" below.

## Meta ad Campaigns (admin only)

Moved here from Dekells Manager on 2026-12-22. A **Dekells Manager admin** who signs in (same email and password as the Manager) keeps the owner's full view and, after entering the 6-digit code from their authenticator app, gets a **📣 Campaigns** page:

- **Campaigns** — name, platform, dates, spend; per campaign: ad leads, converted, revenue, cost per lead and ROAS. Revenue is the money actually paid on Manager orders tagged with that campaign (quotes excluded).
- **Ad Leads** — kept separate from the normal pipeline (never in targets, stats or rep views), filterable by campaign and status, with WhatsApp/email links.
- **Follow-ups Due** — open ad leads with a next follow-up date.
- **Convert to Order →** opens Dekells Manager (`managerUrl` in `MARKETING_DASHBOARD_CONFIG`) at `?convertAdLead=<id>`; the Manager builds the order and marks the lead converted. Press **Refresh** on the Campaigns page afterwards.
- **Delete** copies the item to the Manager's `trash` table first; restore it from the Manager's Trash.

Ad data lives only in the Supabase tables `ad_campaigns` and `ad_leads`, which are protected by admin-only row-level security. It is never stored in `dashboard_state` or `localStorage`. The authenticator check mirrors the Manager's own (enrol your authenticator in the Manager under Settings → Security first).

## Tech stack

This is a single self-contained HTML file — vanilla JavaScript, inline CSS, no framework, and no build step. The only external dependency is the Supabase JS client, loaded from a CDN `<script>` tag, used purely as an optional real-time-ish persistence backend. See [TECHSTACK.md](TECHSTACK.md) for full details.

## Setup / run instructions

There is no build step and no package manager involved.

- **Just open it**: double-click `index.html` or open it in a browser (`File > Open`). It works standalone with `localStorage` only.
- **To enable shared live sync**: point the `window.MARKETING_DASHBOARD_CONFIG` object near the top of the `<script>` block in `index.html` at your own Supabase project's URL and anon key, and create a `dashboard_state` table with `key` (text, primary/unique), `value` (jsonb), and `updated_at` (timestamptz) columns. The file currently ships with a project already wired in for the team's shared use.
- **To host it**: upload `index.html` to any static host (GitHub Pages, Netlify, S3, etc.) — no server-side code is required.

There are no npm scripts, no tests, and no CI configuration in this project.

## Who can open the CRM

Everyone must sign in, including the owner (Manager admin account = owner view; anyone else sees their own leads). The database only answers accounts listed in the `crm_access` table: see `sql/check-crm-access.sql` (read only) and `sql/lock-crm-behind-sign-in.sql`. To add a new hire, create their login (below), then run `insert into crm_access (user_id) select id from auth.users where email = '...';` in the Supabase SQL Editor. Statements elsewhere in these docs about a no-login owner view or an open table describe versions before 2026-12-27.

## Sales rep login

There's no signup/invite screen — a sales rep account is created manually by the business owner:

1. In the Supabase dashboard, go to **Authentication → Users → Add user**, and create an email/password account for the rep.
2. Set the user's **metadata** to `{ "full_name": "Their Name", "role": "sales_manager" }` or `{ "full_name": "Their Name", "role": "sales_officer" }` — the `role` value must be exactly `sales_manager` or `sales_officer` (any other value, or leaving it out, means the app treats them as having no target). This is also what decides which of the two target cards their progress counts toward.
3. Give the rep the email/password to sign in with via the "Sales Rep Sign In" button in the dashboard's top-right.

This scales to any number of future hires — just repeat the steps above per person, no app changes needed. Reps are separated by database rules (`sql/separate-rep-leads.sql`): their session only receives their own leads, Trash and activity.

### Role-based revenue and lead targets

The owner (no login) sets two separate monthly targets on the Dashboard page — one "Sales Manager Target" card and one "Sales Officer Target" card, each with its own revenue and lead-count input. A signed-in rep's progress counts toward whichever target matches their `role` metadata (see above); if more than one person shares a role, the owner's default view shows that role's combined progress, and narrowing the Pipeline page's "filter by rep" dropdown to one person shows that person's own progress against their role's target instead. A rep with no `role` set sees a "No Target Set" message instead of a broken progress bar.

## Project structure

The project is a single file: `index.html`. There is no folder hierarchy of components, hooks, or services — everything (markup, styles, state, rendering, and Supabase sync) lives in that one file. See [TREEVIEW.md](TREEVIEW.md) for an annotated breakdown of its internal sections, [TECHSTACK.md](TECHSTACK.md) for the technical detail, and [ARCHITECTURE.md](ARCHITECTURE.md) for how data flows between the page, `localStorage`, and Supabase (including the multi-editor conflict handling).

This project does not have an `API.md` (no backend routes are exposed — Supabase is used purely as a key-value store), a `COMPONENTS.md` (no component framework; see the section table in [TREEVIEW.md](TREEVIEW.md#body--ui-sections-the-blocks) instead), or an `.env.example` (no environment variables are read — the one piece of config is a hardcoded object in `index.html`, see below).

## Data and persistence

- **Primary store**: browser `localStorage` under the key `marketing-dashboard-state-v1`, holding the entire app state (targets, entries, activity feed, trash, and history) as JSON.
- **Optional shared store**: if `window.MARKETING_DASHBOARD_CONFIG` has a Supabase URL and anon key, the same state JSON is also read from and written to a single row (`key = 'marketing-dashboard'`) in the `dashboard_state` table on load and after every change, so multiple people editing the page see a shared, converging state.
- Meta ad campaign data is the exception: it is read and written only to the admin-only `ad_campaigns` / `ad_leads` tables (see "Meta ad Campaigns" above), plus a read of `orders` for revenue.
- All data loaded from either source is passed through a sanitizer (`sanitizeState`/`sanitizeEntry`) before use, so malformed or unexpected JSON (from a corrupted local copy, or a write via the public anon key) can't crash the page.

## Database tables

`crm_leads` (one row per lead), `crm_activity`, `crm_settings` (`shared` and `admin` rows) and `crm_access` (approved logins). The old single document `dashboard_state` is a read-only fallback; descriptions of it elsewhere in these docs are historical. Access rules are tested by `tests/sql-rules.test.js` on an in-memory Postgres.

## Tests

`tests/` holds browser tests that run the CRM (and Dekells Manager, which sits next to this repo) in Chrome against a fake Supabase client — never the live database. See [tests/README.md](tests/README.md).

## Contributing

There's no separate build/lint/test tooling to run — see [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, the manual test checklist used in place of an automated suite, and the PR process.

## License

No license file is currently present in this repository.
