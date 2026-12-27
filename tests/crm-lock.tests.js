// Nothing in the CRM is visible, loaded or saved without an approved sign-in.
const NOW = new Date().toISOString();
const tables = () => ({
  users: [{ id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner Admin' }, { id: 'u-rep', email: 'rep@x', org_id: 'org1', role: 'sales', name: 'Rep One' }],
  dashboard_state: [{ key: 'marketing-dashboard', updated_at: NOW, value: { entries: [{ id: 'e1', company: 'SecretCo', contactPerson: 'Ama', phone: '0244654321', status: 'contacted', assignedToId: 'u-rep', loggedBy: 'Rep One', createdAt: NOW }] } }],
});
const ADMIN = { session: { user: { id: 'u-admin', email: 'admin@x' } }, aal: 'aal2' };

module.exports = ({ test, assert, openApp, calls, db, CRM_PATH }) => {
  const local = page => page.evaluate(() => localStorage.getItem('marketing-dashboard-state-v1'));
  const row = async page => (await db(page)).tables.crm_leads;

  test('crm_lock_signed_out_loads_nothing', async ({ ctx, base }) => {
    await ctx.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('marketing-dashboard-state-v1', JSON.stringify({ entries: [{ id: 'x', company: 'OldCachedCo', contactPerson: 'Z' }] })); } });
    const page = await openApp(ctx, base, CRM_PATH, { tables: tables() });
    assert(await page.isVisible('#loginForm'), 'sign-in form not shown');
    assert((await db(page)).calls.length === 0, 'data requested without a sign-in');
    assert(!/SecretCo|OldCachedCo/.test(await page.evaluate(() => document.body.innerText + document.getElementById('pipelineTableBody').innerHTML)), 'lead shown while signed out');
    assert((await local(page)) === null, 'old browser copy kept while signed out');
    await page.keyboard.press('Escape');
    assert(await page.isVisible('#loginForm'), 'sign-in screen could be dismissed');
    await page.evaluate(() => saveState());
    assert((await db(page)).calls.length === 0 && (await local(page)) === null, 'saved while locked');
    assert(!page.errors.length, page.errors.join());
  });

  test('crm_lock_sign_in_then_out', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, { tables: tables() });
    await page.fill('#loginEmail', 'nobody@x'); await page.fill('#loginPassword', 'pw'); await page.click('#loginForm button[type=submit]'); await page.waitForTimeout(200);
    assert(/Invalid/.test(await page.textContent('#gateMessage')), 'wrong login not explained');
    await page.fill('#loginEmail', 'rep@x'); await page.click('#loginForm button[type=submit]'); await page.waitForTimeout(500);
    assert(!(await page.isVisible('#loginModal')), 'still locked after sign-in');
    assert(/SecretCo/.test(await page.textContent('#pipelineTableBody')), 'leads missing after sign-in');
    await page.click('#signOutBtn'); await page.waitForTimeout(400);
    assert(await page.isVisible('#loginForm') && !/SecretCo/.test(await page.content()), 'leads still in the page after sign-out');
    assert((await local(page)) === null, 'browser copy kept after sign-out');
    assert((await row(page)).length === 1 && (await row(page))[0].data.company === 'SecretCo', 'sign-out damaged the shared data');
  });

  test('crm_lock_unapproved_account', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: tables(), unapproved: ['u-admin'] }, ADMIN));
    assert(/doesn't have access/.test(await page.textContent('#gateMessage')) && await page.isVisible('#gateSignOutBtn'), 'unapproved account not turned away');
    assert((await db(page)).calls.every(c => c.op === 'select' || c.table === 'rpc:crm_members'), 'unapproved account tried to write');
  });

  test('crm_lock_load_error_can_retry', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: tables(), failSelectNext: 'crm_leads' }, ADMIN));
    assert(await page.isVisible('#gateRetryBtn'), 'no retry after a failed load');
    await page.click('#gateRetryBtn'); await page.waitForTimeout(400);
    assert(!(await page.isVisible('#loginModal')) && /SecretCo/.test(await page.textContent('#pipelineTableBody')), 'retry did not open the CRM');
  });

  test('crm_lock_sign_out_mid_save_keeps_data', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: tables() }, ADMIN));
    await page.evaluate(() => { state.entries[0].notes = 'x'; const saving = persistToSupabase(); currentUser = null; return Promise.all([updateAccess(), saving]); });
    assert((await row(page)).length === 1 && (await row(page))[0].data.company === 'SecretCo', 'a save in progress at sign-out wiped the shared leads');
  });
};
