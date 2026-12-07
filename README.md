# escnewport.com

The ESCN Surfboards studio app, served by a Cloudflare Worker.

- `public/index.html` — the studio app (built from the Claude version by `python3 build.py`)
- `shim.js` — lets the app's database and sign-in calls work on escnewport.com
- `src/worker.js` — the server: records in D1 (`escn-db`), owner sign-in through Cloudflare Access
- `schema.sql` — database tables (already created)
- `test/` — local test server (`node test/dev.mjs`) and permission checks (`node test/api.mjs`)

Cloudflare builds and deploys this automatically on every push to `main`.
