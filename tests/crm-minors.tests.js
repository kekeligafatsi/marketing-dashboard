// Follow-ups from the final review's deferred minors.
const NOW = new Date().toISOString();
const tables = () => ({
  users: [{ id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner Admin' }],
  dashboard_state: [{ key: 'marketing-dashboard', updated_at: NOW, value: { entries: [
    { id: 'e1', company: 'RepCo', contactPerson: 'A', status: 'contacted', assignedToId: 'u-rep', loggedBy: 'Rep One', createdAt: NOW },
  ] } }],
  ad_campaigns: [{ id: 'c1', org_id: 'org1', name: 'Back to School Ads', platform: 'Meta', start_date: '2026-11-01', spend: 400 }],
  ad_leads: [
    { id: 'l1', org_id: 'org1', campaign_id: 'c1', company: 'Lead One', status: 'contacted', created_at: NOW },
    { id: 'l2', org_id: 'org1', campaign_id: 'c1', company: 'Lead Two', status: 'quoted', created_at: NOW },
  ],
  orders: [],
});

module.exports = ({ test, assert, openApp, db, calls, CRM_PATH }) => {
  async function adminIn(ctx, base, extra = {}) {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: tables(), aalOnLogin: 'aal2' }, extra));
    await page.click('#signInBtn'); await page.fill('#loginEmail', 'admin@x'); await page.fill('#loginPassword', 'pw');
    await page.click('#loginForm button[type=submit]'); await page.waitForTimeout(500);
    return page;
  }

  test('crm_admin_role_check_retries_after_network_error', async ({ ctx, base }) => {
    const page = await adminIn(ctx, base, { failSelectNext: 'users' });
    await page.waitForTimeout(2600);
    assert(await page.isVisible('#campaignsNavBtn'), 'one failed role check left the admin without Campaigns until they signed in again');
    assert(await page.isVisible('#teamBtn'), 'admin still on the rep view after the retry');
  });

  test('crm_admin_followup_attributed_to_admin', async ({ ctx, base }) => {
    const page = await adminIn(ctx, base);
    await page.click('.side-btn[data-page="pipeline"]');
    await page.click('[data-followup-id="e1"]');
    await page.fill('#fuDate', '2026-12-20');
    await page.fill('#fuOutcome', 'Spoke to the bursar');
    await page.click('#followUpForm button[type=submit]');
    await page.waitForTimeout(500);
    const row = (await db(page)).tables.dashboard_state.find(r => r.key === 'marketing-dashboard');
    const fu = row.value.entries.find(e => e.id === 'e1').followUps[0];
    assert(fu.loggedBy === 'Owner Admin' && fu.loggedById === 'u-admin', 'follow-up author mismatch: ' + JSON.stringify([fu.loggedBy, fu.loggedById]));
  });

  test('crm_campaign_delete_failure_rolls_back', async ({ ctx, base }) => {
    const page = await adminIn(ctx, base);
    await page.click('#campaignsNavBtn'); await page.waitForTimeout(400);
    await page.evaluate(() => { window.__fakeDb.failNext = 'ad_campaigns'; });
    await page.click('#adCampaignList [data-id="c1"] [data-action="delete-campaign"]');
    await page.waitForTimeout(500);
    const d = await db(page);
    assert(d.tables.ad_campaigns.some(c => c.id === 'c1'), 'campaign gone');
    assert(d.tables.ad_leads.every(l => l.campaign_id === 'c1'), 'leads left unlinked after the failed delete: ' + JSON.stringify(d.tables.ad_leads.map(l => l.campaign_id)));
    assert(!d.tables.trash.some(t => t.type === 'adcampaign'), 'orphan trash copy left for a campaign that still exists');
    assert(/nothing was removed/i.test(await page.textContent('#toast')), 'failure toast missing');
    await page.click('#adTab-leads');
    assert(/Back to School Ads/.test(await page.textContent('#adLeadList')), 'leads shown as unlinked on screen');
  });

  test('crm_convert_popup_blocked_warns', async ({ ctx, base }) => {
    const page = await adminIn(ctx, base);
    await page.click('#campaignsNavBtn'); await page.waitForTimeout(400);
    await page.evaluate(() => { window.open = () => null; });
    await page.click('#adTab-leads');
    await page.click('#adLeadList [data-id="l1"] [data-action="convert-lead"]');
    assert(/blocked/i.test(await page.textContent('#toast')), 'no pop-up-blocked message: ' + await page.textContent('#toast'));
  });

  test('crm_convert_opened_says_finish', async ({ ctx, base }) => {
    const page = await adminIn(ctx, base);
    await page.click('#campaignsNavBtn'); await page.waitForTimeout(400);
    await page.evaluate(() => { window.__w = { opener: 'x' }; window.open = () => window.__w; });
    await page.click('#adTab-leads');
    await page.click('#adLeadList [data-id="l1"] [data-action="convert-lead"]');
    assert(/Finish the order/i.test(await page.textContent('#toast')), 'wrong message when the tab opened');
    assert((await page.evaluate(() => window.__w.opener)) === null, 'opened Manager tab keeps a handle back to the CRM (opener not cleared)');
  });
};
