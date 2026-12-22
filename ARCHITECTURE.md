# Architecture

## Why this document exists

`index.html` has no folders, modules, or services to browse, so the usual "here's the directory layout" architecture doc doesn't apply — see [TREEVIEW.md](TREEVIEW.md) for that level of detail instead. What *is* non-trivial here is the **data-flow and consistency model**: a single client-side file that persists to two places (`localStorage` and an optional shared Supabase table) and has to stay correct when multiple people edit it at the same time with no server-side coordination. This document covers that.

## System diagram

```mermaid
flowchart TB
    subgraph tab1["Browser tab A (index.html)"]
        dom1["DOM / UI sections<br/>(#statsGrid, #pipelineTableBody, #entryModal, ...)"]
        state1["In-memory `state` object<br/>(entries, activity, trash, history, targets)"]
        render1["render() / renderStats() / renderTable() / ..."]
    end

    subgraph tab2["Browser tab B (teammate, same page)"]
        state2["In-memory `state`"]
    end

    ls[("localStorage<br/>key: marketing-dashboard-state-v1")]
    sb[("Supabase Postgres<br/>table: dashboard_state<br/>row key: 'marketing-dashboard'")]

    dom1 -- "user adds/edits/deletes<br/>(addOrUpdateEntry, removeEntry, undoTrash)" --> state1
    state1 -- "saveState()" --> ls
    state1 -- "persistToSupabase()<br/>upsert(value, updated_at)" --> sb
    sb -- "initStorage() on load,<br/>or conflict pull in persistToSupabase()" --> sanitize["sanitizeState()/sanitizeEntry()"]
    ls -- "loadState()" --> sanitize
    sanitize --> state1
    state1 --> render1 --> dom1

    state2 -- "persistToSupabase()" --> sb
    sb -. "next save's optimistic-concurrency<br/>check picks up tab B's write" .-> state1
```

## Data flow, step by step

1. **Page load** (`initStorage()`, `index.html:293-314`): `loadState()` reads `localStorage` first, so the page always has something to render even offline. If `window.MARKETING_DASHBOARD_CONFIG` has a Supabase URL/anon key and the CDN client loaded, the app then fetches the shared row from `dashboard_state` and — if present — replaces local state with it. Every value coming from either source is passed through `sanitizeState()`/`sanitizeEntry()` before it touches the DOM.
2. **User mutation** (`addOrUpdateEntry`, `removeEntry`, `undoTrash`, target `change` handlers, `index.html:458-514`): the only places `state` is written. Each ends by calling `saveState()`.
3. **Save** (`saveState()`, `index.html:351-356`): archives the previous month's history if the calendar month rolled over, writes the full `state` object to `localStorage` synchronously, re-renders, then — if Supabase is configured — awaits `persistToSupabase()`.
4. **Sync + conflict check** (`persistToSupabase()`, `index.html:318-349`): before writing, it re-reads the row's `updated_at` and compares it to the last value this tab observed (`lastKnownRemoteUpdatedAt`). If a teammate's tab wrote more recently, this tab **discards its own pending write**, pulls the newer remote state, re-renders, and shows a toast asking the user to redo their edit — rather than silently clobbering someone else's change. Otherwise it `upsert`s the whole state blob back to the single shared row. This check is whole-document, not per-entry, so with sales reps logged in and editing concurrently alongside owners, "someone else updated the dashboard, please redo your edit" toasts will fire more often than with a single loosely-coordinated editor — including when the concurrent edit touched a completely different rep's unrelated lead. Worth keeping in mind as usage grows; not something this feature attempts to fix.
5. **Failure path**: any Supabase error (network, RLS, etc.) is caught, logged via `console.warn`, and reflected in the `#syncStatus` banner (`updateSyncBanner()`). The app never permanently disables sync — every subsequent `saveState()` retries from scratch.

## Key design decisions

- **Whole-document overwrite, not field-level merge.** Every save writes the *entire* serialized `state` object to one Supabase row. There's no CRDT or per-entry diffing — the optimistic-concurrency check (comparing `updated_at`) only prevents a stale full-state write from clobbering a newer one; it does not merge two people's simultaneous edits to different entries. This is an accepted tradeoff for a small team making infrequent edits, not a general multi-writer database.
- **`localStorage` is the source of truth for availability; Supabase is additive.** The app always renders from local state first and never blocks on the network. Supabase presence/absence/failure only changes whether state is *also* shared — it never makes the page non-functional.
- **Client-side trust boundary.** The Supabase anon key is public (it ships in the HTML — see [TECHSTACK.md](TECHSTACK.md#backend--services)). Because anyone with the link (or the key) can write to the row, all state loaded from Supabase or `localStorage` is treated as untrusted and passed through `sanitizeState`/`sanitizeEntry`, and all user-supplied strings are escaped (`escapeHtml`) before being interpolated into rendered HTML. There is no RLS configured for this app — access control, if any, would need to live in Supabase Row Level Security policy configuration, which is not part of this file.
- **Sales rep login is identity, not access control.** A rep can optionally sign in via Supabase Auth (`supabase.auth.signInWithPassword`), which sets a client-side `currentUser` used to default the dashboard to that rep's own leads (`assignedToId` field on each entry) and to hide edit/delete affordances on other reps' rows. This is purely a UX/attribution feature: because storage is still the single shared `dashboard_state` row (see above), a signed-in session grants no additional or reduced access at the database level — the anon key can still read/write everything regardless of who's signed in, exactly as before this feature existed. Adding `assignedToId` required no schema migration, since the whole entry already lives inside the one JSON blob.
- **Role is denormalized onto each entry, because the client can't look up other users.** A rep's role (`sales_manager`/`sales_officer`) lives in their own Supabase Auth `user_metadata`, but the anon key has no admin API access to enumerate or read *other* users' metadata — only `supabase.auth.getSession()`/`onAuthStateChange` for whoever is currently signed in. To let the owner (who is never signed in) see a role's combined progress, each entry is stamped with `assignedToRole` at creation time from the creating rep's own `currentUser.role` — the same pattern already used for `assignedToId`/`loggedBy`. `state.targets = { sales_manager: {revenue, leads}, sales_officer: {revenue, leads} }` replaces the old single `revenueTarget`/`leadTarget` numbers; `sanitizeState` seeds both roles from the old single values the first time it encounters a pre-migration document, so an owner's already-configured target isn't silently reset.
- **Admin mode is real access control, unlike rep login.** The Meta ad Campaigns page (moved from Dekells Manager, 2026-12-22) reads and writes the normal Supabase tables `ad_campaigns` / `ad_leads` and reads `orders`, all protected by the Manager's admin-only RLS — not the public `dashboard_state` row. After sign-in the app looks up the user's row in `users`; `role === 'admin'` sets `signedInIsAdmin` (owner view: `repUser()` returns null so nothing is narrowed to "my leads"), and only once the session is `aal2` (6-digit authenticator code, same rule as the Manager's `runMfaGate()`) is `adminProfile` set and the Campaigns page shown. Ad data is held in memory only and cleared on sign-out. Writes update memory only after Supabase accepts them; deletes copy the item into the Manager's `trash` table first. "Convert to Order" never writes orders from here: it opens the Manager at `?convertAdLead=<id>`, so order creation stays in one codebase.
- **No build step, no framework.** Every layer (markup, styles, state, rendering, sync) is one `<script>`/`<style>` block in `index.html`. See [TECHSTACK.md](TECHSTACK.md) for the full rationale; the practical consequence for this document is that there is no client/server boundary in the traditional sense — "frontend" and "backend" here just mean "this file" and "the Supabase table it talks to."

## What this app is *not*

- **Not a REST API service.** There is no server this app exposes; Supabase is consumed purely as a hosted JSON key-value store via the `@supabase/supabase-js` client, using two query shapes for the shared pipeline (`select ... eq('key', ...).maybeSingle()` and `upsert(...)`), plus ordinary org-scoped table reads/writes for the admin-only Campaigns page. There are no custom routes/controllers to document, which is why this project does not have an `API.md`.
- **Not a component-based frontend.** There's no component tree with props/inputs — just top-level, singular DOM sections directly manipulated by dedicated `render*()` functions. The full inventory of those sections already lives in [TREEVIEW.md](TREEVIEW.md#body--ui-sections-the-blocks), so a separate `COMPONENTS.md` would only duplicate it.
