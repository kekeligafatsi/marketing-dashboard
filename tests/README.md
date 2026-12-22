# Browser tests

Run both apps (Sales CRM and Dekells Manager) in real Chrome against a **fake** Supabase
client, so no test ever reads or writes the live database.

    PW="<path to the playwright npm package>" node tests/run-browser-tests.js [name-filter]

- `fake-supabase.js` replaces the `@supabase/supabase-js` CDN script (Playwright route).
  Seed data with `openApp(ctx, base, path, { tables: {...}, aal, aalOnLogin, failNext })`.
  `window.__fakeDb.calls` records every table call; `failNext = '<table>'` makes the next
  write to that table fail like an RLS rejection. State survives a reload within one test.
- `*.tests.js` files register tests; the runner serves the whole `CLAUDE CODE` folder, so
  the Manager is reached at `MANAGER_PATH` (it sits next to this repo, not inside it).
- Requires Google Chrome installed. Every non-local request is answered empty.
