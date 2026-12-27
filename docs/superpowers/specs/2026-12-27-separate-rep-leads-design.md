# Separate each rep's leads in the database

Status: proposed 2026-12-27, waiting for the owner's approval. Nothing here is built.

## Why
All leads, trash, activity, targets and settings are one JSON document (`dashboard_state`). Any
approved login must read and write the whole document, so "own leads only" is enforced by the
page, not the database. The Trash panel and Activity feed also show every rep's items on screen.
A side effect of one document: two people saving together makes one of them redo their edit.

## Goals
- The database gives a rep only their own leads, trash and activity, for reading and writing.
- Admins (Manager `users.role = 'admin'` and on `crm_access`) see and manage everything.
- Only admins change targets, roles, the WhatsApp message, and who a lead belongs to.
- No lead, follow-up or month figure lost; the old document stays as a fallback.

Not included: team-manager views, new sign-up flow, changes to ad campaigns.

## Approaches
| | Trade-off |
|---|---|
| **A. One row per lead, database rules (chosen)** | Standard Supabase pattern. Changes how the CRM loads and saves; ends the "redo your edit" conflicts |
| B. Keep the document, filter it through database functions | Smaller page change, but every save must be checked and merged by hand-written SQL; conflicts remain |
| C. One document per rep | Quick, but team totals, moving leads and shared numbers become awkward |

## Database
- `crm_leads`: `id text` key, `assigned_to uuid` (null = no rep), `status`, `phone_key` (normalised
  number), `data jsonb` (remaining lead fields and follow-ups), `broadcast_sent_at`, `deleted_at`
  (trash), `created_at`, `updated_at` (set by trigger).
  Rep: select/insert/update where `assigned_to = auth.uid()`, also as the check, so a rep cannot
  give away or take a lead. Admin: all. Only admins delete permanently.
- `crm_activity`: `assigned_to`, `text`, `created_at`. Same visibility; insert only, no edits.
- `crm_settings`: row `shared` (targets, rep roles, WhatsApp message) readable by approved logins;
  row `admin` (month history, ad-lead broadcast ticks) admin only. Only admins write either.
- `mark_broadcast(lead_id, sent)`: security definer; the caller must be allowed that lead. Ticks every
  lead with the same `phone_key`, so a client saved by two reps is not messaged twice.
  Returns nothing about the other rep's lead.
- `is_crm_admin()`: on `crm_access`, admin role, and (decision 1) an `aal2` session.

## CRM page
- Load and save individual rows; warn only if the same lead changed since it was opened.
- Trash and Activity show a rep's own items. Reps keep restore for their own leads.
- Admin gains "Assigned to" on a lead, and "move all leads from X to Y" for when a rep leaves.
- Month history is finalised when an admin opens the CRM, from the leads themselves.
- Backup export contains what the signed-in person may see.
- Keep a local copy only for the signed-in person, cleared on sign-out as now.

## Dekells Manager
The Leads tab reads active prospects from `dashboard_state`. It must read `crm_leads` instead,
falling back to the old document until the switch. Manual deploy by the owner, BEFORE the switch.
Prospect ids stay the same, so already-converted prospects stay marked.

## Switch-over
1. Export a backup from the CRM. Deploy the Manager update.
2. Agree a quiet time. The owner runs one script: creates the tables and rules, copies everything, compares
   counts (stops and undoes itself if they differ), and makes the old document read-only for admins.
3. Push the new CRM page straight after. Everyone refreshes. Until then saving fails, nothing is lost.
4. Check each person's lead count against the last check. Undo = one script that reopens the old
   document plus the previous page version; leads added after the switch would need copying back.
5. Remove the old document after 30 days, only with the owner's go-ahead.

## Testing
- Database rules on an in-memory Postgres: each role tries to read, change, take, give away and
  delete another rep's lead; unapproved and signed-out get nothing; migration keeps every lead.
- Browser tests: fake client enforces the same visibility; existing suite stays green.
- After the switch: a rep's own session asks the live API for all leads and gets only their own.

## Decisions for the owner
1. Require the authenticator code before an admin sees leads? Recommended: yes, once all admins have it set up.
2. Should every current Manager admin see all leads? Assumed yes.
