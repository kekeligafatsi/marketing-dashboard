// Runs the SQL scripts on an in-memory Postgres and checks who can do what.
//   PGLITE=<path to @electric-sql/pglite> node tests/sql-rules.test.js
const fs = require('fs'); const path = require('path');
const { PGlite } = require(process.env.PGLITE || '@electric-sql/pglite');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
let bad = 0; const ok = (c, m, x) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m, c ? '' : JSON.stringify(x)); };
const PEOPLE = ['owner@x', 'rep1@x', 'rep2@x', 'stranger@x'];

async function fresh({ mfa = true } = {}) {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users (id uuid primary key default gen_random_uuid(), email varchar(255), raw_user_meta_data jsonb);
    create table auth.mfa_factors (user_id uuid, status text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('aal', current_setting('test.aal', true)) $$;
    grant usage on schema auth to anon, authenticated;
    create table public.users (id uuid primary key, role text);
    insert into auth.users (email) select unnest(array['${PEOPLE.join("','")}']);
    insert into public.users select id, 'admin' from auth.users where email = 'owner@x';
    ${mfa ? "insert into auth.mfa_factors select id, 'verified' from auth.users where email = 'owner@x';" : ''}
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    create table public.dashboard_state (key text primary key, value jsonb, updated_at timestamptz default now());`);
  const id = Object.fromEntries((await db.query('select id, email from auth.users')).rows.map(r => [r.email.split('@')[0], r.id]));
  const L = (n, who, extra) => Object.assign({ id: n, company: 'Co ' + n, contactPerson: 'P', phone: '', loggedBy: who || '', assignedToId: who ? id[who] : null }, extra);
  const doc = { entries: [L('a1', 'rep1', { phone: '0244654321', followUps: [{ id: 'f' }] }), L('a2', 'rep1'), L('b1', 'rep2', { phone: '+233 24 465 4321' }), L('n1', null), L('gone', null, { assignedToId: 'deleted-login' })],
    trash: [L('t1', 'rep2', { deletedAt: '2026-12-01T00:00:00Z' })], activity: [{ id: 'x', text: 'old line', createdAt: '2026-12-01T00:00:00Z' }],
    targets: { sales_manager: { revenue: 5, leads: 1 } }, repRoles: { r: 'sales_manager' }, whatsappMessage: 'Hello', history: [{ monthKey: '2026-12' }], broadcastSent: { a2: '2026-12-27T00:00:00Z', 'ad:z': '2026-12-27T00:00:00Z' } };
  await db.query("insert into public.dashboard_state(key, value) values ('marketing-dashboard', $1)", [JSON.stringify(doc)]);
  await db.exec(read('sql/lock-crm-behind-sign-in.sql').replace("'owner@example.com', 'rep@example.com'", "'owner@x', 'rep1@x', 'rep2@x'"));
  return { db, id, doc };
}

(async () => {
  const { db, id, doc } = await fresh();
  const as = async (who, q, aal = 'aal1') => {
    await db.exec(`select set_config('test.uid', '${id[who] || ''}', false), set_config('test.aal', '${aal}', false); set role ${who === 'anon' ? 'anon' : 'authenticated'};`);
    try { return (await db.query(q)).rows; } catch (e) { return 'ERR ' + e.message; } finally { await db.exec('reset role'); }
  };
  const err = r => typeof r === 'string'; const none = r => Array.isArray(r) && !r.length;
  const ids = r => (err(r) ? r : r.map(x => x.id).sort().join());
  const one = async q => (await db.query(q)).rows[0];

  console.log((await db.exec(read('sql/separate-rep-leads.sql'))).pop().rows);
  ok(ids((await db.query('select id from crm_leads')).rows) === 'a1,a2,b1,gone,n1,t1', 'every lead and trashed lead copied');
  ok((await one("select data->'followUps'->0->>'id' f from crm_leads where id='a1'")).f === 'f', 'follow-ups kept');
  ok((await one("select broadcast_sent_at is not null s from crm_leads where id='a2'")).s, 'broadcast tick kept');
  ok(JSON.stringify((await one("select value from dashboard_state")).value.entries.length) === '5', 'old copy untouched');

  const all = 'select id from crm_leads';
  ok(ids(await as('rep1', all)) === 'a1,a2', 'rep sees only own leads');
  ok(ids(await as('rep2', all)) === 'b1,t1', 'other rep sees only own leads and trash');
  ok(ids(await as('owner', all, 'aal2')) === 'a1,a2,b1,gone,n1,t1', 'admin with code sees all');
  ok(none(await as('owner', all)), 'admin without the code sees nothing');
  ok(none(await as('stranger', all, 'aal2')), 'unapproved account sees nothing');
  for (const t of ['crm_leads', 'crm_activity', 'crm_settings', 'crm_access', 'dashboard_state']) ok(err(await as('anon', `select * from ${t}`)), 'signed out blocked from ' + t);
  ok(none(await as('rep1', 'select * from dashboard_state')), 'rep cannot read the old document');
  ok(err(await as('owner', "update dashboard_state set value = '{}'", 'aal2')), 'old document is read-only');

  ok(none(await as('rep1', "update crm_leads set data = data || '{\"x\":1}' where id = 'b1' returning id")), "rep cannot change another's lead");
  ok(err(await as('rep1', `update crm_leads set assigned_to = '${id.rep2}' where id = 'a1'`)), 'rep cannot give a lead away');
  ok(err(await as('rep1', "update crm_leads set assigned_to = null where id = 'a1'")), 'rep cannot un-assign a lead');
  ok(none(await as('rep1', `update crm_leads set assigned_to = '${id.rep1}' where id = 'n1' returning id`)), 'rep cannot take an unassigned lead');
  ok(err(await as('rep1', `insert into crm_leads(id, assigned_to, data) values ('z', '${id.rep2}', '{}')`)), 'rep cannot plant a lead on someone else');
  ok(err(await as('rep1', `insert into crm_leads(id, assigned_to, data) values ('b1', '${id.rep1}', '{}') on conflict (id) do update set assigned_to = excluded.assigned_to`)), 'rep cannot take over a lead by re-adding its id');
  ok(none(await as('rep1', "delete from crm_leads where id = 'a1' returning id")), 'rep cannot permanently delete');
  ok(err(await as('rep1', "update crm_leads set version = 99 where id = 'a1'")), 'version cannot be forged');

  const v = async i => Number((await one(`select version v from crm_leads where id = '${i}'`)).v);
  ok((await as('rep1', "update crm_leads set data = data || '{\"notes\":\"hi\"}' where id = 'a1' and version = 1 returning version")).length === 1 && await v('a1') === 2, 'rep edits own lead');
  ok(none(await as('rep1', "update crm_leads set data = data || '{\"notes\":\"late\"}' where id = 'a1' and version = 1 returning id")), 'a stale save is refused');
  ok((await as('rep1', `insert into crm_leads(id, assigned_to, data) values ('new', '${id.rep1}', '{"company":"N"}') returning id`)).length === 1, 'rep adds a lead');
  ok((await as('rep1', "update crm_leads set deleted_at = now() where id = 'new' returning id")).length === 1, 'rep moves own lead to Trash');

  ok(!err(await as('rep1', "select crm_mark_broadcast('a1', true)")) && (await one("select broadcast_sent_at is not null s from crm_leads where id='b1'")).s, "tick covers the other rep's copy of the number");
  ok(await v('a1') === 2 && await v('b1') === 1, 'a tick does not count as an edit');
  ok(err(await as('rep1', "select crm_mark_broadcast('n1', true)")), "rep cannot tick a lead that isn't theirs");
  for (const f of ['crm_reset_broadcast()', 'crm_members()', `crm_move_leads('${id.rep2}', '${id.rep1}')`]) {
    ok(err(await as('rep1', 'select ' + f, 'aal2')), 'rep cannot run ' + f.split('(')[0]);
    ok(err(await as('owner', 'select ' + f)), 'admin without the code cannot run ' + f.split('(')[0]);
    ok(err(await as('anon', 'select ' + f)), 'signed out cannot run ' + f.split('(')[0]);
  }
  ok((await as('owner', 'select * from crm_members()', 'aal2')).length === 3, 'admin lists members');
  ok(err(await as('owner', `select crm_move_leads('${id.rep2}', '${id.stranger}')`, 'aal2')), 'cannot move leads to an unapproved person');
  ok((await as('owner', `select crm_move_leads(null, '${id.rep1}') n`, 'aal2'))[0].n === 2 && ids(await as('rep1', all)) === 'a1,a2,gone,n1,new', 'admin moves unassigned leads to a rep');
  ok((await one("select data->>'loggedBy' l from crm_leads where id='n1'")).l === 'rep1@x', "moved leads carry the new rep's name");

  ok(ids((await as('rep1', 'select key as id from crm_settings'))) === 'shared', 'rep reads shared settings only');
  ok(none(await as('rep1', "update crm_settings set value = '{}' where key = 'shared' returning key")), 'rep cannot change targets or the message');
  ok((await as('owner', "update crm_settings set value = value || '{\"whatsappMessage\":\"New\"}' where key = 'shared' and version = 1 returning version", 'aal2')).length === 1, 'admin changes the message');
  const s = (await one("select value from crm_settings where key='admin'")).value;
  ok(s.history.length === 1 && Object.keys(s.adBroadcast).join() === 'ad:z', 'history and ad ticks kept', s);
  ok(none(await as('rep1', 'select * from crm_activity')), "rep doesn't see old activity");
  ok(!err(await as('rep1', `insert into crm_activity(assigned_to, text) values ('${id.rep1}', 'mine')`)) && (await as('rep1', 'select * from crm_activity')).length === 1, 'rep adds and sees own activity');
  ok(err(await as('rep1', `insert into crm_activity(assigned_to, text) values ('${id.rep2}', 'fake')`)), 'rep cannot write activity as someone else');

  // The SQL and page versions of the phone rules must agree.
  const js = read('index.html').match(/function whatsAppNumber\(phone\) \{[\s\S]*?\n    \}/)[0]; const whatsAppNumber = eval(`(${js})`);
  const phones = ['024 465 4321', '+233 24 465 4321', '00233244654321', '+233 (0)24 465 4321', '244654321', '0244654321 / 0201234567', '0244654321 0201234567', 'call 0244654321 or 0201234567', 'n/a, 0201112222', '0244654321\n0201112222', '+44 7700 900123', '12345', '', null, 'Victor 0244654321'];
  const got = []; for (const p of phones) got.push((await db.query('select crm_phone_key($1) k', [p])).rows[0].k);
  ok(JSON.stringify(got) === JSON.stringify(phones.map(whatsAppNumber)), 'phone rules match the page', [got, phones.map(whatsAppNumber)]);

  await db.exec(read('sql/undo-separate-rep-leads.sql'));
  ok((await as('rep1', "update dashboard_state set updated_at = now() returning key")).length === 1, 'undo reopens the old document');

  const n = await fresh({ mfa: false }); let msg = '';
  try { await n.db.exec(read('sql/separate-rep-leads.sql')); } catch (e) { msg = e.message; } await n.db.exec('rollback');
  ok(/authenticator.*owner@x/.test(msg) && !(await n.db.query("select to_regclass('public.crm_leads') t")).rows[0].t, 'stops, changing nothing, if an admin has no authenticator', msg);
  console.log(bad ? `\n${bad} FAILED` : '\nall passed'); process.exit(bad ? 1 : 0);
})();
