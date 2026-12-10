// Likes: one per browser per piece, only the owner sees totals. Run against dev server with SEED_OWNER=testowner.
const B = 'http://localhost:8787', H = { origin: B };
const jar = () => { let c = ''; const f = async (m, p, body, x = {}) => {
  const r = await fetch(B + p, Object.assign({ method: m, redirect: 'manual', headers: Object.assign({ cookie: c }, H, body !== undefined ? { 'content-type': 'application/json' } : {}), body: body !== undefined ? JSON.stringify(body) : undefined }, x));
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  return { s: r.status, j: await r.json().catch(() => null) }; }; return f; };
let fails = 0; const ok = (n, c, g) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' -> ' + JSON.stringify(g))); if (!c) fails++; };
const A = jar(), Bx = jar(), O = jar();
const a = (await A('GET', '/api/me')).j.uid, b = (await Bx('GET', '/api/me')).j.uid;
let r = await A('PUT', `/api/doc?p=likes/religiosa__${a}`, { item: 'religiosa', name: 'Religiosa', at: 1 }); ok('visitor likes a board', r.s === 200, r);
r = await A('PUT', `/api/doc?p=likes/rhino__${a}`, { item: 'rhino', name: 'Rhino Chaser', at: 1 }); ok('visitor likes another', r.s === 200, r);
r = await Bx('PUT', `/api/doc?p=likes/religiosa__${b}`, { item: 'religiosa', name: 'Religiosa', at: 2 }); ok('second visitor likes', r.s === 200, r);
r = await Bx('PUT', `/api/doc?p=likes/rhino__${a}`, { item: 'rhino', name: 'x', at: 2 }); ok("can't like as someone else", r.s === 403, r);
r = await Bx('PUT', `/api/doc?p=likes/zzz__${b}`, { item: 'zzz', email: 'x@y.z' }); ok('extra fields refused', r.s === 403, r);
r = await A('GET', '/api/likes'); ok('visitors cannot see totals', r.s === 403, r);
r = await A('GET', '/api/list?p=likes'); ok('visitors cannot list likes', r.s === 403, r);
r = await A('DELETE', `/api/doc?p=likes/rhino__${a}`); ok('unlike', r.s === 200, r);
r = await O('GET', '/owner?k=testowner-token-1234567890'); ok('owner signs in', r.s === 302, r);
r = await O('GET', '/api/likes'); ok('owner sees totals', r.s === 200 && r.j.items.length === 1 && r.j.items[0].n === 2 && r.j.items[0].name === 'Religiosa', r);
console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
