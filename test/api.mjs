// Rule checks against the running dev server.
const B = 'http://localhost:8787';
const jar = () => { let c = ''; return async (m, p, body) => {
  const r = await fetch(B + p, { method: m, headers: Object.assign({ cookie: c }, body !== undefined ? { 'content-type': 'application/json' } : {}), body: body !== undefined ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) c = sc.split(';')[0];
  return { s: r.status, j: await r.json().catch(() => null) }; }; };
const A = jar(), Bx = jar();
let fails = 0; const ok = (name, cond, got) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' -> ' + JSON.stringify(got))); if (!cond) fails++; };
const a = (await A('GET', '/api/me')).j, b = (await Bx('GET', '/api/me')).j;
ok('each browser gets its own id', a.uid && b.uid && a.uid !== b.uid && !a.owner, [a, b]);
ok('id is stable', (await A('GET', '/api/me')).j.uid === a.uid);
let r = await A('PUT', `/api/doc?p=orders/${a.uid}`, { name: 'Test', email: 't@x' }); ok('customer saves own order header', r.s === 200, r);
r = await A('PUT', `/api/doc?p=orders/${a.uid}/list/1001`, { no: '1001', status: 'received', at: Date.now() }); ok('customer places order', r.s === 200, r);
r = await A('PUT', `/api/doc?p=orders/${a.uid}/list/1001`, { no: '1001', status: 'ready' }); ok('customer cannot overwrite own order', r.s === 403, r);
r = await A('PUT', `/api/doc?p=orders/${a.uid}/list/1001&merge=1`, { status: 'ready' }); ok('customer cannot change status', r.s === 403, r);
r = await A('GET', `/api/list?p=orders/${a.uid}/list`); ok('customer sees own orders', r.s === 200 && r.j.docs.length === 1, r);
r = await Bx('GET', `/api/list?p=orders/${a.uid}/list`); ok("others can't see them", r.s === 403, r);
r = await Bx('GET', `/api/doc?p=orders/${a.uid}`); ok("others can't read the header (contact info)", r.s === 403, r);
r = await A('GET', '/api/list?p=orders'); ok('only owner lists all orders', r.s === 403, r);
r = await A('PUT', '/api/doc?p=designs/DTEST01', { at: 1, d: { id: 'macrophylla' } }); ok('anyone saves a design code', r.s === 200, r);
r = await Bx('GET', '/api/doc?p=designs/DTEST01'); ok('anyone opens a design code', r.s === 200 && r.j.exists && r.j.data.d.id === 'macrophylla', r);
r = await Bx('PUT', '/api/doc?p=designs/DTEST01', { hijack: 1 }); ok("design codes can't be overwritten", r.s === 403, r);
r = await A('GET', '/api/doc?p=designs/NOPE'); ok('missing code reads as not found', r.s === 200 && r.j.exists === false, r);
r = await A('PUT', '/api/doc?p=gifts/G-ABC', { amt: 100, at: 1 }); ok('gift issued', r.s === 200, r);
r = await Bx('PUT', '/api/doc?p=gifts/G-ABC&merge=1', { amt: 99999 }); ok("gift amount can't be changed", r.s === 403, r);
r = await Bx('PUT', '/api/doc?p=gifts/G-ABC&merge=1', { used: 5 }); ok('gift can be marked used', r.s === 200, r);
r = await A('POST', '/api/list?p=gallery', { at: 2, by: 'Rad', spec: {} }); ok('gallery post', r.s === 200 && r.j.id, r);
r = await Bx('GET', '/api/list?p=gallery&order=at&dir=desc&limit=40'); ok('gallery is public', r.s === 200 && r.j.docs.length === 1, r);
r = await A('PUT', '/api/doc?p=ready/R1', { id: 'x' }); ok('only owner lists ready-now boards', r.s === 403, r);
r = await A('PUT', `/api/doc?p=claims/${a.uid}`, { o: { x: { a: 1 } } }); ok('own claim', r.s === 200, r);
r = await Bx('PUT', `/api/doc?p=claims/${a.uid}`, { o: {} }); ok("can't edit another's claim", r.s === 403, r);
r = await Bx('GET', '/api/list?p=claims'); ok('claims list readable (sold counts)', r.s === 200 && r.j.docs.length === 1, r);
r = await A('GET', '/api/doc?p=../../etc'); ok('bad paths refused', r.s === 400, r);
r = await A('GET', '/owner'); ok('owner sign-in closed until Access is set up', r.s === 403 || r.s === 404, r);
// forged cookie
r = await fetch(B + '/api/me', { headers: { cookie: 'escn_s=eyJ1aWQiOiJ4Iiwib3duZXIiOnRydWV9.AAAA' } }).then(x => x.json());
ok('forged owner cookie ignored', r.owner === false, r);
console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
