# Move Meta ad Campaigns from Dekells Manager to the Sales CRM

Date: 2026-12-22 · Status: draft, awaiting owner approval

## Why

Dekells Manager is going to be sold as SaaS. The owner wants it simpler for new users, so the
Facebook/Meta ad **Campaigns** page (an owner-only marketing tool) moves out of the Manager and
into the Sales CRM (`Marketing dashboard/index.html`), where sales/lead work already lives.

## Goals

- The CRM gets a **Campaigns** page with everything the Manager's Campaigns tab does today:
  campaigns (name, platform, dates, spend, notes), ad leads, follow-ups due, and per-campaign
  metrics (leads, converted, revenue, cost per lead, ROAS), plus WhatsApp / email links.
- **Admin only, enforced by the database.** Ad campaigns and ad leads are visible only to a user
  signed in with a Manager **admin** account. Ad spend must not be readable by reps, by the
  no-login CRM view, or by anyone inspecting network traffic.
- **Keep "Convert to Order" and revenue/ROAS** (owner chose option A).
- **Remove the Campaigns tab and its Reports section from the Manager.**
- **No data loss.** Existing campaigns, ad leads and the campaign tag on orders all survive.

## Non-goals

- Ad leads do **not** merge into the CRM's normal pipeline. They stay a separate list and never
  appear in the pipeline, targets, stat tiles, activity feed or rep views.
- No Meta API / automatic lead import. Entry stays manual, as today.
- No change to the CRM's existing no-login shared view or rep sign-in for normal leads.

## Anti-goals (would count as failure even if it "works")

- Ad data stored in the CRM's public `dashboard_state` JSON row (readable with the public key).
- Orders saved in the Manager losing their `campaign_id` tag.
- A second copy of order-creation logic living in the CRM.

## Constraints and facts found

- Both apps use the **same Supabase project** (`ppwcqsgxsvcmwpithdna`). Ad data is already in
  normal tables `ad_campaigns` and `ad_leads`, each with `org_id`, protected by admin-only RLS.
  So the CRM reads/writes those tables directly: **no data migration, no new SQL.**
- The Manager identifies a user's org and role from `users` (`id`, `org_id`, `role`,
  `name`) — `dekells-manager-v9.html` `loadUserProfile()`. The CRM does the same after sign-in.
- Column mapping to reuse exactly (Manager `saveAdCampaignToSupabase` / `saveAdLeadToSupabase`
  and the load mapping around line 12441):
  - `ad_campaigns`: id, org_id, name, platform, start_date, end_date, spend, notes, updated_at
  - `ad_leads`: id, org_id, campaign_id, company, contact_person, phone, email, deal_value,
    status (`contacted|quoted|follow-up-due|won|lost`), notes, last_contact_date,
    next_follow_up_date, converted_order_id, created_at, updated_at
- Orders carry the tag in `orders.campaign_id` (Manager field `adCampaignId`, `source:'meta-ad'`).
- Both apps deploy **manually** (CRM at marketing.dekells.com, Manager at manage.dekells.com).

## Approaches considered (for "Convert to Order")

1. **CRM hands off to the Manager — chosen.** The CRM button opens the Manager with the lead id in
   the URL; the Manager builds the order with its existing code and opens it for editing.
   Keeps one copy of order logic. Cost: a small hidden handler stays in the Manager.
2. CRM inserts the order row itself. Rejected: duplicates the Manager's order format; drift would
   create malformed orders (cf. the `source_prospect_id` outage).
3. Supabase database function. Rejected: needs new SQL and still duplicates Manager logic.

## Design

### Sales CRM

**Admin sign-in.** Reuse the existing Supabase Auth sign-in. After any sign-in, look up the
user's row in `users`. If `role === 'admin'`, remember `org_id` and show a **📣 Campaigns**
sidebar item. Anyone else (no login, reps, non-admin Manager users) never sees the item, and RLS
returns nothing even if they try. Signing out hides the page and clears ad data from memory.
The Manager admin uses their existing Manager email/password — no new accounts.
**Authenticator code (MFA).** The Manager requires admins to reach Supabase `aal2` with their
TOTP authenticator (`runMfaGate()`), enforced in the app, not by RLS. The CRM must do the same
before loading any ad data: if the admin session is `aal1`, ask for the 6-digit code
(`mfa.challenge` / `mfa.verify` on their existing factor). Enrolment stays in the Manager; an
admin with no factor is told to set one up there first. Otherwise the CRM would be a
password-only back door into the admin account.

A signed-in admin keeps the **owner's full CRM view** (all reps' leads, targets, rep filter):
they are not treated as a rep, so their own sign-in doesn't narrow the pipeline to "my leads".

**Campaigns page** — three sub-views, matching the Manager's:

- *Campaigns:* summary tiles (total spend, total leads, converted, revenue, overall ROAS) and one
  row/card per campaign with its metrics; add / edit / delete.
- *Leads:* ad leads, filterable by campaign and status; add / edit / delete; WhatsApp + email
  links; **Convert to Order →** on unconverted leads; **View order** on converted ones.
- *Follow-ups Due:* open ad leads with a next follow-up date, overdue / today / upcoming flags.

**Metrics** (same as the Manager's `adCampaignMetrics`): leads = ad leads in the campaign;
converted = those with `converted_order_id`; revenue = sum of `deposit` on orders with that
`campaign_id`, excluding quotes (`is_quote`); cost per lead = spend ÷ leads; ROAS = revenue ÷
spend. The CRM reads only `id, campaign_id, deposit, is_quote, stage` from `orders` for the
admin's org.

**Storage.** Ad data lives only in Supabase (`ad_campaigns`, `ad_leads`), never in
`dashboard_state` or `localStorage`. Loaded when the admin opens the page, plus a refresh button.
Saves upsert one row; on failure, show the CRM's existing sync banner/toast and keep the form
open — nothing is silently dropped. All loaded values go through a sanitizer and `escapeHtml`
before rendering, like the rest of the CRM.

**Delete.** Confirm, then write the item to the shared `trash` table in the same format the
Manager uses (`moveToTrash` / `saveTrashToSupabase`, entity types `adcampaign` / `adlead`), then
delete the row. Deleted items stay restorable from the Manager's Trash.

**Convert to Order.** Opens `MANAGER_URL + '?convertAdLead=<leadId>'` in a new tab.
`MANAGER_URL` is a config value next to the Supabase settings (default
`https://manage.dekells.com/`). When the admin comes back, the refresh button (or reopening the
page) shows the lead as Won/converted.

### Dekells Manager

**Remove:** the Campaigns nav button and tab pane; `'adcampaigns'` from `ROLES.admin.tabs` and
the tab render map; the `adCampaigns`/`adLeads` state, their `dk_ad_*` localStorage load/save,
and the `ad_campaigns`/`ad_leads` fetches in the startup load; all campaign/lead list, modal,
follow-up and metrics functions; the Reports "Ad Campaigns Started in Period" card and its CSV
export block.

**Keep:**
- `orders.campaign_id` ↔ `adCampaignId` in both the load and save order mappings, and
  `source:'meta-ad'` — otherwise editing a converted order would wipe its tag.
- The Trash restore cases for `adcampaign` / `adlead`, reduced to upserting the row back to
  Supabase (no in-memory list to update), and their display labels.

**Add: the hand-off handler.** After login and the first data load, if the URL has
`convertAdLead=<id>` and the user is admin:
1. Fetch that one row from `ad_leads` (org-scoped).
2. If it already has `converted_order_id` → just open that order.
3. Otherwise build the order exactly as `convertAdLeadToOrder` does today (same defaults,
   `autoAssignDesigner`, `source:'meta-ad'`, `adCampaignId`), save it, then update the ad lead
   to `status:'won'` + `converted_order_id`, log `AD_LEAD_CONVERTED`, and open the order.
4. Remove the parameter from the address bar so a reload doesn't repeat it.
If not signed in, the parameter waits until login. Non-admins: ignored with a short notice.

### Rollout (no data moves, so order is about avoiding a gap)

1. Build + deploy the CRM Campaigns page. Both apps briefly show campaigns — harmless, same tables.
2. Build + deploy the Manager removal + hand-off handler.
3. Update docs in both repos (CRM README/ARCHITECTURE/CHANGELOG; Manager CHANGELOG/README).

## Builder's calls (owner can override)

- Sidebar label **"📣 Campaigns"**, placed after Pipeline.
- The Manager's per-period **Reports** card is not recreated; the CRM campaign list shows start
  dates and can be sorted by them. Add a period filter / CSV later if wanted.
- No realtime sync for ad data — one admin user, refresh button is enough.
- CRM writes no `audit_log` rows for ad edits (the Manager still logs conversions).
- Double-click on Convert: step 2 above prevents a second order in the normal case; a near-
  simultaneous double open could still race — acceptable for a single-admin tool.

## Verification (manual; no test suite)

The local Manager copy signs in to the **live** database, so test against a standalone copy with
a fake Supabase client, never mutate live data. Check: non-admin / no-login CRM never shows or
fetches ad data; admin sees existing campaigns with the same numbers the Manager shows today
(compare before removing); add/edit/delete/convert round-trip; converted order keeps
`campaign_id` after being edited and saved in the Manager.
