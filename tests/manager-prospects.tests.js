// The Manager's Leads tab reads CRM leads from rows after the switch and from the old document before it.
const NOW = new Date().toISOString();
const E = (id, status) => ({ id, company: 'Co-' + id, contactPerson: 'P', status, assignedToId: null });
const seed = extra => Object.assign({ tables: {
  users: [{ id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner' }],
  dashboard_state: [{ key: 'marketing-dashboard', updated_at: NOW, value: { entries: [E('p1', 'contacted'), E('p2', 'won')], trash: [Object.assign(E('p3', 'quoted'), { deletedAt: NOW })] } }],
}, session: { user: { id: 'u-admin', email: 'admin@x' } }, aal: 'aal2' }, extra);
module.exports = ({ test, assert, openApp, MANAGER_PATH }) => {
  const get = page => page.evaluate(async () => { const r = await fetchMarketingProspects(); return r && r.map(x => x.id).join(); });
  test('mgr_prospects_from_rows', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, MANAGER_PATH, seed());
    await page.evaluate(() => { window.__fakeDb.tables.dashboard_state = []; });
    assert(await get(page) === 'p1', 'active prospects not read from rows: ' + await get(page));
    await page.evaluate(() => { window.__fakeDb.aal = 'aal1'; });
    assert(await get(page) === null, 'missing access looks like "no prospects"');
    await page.evaluate(() => { window.__fakeDb.aal = 'aal2'; window.__fakeDb.failNext = 'is_crm_admin'; window.__fakeDb.tables.dashboard_state = [{ key: 'marketing-dashboard', value: { entries: [{ id: 'stale', status: 'contacted' }] } }]; });
    assert(await get(page) === null, 'a network error fell back to the old, out-of-date copy');
  });
  test('mgr_prospects_before_switch', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, MANAGER_PATH, seed());
    await page.evaluate(() => { ['crm_leads', 'crm_settings', 'crm_activity'].forEach(t => delete window.__fakeDb.tables[t]); });
    assert(await get(page) === 'p1', 'old document no longer read before the switch: ' + await get(page));
  });
};
