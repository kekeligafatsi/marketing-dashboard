// WhatsApp buttons open the desktop app directly (whatsapp://), with Ghana numbers normalised.
const NOW = new Date().toISOString();
const TODAY = NOW.slice(0, 10);
const lead = (id, phone, extra) => Object.assign({ id, company: 'Co ' + id, contactPerson: 'Ama', phone, status: 'contacted', loggedBy: 'Rep One', createdAt: NOW }, extra);
const tables = () => ({
  users: [{ id: 'u-admin', email: 'admin@x', org_id: 'org1', role: 'admin', name: 'Owner Admin' }],
  dashboard_state: [{ key: 'marketing-dashboard', updated_at: NOW, value: { entries: [
    lead('e1', '024 465 4321', { nextFollowUpDate: TODAY }), lead('e2', '', { nextFollowUpDate: TODAY }),
  ] } }],
  ad_campaigns: [],
  ad_leads: [{ id: 'l1', org_id: 'org1', company: 'Ad Co', phone: '0201234567', status: 'contacted', next_follow_up_date: TODAY, created_at: NOW }],
  orders: [],
});
const LINK = 'a[href^="whatsapp://send/?phone=233244654321&text="]';

module.exports = ({ test, assert, openApp, CRM_PATH }) => {
  test('crm_whatsapp_number_formats', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, { tables: tables() });
    const got = await page.evaluate(() => ['024 465 4321', '+233 24 465 4321', '00233244654321', '+233 (0)24 465 4321', '244654321',
      '0244654321 / 0201234567', '0244654321 0201234567', '+44 7700 900123', '12345', '', null].map(whatsAppNumber));
    const gh = '233244654321';
    assert(JSON.stringify(got) === JSON.stringify([gh, gh, gh, gh, gh, gh, gh, '447700900123', '', '', '']), JSON.stringify(got));
  });

  test('crm_whatsapp_pipeline_due_and_modal', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, { tables: tables() });
    await page.waitForTimeout(400);
    assert(await page.locator('#dueList ' + LINK).count() === 1, 'due list link missing');
    assert(await page.locator('#dueList a[href^="whatsapp:"]').count() === 1, 'lead without a phone got a link');
    await page.click('.side-btn[data-page="pipeline"]');
    const row = page.locator('td.table-actions ' + LINK);
    assert(await row.count() === 1, 'pipeline link missing');
    assert((await row.getAttribute('href')).endsWith('&type=phone_number&app_absent=0'), 'not the link form WhatsApp itself uses');
    assert(await row.getAttribute('target') === null, 'a new tab would be left behind');
    await page.click('[data-followup-id="e1"]');
    assert(await page.isVisible('#fuWhatsApp' + LINK.slice(1)), 'modal link missing');
    await page.evaluate(() => document.getElementById('fuWhatsApp').addEventListener('click', e => e.preventDefault()));
    await page.click('#fuWhatsApp');
    assert(await page.inputValue('#fuMethod') === 'whatsapp', 'method not set to WhatsApp');
    await page.click('#closeFollowUpModalBtn');
    await page.click('[data-followup-id="e2"]');
    assert(!(await page.isVisible('#fuWhatsApp')), 'modal link shown without a phone');
    assert(!page.errors.length, page.errors.join());
  });

  test('crm_email_link_escapes_address', async ({ ctx, base }) => {
    const seed = tables();
    seed.dashboard_state[0].value.entries = [lead('e1', '', { email: 'a@b.com"><img src=x onerror="window.__xss=1">' }), lead('e2', '', { email: 'ama@example.com' })];
    const page = await openApp(ctx, base, CRM_PATH, { tables: seed });
    await page.click('.side-btn[data-page="pipeline"]'); await page.waitForTimeout(400);
    assert(await page.locator('td.table-actions img').count() === 0 && !(await page.evaluate(() => window.__xss)), 'email address injected HTML');
    assert(await page.locator('a[href^="mailto:ama@example.com?subject="]').count() === 1, 'normal email link broken');
  });

  test('crm_whatsapp_ad_leads', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, { tables: tables(), aalOnLogin: 'aal2' });
    await page.click('#signInBtn'); await page.fill('#loginEmail', 'admin@x'); await page.fill('#loginPassword', 'pw');
    await page.click('#loginForm button[type=submit]'); await page.waitForTimeout(500);
    await page.click('#campaignsNavBtn');
    for (const [tab, list] of [['leads', '#adLeadList'], ['followups', '#adFollowUpList']]) {
      await page.click('#adTab-' + tab);
      assert(await page.locator(list + ' a[href^="whatsapp://send/?phone=233201234567&"]').count() === 1, tab + ' link missing');
    }
  });

  test('crm_whatsapp_phone_browser_uses_wa_me', async ({ ctx, base }) => {
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 14) Mobile' }));
    const page = await openApp(ctx, base, CRM_PATH, { tables: tables() });
    await page.waitForTimeout(400);
    assert(await page.locator('#dueList a[href^="https://wa.me/233244654321?text="]').count() === 1, 'phone link should stay on wa.me');
  });
};
