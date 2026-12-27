// Fake @supabase/supabase-js v2 for browser tests. Served in place of the CDN
// script by tests/run-browser-tests.js, so neither app ever talks to the live
// Supabase project during testing. State lives in window.__fakeDb and is
// mirrored to sessionStorage so it survives a page reload inside one test.
(function () {
  const KEY = '__fakeDb';
  const blank = () => ({
    tables: { users: [], ad_campaigns: [], ad_leads: [], orders: [], trash: [], dashboard_state: [], audit_log: [] },
    calls: [], failNext: null, session: null, aal: 'aal1', mfaCode: '123456', factors: [{ id: 'f1', status: 'verified' }],
  });
  let db;
  try { db = JSON.parse(sessionStorage.getItem(KEY)) || null; } catch (e) { db = null; }
  if (!db) db = Object.assign(blank(), window.__fakeSeed || {});
  db.tables = Object.assign(blank().tables, db.tables || {});
  // Tests may seed leads as the old single document; split it into rows like the migration does.
  const doc = !db.tables.crm_settings && (db.tables.dashboard_state.find(r => r.key === 'marketing-dashboard') || {}).value;
  if (doc) {
    const row = (e, trashed) => { const { assignedToId, deletedAt, ...data } = e; return { id: e.id, assigned_to: assignedToId || null, data, deleted_at: trashed ? deletedAt : null, broadcast_sent_at: null, version: 1 }; };
    db.tables.crm_leads = (doc.entries || []).map(e => row(e)).concat((doc.trash || []).map(e => row(e, true)));
    db.tables.crm_activity = (doc.activity || []).map(a => ({ id: a.id, assigned_to: null, text: a.text, created_at: a.createdAt }));
    db.tables.crm_settings = [{ key: 'shared', value: { targets: doc.targets, repRoles: doc.repRoles, whatsappMessage: doc.whatsappMessage }, version: 1 }, { key: 'admin', value: { history: doc.history || [], adBroadcast: {} }, version: 1 }];
  }
  const me = () => (db.session && !(db.unapproved || []).includes(db.session.user.id) ? db.session.user.id : null);
  const isAdmin = () => !!me() && db.aal === 'aal2' && db.tables.users.some(u => u.id === me() && u.role === 'admin');
  const canSee = (table, r) => (table === 'crm_settings' ? isAdmin() || (!!me() && r.key === 'shared') : isAdmin() || (!!me() && r.assigned_to === me()));
  window.__fakeDb = db;
  const persist = () => { try { sessionStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} };
  persist();

  const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const keyOf = (table, row) => (table === 'dashboard_state' || table === 'crm_settings' ? row.key : row.id);

  function builder(table) {
    const q = { op: 'select', filters: [], payload: null, single: null, range: null, opts: {} };
    const crm = table.startsWith('crm_');
    const matches = row => (!crm || canSee(table, row)) && q.filters.every(f => f(row));
    const run = () => {
      const rows = db.tables[table] || (db.tables[table] = []);
      db.calls.push({ table, op: q.op });
      if (q.op === 'select' && db.failSelectNext === table) {
        db.failSelectNext = null; persist();
        return { data: null, error: { message: 'fake network error' } };
      }
      if (q.op !== 'select' && db.failNext === table) {
        db.failNext = null; persist();
        return { data: null, error: { message: 'fake RLS reject' } };
      }
      let data = null;
      if (q.op === 'select') {
        data = rows.filter(matches);
        if (q.range) data = data.slice(q.range[0], q.range[1] + 1);
      } else if (q.op === 'upsert' || q.op === 'insert') {
        const list = Array.isArray(q.payload) ? q.payload : [q.payload];
        if (crm) {
          if (list.some(r => !canSee(table, r))) return { data: null, error: { code: '42501', message: 'fake RLS reject' } };
          if (list.some(r => rows.some(x => keyOf(table, x) === keyOf(table, r)))) return { data: null, error: { code: '23505', message: 'duplicate key' } };
          list.forEach(r => { r.version = 1; });
        }
        list.forEach(r => {
          const i = rows.findIndex(x => keyOf(table, x) === keyOf(table, r));
          if (i >= 0 && q.op === 'upsert') rows[i] = Object.assign({}, rows[i], clone(r));
          else rows.push(Object.assign({ created_at: new Date().toISOString() }, clone(r)));
        });
        data = clone(list);
      } else if (q.op === 'update') {
        const hit = rows.filter(matches);
        if (crm && hit.some(r => !canSee(table, Object.assign({}, r, q.payload)) || (table === 'crm_settings' && !isAdmin()))) return { data: null, error: { code: '42501', message: 'fake RLS reject' } };
        data = hit.map(r => Object.assign(r, clone(q.payload), crm ? { version: r.version + 1 } : {}));
      } else if (q.op === 'delete') {
        data = rows.filter(matches);
        db.tables[table] = rows.filter(r => !matches(r));
      }
      db.calls[db.calls.length - 1].payload = clone(q.payload);
      persist();
      data = clone(data);
      if (q.single) {
        if (!data || !data.length) return q.single === 'maybe' ? { data: null, error: null } : { data: null, error: { message: 'no rows' } };
        return { data: data[0], error: null };
      }
      return { data, error: null, count: Array.isArray(data) ? data.length : null };
    };
    const api = {
      select(cols, opts) { if (q.op === 'select') q.op = 'select'; q.opts = opts || {}; return proxy; },
      // Methods return the proxy (not api) so unmodelled calls later in a chain still work.
      upsert(p) { q.op = 'upsert'; q.payload = p; return proxy; },
      insert(p) { q.op = 'insert'; q.payload = p; return proxy; },
      update(p) { q.op = 'update'; q.payload = p; return proxy; },
      delete() { q.op = 'delete'; return proxy; },
      eq(c, v) { q.filters.push(r => r[c] === v); return proxy; },
      neq(c, v) { q.filters.push(r => r[c] !== v); return proxy; },
      in(c, vs) { q.filters.push(r => vs.includes(r[c])); return proxy; },
      is(c, v) { q.filters.push(r => (r[c] ?? null) === v); return proxy; },
      not(c, op, v) { if (op === 'is') q.filters.push(r => (r[c] ?? null) !== v); return proxy; },
      match(o) { Object.entries(o).forEach(([c, v]) => q.filters.push(r => r[c] === v)); return proxy; },
      range(a, b) { q.range = [a, b]; return proxy; },
      single() { q.single = 'one'; return proxy; },
      maybeSingle() { q.single = 'maybe'; return proxy; },
      then(res, rej) { return Promise.resolve().then(run).then(res, rej); },
    };
    // Anything not modelled (order, limit, gte, filter, or, …) is a no-op that keeps chaining.
    const proxy = new Proxy(api, { get: (t, p) => (p in t ? t[p] : () => proxy) });
    return proxy;
  }

  const listeners = [];
  const emit = (ev) => listeners.forEach(cb => { try { cb(ev, clone(db.session)); } catch (e) { console.error(e); } });
  const sessionFor = u => ({ access_token: 'fake', user: { id: u.id, email: u.email, user_metadata: u.user_metadata || { full_name: u.name } } });

  const auth = {
    async getSession() { return { data: { session: clone(db.session) }, error: null }; },
    async getUser() { return { data: { user: db.session ? clone(db.session.user) : null }, error: null }; },
    async signInWithPassword({ email }) {
      const u = db.tables.users.find(x => x.email === email);
      if (!u) return { data: null, error: { message: 'Invalid login credentials' } };
      db.session = sessionFor(u); db.aal = db.aalOnLogin || 'aal1'; persist();
      setTimeout(() => emit('SIGNED_IN'), 0);
      return { data: { session: clone(db.session), user: clone(db.session.user) }, error: null };
    },
    async signOut() { db.session = null; db.aal = 'aal1'; persist(); setTimeout(() => emit('SIGNED_OUT'), 0); return { error: null }; },
    async refreshSession() { return { data: { session: clone(db.session) }, error: null }; },
    onAuthStateChange(cb) {
      listeners.push(cb);
      // Like supabase-js v2: every new subscriber gets INITIAL_SESSION with the stored session.
      setTimeout(() => { try { cb('INITIAL_SESSION', clone(db.session)); } catch (e) { console.error(e); } }, 0);
      return { data: { subscription: { unsubscribe() {} } } };
    },
    mfa: {
      async getAuthenticatorAssuranceLevel() { return { data: { currentLevel: db.aal, nextLevel: db.factors.length ? 'aal2' : 'aal1' }, error: null }; },
      async listFactors() { return { data: { totp: clone(db.factors), all: clone(db.factors) }, error: null }; },
      async challenge() { return { data: { id: 'c1' }, error: null }; },
      async verify({ code }) {
        if (code !== db.mfaCode) return { data: null, error: { message: 'Invalid TOTP code entered' } };
        db.aal = 'aal2'; persist(); setTimeout(() => emit('MFA_CHALLENGE_VERIFIED'), 0);
        return { data: {}, error: null };
      },
      async challengeAndVerify({ code }) { return auth.mfa.verify({ code }); },
      async enroll() { return { data: null, error: { message: 'enroll not supported in fake' } }; },
      async unenroll() { return { data: null, error: null }; },
    },
  };

  // Tests can fire auth events (e.g. TOKEN_REFRESHED, SIGNED_IN on tab focus) for the current session.
  window.__fakeEmit = (ev) => emit(ev);
  const rpcs = {
    crm_members: () => (db.members || db.tables.users.map(u => ({ user_id: u.id, label: u.name || u.email, is_admin: u.role === 'admin' }))),
    crm_reset_broadcast: () => { db.tables.crm_leads.forEach(l => { l.broadcast_sent_at = null; }); },
    crm_move_leads: ({ p_from, p_to }) => { const hit = db.tables.crm_leads.filter(l => (l.assigned_to || null) === p_from); hit.forEach(l => { l.assigned_to = p_to; l.data.loggedBy = rpcs.crm_members().find(m => m.user_id === p_to).label; l.version++; }); return hit.length; },
    crm_mark_broadcast: ({ p_lead, p_sent }) => {
      const lead = db.tables.crm_leads.find(l => l.id === p_lead && canSee('crm_leads', l)); if (!lead) throw new Error('no access');
      const k = window.whatsAppNumber(lead.data.phone);
      db.tables.crm_leads.forEach(l => { if (l.id === p_lead || (k && window.whatsAppNumber(l.data.phone) === k)) l.broadcast_sent_at = p_sent ? new Date().toISOString() : null; });
    },
    is_crm_admin: () => isAdmin(),
  };
  async function rpc(name, args) {
    db.calls.push({ table: 'rpc:' + name, op: 'rpc', payload: clone(args) });
    if (!rpcs[name] || (!db.tables.crm_leads && name.includes('crm'))) return { data: null, error: name.includes('crm') ? { code: 'PGRST202', message: 'function not found' } : null };
    if (/members|reset|move/.test(name) && !isAdmin()) return { data: null, error: { message: 'Admins only.' } };
    if (db.failNext === name) { db.failNext = null; persist(); return { data: null, error: { message: 'fake failure' } }; }
    try { const data = rpcs[name](args || {}); persist(); return { data: clone(data) ?? null, error: null }; } catch (e) { return { data: null, error: { message: e.message } }; }
  }
  const channel = () => { const c = { on: () => c, subscribe: () => c, unsubscribe: () => {} }; return c; };
  window.supabase = {
    createClient() {
      return { from: builder, auth, rpc, channel, removeChannel() {}, storage: { from: () => ({}) } };
    },
  };
})();
