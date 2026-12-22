// Browser tests for the Sales CRM and the Dekells Manager, run against the fake
// Supabase client (tests/fake-supabase.js) — never the live database.
//   PW=<path to playwright package> node tests/run-browser-tests.js [name-filter]
// Uses the installed Google Chrome (channel 'chrome').
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PW || 'playwright');

const WORKSPACE = path.resolve(__dirname, '..', '..'); // "CLAUDE CODE" folder holding both apps
const FAKE = path.join(__dirname, 'fake-supabase.js');
const CRM_PATH = '/Marketing%20dashboard/index.html';
const MANAGER_PATH = '/dekells%20Manager-latest/dekells%20manager%20with%20documentation/dekells-manager-v9.html';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function startServer() {
  const server = http.createServer((req, res) => {
    const file = path.join(WORKSPACE, decodeURIComponent(req.url.split('?')[0]));
    if (!file.startsWith(WORKSPACE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/javascript' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

// Opens a page with the fake client and the given seed. Every other external
// request (fonts, CDNs) is answered empty so nothing leaves the machine.
async function openApp(ctx, base, appPath, seed, query = '') {
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.consoleErrors = [];
  page.on('console', m => { if (m.type() === 'error') page.consoleErrors.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.includes('@supabase/supabase-js')) return route.fulfill({ path: FAKE, contentType: 'application/javascript' });
    if (url.startsWith(base)) return route.continue();
    return route.fulfill({ status: 200, body: '' });
  });
  await page.addInitScript(s => { window.__fakeSeed = s; }, seed || {});
  await page.goto(base + appPath + query);
  await page.waitForTimeout(400);
  return page;
}
const db = page => page.evaluate(() => window.__fakeDb);
const calls = async (page, table, op) => (await db(page)).calls.filter(c => c.table === table && (!op || c.op === op));

const H = { test, assert, openApp, db, calls, CRM_PATH, MANAGER_PATH };
for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.tests.js')).sort()) require(path.join(__dirname, f))(H);

(async () => {
  const filter = process.argv[2] || '';
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ channel: 'chrome' });
  let pass = 0, fail = 0;
  for (const t of tests.filter(t => t.name.includes(filter))) {
    const ctx = await browser.newContext();
    ctx.setDefaultTimeout(3000);
    try { await t.fn({ ctx, base }); pass++; console.log('PASS', t.name); }
    catch (e) { fail++; console.log('FAIL', t.name, '—', e.message.split('\n')[0]); }
    await ctx.close();
  }
  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
