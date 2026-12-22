// Task 3 — Sales CRM Campaigns page (admin at aal2).
const NOW = new Date().toISOString();
const PAST = '2026-01-05';
const seedTables = () => ({
  users: [{ id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner Admin' }],
  dashboard_state: [{ key: 'marketing-dashboard', updated_at: NOW, value: { entries: [] } }],
  ad_campaigns: [
    { id: 'c1', org_id: 'org1', name: 'Back to School Ads', platform: 'Meta', start_date: '2026-11-01', end_date: '2026-11-30', spend: 400, notes: '' },
    { id: 'c2', org_id: 'org1', name: 'December Promo', platform: 'Meta', start_date: '2026-12-01', end_date: null, spend: 0, notes: '' },
    { id: 'c9', org_id: 'org2', name: 'Other Org Campaign', platform: 'Meta', start_date: '2026-12-01', spend: 50 },
  ],
  ad_leads: [
    { id: 'l1', org_id: 'org1', campaign_id: 'c1', company: 'Open School', contact_person: 'Ama', phone: '0241234567', email: 'a@s.com', deal_value: 3000, status: 'contacted', next_follow_up_date: PAST, converted_order_id: null, created_at: NOW },
    { id: 'l2', org_id: 'org1', campaign_id: 'c1', company: 'Won School', contact_person: 'Kofi', deal_value: 1000, status: 'won', converted_order_id: 'o1', created_at: NOW },
    { id: 'l3', org_id: 'org1', campaign_id: 'c2', company: 'Dec Lead', contact_person: 'Esi', deal_value: 500, status: 'quoted', created_at: NOW },
  ],
  orders: [
    { id: 'o1', org_id: 'org1', campaign_id: 'c1', deposit: 1000, is_quote: false },
    { id: 'o2', org_id: 'org1', campaign_id: 'c1', deposit: 500, is_quote: true },
    { id: 'o3', org_id: 'org2', campaign_id: 'c1', deposit: 9999, is_quote: false },
  ],
});

module.exports = ({ test, assert, openApp, db, calls, CRM_PATH }) => {
  async function openCampaigns(ctx, base, extra = {}) {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: seedTables(), aalOnLogin: 'aal2' }, extra));
    await page.click('#signInBtn');
    await page.fill('#loginEmail', 'admin@x');
    await page.fill('#loginPassword', 'pw');
    await page.click('#loginForm button[type=submit]');
    await page.waitForTimeout(500);
    await page.click('#campaignsNavBtn');
    await page.waitForTimeout(400);
    return page;
  }
  const rowText = (page, sel) => page.textContent(sel);
  const setFail = (page, table) => page.evaluate(t => { window.__fakeDb.failNext = t; }, table);

  test('crm_campaigns_metrics_match', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    const c1 = await rowText(page, '#adCampaignList [data-id="c1"]');
    assert(/1,000/.test(c1), 'c1 revenue should be 1,000 (quote and other org excluded): ' + c1);
    assert(/2\.5/.test(c1), 'c1 ROAS should be 2.5×: ' + c1);
    assert(/200/.test(c1), 'c1 cost per lead should be 200: ' + c1);
    const list = await rowText(page, '#adCampaignList');
    assert(!/Other Org Campaign/.test(list), 'another org\'s campaign is shown');
    const rows = await page.$$eval('#adCampaignList [data-id]', els => els.map(e => e.dataset.id));
    assert(rows[0] === 'c2' && rows[1] === 'c1', 'campaigns not sorted newest start date first: ' + rows);
    assert(page.errors.length === 0, 'page errors: ' + page.errors.join(' | '));
  });

  test('crm_campaigns_hides_new_prospect_button', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    assert(!(await page.isVisible('#newEntryBtn')), '"+ New Prospect" (normal pipeline lead) shown on the Campaigns page');
    await page.click('.side-btn[data-page="pipeline"]');
    assert(await page.isVisible('#newEntryBtn'), '"+ New Prospect" missing on the Pipeline page');
  });

  test('crm_campaigns_add_edit', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#addCampaignBtn');
    await page.fill('#adCampaignName', 'January Push');
    await page.fill('#adCampaignStart', '2027-01-02');
    await page.fill('#adCampaignSpend', '750');
    await page.click('#adCampaignForm button[type=submit]');
    await page.waitForTimeout(300);
    const row = (await db(page)).tables.ad_campaigns.find(r => r.name === 'January Push');
    assert(row && row.org_id === 'org1' && Number(row.spend) === 750, 'new campaign row wrong: ' + JSON.stringify(row));
    assert(/January Push/.test(await rowText(page, '#adCampaignList')), 'new campaign not listed');
    await page.click('#adCampaignList [data-id="c2"] [data-action="edit-campaign"]');
    await page.fill('#adCampaignSpend', '120');
    await page.click('#adCampaignForm button[type=submit]');
    await page.waitForTimeout(300);
    const c2 = (await db(page)).tables.ad_campaigns.find(r => r.id === 'c2');
    assert(Number(c2.spend) === 120 && c2.name === 'December Promo', 'edit did not update spend only: ' + JSON.stringify(c2));
  });

  test('crm_adlead_save_fails_keeps_form', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#adTab-leads');
    const before = await page.$$eval('#adLeadList [data-id]', e => e.length);
    await setFail(page, 'ad_leads');
    await page.click('#addAdLeadBtn');
    await page.fill('#adLeadCompany', 'Failing School');
    await page.click('#adLeadForm button[type=submit]');
    await page.waitForTimeout(300);
    assert(await page.isVisible('#adLeadModal'), 'lead form closed although the save failed');
    assert((await page.$$eval('#adLeadList [data-id]', e => e.length)) === before, 'list changed although the save failed');
    assert(/nothing was changed/i.test(await page.textContent('#toast')), 'no failure toast');
  });

  test('crm_adlead_add_saved', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#adTab-leads');
    await page.click('#addAdLeadBtn');
    await page.selectOption('#adLeadCampaign', 'c2');
    await page.fill('#adLeadCompany', 'New School');
    await page.fill('#adLeadValue', '2500');
    await page.click('#adLeadForm button[type=submit]');
    await page.waitForTimeout(300);
    const row = (await db(page)).tables.ad_leads.find(r => r.company === 'New School');
    assert(row && row.org_id === 'org1' && row.campaign_id === 'c2' && Number(row.deal_value) === 2500 && row.status === 'contacted', 'new lead row wrong: ' + JSON.stringify(row));
  });

  test('crm_adlead_delete_writes_trash_first', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#adTab-leads');
    await page.click('#adLeadList [data-id="l3"] [data-action="delete-lead"]');
    await page.waitForTimeout(300);
    let d = await db(page);
    const t = d.tables.trash.find(r => r.type === 'adlead');
    assert(t && t.org_id === 'org1' && t.record.id === 'l3' && t.record.company === 'Dec Lead' && t.record.campaignId === 'c2', 'trash row wrong: ' + JSON.stringify(t));
    assert(!d.tables.ad_leads.some(r => r.id === 'l3'), 'lead not deleted');
    await setFail(page, 'trash');
    await page.click('#adLeadList [data-id="l1"] [data-action="delete-lead"]');
    await page.waitForTimeout(300);
    d = await db(page);
    assert(d.tables.ad_leads.some(r => r.id === 'l1'), 'lead deleted although the trash copy failed');
    assert(await page.$('#adLeadList [data-id="l1"]'), 'lead removed from list although the trash copy failed');
  });

  test('crm_campaign_delete_writes_trash', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#adCampaignList [data-id="c2"] [data-action="delete-campaign"]');
    await page.waitForTimeout(300);
    const d = await db(page);
    const t = d.tables.trash.find(r => r.type === 'adcampaign');
    assert(t && t.record.id === 'c2' && t.record.startDate === '2026-12-01', 'campaign trash row wrong: ' + JSON.stringify(t));
    assert(!d.tables.ad_campaigns.some(r => r.id === 'c2'), 'campaign not deleted');
  });

  test('crm_adlead_convert_opens_manager', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
    await page.click('#adTab-leads');
    assert(!(await page.$('#adLeadList [data-id="l2"] [data-action="convert-lead"]')), 'converted lead still offers Convert');
    await page.click('#adLeadList [data-id="l1"] [data-action="convert-lead"]');
    const opened = await page.evaluate(() => window.__opened);
    assert(opened.length === 1 && opened[0] === 'https://manage.dekells.com/?convertAdLead=l1', 'wrong hand-off URL: ' + opened);
  });

  test('crm_adlead_stale_edit_keeps_conversion', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#adTab-leads');
    // The Manager converts l1 in another tab; this CRM page still holds the old copy.
    await page.evaluate(() => { const r = window.__fakeDb.tables.ad_leads.find(x => x.id === 'l1'); r.converted_order_id = 'oX'; r.status = 'won'; });
    await page.click('#adLeadList [data-id="l1"] [data-action="edit-lead"]');
    await page.fill('#adLeadNotes', 'called back');
    await page.click('#adLeadForm button[type=submit]');
    await page.waitForTimeout(300);
    const row = (await db(page)).tables.ad_leads.find(r => r.id === 'l1');
    assert(row.converted_order_id === 'oX' && row.status === 'won', 'stale edit undid the conversion: ' + JSON.stringify([row.converted_order_id, row.status]));
    assert(row.notes === 'called back', 'the edit itself was not saved');
    assert(!(await page.$('#adLeadList [data-id="l1"] [data-action="convert-lead"]')), 'lead offers Convert again after the edit');
  });

  test('crm_ad_reloads_when_tab_regains_focus', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#adTab-leads');
    await page.evaluate(() => { const r = window.__fakeDb.tables.ad_leads.find(x => x.id === 'l1'); r.converted_order_id = 'oX'; r.status = 'won'; });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(300);
    assert(!(await page.$('#adLeadList [data-id="l1"] [data-action="convert-lead"]')), 'Campaigns page not refreshed when the tab came back into view');
  });

  test('crm_auth_refresh_keeps_open_form', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#adTab-leads');
    await page.click('#addAdLeadBtn');
    await page.fill('#adLeadCompany', 'Half typed');
    const usersBefore = (await calls(page, 'users')).length;
    await page.evaluate(() => { window.__fakeEmit('TOKEN_REFRESHED'); window.__fakeEmit('SIGNED_IN'); });
    await page.waitForTimeout(300);
    assert(await page.isVisible('#adLeadModal'), 'open ad lead form closed by a token refresh / focus event');
    assert((await page.inputValue('#adLeadCompany')) === 'Half typed', 'typed input lost');
    assert((await calls(page, 'users')).length === usersBefore, 're-checked the role on a same-user auth event');
  });

  test('crm_admin_dismissed_code_prompt_stays_closed', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, { tables: seedTables() });
    await page.click('#signInBtn'); await page.fill('#loginEmail', 'admin@x'); await page.fill('#loginPassword', 'pw');
    await page.click('#loginForm button[type=submit]'); await page.waitForTimeout(500);
    await page.click('#closeMfaModalBtn');
    await page.evaluate(() => { window.__fakeEmit('TOKEN_REFRESHED'); window.__fakeEmit('SIGNED_IN'); });
    await page.waitForTimeout(300);
    assert(!(await page.isVisible('#mfaModal')), 'dismissed code prompt reopened by itself');
  });

  test('crm_adlead_xss_escaped', async ({ ctx, base }) => {
    const tables = seedTables();
    tables.ad_leads[0].company = '<img src=x onerror="window.__xss=1">';
    const page = await openCampaigns(ctx, base, { tables });
    await page.click('#adTab-leads');
    await page.waitForTimeout(200);
    assert(!(await page.$('#adLeadList img')), 'lead company rendered as HTML');
    assert(!(await page.evaluate(() => window.__xss)), 'script in lead company ran');
  });

  test('crm_ad_followups_due', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    await page.click('#adTab-followups');
    const txt = await page.textContent('#adFollowUpList');
    assert(/Open School/.test(txt) && /Overdue/i.test(txt), 'overdue follow-up not listed: ' + txt);
    assert(!/Won School/.test(txt), 'won lead listed as a follow-up');
  });

  test('crm_ad_no_local_copy_and_cleared_on_sign_out', async ({ ctx, base }) => {
    const page = await openCampaigns(ctx, base);
    const local = await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)));
    assert(!/Back to School Ads|Open School/.test(local), 'ad data stored in localStorage');
    const stateWrites = (await calls(page, 'dashboard_state')).filter(c => c.op !== 'select');
    assert(!/Back to School Ads|Open School/.test(JSON.stringify(stateWrites)), 'ad data written to dashboard_state');
    await page.click('#signOutBtn');
    await page.waitForTimeout(400);
    assert(!/Back to School Ads/.test(await page.content()), 'ad data still in the page after sign-out');
  });
};
