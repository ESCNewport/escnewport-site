# escnewport.com

The ESCN Surfboards studio app, served by a Cloudflare Worker.

- `public/index.html` — the studio app (built from the Claude version by `python3 build.py`)
- `shim.js` — lets the app's database and sign-in calls work on escnewport.com
- `team.js` — team codes (family and friends) in the bag's code box; it is the last `<script>` in `public/index.html`, so keep it there when the page is rebuilt. Codes and prices are the `TEAM` list in `src/worker.js`
- `tax.js` — sales tax in the bag and on order documents (Newport Beach rate, set at the top of the file); it is the last `<script>` in `public/index.html`, after `team.js`
- `src/worker.js` — the server: records in D1 (`escn-db`), owner sign-in through Cloudflare Access
- `schema.sql` — database tables (already created)
- `test/` — local test server (`node test/dev.mjs`) and permission checks (`node test/api.mjs`)

Cloudflare builds and deploys this automatically on every push to `main`.
