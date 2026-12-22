// Task 4 — Dekells Manager ?convertAdLead=<id> hand-off from the Sales CRM.
const NOW = new Date().toISOString();
const ADMIN = { id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner Admin' };
const seed = (over = {}) => ({
  aalOnLogin: 'aal2',
  tables: Object.assign({
    users: [ADMIN, { id: 'u-fin', email: 'fin@x', org_id: 'org1', role: 'finance', name: 'Fin' }],
    ad_campaigns: [{ id: 'c1', org_id: 'org1', name: 'Back to School Ads', platform: 'Meta', start_date: '2026-11-01', spend: 400 }],
    ad_leads: [{ id: 'L1', org_id: 'org1', campaign_id: 'c1', company: 'Hand-off School', contact_person: 'Ama', phone: '0241234567', email: 'a@s.com', deal_value: 2000, status: 'contacted', notes: 'from ad', converted_order_id: null, created_at: NOW }],
    orders: [],
  }, over),
});

module.exports = ({ test, assert, openApp, db, calls, MANAGER_PATH }) => {
  async function managerLogin(ctx, base, s, query = '', email = 'admin@x') {
    const page = await openApp(ctx, base, MANAGER_PATH, s, query);
    await page.fill('#login-name', email);
    await page.fill('#pwd-input', 'pw');
    await page.click('#login-btn');
    await page.waitForTimeout(1500);
    return page;
  }
  const newOrders = async page => (await db(page)).tables.orders.filter(o => o.client === 'Hand-off School');

  test('mgr_smoke_admin_login', async ({ ctx, base }) => {
    const page = await managerLogin(ctx, base, seed());
    assert(await page.isVisible('#app'), 'Manager app not shown after admin login');
    const loadErrors = page.consoleErrors.filter(t => /Load error|REJECTED/.test(t));
    assert(loadErrors.length === 0, 'Manager data load failed under the fake: ' + loadErrors.join(' | ').slice(0, 300));
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });

  test('mgr_handoff_creates_order', async ({ ctx, base }) => {
    const page = await managerLogin(ctx, base, seed(), '?convertAdLead=L1');
    const orders = await newOrders(page);
    assert(orders.length === 1, 'expected exactly one new order, got ' + orders.length);
    const o = orders[0];
    assert(o.source === 'meta-ad' && o.campaign_id === 'c1' && o.stage === 'Leads' && Number(o.total) === 2000 && o.org_id === 'org1', 'order fields wrong: ' + JSON.stringify(o));
    const lead = (await db(page)).tables.ad_leads.find(l => l.id === 'L1');
    assert(lead.status === 'won' && lead.converted_order_id === o.id, 'lead not marked converted: ' + JSON.stringify(lead));
    assert(!(await page.evaluate(() => location.search)), 'convertAdLead still in the address bar');
    assert(await page.isVisible('#order-modal, .modal-overlay.open, .modal.open'), 'order not opened for editing');
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });

  test('mgr_handoff_already_converted_opens_existing', async ({ ctx, base }) => {
    const s = seed({ orders: [{ id: 'o9', org_id: 'org1', client: 'Hand-off School', campaign_id: 'c1', source: 'meta-ad', stage: 'Leads', total: 2000, deposit: 0 }] });
    s.tables.ad_leads[0].converted_order_id = 'o9'; s.tables.ad_leads[0].status = 'won';
    const page = await managerLogin(ctx, base, s, '?convertAdLead=L1');
    const orders = await newOrders(page);
    assert(orders.length === 1 && orders[0].id === 'o9', 'a second order was created for an already-converted lead');
  });

  test('mgr_handoff_reload_no_duplicate', async ({ ctx, base }) => {
    const page = await managerLogin(ctx, base, seed(), '?convertAdLead=L1');
    await page.reload(); await page.waitForTimeout(1500);
    assert((await newOrders(page)).length === 1, 'reload created another order');
  });

  test('mgr_handoff_lead_write_fails_no_order', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, MANAGER_PATH, Object.assign(seed(), { failNext: 'ad_leads' }), '?convertAdLead=L1');
    await page.fill('#login-name', 'admin@x'); await page.fill('#pwd-input', 'pw'); await page.click('#login-btn');
    await page.waitForTimeout(1500);
    assert((await newOrders(page)).length === 0, 'order created although the lead could not be marked converted (a retry would duplicate it)');
    const lead = (await db(page)).tables.ad_leads.find(l => l.id === 'L1');
    assert(!lead.converted_order_id, 'lead changed despite the failed write');
  });

  test('mgr_handoff_non_admin_ignored', async ({ ctx, base }) => {
    const page = await managerLogin(ctx, base, seed(), '?convertAdLead=L1', 'fin@x');
    assert((await newOrders(page)).length === 0, 'non-admin created an order');
    const lead = (await db(page)).tables.ad_leads.find(l => l.id === 'L1');
    assert(!lead.converted_order_id, 'non-admin changed the lead');
  });
};
