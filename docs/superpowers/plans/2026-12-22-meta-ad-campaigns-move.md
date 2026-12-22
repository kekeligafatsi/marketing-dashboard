# Meta Ad Campaigns → Sales CRM Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the admin-only Meta ad Campaigns page from Dekells Manager into the Sales CRM, keeping all data, revenue/ROAS, and Convert to Order (via hand-off to the Manager).

**Architecture:** The CRM gains an admin mode (Supabase Auth + `users.role === 'admin'` + `aal2` MFA) that reads/writes the existing `ad_campaigns` / `ad_leads` tables and reads `orders` for metrics. "Convert to Order" opens the Manager with `?convertAdLead=<id>`; a small Manager handler builds the order with existing logic. The Manager's Campaigns tab and Reports card are then removed.

**Tech Stack:** Two single-file vanilla HTML/JS apps, `@supabase/supabase-js` v2 from CDN. No build, no test suite — verification is a fake Supabase client injected with Playwright.

**Spec:** `Marketing dashboard/docs/superpowers/specs/2026-12-22-meta-ad-campaigns-move-design.md`

## Global Constraints

- Files: CRM = `Marketing dashboard/index.html` (repo `marketing-dashboard`). Manager = `dekells Manager-latest/dekells manager with documentation/dekells-manager-v9.html` (repo `dekells-manager`). Commit each in its own repo.
- **Never** run either app against the live Supabase project with writes. All in-browser testing uses the fake client from Task 1 (see memory: local Manager copy hits live DB).
- No new SQL, no table/column changes. Column names exactly as in the spec's "Constraints" section.
- Ad data is **never** written to `dashboard_state`, `state`, or `localStorage` in the CRM.
- All DB-sourced strings pass through `escapeHtml` before hitting `innerHTML`.
- Ad lead statuses: `contacted | quoted | follow-up-due | won | lost` (reuse CRM `VALID_STATUSES` / `STATUS_LABELS`).
- Money formatting: CRM `formatMoney()` (GHS).
- `MANAGER_URL` default `'https://manage.dekells.com/'`, set in `window.MARKETING_DASHBOARD_CONFIG.managerUrl`.
- Revenue per campaign = Σ `orders.deposit` where `orders.campaign_id = campaign.id` and `is_quote` is not true (matches Manager `adCampaignMetrics`).
- Commit + push after each task; stage only the task's files.

## Review Focus

1. **Rep or no-login user sees nothing:** with a non-admin session (or no session), no request to `ad_campaigns`/`ad_leads`/`orders` is made and no Campaigns nav item renders. → Task 2 test.
2. **Admin with only aal1 (password, no code):** no ad data is loaded until the 6-digit code verifies; wrong code shows an error and loads nothing. → Task 2 test.
3. **Supabase write fails** (RLS reject / offline) on save or delete: form stays open, toast shown, the in-memory list is not changed, and on delete the row is not removed when the trash insert failed. → Task 3 test.
4. **Editing a converted order in the Manager keeps `campaign_id`.** → Task 5 test.
5. **Hand-off for an already-converted lead, or opened twice:** no second order is created; the existing order opens. → Task 4 test.

---

### Task 1: Fake Supabase test harness

**Files:**
- Create: `Marketing dashboard/tests/fake-supabase.js`
- Create: `Marketing dashboard/tests/README.md` (how to run, 10 lines)

**Interfaces:**
- Produces: a script that, when served in place of the supabase-js CDN URL, defines `window.supabase = { createClient }`. The client keeps tables in `window.__fakeDb = { tables: { users:[], ad_campaigns:[], ad_leads:[], orders:[], trash:[], dashboard_state:[], audit_log:[] }, calls: [], failNext: null, session: null, aal: 'aal1', mfaCode: '123456' }`.
  - `from(table)` → chainable `select(cols)`, `eq(col,val)`, `in(col,vals)`, `order()`, `single()`, `maybeSingle()`, `upsert(row|rows)`, `insert(row)`, `update(patch)`, `delete()`; awaiting the chain resolves `{ data, error }`. Every call is pushed to `__fakeDb.calls` as `{ table, op }`. If `__fakeDb.failNext === table`, the next write to that table resolves `{ error: { message: 'fake RLS reject' } }` and clears `failNext`.
  - `auth`: `getSession()`, `signInWithPassword({email})` (finds `users` row by email, sets session `{ user:{ id, email, user_metadata:{} } }`), `signOut()`, `onAuthStateChange(cb)` (stores cb, calls it on sign-in/out), and `mfa`: `getAuthenticatorAssuranceLevel()` → `{ data:{ currentLevel: __fakeDb.aal, nextLevel:'aal2' } }`, `listFactors()` → `{ data:{ totp:[{ id:'f1', status:'verified' }] } }`, `challenge({factorId})` → `{ data:{ id:'c1' } }`, `verify({ code })` → sets `aal='aal2'` when `code === mfaCode`, else `{ error:{ message:'Invalid code' } }`.
  - Also used by Task 4–5 for the Manager (same script, Manager loads the same CDN URL).

- [ ] **Step 1:** Write the file. Check the CDN `<script src>` in both apps (`grep -n "supabase-js" index.html dekells-manager-v9.html`) and document the route pattern in `tests/README.md`: Playwright `page.route('**/@supabase/supabase-js**', r => r.fulfill({ path: 'tests/fake-supabase.js', contentType: 'application/javascript' }))`, then seed `__fakeDb` via `page.addInitScript`.
- [ ] **Step 2:** Smoke test: load the CRM via `python -m http.server 8080` with the route, seed `users:[{id:'u-admin',email:'a@x',org_id:'org1',role:'admin',name:'Admin'}]`. Expected: page renders, `__fakeDb.calls` includes `{ table:'dashboard_state', op:'select' }`, no console errors.
- [ ] **Step 3:** Commit `tests/` — `test: fake Supabase client for browser checks`.

### Task 2: CRM admin mode (role + MFA + owner view)

**Files:** Modify `Marketing dashboard/index.html` (state vars ~line 450, `refreshCurrentUser` ~579, login modal ~390, every `currentUser` rep-scoping check listed by `grep -n currentUser index.html`).

**Interfaces:**
- Produces: `let adminProfile = null;` — `{ orgId: string, name: string } | null`, set only when role is admin **and** session is `aal2`.
- Produces: `function repUser(): object|null` — returns `currentUser` when signed in and **not** admin, else `null`. Every existing rep-scoping check (`if (currentUser)`, `!currentUser`, `currentUser ? … : …` that decides scoping, targets, team button, rep filter, edit rights, attribution) switches to `repUser()`. The sign-in/out control (`renderAuthControl`) still uses `currentUser`.
- Produces: `async function loadAdminProfile(): Promise<void>` — queries `users` (`select('id, org_id, role, name').eq('id', currentUser.id).maybeSingle()`); not admin → `adminProfile = null`; admin and `aal1` → open MFA modal; admin and `aal2` → set `adminProfile`, call `render()`. Called from `refreshCurrentUser` after `currentUser` is set; sign-out clears `adminProfile` and ad data.
- Produces: MFA modal `#mfaModal` with a 6-digit input; `async function verifyAdminMfa(code)` → `listFactors` → first verified TOTP → `challenge` → `verify`; on success re-run `loadAdminProfile()`; on failure show the error inline. No factor → message "Set up your authenticator in Dekells Manager (Settings → Security) first."
- Produces: sidebar button `<button class="side-btn" data-page="campaigns" id="campaignsNavBtn" style="display:none">📣 Campaigns</button>` after Pipeline, shown iff `adminProfile`; `PAGE_META.campaigns = { title:'Campaigns', subtitle:'Meta ad campaigns, ad leads and follow-ups (admin only).' }`. If `adminProfile` becomes null while on that page → `switchPage('dashboard')`.

- [ ] **Step 1 (tests, via harness):** Write `tests/crm-admin.spec.md` checklist with these Playwright checks:
  - `rep_sees_no_campaigns`: sign in as `{role:'sales'}` user → `#campaignsNavBtn` hidden; `__fakeDb.calls` has no `ad_campaigns`/`ad_leads`/`orders` entries; pipeline still narrowed to that rep's leads (existing behaviour).
  - `no_login_sees_no_campaigns`: no session → same assertions.
  - `admin_aal1_prompts_code`: admin sign-in with `aal='aal1'` → `#mfaModal` visible, nav button hidden, no ad-table calls.
  - `admin_wrong_code`: enter `000000` → inline error, still hidden.
  - `admin_right_code`: enter `123456` → nav button visible; pipeline shows **all** entries and the rep filter + team button are visible (owner view).
  - `admin_sign_out`: sign out → nav button hidden, page back to Dashboard.
- [ ] **Step 2:** Run them against the unmodified file. Expected: admin cases FAIL (no MFA modal / nav button).
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** Re-run all six. Expected: PASS, no console errors.
- [ ] **Step 5:** Commit + push — `feat: admin sign-in with authenticator code in Sales CRM`.

### Task 3: CRM Campaigns page

**Files:** Modify `Marketing dashboard/index.html` (new `#page-campaigns` after `#page-pipeline`, two modals, a `// ── CAMPAIGNS (admin only) ──` script section).

**Interfaces:**
- Consumes: `adminProfile`, `escapeHtml`, `formatMoney`, `formatDate`, `showToast`, `STATUS_LABELS`, `statusClass`, `buildWhatsAppLink`-style helpers.
- Produces (memory only, never persisted locally): `let adCampaigns = [], adLeads = [], adOrders = [];` Campaign `{ id, name, platform, startDate, endDate, spend, notes }`; lead `{ id, campaignId, company, contactPerson, phone, email, dealValue, status, notes, lastContactDate, nextFollowUpDate, convertedOrderId, createdAt }`; order `{ id, campaignId, deposit, isQuote }` — mappings identical to Manager lines ~12441–12460 / 13212–13238.
- Produces: `async function loadAdData()` — three org-scoped selects (`orders` selects only `id, campaign_id, deposit, is_quote`, filtered `.not('campaign_id','is',null)` if the fake supports it, else filter client-side), each row through `sanitizeAdCampaign` / `sanitizeAdLead`. Called when the page opens and by a **Refresh** button on the page. Failure → toast + keep previous lists.
- Produces: `function adCampaignMetrics(id) → { leadsCount, convertedCount, revenue, spend, cpl, roas }` (spec formula).
- Produces: `async function saveAdCampaignRow(c)`, `async function saveAdLeadRow(l)` — upsert with `org_id: adminProfile.orgId`, `updated_at`; update memory **only after** `{ error }` is null; on error toast "Couldn't save — nothing was changed." and keep the modal open.
- Produces: `async function deleteAdItem(type /* 'adcampaign'|'adlead' */, id)` — confirm; insert `trash` row `{ id: crypto.randomUUID(), org_id, type, record: <camelCase object as Manager stores it>, meta: null, deleted_at: now }`; only if that succeeds, delete the row; only if that succeeds, remove from memory. Toast "Deleted — restore it from Trash in Dekells Manager."
- Produces: `function convertAdLead(id)` → `window.open(MANAGER_URL + '?convertAdLead=' + encodeURIComponent(id), '_blank', 'noopener')`; toast "Finish the order in Dekells Manager, then press Refresh here."
- UI: sub-tabs Campaigns / Leads / Follow-ups Due, same content as the Manager's (spec "Campaigns page"). Campaign list sortable by start date (newest first default). Leads filter by campaign + status. Converted leads show "Converted ✓" and no Convert button.

- [ ] **Step 1 (tests):** Add to the checklist, seeded with 2 campaigns, 3 leads (one converted), orders `[{campaign_id:c1, deposit:1000, is_quote:false},{campaign_id:c1, deposit:500, is_quote:true}]`, spend c1 = 400:
  - `metrics_match`: c1 shows revenue GH₵1,000 (quote excluded), ROAS 2.5×, cost per lead = 400 ÷ c1's lead count.
  - `add_edit_campaign`: add → `ad_campaigns` row has `org_id:'org1'`; edit spend → upsert with new spend.
  - `save_fails`: `failNext='ad_leads'`, save a lead → toast, modal still open, list unchanged.
  - `delete_writes_trash_first`: delete lead → `trash` row with `type:'adlead'` then `ad_leads` row gone; with `failNext='trash'` → lead still in table and list.
  - `convert_opens_manager`: stub `window.open`; click Convert → called with `…?convertAdLead=<id>`.
  - `xss_escaped`: lead company `<img src=x onerror=alert(1)>` renders as text.
  - `no_local_copy`: after load, `localStorage` and `dashboard_state` writes contain no `ad_` data.
- [ ] **Step 2:** Run → FAIL (page doesn't exist).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run full checklist (Task 2 + 3). Expected: all PASS, no console errors.
- [ ] **Step 5:** Commit + push — `feat: Meta ad Campaigns page in Sales CRM (admin only)`.

### Task 4: Manager hand-off handler

**Files:** Modify `dekells-manager-v9.html` — add `handleConvertAdLeadParam()` near `convertAdLeadToOrder` (~line 13175); call it in `loadUserProfile()` right after `window.init(true)` (~line 3602).

**Interfaces:**
- Consumes: existing order-building body of `convertAdLeadToOrder` (keep that object literal; refactor it into `function buildOrderFromAdLead(lead) → order` so the handler uses it), `syncOrderToSupabase`, `saveAdLeadToSupabase`, `logAudit`, `save`, `viewConvertedAdLeadOrder`, `showDataWarning`/toast.
- Produces: `async function handleConvertAdLeadParam()` — reads `new URLSearchParams(location.search).get('convertAdLead')`; none → return. Non-admin → notice "Only an admin can convert ad leads." Admin → fetch that `ad_leads` row (`eq('id').eq('org_id', sbOrgId).maybeSingle()`); not found → notice; `converted_order_id` set → `viewConvertedAdLeadOrder(id)`; else build + push + sync order, then save lead with `status:'won'`, `converted_order_id`, `logAudit('AD_LEAD_CONVERTED', …)`, open the order. Always ends with `history.replaceState(null, '', location.pathname)`.

- [ ] **Step 1 (tests, harness on the Manager):** seed admin user `aal='aal2'`, one ad lead `L1` (campaign c1, deal 2000):
  - `handoff_creates_order`: open `?convertAdLead=L1` → one new `orders` upsert with `source:'meta-ad'`, `campaign_id:'c1'`, `stage:'Leads'`, `total:2000`; `ad_leads` L1 now `status:'won'`, `converted_order_id` = that id; URL has no query string.
  - `handoff_already_converted`: L1 pre-set `converted_order_id:'o9'` → no new order upsert.
  - `handoff_reload`: reload after success → no second order.
  - `handoff_non_admin`: `role:'finance'` → notice, no writes.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; also `node -e` syntax check of the extracted `<script>` (same method as earlier Manager work).
- [ ] **Step 5:** Commit + push in the Manager repo — `feat: convert ad lead via ?convertAdLead hand-off from Sales CRM`.

### Task 5: Remove Campaigns from the Manager

**Files:** Modify `dekells-manager-v9.html`. Use `grep -n -i "adcampaign\|adlead\|ad_campaign\|ad_lead" dekells-manager-v9.html` as the checklist.

**Remove:** nav button (~524); tab pane (~1127–1160); Reports card `#rpt-adcampaigns-section` (~1427–1435) and its render block (~11287–11307); CSV block "AD CAMPAIGNS STARTED IN PERIOD" (~6846–6860); `'adcampaigns'` in `ROLES.admin.tabs` (~1832) and the render map (~13293); `adCampaigns`/`adLeads`/`adLeadsFilterCampaignId`/`AD_LEAD_STATUSES` state (~1942–1951) and `dk_ad_*` localStorage load/save (~2847, 2886); `ad_campaigns`/`ad_leads` selects in `loadFromSupabase` (~12214–12216, keep the destructuring aligned) and their mapping (~12441–12461); every function from `showAdCampaignSubview` to `deleteAdLeadFromSupabase` **except** `buildOrderFromAdLead`, `viewConvertedAdLeadOrder`, `handleConvertAdLeadParam`, `saveAdCampaignToSupabase`, `saveAdLeadToSupabase`.

**Keep:** order mapping `adCampaignId ↔ campaign_id` and `source` (~12085, ~12512); audit labels (~1525, 4218, 4240–4241); trash restore cases (~3407–3415) reduced to `if (sbOrgId) syncToSupabase(saveAdCampaignToSupabase(r) /* or Lead */, 'Restored …')` with a toast "Restored — view it in the Sales CRM."; also `localStorage.removeItem('dk_ad_campaigns'|'dk_ad_leads')` once at startup to drop the stale cache.

- [ ] **Step 1 (tests):**
  - `no_campaigns_tab`: admin sees no Campaigns tab; Reports has no ad campaigns card; CSV export has no "AD CAMPAIGNS" section.
  - `no_ad_fetch`: `__fakeDb.calls` has no `ad_campaigns` select on startup (only the hand-off may read `ad_leads`).
  - `order_keeps_campaign_id`: seed order with `campaign_id:'c1'`, open + edit qty + save → upsert still has `campaign_id:'c1'`.
  - `trash_restore_ad_lead`: seed trash `{type:'adlead', record:{…}}` → restore → `ad_leads` upsert with that id.
  - Re-run Task 4 hand-off tests.
- [ ] **Step 2:** Run → `no_campaigns_tab`/`no_ad_fetch` FAIL, others PASS.
- [ ] **Step 3:** Remove/trim as listed.
- [ ] **Step 4:** Run all → PASS; syntax check; grep shows only the kept references.
- [ ] **Step 5:** Commit + push — `refactor: remove Campaigns tab from Manager (moved to Sales CRM)`.

### Task 6: Docs and handoff

**Files:** CRM `README.md`, `ARCHITECTURE.md`, `CHANGELOG.md`; Manager `CHANGELOG.md`, `README.md` (feature list), `API.md` if it lists ad tables; memory file for this change.

- [ ] **Step 1:** CRM docs: admin mode + MFA, Campaigns page, ad data lives only in `ad_campaigns`/`ad_leads` (RLS admin), `managerUrl` config, the `tests/` harness. Note the "no RLS" statement in README now applies to `dashboard_state` only.
- [ ] **Step 2:** Manager docs: Campaigns removed, `?convertAdLead` hand-off, trash restore behaviour.
- [ ] **Step 3:** Commit + push in each repo. Write memory `project_sales_crm_campaigns_move.md` + MEMORY.md line: deploy order **CRM first, then Manager**; no migration.
