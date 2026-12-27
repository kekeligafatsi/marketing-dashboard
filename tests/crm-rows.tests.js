// One row per lead: reps get only their own, edits touch only what changed, admins can hand leads over.
const NOW = new Date().toISOString();
const L = (id, who, extra) => Object.assign({ id, company: 'Co-' + id, contactPerson: 'P', phone: '', status: 'contacted', assignedToId: who, loggedBy: who === 'u-1' ? 'Rep One' : who === 'u-2' ? 'Rep Two' : '', createdAt: NOW, updatedAt: NOW }, extra);
const seed = (who, extra) => Object.assign({
  tables: {
    users: [{ id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner' }, { id: 'u-1', email: 'one@x', name: 'Rep One' }, { id: 'u-2', email: 'two@x', name: 'Rep Two' }],
    dashboard_state: [{ key: 'marketing-dashboard', updated_at: NOW, value: {
      entries: [L('a1', 'u-1', { phone: '0244654321' }), L('a2', 'u-1'), L('b1', 'u-2', { phone: '+233244654321' }), L('n1', null)],
      trash: [L('t2', 'u-2', { deletedAt: NOW })], activity: [{ id: 'old', text: 'Rep Two added Co-b1', createdAt: NOW }], history: [],
      targets: { sales_manager: { revenue: 100, leads: 5 }, sales_officer: { revenue: 50, leads: 2 } } } }],
  },
  session: { user: { id: who, email: who + '@x', user_metadata: { full_name: { 'u-1': 'Rep One', 'u-2': 'Rep Two' }[who] || 'Owner' } } }, aal: who === 'u-admin' ? 'aal2' : 'aal1',
}, extra);

module.exports = ({ test, assert, openApp, db, CRM_PATH }) => {
  const open = async (ctx, base, who, extra) => { const page = await openApp(ctx, base, CRM_PATH, seed(who, extra)); await page.click('.side-btn[data-page="pipeline"]'); return page; };
  const row = async (page, id) => (await db(page)).tables.crm_leads.find(l => l.id === id);
  const writes = async page => (await db(page)).calls.filter(c => c.op !== 'select' && !/^rpc:crm_members/.test(c.table)).map(c => c.table + ':' + c.op);
  const edit = async (page, id, field, value) => { await page.click(`[data-edit-id="${id}"]`); await page.fill('#' + field, value); await page.click('#entryForm button[type=submit]'); await page.waitForTimeout(400); };

  test('crm_rows_rep_only_gets_own', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-1');
    const html = await page.content(); const mem = await page.evaluate(() => JSON.stringify(state));
    assert(/Co-a1/.test(html) && /Co-a2/.test(html), 'own leads missing');
    assert(!/Co-b1|Co-n1|Co-t2/.test(html + mem), "another rep's lead, trash or activity reached the page");
    assert((await db(page)).calls.every(c => c.table !== 'dashboard_state' && c.table !== 'rpc:crm_members'), 'rep page asked for team data');
    assert(!(await writes(page)).length, 'opening the page wrote something: ' + await writes(page));
    await page.click('[data-edit-id="a1"]');
    assert(!(await page.isVisible('#assignedToId')), 'rep offered re-assignment');
    assert(!page.errors.length, page.errors.join());
  });

  test('crm_rows_edit_touches_one_lead', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-1');
    await edit(page, 'a1', 'notes', 'Wants 200 shirts');
    const w = await writes(page);
    assert(w.join() === 'crm_leads:update,crm_activity:insert', 'unexpected writes: ' + w);
    const r = await row(page, 'a1');
    assert(r.data.notes === 'Wants 200 shirts' && r.assigned_to === 'u-1' && r.version === 2 && !('assignedToId' in r.data), JSON.stringify(r));
    assert((await row(page, 'b1')).data.company === 'Co-b1', 'other lead damaged');
    await page.click('#newEntryBtn'); await page.fill('#company', 'NewCo'); await page.fill('#contactPerson', 'Q'); await page.click('#entryForm button[type=submit]'); await page.waitForTimeout(400);
    assert((await db(page)).tables.crm_leads.find(l => l.data.company === 'NewCo').assigned_to === 'u-1', 'new lead not owned by the rep');
  });

  test('crm_rows_conflict_only_on_same_lead', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-admin');
    const other = id => page.evaluate(i => { const r = window.__fakeDb.tables.crm_leads.find(l => l.id === i); r.data.notes = 'theirs'; r.version++; }, id);
    await other('b1'); await edit(page, 'a1', 'notes', 'mine');
    assert((await row(page, 'a1')).data.notes === 'mine' && (await row(page, 'b1')).data.notes === 'theirs', 'edits to different leads collided');
    await other('a2'); await edit(page, 'a2', 'notes', 'mine too');
    assert((await row(page, 'a2')).data.notes === 'theirs' && /Co-a2: someone else changed/.test(await page.textContent('#toast')), "same-lead conflict not reported, or their edit was overwritten");
    assert(/theirs/.test(await page.textContent('#pipelineTableBody')), 'their version not shown');
  });

  test('crm_rows_failed_save_is_kept_and_retried', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-1');
    await page.evaluate(() => { window.__fakeDb.failNext = 'crm_leads'; });
    await edit(page, 'a1', 'notes', 'first');
    assert(await page.isVisible('#syncStatus') && await page.evaluate(() => hasUnsavedChanges()), 'failed save not flagged');
    await edit(page, 'a2', 'notes', 'second');
    assert((await row(page, 'a1')).data.notes === 'first' && (await row(page, 'a2')).data.notes === 'second', 'earlier edit lost');
    assert(!(await page.isVisible('#syncStatus')) && !(await page.evaluate(() => hasUnsavedChanges())), 'banner still up after saving');
  });

  test('crm_rows_trash_and_restore', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-1');
    await page.click('[data-delete-id="a2"]'); await page.waitForTimeout(400);
    assert((await row(page, 'a2')).deleted_at, 'not moved to Trash');
    await page.evaluate(() => undoTrash('a2')); await page.waitForTimeout(400);
    const r = await row(page, 'a2'); assert(r.deleted_at === null && r.assigned_to === 'u-1', 'not restored');
  });

  test('crm_rows_admin_reassigns_and_moves', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-admin');
    assert(/Co-a1[\s\S]*/.test(await page.textContent('#pipelineTableBody')) && await page.locator('#pipelineTableBody tr').count() === 4, 'admin should see all leads');
    await page.click('[data-edit-id="n1"]'); await page.selectOption('#assignedToId', 'u-1'); await page.click('#entryForm button[type=submit]'); await page.waitForTimeout(400);
    const n = await row(page, 'n1'); assert(n.assigned_to === 'u-1' && n.data.loggedBy === 'Rep One', 'assignment not saved: ' + JSON.stringify(n));
    await page.click('#teamBtn'); await page.selectOption('#moveFrom', 'u-1'); await page.selectOption('#moveTo', 'u-2'); await page.click('#moveLeadsBtn'); await page.waitForTimeout(600);
    assert((await db(page)).tables.crm_leads.every(l => l.assigned_to === 'u-2'), 'leads not moved');
    assert(await page.evaluate(() => state.entries.every(e => e.assignedToId === 'u-2' && e.loggedBy === 'Rep Two')), 'page not refreshed after the move');
    assert(!page.errors.length, page.errors.join());
  });

  test('crm_rows_admin_needs_code', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed('u-admin', { aal: 'aal1' }));
    assert(await page.isVisible('#mfaModal') && !(await db(page)).calls.some(c => c.table.startsWith('crm_')), 'leads requested before the code');
    await page.click('#closeMfaModalBtn');
    assert(/authenticator code/.test(await page.textContent('#gateMessage')), 'locked screen does not say why');
    await page.click('#gateCodeBtn'); await page.waitForTimeout(200); await page.fill('#mfaCode', '123456'); await page.click('#mfaForm button[type=submit]'); await page.waitForTimeout(600);
    assert(!(await page.isVisible('#loginModal')) && /Co-b1/.test(await page.textContent('#pipelineTableBody')), 'code did not open the CRM');
  });

  test('crm_rows_settings_merge', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-admin');
    await page.evaluate(() => { const r = window.__fakeDb.tables.crm_settings[0]; r.value = JSON.parse(JSON.stringify(r.value)); r.value.whatsappMessage = 'From the other admin'; r.version++; });
    await page.evaluate(() => { state.targets.sales_manager.revenue = 999; return saveState(); });
    const v = (await db(page)).tables.crm_settings[0].value;
    assert(v.targets.sales_manager.revenue === 999 && v.targets.sales_officer.revenue === 50 && v.whatsappMessage === 'From the other admin', JSON.stringify(v));
  });

  test('crm_rows_rep_broadcast_covers_shared_number', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-1');
    await page.evaluate(() => window.addEventListener('click', e => { if (e.target.closest('a[href^="whatsapp:"]')) e.preventDefault(); }));
    await page.click('#broadcastBtn'); await page.click('#bcNext'); await page.waitForTimeout(400);
    assert((await row(page, 'a1')).broadcast_sent_at && (await row(page, 'b1')).broadcast_sent_at && !(await row(page, 'a2')).broadcast_sent_at, 'tick wrong');
    assert(!(await page.isVisible('#bcReset')), 'rep can clear the team ticks');
  });

  test('crm_rows_refresh_picks_up_others', async ({ ctx, base }) => {
    const page = await open(ctx, base, 'u-admin');
    await page.evaluate(() => { window.__fakeDb.tables.crm_leads[0].data.notes = 'fresh news'; });
    await page.click('#refreshBtn'); await page.waitForTimeout(400);
    assert(/fresh news/.test(await page.textContent('#pipelineTableBody')), 'Refresh did not load new data');
  });
};
