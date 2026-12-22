// Task 5 — Campaigns tab removed from Dekells Manager; order tags and Trash restore kept.
const NOW = new Date().toISOString();
const ADMIN = { id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner Admin' };
const seed = (over = {}) => ({
  aalOnLogin: 'aal2',
  tables: Object.assign({
    users: [ADMIN],
    ad_campaigns: [{ id: 'c1', org_id: 'org1', name: 'Back to School Ads', platform: 'Meta', start_date: '2026-11-01', spend: 400 }],
    ad_leads: [],
    orders: [],
    trash: [],
  }, over),
});

module.exports = ({ test, assert, openApp, db, calls, MANAGER_PATH }) => {
  async function managerLogin(ctx, base, s) {
    const page = await openApp(ctx, base, MANAGER_PATH, s);
    await page.fill('#login-name', 'admin@x');
    await page.fill('#pwd-input', 'pw');
    await page.click('#login-btn');
    await page.waitForTimeout(1500);
    return page;
  }

  test('mgr_no_campaigns_tab', async ({ ctx, base }) => {
    const page = await managerLogin(ctx, base, seed());
    assert(!(await page.$(".tab-btn[onclick*=\"'adcampaigns'\"]")), 'Campaigns tab button still present');
    assert(!(await page.$('#tab-adcampaigns')), 'Campaigns tab pane still present');
    assert(!(await page.$('#rpt-adcampaigns-section')), 'Reports ad campaigns card still present');
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });

  test('mgr_reports_and_csv_still_work', async ({ ctx, base }) => {
    const page = await managerLogin(ctx, base, seed());
    const csv = await page.evaluate(() => { renderReports(); return _reportCSVString(); });
    assert(typeof csv === 'string' && csv.length > 0, 'report CSV not produced');
    assert(!/AD CAMPAIGNS/.test(csv), 'report CSV still has an ad campaigns section');
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });

  test('mgr_no_ad_fetch_on_startup', async ({ ctx, base }) => {
    const page = await managerLogin(ctx, base, seed());
    assert((await calls(page, 'ad_campaigns')).length === 0, 'Manager still loads ad_campaigns');
    assert((await calls(page, 'ad_leads')).length === 0, 'Manager still loads ad_leads without a hand-off');
    const local = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('dk_ad_')));
    assert(local.length === 0, 'stale ad cache left in localStorage: ' + local);
  });

  test('mgr_order_keeps_campaign_id', async ({ ctx, base }) => {
    const page = await managerLogin(ctx, base, seed({ orders: [{ id: 'o5', org_id: 'org1', client: 'Tagged School', phone: '024', type: 'School', fabric: 'Gabardine', qty: 10, total: 1000, deposit: 0, stage: 'Leads', campaign_id: 'c1', source: 'meta-ad', date_entered: '2026-12-01' }] }));
    await page.evaluate(() => { openOrderModal('o5'); document.getElementById('f-qty').value = 50; saveOrder(); });
    await page.waitForTimeout(800);
    const ups = (await calls(page, 'orders', 'upsert')).map(c => c.payload).flat().filter(p => p && p.id === 'o5');
    assert(ups.length >= 1, 'order was not saved');
    assert(ups.every(p => p.campaign_id === 'c1' && p.source === 'meta-ad'), 'saved order lost its campaign tag: ' + JSON.stringify(ups.map(p => [p.campaign_id, p.source])));
  });

  test('mgr_trash_restore_ad_lead', async ({ ctx, base }) => {
    const record = { id: 'L7', campaignId: 'c1', company: 'Restored Co', contactPerson: 'Yaw', phone: '', email: '', dealValue: 900, status: 'quoted', notes: '', lastContactDate: '', nextFollowUpDate: '', convertedOrderId: null, createdAt: NOW };
    const page = await managerLogin(ctx, base, seed({ trash: [{ id: 't1', org_id: 'org1', type: 'adlead', record, meta: null, deleted_at: NOW }] }));
    await page.evaluate(() => restoreFromTrash('t1'));
    await page.waitForTimeout(600);
    const row = (await db(page)).tables.ad_leads.find(r => r.id === 'L7');
    assert(row && row.company === 'Restored Co' && row.campaign_id === 'c1' && row.org_id === 'org1', 'ad lead not restored: ' + JSON.stringify(row));
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });

  test('mgr_trash_restore_ad_campaign', async ({ ctx, base }) => {
    const record = { id: 'c8', name: 'Restored Campaign', platform: 'Meta', startDate: '2026-10-01', endDate: '', spend: 300, notes: '' };
    const page = await managerLogin(ctx, base, seed({ trash: [{ id: 't2', org_id: 'org1', type: 'adcampaign', record, meta: null, deleted_at: NOW }] }));
    await page.evaluate(() => restoreFromTrash('t2'));
    await page.waitForTimeout(600);
    const row = (await db(page)).tables.ad_campaigns.find(r => r.id === 'c8');
    assert(row && row.name === 'Restored Campaign' && Number(row.spend) === 300, 'campaign not restored: ' + JSON.stringify(row));
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });
};
