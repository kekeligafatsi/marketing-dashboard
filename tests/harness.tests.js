module.exports = ({ test, assert, openApp, calls, CRM_PATH }) => {
  test('harness_crm_loads_with_fake', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, {
      tables: { users: [{ id: 'u-admin', email: 'a@x', org_id: 'org1', role: 'admin', name: 'Admin' }],
        dashboard_state: [{ key: 'marketing-dashboard', updated_at: '2026-12-01', value: { entries: [] } }] },
      session: { user: { id: 'u-admin', email: 'a@x' } }, aal: 'aal2',
    });
    assert((await calls(page, 'dashboard_state', 'select')).length >= 1, 'CRM did not read dashboard_state through the fake');
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });
};
