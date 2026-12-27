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
// Admin session already past the authenticator, so the page opens straight in the owner view.
const SIGNED_IN = { session: { user: { id: 'u-admin', email: 'admin@x' } }, aal: 'aal2' };
const LINK = 'a[href^="whatsapp://send/?phone=233244654321&text="]';

module.exports = ({ test, assert, openApp, CRM_PATH }) => {
  test('crm_whatsapp_number_formats', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: tables() }, SIGNED_IN));
    const got = await page.evaluate(() => ['024 465 4321', '+233 24 465 4321', '00233244654321', '+233 (0)24 465 4321', '244654321',
      '0244654321 / 0201234567', '0244654321 0201234567', '+44 7700 900123', '12345', '', null].map(whatsAppNumber));
    const gh = '233244654321';
    assert(JSON.stringify(got) === JSON.stringify([gh, gh, gh, gh, gh, gh, gh, '447700900123', '', '', '']), JSON.stringify(got));
  });

  test('crm_whatsapp_pipeline_due_and_modal', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: tables() }, SIGNED_IN));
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

  const bcSeed = (withAds) => {
    const seed = tables(); if (!withAds) seed.ad_leads = [];
    seed.dashboard_state[0].value.entries = [lead('e1', '0244654321'), lead('e2', '+233 24 465 4321'), lead('e3', '0201112222', { status: 'lost', contactPerson: 'Kojo' }), lead('e4', '')];
    return seed;
  };
  // Records the link the browser would follow (read after handlers ran) instead of opening an app.
  const trapLinks = page => page.evaluate(() => { window.__opened = []; window.addEventListener('click', e => { const a = e.target.closest('a[href^="whatsapp:"]'); if (a && !e.defaultPrevented) { window.__opened.push(a.href); e.preventDefault(); } }); });
  const saved = page => page.evaluate(() => { const t = window.__fakeDb.tables; const s = k => t.crm_settings.find(r => r.key === k).value;
    return { entries: t.crm_leads.map(l => l.data), whatsappMessage: s('shared').whatsappMessage, settings: t.crm_settings, broadcastSent: Object.assign({}, s('admin').adBroadcast, Object.fromEntries(t.crm_leads.filter(l => l.broadcast_sent_at).map(l => [l.id, l.broadcast_sent_at]))) }; });

  test('crm_broadcast_next_ticks_and_undo', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: bcSeed() }, SIGNED_IN));
    await page.waitForTimeout(400); await trapLinks(page);
    await page.click('#broadcastBtn');
    assert(/0 of 2/.test(await page.textContent('#bcProgress')), 'duplicate number not merged: ' + await page.textContent('#bcProgress'));
    assert(/1 lead has no usable/.test(await page.textContent('#bcNote')), 'skipped lead not mentioned');
    await page.click('#bcNext'); await page.click('#bcNext'); await page.waitForTimeout(500);
    const opened = await page.evaluate(() => window.__opened);
    assert(opened.length === 2 && opened[0].includes('phone=233244654321&') && opened[1].includes('phone=233201112222&'), JSON.stringify(opened));
    assert(decodeURIComponent(opened[0]).includes('Happy New Year from all of us at *DEKELLS*'), 'greeting missing');
    assert(Object.keys((await saved(page)).broadcastSent).sort().join() === 'e1,e2,e3', 'ticks not saved: ' + JSON.stringify((await saved(page)).broadcastSent));
    assert(!(await page.isVisible('#bcNext')), 'next button still shown when all are done');
    await page.click('[data-bc-undo="233201112222"]'); await page.waitForTimeout(400);
    assert(/1 of 2/.test(await page.textContent('#bcProgress')) && !(await saved(page)).broadcastSent.e3, 'undo failed');
    assert(!page.errors.length, page.errors.join());
  });

  test('crm_broadcast_tick_survives_other_editor', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: bcSeed() }, SIGNED_IN));
    await page.waitForTimeout(400); await trapLinks(page);
    await page.click('#broadcastBtn');
    await page.evaluate(() => { const r = window.__fakeDb.tables.crm_leads.find(x => x.id === 'e1'); r.data.notes = 'edited elsewhere'; r.version++; });
    await page.click('#bcNext'); await page.waitForTimeout(600);
    const v = await saved(page);
    assert(v.broadcastSent.e1 && v.entries[0].notes === 'edited elsewhere', 'tick or other edit lost: ' + JSON.stringify([v.broadcastSent, v.entries[0].notes]));
  });

  test('crm_broadcast_message_edit', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: bcSeed() }, SIGNED_IN));
    await page.waitForTimeout(400); await trapLinks(page);
    await page.click('#broadcastBtn');
    await page.fill('#bcMessage', 'Hi {name} at {company} $& 100%');
    await page.click('#bcNext');
    assert((await page.evaluate(() => window.__opened)).length === 0, 'old wording sent while an edit was unsaved');
    await page.click('#bcSaveMessage'); await page.waitForTimeout(500);
    assert((await saved(page)).whatsappMessage === 'Hi {name} at {company} $& 100%', 'message not saved');
    const href = await page.locator('td.table-actions a[href^="whatsapp:"]').first().getAttribute('href');
    assert(new URL(href).searchParams.get('text') === 'Hi Ama at Co e1 $& 100%', 'row button wording: ' + href);
  });

  test('crm_broadcast_admin_includes_ad_leads_privately', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, { tables: bcSeed(true), aalOnLogin: 'aal2' });
    await page.fill('#loginEmail', 'admin@x'); await page.fill('#loginPassword', 'pw');
    await page.click('#loginForm button[type=submit]'); await page.waitForTimeout(500);
    await trapLinks(page); await page.click('#broadcastBtn'); await page.waitForTimeout(400);
    await page.click('#bcList a[data-number="233201234567"]'); await page.waitForTimeout(500);
    const v = await saved(page);
    assert(v.broadcastSent['ad:l1'], 'ad lead not ticked');
    assert(!/Ad Co|0201234567|233201234567/.test(JSON.stringify(v)), 'ad lead details leaked into the shared document');
  });

  test('crm_email_link_escapes_address', async ({ ctx, base }) => {
    const seed = tables();
    seed.dashboard_state[0].value.entries = [lead('e1', '', { email: 'a@b.com"><img src=x onerror="window.__xss=1">' }), lead('e2', '', { email: 'ama@example.com' })];
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: seed }, SIGNED_IN));
    await page.click('.side-btn[data-page="pipeline"]'); await page.waitForTimeout(400);
    assert(await page.locator('td.table-actions img').count() === 0 && !(await page.evaluate(() => window.__xss)), 'email address injected HTML');
    assert(await page.locator('a[href^="mailto:ama@example.com?subject="]').count() === 1, 'normal email link broken');
  });

  test('crm_whatsapp_ad_leads', async ({ ctx, base }) => {
    const page = await openApp(ctx, base, CRM_PATH, { tables: tables(), aalOnLogin: 'aal2' });
    await page.fill('#loginEmail', 'admin@x'); await page.fill('#loginPassword', 'pw');
    await page.click('#loginForm button[type=submit]'); await page.waitForTimeout(500);
    await page.click('#campaignsNavBtn');
    for (const [tab, list] of [['leads', '#adLeadList'], ['followups', '#adFollowUpList']]) {
      await page.click('#adTab-' + tab);
      assert(await page.locator(list + ' a[href^="whatsapp://send/?phone=233201234567&"]').count() === 1, tab + ' link missing');
    }
  });

  test('crm_whatsapp_phone_browser_uses_wa_me', async ({ ctx, base }) => {
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 14) Mobile' }));
    const page = await openApp(ctx, base, CRM_PATH, Object.assign({ tables: tables() }, SIGNED_IN));
    await page.waitForTimeout(400);
    assert(await page.locator('#dueList a[href^="https://wa.me/233244654321?text="]').count() === 1, 'phone link should stay on wa.me');
  });
};
