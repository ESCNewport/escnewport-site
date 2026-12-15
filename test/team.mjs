// Team codes: the bag's code box looks a code up at /api/team; a code in a design request's notes flags it.
import worker from '../src/worker.js';
const kv = new Map(), rows = [], sent = [];
const env = { CONFIG: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v) }, EMAIL: { send: async m => { sent.push(m); return {}; } },
  DB: { prepare: q => { let a = []; const st = { bind(...x) { a = x; return st; }, async first() { return { c: 0 }; }, async all() { return { results: [] }; }, async run() { rows.push([q, a]); return {}; } }; return st; } } };
const call = (m, p, body) => worker.fetch(new Request('https://escnewport.com' + p, { method: m, body: body && JSON.stringify(body) }), env, { waitUntil: () => {} });
let fails = 0; const ok = (n, c, g) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' -> ' + JSON.stringify(g))); if (!c) fails++; };
let r = await call('GET', '/api/team?code=%20factory-fam%20'), j = await r.json();
ok('code found, any spacing or case', r.status === 200 && j.code === 'FACTORYFAM' && j.prices.lutea === 425 && j.full === true, j);
r = await call('GET', '/api/team?code=NOPE'); ok('unknown code is 404', r.status === 404);
r = await call('GET', '/api/team'); ok('no code is 404', r.status === 404);
r = await call('POST', '/api/design-request', { email: 'a@b.com', name: 'Sam', design: 'Fish', note: 'my uncle said to use FactoryFam' }); j = await r.json();
await new Promise(x => setTimeout(x, 30));
ok('design request with the code in its notes is flagged', j.promo === 'FACTORYFAM' && /^\[FACTORYFAM\] Design request/.test(sent[0].subject), [j, sent.map(m => m.subject)]);
console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
