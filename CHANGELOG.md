# Changelog

All notable changes to this project are documented in this file, in the [Keep a Changelog](https://keepachangelog.com/) format.

This project has a single file (`index.html`) and a small git history: one commit, `44cc131` ("Initial marketing dashboard", 2026-07-23). The working copy currently contains additional uncommitted changes (a fix pass and a UI redesign) on top of that commit; those are listed under **[Unreleased]** below. Entries are derived from the actual commit and from a diff of the working tree against it — nothing here is fabricated.

## [Unreleased]

### Added
- **Each rep's leads are separated in the database** (2026-12-27): one row per lead (`crm_leads`), plus `crm_activity` and `crm_settings`. A rep's session only ever receives their own leads, Trash and activity. Admins need their authenticator code to open the CRM, can assign a lead to someone, and can move all of a person's leads (Team & Roles). Needs `sql/separate-rep-leads.sql`; undo with `sql/undo-separate-rep-leads.sql`.
- Saves send only what changed, so edits to different leads no longer collide. Failed saves retry, and closing the page with unsaved changes warns. Refresh View now loads other people's changes.
- Leads are no longer kept in the browser, so opening the CRM needs an internet connection. Trash is no longer capped at 20.
- **Sign-in required** (2026-12-27): the CRM shows, loads and saves nothing until an approved account signs in; the browser copy is cleared on sign-out. The database rule is in `sql/lock-crm-behind-sign-in.sql` (owner runs it after this version is live). Replaces the old no-login owner view: the owner signs in with their Manager admin account.
- **WhatsApp Broadcast window** (2026-12-27): edit the message used on every WhatsApp button (now a festive / New Year greeting), and work through all contacts one chat at a time with shared tick-offs, one row per phone number.
- **One-click WhatsApp Desktop** (2026-12-27): WhatsApp buttons open the desktop app directly instead of a `wa.me` browser page, and now also appear on due follow-ups, in the follow-up window (sets "How" to WhatsApp) and on due ad leads. Local numbers (`024…`) are converted to `233…`; before, those links did not reach the contact.
- **Meta ad Campaigns page (admin only)**, moved from Dekells Manager (2026-12-22): Campaigns / Ad Leads / Follow-ups Due on the existing `ad_campaigns` and `ad_leads` tables, revenue and ROAS from campaign-tagged Manager orders, delete-to-Manager-Trash, and Convert to Order via a hand-off to the Manager (`?convertAdLead=<id>`). No data moved and no SQL needed.
- **Admin sign-in with authenticator code.** A Manager admin keeps the owner's full view and, after the 6-digit TOTP check (`aal2`), sees the Campaigns page. Sign-in button renamed "Sign In" (was "Sales Rep Sign In").
- `tests/`: browser tests against a fake Supabase client (`tests/run-browser-tests.js`).

### Fixed
- The pipeline Email link now escapes the lead's email address, closing a stored HTML-injection gap.
- A network error during the admin role check no longer drops an admin to the rep view until they sign in again — it retries (up to 3 times).
- Follow-ups logged by a signed-in admin now show the admin as the author (previously the lead's rep name, with the admin's id).
- A campaign delete that fails part-way now undoes the steps that worked (re-links its ad leads, removes the Trash copy), so "nothing was removed" is true.
- "Convert to Order" says so when a pop-up blocker stops the Manager tab, instead of telling you to finish the order there.

### Changed
- "+ New Prospect" is hidden on the Campaigns page so a pipeline lead isn't added by mistake.
- App renamed to **Sales CRM** (browser tab title and sidebar heading, `5f40ae0`). Display name only: storage and Supabase keys are unchanged.

Uncommitted changes currently in the working copy, not yet part of a git commit.

### Added
- Dekells round logo (embedded as a base64 `data:` URI, same source image as `dekells-manager-v9.html`'s `ROUND_LOGO_B64`) set as the site favicon.
- Left sidebar navigation (`.sidebar`, `.side-btn`) matching the `dekells-manager` app's nav pattern, splitting the dashboard into three pages (Dashboard / Pipeline / History) instead of one long scrolling column.
- Trash moved from an always-visible inline card to an icon-triggered slide-over panel (`#trashBtn` → `#trashPanel`), with a red badge dot shown only when the trash is non-empty. Closes via the Close button, backdrop click, or Escape.
- Activity Feed moved from an always-visible inline card to an icon-triggered dropdown panel (`#activityBtn` → `#activityDropdown`), with the same badge-dot treatment. Closes via outside click or Escape. Both the trash and activity buttons expose `aria-haspopup`/`aria-expanded` for screen readers.
- Dekells brand palette (`:root` color tokens — navy `#00094B`, orange `#ff5e1f`, plus the supporting grey/status colors) ported from `dekells-manager-v9.html` for visual consistency across Dekells' internal tools, replacing the previous dark navy/blue gradient theme.
- Sync status banner (`#syncStatus`) that appears when a Supabase write or read fails, telling the user their changes are saved locally and will retry automatically.
- Input sanitization layer (`sanitizeEntry`, `sanitizeState`, `VALID_STATUSES`) applied to any state loaded from `localStorage` or Supabase, so corrupted or unexpected data can no longer crash rendering or smuggle in invalid fields.
- HTML-escaping (`escapeHtml`) applied to all user-entered values before they're rendered (pipeline table, due list, trash list, activity feed), closing an XSS gap where a company name, contact name, or note containing HTML/script content would previously be rendered unescaped.
- Optimistic-concurrency check before every Supabase write: the app compares the row's live `updated_at` against the last value it fetched, and if another editor has written since, it discards the pending local write, pulls their newer state, re-renders, and shows a toast asking the user to redo their edit — instead of silently overwriting a concurrent change.
- `wonAt` timestamp is now set/preserved explicitly when an entry's status changes to "won" (and cleared if it's changed away from "won"), instead of being inferred from `updatedAt`.
- Optional sales-rep login (`supabase.auth.signInWithPassword`/`getSession`/`onAuthStateChange`) via a new "Sales Rep Sign In" control in the top bar. A signed-in rep gets new leads auto-attributed to them (`assignedToId`, stamped from their session, alongside the existing `loggedBy` display name), sees only their own leads across Dashboard/Pipeline/History, and can only edit/delete their own entries. Owners keep the existing no-login view unchanged and gain a "filter by rep" dropdown (Pipeline toolbar) plus rep-scoped stat labels for reviewing any one rep's numbers. This is client-side attribution/filtering only, not a security boundary — see [ARCHITECTURE.md](ARCHITECTURE.md) and the README's "Sales rep login" section.
- Role-based monthly targets: the single shared "Monthly Revenue Target"/"Monthly Lead Target" cards are replaced by a "Sales Manager Target" and a "Sales Officer Target" card, each with its own revenue and lead-count input and progress bar. A rep's role (`sales_manager`/`sales_officer`) comes from their Supabase Auth `user_metadata.role` and is stamped onto each of their entries as `assignedToRole` (same pattern as `assignedToId`). A signed-in rep sees only their own progress against their role's target; the owner sees each role's combined progress by default, narrowed to one person via the existing "filter by rep" dropdown. Existing single-target data is migrated automatically — both roles are seeded from the old shared number the first time it's loaded, so no target is silently reset. See the README's "Role-based revenue and lead targets" section.

### Changed
- Trash capacity raised from 5 to 20 retained entries before the oldest is permanently purged.
- Deal-value validation on the entry form now rejects negative or non-finite values (previously only rejected falsy/zero values, which incorrectly blocked a legitimate `0` deal value in some cases while allowing negative numbers through).
- `getMonthKey()` now derives the year/month from local date parts (`getFullYear()`/`getMonth()`) instead of `toISOString().slice(0,7)`, avoiding a day/month misattribution for users near the UTC day boundary.
- Monthly revenue and "won this month" stat calculations now key off `wonAt` (falling back to `updatedAt`/`createdAt`) instead of `updatedAt`, so editing a won deal's notes later no longer shifts which month its revenue is counted in.
- Supabase sync no longer permanently disables itself after one failed request (previously a single error set a `usingSupabase = false` flag for the rest of the session); it now retries on every subsequent save via a per-attempt `try/catch`.

### Fixed
- Restoring an entry from Trash (`undoTrash`) now strips the `deletedAt` field before re-inserting it into the active pipeline, so a restored entry is no longer mistaken for a trashed one.

## [0.1.0] - 2026-07-23

Initial commit (`44cc131`, "Initial marketing dashboard"). First working version of the dashboard.

### Added
- Single-file HTML/CSS/JS marketing/sales pipeline dashboard with no build step.
- Prospect/client entry form (add/edit/delete) covering company, contact person, phone, email, deal value, status, notes, last-contact date, next-follow-up date, and logged-by.
- Shared pipeline table with search, status filter, and sort (by next follow-up date, company, status, or deal value).
- Stat tiles for deals won this month, win rate, overdue items, lead target, revenue target, and open deals.
- Editable monthly revenue and lead targets with progress bars.
- Due-today/this-week list with overdue/soon flagging.
- Trash with a 5-entry cap and undo.
- Activity feed logging adds/edits/deletes/restores (last 50).
- Month-over-month history archiving (last 6 months) triggered automatically on load.
- One-click WhatsApp and email outreach links generated per pipeline entry.
- `localStorage` persistence under `marketing-dashboard-state-v1`.
- Optional Supabase sync (`dashboard_state` table) via a CDN-loaded `@supabase/supabase-js` client, with graceful fallback to local-only storage if unconfigured or unreachable.
