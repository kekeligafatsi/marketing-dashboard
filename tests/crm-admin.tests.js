// Task 2 — Sales CRM admin mode: role lookup, authenticator code (aal2), owner view.
const NOW = new Date().toISOString();
const USERS = [
  { id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner Admin' },
  { id: 'u-rep', email: 'rep@x', org_id: 'org1', role: 'sales', name: 'Rep One' },
];
const STATE = {
  key: 'marketing-dashboard', updated_at: NOW,
  value: {
    entries: [
      { id: 'e1', company: 'RepCo', contactPerson: 'A', status: 'contacted', assignedToId: 'u-rep', loggedBy: 'Rep One', createdAt: NOW },
      { id: 'e2', company: 'OtherCo', contactPerson: 'B', status: 'quoted', assignedToId: 'u-other', loggedBy: 'Rep Two', createdAt: NOW },
    ],
  },
};
const seed = (extra = {}) => Object.assign({ tables: { users: USERS, dashboard_state: [STATE] } }, extra);

module.exports = ({ test, assert, openApp, calls, CRM_PATH }) => {
  const signIn = async (page, email) => {
    await page.click('#signInBtn');
    await page.fill('#loginEmail', email);
    await page.fill('#loginPassword', 'pw');
    await page.click('#loginForm button[type=submit]');
    await page.waitForTimeout(500);
  };
  const adCalls = async page => (await calls(page, 'ad_campaigns')).length + (await calls(page, 'ad_leads')).length + (await calls(page, 'orders')).length;
  const navVisible = page => page.isVisible('#campaignsNavBtn');
  const pipelineRows = page => page.$$eval('#pipelineTableBody tr', trs => trs.filter(tr => !tr.querySelector('.empty, td[colspan]')).length);

  test('crm_rep_sees_no_campaigns', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed());
    await signIn(page, 'rep@x');
    assert(!(await navVisible(page)), 'Campaigns nav visible to a rep');
    assert((await adCalls(page)) === 0, 'rep session queried ad/orders tables');
    assert((await pipelineRows(page)) === 1, 'rep should still see only their own lead');
  });

  test('crm_no_login_sees_no_campaigns', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed());
    assert(!(await navVisible(page)), 'Campaigns nav visible with no login');
    assert((await adCalls(page)) === 0, 'no-login view queried ad/orders tables');
  });

  test('crm_admin_aal1_prompts_code', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed());
    await signIn(page, 'admin@x');
    assert(await page.isVisible('#mfaModal'), 'authenticator code prompt not shown');
    assert(!(await navVisible(page)), 'Campaigns nav visible before the code was entered');
    assert((await adCalls(page)) === 0, 'ad data loaded before aal2');
  });

  test('crm_admin_wrong_code', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed());
    await signIn(page, 'admin@x');
    await page.fill('#mfaCode', '000000');
    await page.click('#mfaForm button[type=submit]');
    await page.waitForTimeout(300);
    assert(/invalid/i.test(await page.textContent('#mfaError')), 'no inline error for a wrong code');
    assert(!(await navVisible(page)), 'Campaigns nav visible after a wrong code');
  });

  test('crm_admin_no_factor_told_to_enrol', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed({ factors: [] }));
    await signIn(page, 'admin@x');
    assert(/Dekells Manager/.test(await page.textContent('#mfaError')), 'admin without authenticator not told to set it up in the Manager');
    assert(!(await navVisible(page)), 'Campaigns nav visible without an authenticator');
  });

  test('crm_admin_right_code_owner_view', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed());
    await signIn(page, 'admin@x');
    await page.fill('#mfaCode', '123456');
    await page.click('#mfaForm button[type=submit]');
    await page.waitForTimeout(500);
    assert(await navVisible(page), 'Campaigns nav hidden after a correct code');
    assert(!(await page.isVisible('#mfaModal')), 'code prompt still open');
    assert((await pipelineRows(page)) === 2, 'admin should see every lead (owner view)');
    assert(await page.isVisible('#teamBtn'), 'team button hidden for admin (should be owner view)');
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });

  test('crm_admin_already_aal2_on_reload', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed({ aalOnLogin: 'aal2' }));
    await signIn(page, 'admin@x');
    assert(await navVisible(page), 'aal2 session should not be asked for the code again');
    await page.reload(); await page.waitForTimeout(600);
    assert(await navVisible(page), 'Campaigns nav lost after reload with a stored aal2 session');
  });

  test('crm_admin_sign_out', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, seed({ aalOnLogin: 'aal2' }));
    await signIn(page, 'admin@x');
    await page.click('#campaignsNavBtn');
    await page.click('#signOutBtn');
    await page.waitForTimeout(400);
    assert(!(await navVisible(page)), 'Campaigns nav still visible after sign-out');
    assert(await page.isVisible('#page-dashboard'), 'not returned to Dashboard after sign-out');
  });
};
