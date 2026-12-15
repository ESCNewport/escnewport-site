// ESCN Newport: the server behind escnewport.com
// Serves the studio app and stores its records in the D1 database "escn-db".
//
//   GET  /api/me                       who is this browser (a private id, and whether it's the owner)
//   GET  /api/doc?p=coll/id            read one record
//   PUT  /api/doc?p=coll/id            write one record (body: JSON)        ?merge=1 to update fields
//   DELETE /api/doc?p=coll/id          delete one record
//   GET  /api/list?p=coll[&order=f&dir=desc&limit=n]   list a collection
//   POST /api/list?p=coll              add a record with a new id
//   GET  /owner                        owner sign-in (protected by Cloudflare Access)
//   GET  /owner/signout                end the owner session on this device

const COOKIE = 'escn_s';
const DAY = 86400;
const MAX_DOC = 900_000; // bytes; D1 rows top out around 2 MB

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    env.__ctx = ctx;
    try {
      if (url.pathname === '/owner/login') return await ownerLogin(req, env, url);
      if (url.pathname === '/owner') return ownerSignIn(req, env, url);
      if (url.pathname === '/owner/signout') return ownerSignOut(req, env);
      if (url.pathname === '/unsubscribe') return await unsubscribe(req, env, url);
      if (url.pathname.startsWith('/d/')) return await designImage(env, url);
      if (url.pathname.startsWith('/api/')) return await api(req, env, url);
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: 'server', message: String(e && e.message || e) }, 500);
    }
  },
  // once a day: one friendly reminder for quotes that haven't been ordered after 5 days
  async scheduled(event, env, ctx) {
    if (event.cron === SWELL_CRON) return ctx.waitUntil(swellReports(env).catch(e => audit(env, 'system', 'swell-error', 'swell', String(e && e.message || e).slice(0, 200))));
    ctx.waitUntil(quoteReminders(env).catch(e => audit(env, 'system', 'reminder-error', 'requests', String(e && e.message || e).slice(0, 200))));
  },
};

/* ---------------- sessions ---------------- */

async function key(env) {
  let k = await env.CONFIG.get('session_key');
  if (!k) {
    const b = crypto.getRandomValues(new Uint8Array(32));
    k = btoa(String.fromCharCode(...b));
    await env.CONFIG.put('session_key', k);
  }
  return crypto.subtle.importKey('raw', Uint8Array.from(atob(k), c => c.charCodeAt(0)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));

async function seal(env, obj) {
  const body = b64u(new TextEncoder().encode(JSON.stringify(obj)));
  const sig = await crypto.subtle.sign('HMAC', await key(env), new TextEncoder().encode(body));
  return body + '.' + b64u(sig);
}
async function unseal(env, tok) {
  if (!tok || !tok.includes('.')) return null;
  const [body, sig] = tok.split('.');
  const ok = await crypto.subtle.verify('HMAC', await key(env), unb64u(sig), new TextEncoder().encode(body));
  if (!ok) return null;
  const o = JSON.parse(new TextDecoder().decode(unb64u(body)));
  if (o.exp && o.exp < Date.now() / 1000) return null;
  return o;
}
function cookieOf(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}
const setCookie = (v, maxAge) => `${COOKIE}=${v}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

// Every browser gets a private random id (kept 2 years). The owner flag lasts 30 days.
async function session(req, env) {
  let s = await unseal(env, cookieOf(req, COOKIE));
  let fresh = false;
  if (!s || !s.uid) {
    s = { uid: 'u_' + b64u(crypto.getRandomValues(new Uint8Array(16))), exp: Math.floor(Date.now() / 1000) + 730 * DAY };
    fresh = true;
  }
  if (s.owner && s.ownerExp < Date.now() / 1000) { s.owner = false; fresh = true; }
  return { s, fresh };
}

/* ---------------- owner sign-in via Cloudflare Access ---------------- */

async function verifyAccess(req, env) {
  const team = env.ACCESS_TEAM, aud = env.ACCESS_AUD;
  if (!team || !aud) return null;
  const jwt = req.headers.get('cf-access-jwt-assertion') || cookieOf(req, 'CF_Authorization');
  if (!jwt) return null;
  const [h, p, sig] = jwt.split('.');
  const head = JSON.parse(new TextDecoder().decode(unb64u(h)));
  const claims = JSON.parse(new TextDecoder().decode(unb64u(p)));
  const certs = await (await fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`, { cf: { cacheTtl: 3600 } })).json();
  const jwk = (certs.keys || []).find(k => k.kid === head.kid);
  if (!jwk) return null;
  const pub = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pub, unb64u(sig), new TextEncoder().encode(h + '.' + p));
  const now = Date.now() / 1000;
  const audOk = Array.isArray(claims.aud) ? claims.aud.includes(aud) : claims.aud === aud;
  if (!ok || !audOk || claims.exp < now || claims.iss !== `https://${team}.cloudflareaccess.com`) return null;
  const owners = String(env.OWNER_EMAILS || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
  if (owners.length && !owners.includes(String(claims.email || '').toLowerCase())) return null;
  return claims.email || 'owner';
}

// One-time owner links: /owner?k=TOKEN. Only a SHA-256 of the token is stored (table owner_links);
// each link works once and expires (24 h by default).
async function useOwnerLink(env, token) {
  if (!token || token.length < 20 || token.length > 200) return null;
  const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))))
    .map(b => b.toString(16).padStart(2, '0')).join('');
  const row = await env.DB.prepare('SELECT label, expires_at, used_at FROM owner_links WHERE hash=?').bind(h).first();
  if (!row || row.used_at || row.expires_at < Date.now()) return null;
  const r = await env.DB.prepare("UPDATE owner_links SET used_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE hash=? AND used_at IS NULL").bind(h).run();
  if (r && r.meta && r.meta.changes === 0) return null;
  return row.label || 'owner-link';
}

async function ownerSignIn(req, env, url) {
  const k = url && url.searchParams.get('k');
  const who = (k ? await useOwnerLink(env, k) : null) || await verifyAccess(req, env);
  if (!who) return new Response(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="font:17px -apple-system,system-ui,sans-serif;background:#16302b;color:#f3ead8;padding:40px 24px;text-align:center"><h2>Sign-in link expired</h2><p>This owner link has already been used or has expired.</p><p><a href="/owner/login" style="color:#e0a458;font-weight:700">Email me a new sign-in link</a></p><p><a href="/" style="color:#e0a458">Back to the shop</a></p>`, { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  const { s } = await session(req, env);
  s.owner = true; s.ownerEmail = who; s.ownerExp = Math.floor(Date.now() / 1000) + 30 * DAY;
  await audit(env, who, 'owner-signin');
  return new Response(null, { status: 302, headers: { location: '/#owner', 'set-cookie': setCookie(await seal(env, s), 730 * DAY) } });
}
async function ownerSignOut(req, env) {
  const { s } = await session(req, env);
  s.owner = false; delete s.ownerEmail; delete s.ownerExp;
  return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': setCookie(await seal(env, s), 730 * DAY) } });
}

/* ---------------- who may do what ----------------
   Mirrors the app's rules from the Claude version:
   - each customer reads and writes only their own orders, claims and rentals
   - designs, referral codes and gift codes can be created by anyone and read by code
   - the gallery and ready-now boards are public to read
   - the owner can read and change everything
*/
const split = p => { const a = String(p || '').split('/').filter(Boolean); return { coll: a.slice(0, -1).join('/'), id: a[a.length - 1], parts: a }; };
const ID_OK = /^[A-Za-z0-9_\-.]{1,120}$/;

function canDoc(op, parts, me, existing, body) {
  if (me.owner) return true;
  const [c, a, sub, b] = parts;
  const mine = a === me.uid;
  switch (c) {
    case 'orders':
    case 'rentals':
      if (parts.length === 2) return mine && (op === 'get' || op === 'set');
      if (parts.length === 4 && sub === 'list') return mine && (op === 'get' || (op === 'set' && !existing));
      return false;
    case 'claims':
      return parts.length === 2 && mine && (op === 'get' || op === 'set' || op === 'update');
    case 'designs':
    case 'refs':
      return parts.length === 2 && (op === 'get' || (op === 'set' && !existing));
    case 'gifts':
      if (parts.length !== 2) return false;
      if (op === 'get') return true;
      if (op === 'set') return !existing;                       // issued at checkout (moves to Stripe later)
      if (op === 'update') return onlyKeys(body, ['used']);      // redeemed
      return false;
    case 'ready':
      if (parts.length !== 2) return false;
      if (op === 'get') return true;
      if (op === 'update') return onlyKeys(body, ['sold']);
      return false;
    case 'gallery':
      return parts.length === 2 && op === 'get';
    case 'showcase':
      // the owner's saved look for each model: everyone can read, only the owner writes (owner passes above)
      return parts.length === 2 && op === 'get';
    case 'likes':
      // one like per browser per piece: the id ends with the visitor's own id; only the owner sees totals
      if (parts.length !== 2 || !a.endsWith('__' + me.uid)) return false;
      if (op === 'delete' || op === 'get') return true;
      return op === 'set' && !!body && typeof body.item === 'string' && body.item.length < 80 && (body.name == null || (typeof body.name === 'string' && body.name.length < 120)) && Object.keys(body).every(k => ['item', 'name', 'at'].includes(k));
    case 'swell':
      // weekly surf report sign-up: one per visitor, only their own
      if (parts.length !== 2 || a !== me.uid) return false;
      if (op === 'get' || op === 'delete') return true;
      return (op === 'set' || op === 'update') && !!body && okEmail(body.email) && Array.isArray(body.boards) && body.boards.length <= 6
        && body.boards.every(x => x && typeof x.name === 'string' && x.name.length < 60 && typeof x.cat === 'string' && x.cat.length < 40)
        && Object.keys(body).every(k => ['email', 'boards', 'at'].includes(k));
    case 'notify':
      // "Notify me" sign-ups: anyone can leave their email, only the owner can read the list
      return parts.length === 2 && op === 'set' && !!body && typeof body.email === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email) && body.email.length < 200;
    default:
      return false;
  }
}
function canList(op, parts, me) {
  if (me.owner) return true;
  const [c, a, sub] = parts;
  if (op === 'list') {
    if (parts.length === 1) return c === 'gallery' || c === 'ready' || c === 'claims' || c === 'showcase';
    if (parts.length === 3 && sub === 'list') return (c === 'orders' || c === 'rentals') && a === me.uid;
    return false;
  }
  if (op === 'add') return parts.length === 1 && c === 'gallery';
  return false;
}
const onlyKeys = (o, ks) => o && typeof o === 'object' && Object.keys(o).length > 0 && Object.keys(o).every(k => ks.includes(k));

/* ---------------- the API ---------------- */

async function api(req, env, url) {
  const { s, fresh } = await session(req, env);
  const me = { uid: s.uid, owner: !!s.owner };
  const res = await route(req, env, url, me);
  if (fresh) res.headers.append('set-cookie', setCookie(await seal(env, s), 730 * DAY));
  return res;
}

async function route(req, env, url, me) {
  const m = req.method;
  if (url.pathname === '/api/me') return json({ uid: me.uid, owner: me.owner });
  if (url.pathname === '/api/design-request' && m === 'POST') return designRequest(req, env, me);
  if (url.pathname === '/api/dl' && m === 'POST') return dlPark(req, env, url, me);
  if (url.pathname.startsWith('/api/dl/') && (m === 'GET' || m === 'HEAD')) return dlServe(env, url);
  if (url.pathname === '/api/team' && m === 'GET') {
    const code = teamCode(url.searchParams.get('code')), t = TEAM[code];
    return t ? json({ code, label: t.label, prices: t.prices, full: !!t.full }) : json({ error: 'not_found' }, 404);
  }
  if (url.pathname === '/api/advise' && m === 'POST') return advise(req, env, me);
  if (url.pathname === '/api/art' && m === 'POST') return aiArt(req, env, me);
  if (url.pathname === '/api/art-mine' && m === 'GET') { const q = await env.DB.prepare("SELECT id, json_extract(data,'$.style') style FROM docs WHERE collection='aiart' AND created_by=? ORDER BY created_at DESC LIMIT 8").bind(me.uid).all(); return json({ docs: q.results || [] }); }
  if (url.pathname.startsWith('/api/art/') && m === 'GET') return aiArtImage(env, url);
  if (url.pathname === '/api/swell-preview' && m === 'GET') return json(await swellWeek(env));
  if (url.pathname === '/api/quote' && m === 'POST') return sendQuote(req, env, me);
  if (url.pathname === '/api/quote-view' && m === 'GET') return quoteView(env, url);
  if (url.pathname === '/api/quote-ordered' && m === 'POST') return quoteOrdered(req, env);
  if (url.pathname === '/api/likes' && m === 'GET') {
    // owner only: how many people like each piece (no names or emails are kept)
    if (!me.owner) return json({ error: 'not_granted' }, 403);
    const { results } = await env.DB.prepare("SELECT json_extract(data,'$.item') item, MAX(json_extract(data,'$.name')) name, COUNT(*) n, MAX(updated_at) last FROM docs WHERE collection='likes' GROUP BY item ORDER BY n DESC, last DESC LIMIT 500").all();
    return json({ items: results });
  }

  // writes must come from this site, not another one
  if (m !== 'GET' && m !== 'HEAD') {
    const o = req.headers.get('origin');
    if (o && new URL(o).host !== url.host) return json({ error: 'forbidden' }, 403);
  }

  if (url.pathname === '/api/doc') {
    const { coll, id, parts } = split(url.searchParams.get('p'));
    if (parts.length < 2 || parts.length % 2 || !parts.every(x => ID_OK.test(x))) return json({ error: 'bad_path' }, 400);
    const row = await env.DB.prepare('SELECT data FROM docs WHERE collection=? AND id=?').bind(coll, id).first();
    const existing = row ? JSON.parse(row.data) : null;

    if (m === 'GET') {
      if (!canDoc('get', parts, me, existing)) return json({ error: 'not_granted' }, 403);
      return json({ exists: !!existing, data: existing });
    }
    if (m === 'PUT') {
      const text = await req.text();
      if (text.length > MAX_DOC) return json({ error: 'too_large' }, 413);
      const body = JSON.parse(text || '{}');
      const merge = url.searchParams.get('merge') === '1';
      if (merge && !existing) return json({ error: 'not_found' }, 404);
      if (!canDoc(merge ? 'update' : 'set', parts, me, existing, body)) return json({ error: 'not_granted' }, 403);
      const next = merge ? Object.assign({}, existing, body) : body;
      await env.DB.prepare(`INSERT INTO docs (collection,id,data,created_by) VALUES (?,?,?,?)
        ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
        .bind(coll, id, JSON.stringify(next), me.uid).run();
      if (me.owner) await audit(env, 'owner', merge ? 'update' : 'set', coll, id);
      if (/^orders\/[^/]+\/list$/.test(coll)) {
        let job = null;
        if (!existing && !merge) {
          const n = await env.DB.prepare("SELECT COUNT(*) c FROM docs WHERE collection=? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')").bind(coll).first();
          if (!(n && n.c > 10)) job = orderEmails(env, next);
        }
        else if (merge && me.owner && body.status && existing && body.status !== existing.status) job = statusEmail(env, next);
        else if (merge && me.owner && body.balancePaid && existing && !existing.balancePaid) job = balanceEmail(env, next);
        if (job) { job = job.catch(e => audit(env, 'system', 'email-error', coll, String(e && e.message || e).slice(0, 200))); if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(job); else await job; }
      }
      if (coll === 'notify' && !existing && !merge) {
        const job = notifyEmails(env, me, next, id).catch(e => audit(env, 'system', 'email-error', 'notify', String(e && e.message || e).slice(0, 200)));
        if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(job); else await job;
      }
      return json({ ok: true });
    }
    if (m === 'DELETE') {
      if (!canDoc('delete', parts, me, existing)) return json({ error: 'not_granted' }, 403);
      await env.DB.prepare('DELETE FROM docs WHERE collection=? AND id=?').bind(coll, id).run();
      await audit(env, me.owner ? 'owner' : me.uid, 'delete', coll, id);
      return json({ ok: true });
    }
  }

  if (url.pathname === '/api/list') {
    const parts = String(url.searchParams.get('p') || '').split('/').filter(Boolean);
    if (!parts.length || parts.length % 2 === 0 || !parts.every(x => ID_OK.test(x))) return json({ error: 'bad_path' }, 400);
    const coll = parts.join('/');

    if (m === 'GET') {
      if (!canList('list', parts, me)) return json({ error: 'not_granted' }, 403);
      const limit = Math.min(500, Math.max(1, +url.searchParams.get('limit') || 500));
      const order = url.searchParams.get('order');
      const dir = url.searchParams.get('dir') === 'desc' ? 'DESC' : 'ASC';
      let sql = 'SELECT id, data, updated_at FROM docs WHERE collection=?';
      if (order && /^[A-Za-z0-9_]{1,40}$/.test(order)) sql += ` ORDER BY json_extract(data,'$.${order}') ${dir}`;
      else sql += ' ORDER BY created_at ASC';
      sql += ' LIMIT ?';
      const { results } = await env.DB.prepare(sql).bind(coll, limit).all();
      return json({ docs: results.map(r => ({ id: r.id, data: JSON.parse(r.data), updatedAt: r.updated_at })) });
    }
    if (m === 'POST') {
      if (!canList('add', parts, me)) return json({ error: 'not_granted' }, 403);
      const text = await req.text();
      if (text.length > MAX_DOC) return json({ error: 'too_large' }, 413);
      const body = JSON.parse(text || '{}');
      const id = 'g' + Date.now().toString(36) + b64u(crypto.getRandomValues(new Uint8Array(6)));
      await env.DB.prepare('INSERT INTO docs (collection,id,data,created_by) VALUES (?,?,?,?)').bind(coll, id, JSON.stringify(body), me.uid).run();
      return json({ ok: true, id });
    }
  }
  return json({ error: 'not_found' }, 404);
}

/* ---------------- email (Cloudflare Email Service, binding EMAIL) ---------------- */

const laDate = t => { try { return new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric' }); } catch { return String(t).slice(0, 10); } };
const SHOP = { email: 'info@escnewport.com', name: 'ESCNewport' };
const escH = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function shell(title, inner) {
  return `<!doctype html><html><head><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"></head><body style="margin:0;background:#e1f1eb;padding:24px 12px;font-family:-apple-system,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e1f1eb"><tr><td align="center">
  <table role="presentation" width="100%" style="max-width:520px;background:#daeae6;border-radius:18px;color:#50493a" cellpadding="0" cellspacing="0">
  <tr><td align="center" style="padding:22px 26px 0"><img src="https://escnewport.com/email/griffin.png" width="40" height="44" alt="" style="display:block;margin:0 auto;border:0"></td></tr>
  <tr><td style="padding:10px 26px 8px;font-family:Georgia,serif;font-size:26px;letter-spacing:4px;color:#ae8942">ESCN</td></tr>
  <tr><td style="padding:0 26px 6px;font-size:20px;font-weight:700;color:#50493a">${escH(title)}</td></tr>
  <tr><td style="padding:6px 26px 26px;font-size:16px;line-height:1.55;color:#50493a">${inner}</td></tr>
  <tr><td style="padding:14px 26px 22px;border-top:1px solid #c3d4cf;font-size:13px;color:#7e7869">ESCNewport LLC · 864 Production Pl., Newport Beach, CA 92663 · <a href="https://escnewport.com" style="color:#ae8942">escnewport.com</a></td></tr>
  </table></td></tr></table></body></html>`;
}
async function sendMail(env, msg) {
  if (!env.EMAIL || !env.EMAIL.send) throw new Error('email_not_configured');
  const full = Object.assign({ from: SHOP, replyTo: SHOP.email }, msg);
  try { return await env.EMAIL.send(full); }
  catch (e) {
    // if the mail service ever refuses our list headers, still send the email without them
    if (!full.headers) throw e;
    await audit(env, 'system', 'email-header-retry', null, String(e && e.message || e).slice(0, 120));
    delete full.headers;
    return env.EMAIL.send(full);
  }
}
async function unsubSig(env, id) {
  const sig = await crypto.subtle.sign('HMAC', await key(env), new TextEncoder().encode('unsub:' + id));
  return b64u(sig).slice(0, 24);
}
function page(title, body, status = 200) {
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escH(title)} · ESCN</title></head><body style="margin:0;background:#e1f1eb;font:17px -apple-system,Helvetica,Arial,sans-serif;color:#50493a;padding:32px 16px">
  <div style="max-width:440px;margin:0 auto;background:#daeae6;border-radius:18px;padding:24px 26px;text-align:left">
  <div style="text-align:center"><img src="/email/griffin.png" width="40" height="44" alt=""></div>
  <div style="font-family:Georgia,serif;font-size:26px;letter-spacing:4px;color:#ae8942;margin:10px 0 8px">ESCN</div>
  <h2 style="margin:0 0 10px;font-size:20px">${escH(title)}</h2>${body}
  <p style="margin-top:22px;font-size:14px"><a href="/" style="color:#ae8942">Back to escnewport.com</a></p></div></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}
async function unsubscribe(req, env, url) {
  const sw = url.searchParams.get('s');
  if (sw) return stopSwell(req, env, sw, url.searchParams.get('t') || '');
  const rq = url.searchParams.get('r');
  if (rq) return stopReminders(req, env, rq, url.searchParams.get('t') || '');
  const n = url.searchParams.get('n') || '', t = url.searchParams.get('t') || '';
  if (!ID_OK.test(n) || t !== await unsubSig(env, n)) return page('Link not valid', '<p>This unsubscribe link is not complete. Reply to any of our emails and we\'ll take you off the list.</p>', 400);
  const row = await env.DB.prepare("SELECT data FROM docs WHERE collection='notify' AND id=?").bind(n).first();
  const d = row ? JSON.parse(row.data) : null;
  if (req.method === 'POST') {
    if (d) {
      await env.DB.prepare("DELETE FROM docs WHERE collection='notify' AND id=?").bind(n).run();
      await audit(env, 'customer', 'unsubscribe', 'notify', n);
      const name = d.name || d.item;
      const left = await env.DB.prepare("SELECT COUNT(*) c FROM docs WHERE collection='notify' AND json_extract(data,'$.item')=?").bind(d.item).first();
      const job = sendMail(env, {
        to: SHOP.email, replyTo: d.email,
        subject: `Unsubscribed: ${name} (${left ? left.c : 0} waiting)`,
        html: shell('Someone left a Notify list', `<p><b>${escH(d.email)}</b> unsubscribed from the <b>${escH(name)}</b>.</p><p>${left ? left.c : 0} still waiting for it. <a href="https://escnewport.com/#notify" style="color:#ae8942">Open the Notify list</a></p>`),
        text: `${d.email} unsubscribed from the ${name}. ${left ? left.c : 0} still waiting.\n\nNotify list: https://escnewport.com/#notify`,
      }).catch(e => audit(env, 'system', 'email-error', 'notify', String(e && e.message || e).slice(0, 200)));
      if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(job); else await job;
    }
    // mail apps' one-tap unsubscribe posts here and only needs a 200
    if ((await req.clone().text().catch(() => '')).includes('List-Unsubscribe=One-Click')) return new Response('ok');
    return page("You're unsubscribed", `<p>${d ? `We won't email you about the <b>${escH(d.name || d.item)}</b>.` : "You're already off the list."}</p>`);
  }
  if (!d) return page("You're unsubscribed", "<p>You're already off the list. We won't email you about it.</p>");
  return page('Unsubscribe?', `<p>Stop emails to <b>${escH(d.email)}</b> about the <b>${escH(d.name || d.item)}</b>?</p>
  <form method="post"><button style="margin-top:6px;width:100%;padding:14px;border:0;border-radius:999px;background:#ae8942;color:#fff;font:600 17px -apple-system,Helvetica,Arial,sans-serif">Unsubscribe</button></form>`);
}
async function notifyEmails(env, me, d, docId) {
  // limit: at most 10 sign-up emails per browser per day
  const n = await env.DB.prepare("SELECT COUNT(*) c FROM docs WHERE collection='notify' AND created_by=? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')").bind(me.uid).first();
  if (n && n.c > 10) return;
  const name = d.name || d.item;
  const unsub = `https://escnewport.com/unsubscribe?n=${encodeURIComponent(docId)}&t=${await unsubSig(env, docId)}`;
  await sendMail(env, {
    to: d.email,
    headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    subject: `You're on the list: ${name}`,
    html: shell(`You're on the list`, `<p>Thanks for your interest in the <b>${escH(name)}</b>.</p><p>It's still being made in Newport Beach. We'll email you once, as soon as it's ready to order.</p><p style="color:#7e7869;font-size:14px">Didn't sign up, or changed your mind? <a href="${unsub}" style="color:#ae8942">Unsubscribe</a> and we won't email you about it.</p>`),
    text: `Thanks for your interest in the ${name}. It's still being made in Newport Beach. We'll email you once, as soon as it's ready to order.\n\nDidn't sign up, or changed your mind? Unsubscribe: ${unsub}\n\nESCNewport LLC · 864 Production Pl., Newport Beach, CA 92663 · escnewport.com`,
  });
  const { results } = await env.DB.prepare("SELECT json_extract(data,'$.email') email, created_at FROM docs WHERE collection='notify' AND json_extract(data,'$.item')=? ORDER BY created_at DESC LIMIT 200").bind(d.item).all();
  const list = results.map(r => `<li>${escH(r.email)} <span style="color:#7e7869">· ${escH(laDate(r.created_at))}</span></li>`).join('');
  await sendMail(env, {
    to: SHOP.email,
    replyTo: d.email,
    subject: `New sign-up: ${name} (${results.length} waiting)`,
    html: shell(`New Notify me sign-up`, `<p><b>${escH(d.email)}</b> wants the <b>${escH(name)}</b>.</p><p>Everyone waiting for it (${results.length}):</p><ul style="padding-left:18px">${list}</ul><p><a href="https://escnewport.com/#notify" style="color:#ae8942">Open the Notify list</a> to email them all.</p>`),
    text: `${d.email} wants the ${name}.\n\nEveryone waiting (${results.length}):\n${results.map(r => '- ' + r.email).join('\n')}\n\nNotify list: https://escnewport.com/#notify`,
  });
  await audit(env, 'system', 'email-sent', 'notify', d.item);
}

/* ---------------- "Send to ESCN": a customer sends a saved board design with notes ---------------- */
const okEmail = v => typeof v === 'string' && v.length < 200 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
// Team codes for family and friends. To add, reprice or retire a code, edit this list and deploy.
//   prices: board id -> the team price for that board as built (shape, size, colors); artwork, add-ons, shipping and tax are extra.
//           A board that isn't listed stays at its regular price.
//   full:   team orders are paid in full (no deposit or monthly plan).
// In the bag, the code box sends the code to /api/team and gets this entry back, so prices only reach someone who has the code.
// On a design request ("Send to ESCN"), a code typed in the notes flags the request for the owner, who sets the price on the quote.
const TEAM = {
  FACTORYFAM: { label: 'Factory team price', prices: { lutea: 425 }, full: true },
};
const PROMOS = Object.fromEntries(Object.entries(TEAM).map(([k, v]) => [k, v.label]));
const teamCode = v => str(v, 40).toUpperCase().replace(/[^A-Z0-9]/g, '');
// The code can come from the form's promo field, or be typed anywhere in the notes.
function promoOf(b) {
  const typed = teamCode(b.promo);
  if (PROMOS[typed]) return typed;
  const words = str(b.note, 3000).toUpperCase().split(/[^A-Z0-9]+/);
  return Object.keys(PROMOS).find(k => words.includes(k)) || '';
}
async function designRequest(req, env, me) {
  const text = await req.text();
  if (text.length > MAX_DOC) return json({ error: 'too_large' }, 413);
  let b; try { b = JSON.parse(text || '{}'); } catch { return json({ error: 'bad_json' }, 400); }
  if (!okEmail(b.email)) return json({ error: 'email' }, 400);
  const recent = await env.DB.prepare("SELECT COUNT(*) c FROM docs WHERE collection='requests' AND created_by=? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')").bind(me.uid).first();
  if (recent && recent.c >= 8) return json({ error: 'too_many' }, 429);
  const img = typeof b.img === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(b.img) && b.img.length < 700000 ? b.img : '';
  const id = 'r' + Date.now().toString(36) + b64u(crypto.getRandomValues(new Uint8Array(9)));
  const code = typeof b.code === 'string' && /^D[A-Z0-9]{4,10}$/.test(b.code) ? b.code : '';
  const d = { name: str(b.name, 80), email: b.email, note: str(b.note, 3000), design: str(b.design, 100) || 'My design', model: str(b.model, 60), spec: str(b.spec, 5000), code, img: !!img, at: Date.now() };
  const promo = promoOf(b);
  if (promo) d.promo = promo;
  await env.DB.prepare('INSERT INTO docs (collection,id,data,created_by) VALUES (?,?,?,?)').bind('requests', id, JSON.stringify(d), me.uid).run();
  if (img) await env.DB.prepare('INSERT INTO docs (collection,id,data,created_by) VALUES (?,?,?,?)').bind('requestimg', id, JSON.stringify({ img }), me.uid).run();
  await audit(env, me.uid, 'design-request', 'requests', id);
  const job = designEmails(env, id, d).catch(e => audit(env, 'system', 'email-error', 'requests', String(e && e.message || e).slice(0, 200)));
  if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(job); else await job;
  return json({ ok: true, id, promo });
}
/* ---------------- download links ----------------
   iPhone and iPad browsers other than Safari fail to save a file the page builds itself ("Download Failed").
   The owner's page parks such a file here for ten minutes and opens it as an ordinary download link. */
const DL_MAX = 1400000, DL_MS = 10 * 60 * 1000;
async function dlPark(req, env, url, me) {
  if (!me.owner) return json({ error: 'not_granted' }, 403);
  const name = (url.searchParams.get('name') || 'file').replace(/[^A-Za-z0-9._ -]+/g, '-').slice(0, 120) || 'file';
  const u = new Uint8Array(await req.arrayBuffer());
  if (!u.length || u.length > DL_MAX) return json({ error: 'bad_size' }, 400);
  let bin = ''; for (let i = 0; i < u.length; i += 8192) bin += String.fromCharCode(...u.subarray(i, i + 8192));
  const id = b64u(crypto.getRandomValues(new Uint8Array(18)));
  await env.DB.prepare("DELETE FROM docs WHERE collection='dl' AND json_extract(data,'$.exp') < ?").bind(Date.now()).run();
  await env.DB.prepare("INSERT INTO docs (collection,id,data,created_by) VALUES ('dl',?,?,?)").bind(id, JSON.stringify({ name, exp: Date.now() + DL_MS, b64: btoa(bin) }), me.uid).run();
  return json({ url: '/api/dl/' + id });
}
async function dlServe(env, url) {
  const m = /^\/api\/dl\/([A-Za-z0-9_-]{20,40})$/.exec(url.pathname);
  const row = m && await env.DB.prepare("SELECT data FROM docs WHERE collection='dl' AND id=?").bind(m[1]).first();
  const d = row && JSON.parse(row.data);
  if (!d || d.exp < Date.now()) return new Response('This download link has expired. Go back and tap the button again.', { status: 404 });
  return new Response(Uint8Array.from(atob(d.b64), c => c.charCodeAt(0)), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${d.name}"`, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}
async function designImage(env, url) {
  const m = /^\/d\/([A-Za-z0-9_\-]{8,60})\.(jpg|png)$/.exec(url.pathname);
  if (!m) return new Response('Not found', { status: 404 });
  const row = await env.DB.prepare("SELECT data FROM docs WHERE collection='requestimg' AND id=?").bind(m[1]).first();
  if (!row) return new Response('Not found', { status: 404 });
  const src = JSON.parse(row.data).img || '', i = src.indexOf(',');
  const bin = Uint8Array.from(atob(src.slice(i + 1)), c => c.charCodeAt(0));
  return new Response(bin, { headers: { 'content-type': src.slice(5, src.indexOf(';')), 'cache-control': 'public, max-age=31536000, immutable', 'x-robots-tag': 'noindex' } });
}
async function designEmails(env, id, d) {
  const pic = d.img ? `<p style="margin:14px 0"><img src="https://escnewport.com/d/${id}.jpg" alt="${escH(d.design)}" width="460" style="width:100%;max-width:460px;height:auto;border-radius:12px;display:block"></p>` : '';
  const note = d.note ? `<p style="white-space:pre-wrap;background:#e9f4f0;border-radius:12px;padding:12px 14px">${escH(d.note)}</p>` : '<p style="color:#7e7869">No notes added.</p>';
  const open = d.code ? `<p><a href="https://escnewport.com/?d=${d.code}#d=${d.code}" style="color:#ae8942;font-weight:700">Open this design on escnewport.com</a></p>` : '';
  const who = d.name ? `${escH(d.name)} (${escH(d.email)})` : escH(d.email);
  const deal = d.promo && PROMOS[d.promo] ? PROMOS[d.promo] : '';
  const flag = deal ? `<p style="background:#ae8942;color:#fff;border-radius:12px;padding:12px 14px;font-weight:700">${escH(deal)} · code ${escH(d.promo)}<br><span style="font-weight:400;font-size:14px">Quote this one at your cost price.</span></p>` : '';
  const got = deal ? `<p>Your code <b>${escH(d.promo)}</b> is on this request. We'll apply it to your quote.</p>` : '';
  await sendMail(env, {
    to: SHOP.email, replyTo: d.email,
    subject: `${deal ? '[' + d.promo + '] ' : ''}Design request: ${d.design}${d.model ? ' (' + d.model + ')' : ''} from ${d.name || d.email}`,
    html: shell('New design request', `<p><b>${who}</b> sent a design: <b>${escH(d.design)}</b>${d.model ? ' · ' + escH(d.model) : ''}.</p>${flag}${pic}<p style="margin-bottom:4px"><b>Their notes</b></p>${note}${open}${d.spec ? `<p style="margin-bottom:4px"><b>Specs</b></p><pre style="white-space:pre-wrap;font:13px/1.45 Menlo,monospace;background:#e9f4f0;border-radius:12px;padding:12px 14px">${escH(d.spec)}</pre>` : ''}<p>Reply to this email to answer them directly. <a href="https://escnewport.com/#designs" style="color:#ae8942">All design requests</a></p>`),
    text: `${d.name || ''} ${d.email} sent a design: ${d.design} ${d.model}\n\n${deal ? deal.toUpperCase() + ' (code ' + d.promo + '): quote this one at your cost price.\n\n' : ''}Notes:\n${d.note || '(none)'}\n\n${d.code ? 'Open: https://escnewport.com/?d=' + d.code + '#d=' + d.code + '\n\n' : ''}Specs:\n${d.spec}`,
  });
  await sendMail(env, {
    to: d.email,
    subject: `We got your design: ${d.design}`,
    html: shell('We got your design', `<p>Thanks${d.name ? ', ' + escH(d.name.split(' ')[0].replace(/\.+$/, '')) : ''}. Your <b>${escH(d.design)}</b> is with the ESCN shop in Newport Beach.</p>${pic}${d.note ? `<p style="margin-bottom:4px"><b>Your notes</b></p>${note}` : ''}${got}<p>We'll look it over and reply to this email with any questions and a quote. Nothing is charged until you decide to order.</p>`),
    text: `Thanks. Your ${d.design} is with the ESCN shop in Newport Beach.\n\n${d.note ? 'Your notes:\n' + d.note + '\n\n' : ''}${deal ? 'Your code ' + d.promo + " is on this request. We'll apply it to your quote.\n\n" : ''}We'll reply to this email with any questions and a quote. Nothing is charged until you decide to order.\n\nESCNewport LLC · 864 Production Pl., Newport Beach, CA 92663 · escnewport.com`,
  });
  await audit(env, 'system', 'email-sent', 'requests', id);
}

/* ---------------- quotes: the owner prices a design request; the customer gets buttons to order ---------------- */
async function sig(env, what) {
  const b = await crypto.subtle.sign('HMAC', await key(env), new TextEncoder().encode(what));
  return b64u(b).slice(0, 24);
}
const SHIP_BOARD = 85, DEPOSIT = 250;   // defaults; quotes carry their own shipping tier, and boards over $2,500 take a $500 deposit
const depFor = price => price > 2500 ? 500 : DEPOSIT, shipOfQ = d => (d.quote && Number.isInteger(d.quote.ship)) ? d.quote.ship : SHIP_BOARD;
function monthly(t) { const dn = Math.round(t * 0.2), A = t - dn, r = 9.99 / 1200, n = 12; return { dn, m: A * r / (1 - Math.pow(1 + r, -n)) }; }
const usd = n => '$' + Math.round(n).toLocaleString('en-US');
async function getReq(env, id) {
  if (!ID_OK.test(String(id || ''))) return null;
  const row = await env.DB.prepare("SELECT data FROM docs WHERE collection='requests' AND id=?").bind(id).first();
  return row ? JSON.parse(row.data) : null;
}
async function putReq(env, id, d) {
  await env.DB.prepare("UPDATE docs SET data=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE collection='requests' AND id=?").bind(JSON.stringify(d), id).run();
}
async function quoteButtons(env, id, d) {
  const t = await sig(env, 'quote:' + id), total = d.quote.price + shipOfQ(d), mo = monthly(total);
  const link = p => `https://escnewport.com/?q=${id}&t=${t}&pay=${p}`;
  const b = (href, label, sub, main) => `<tr><td style="padding:0 0 10px"><a href="${href}" style="display:block;text-align:center;padding:14px 16px;border-radius:999px;text-decoration:none;font-weight:700;font-size:17px;${main ? 'background:#ae8942;color:#fff' : 'background:#fff;color:#50493a;border:1px solid #c3d4cf'}">${label}<br><span style="font-weight:400;font-size:13px;${main ? 'color:#fff' : 'color:#7e7869'}">${sub}</span></a></td></tr>`;
  // promo (team) deals are paid in full: no deposit or monthly button
  if (d.promo) return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 6px">
    ${b(link('full'), `Pay in full · ${usd(total)}`, 'Board and shipping', true)}</table>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 6px">
    ${b(link('dep'), `Reserve · ${usd(depFor(d.quote.price))} today`, `Balance ${usd(total - depFor(d.quote.price))} when your board is ready`, true)}
    ${b(link('full'), `Pay in full · ${usd(total)}`, 'Board and shipping', false)}
    ${b(link('mo'), `Monthly · about ${usd(mo.m)}/mo`, `${usd(mo.dn)} down, 12 months (estimate)`, false)}</table>`;
}
async function quoteEmail(env, id, d, reminder) {
  const pic = d.img ? `<p style="margin:14px 0"><img src="https://escnewport.com/d/${id}.jpg" alt="${escH(d.design)}" width="460" style="width:100%;max-width:460px;height:auto;border-radius:12px;display:block"></p>` : '';
  const first = d.name ? escH(d.name.split(' ')[0].replace(/\.+$/, '')) : '';
  const head = reminder
    ? `<p>Hi${first ? ' ' + first : ''}, your <b>${escH(d.design)}</b> is still waiting for you. ${d.promo ? 'Pay in full' : 'Reserve it for ' + usd(depFor(d.quote.price))} to hold your place in the shaping queue, or reply with any questions.</p>`
    : `<p>Hi${first ? ' ' + first : ''}, thanks for sending your <b>${escH(d.design)}</b>. Here's your price.</p>`;
  const note = d.quote.note ? `<p style="white-space:pre-wrap;background:#e9f4f0;border-radius:12px;padding:12px 14px">${escH(d.quote.note)}</p>` : '';
  const price = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0;font-size:16px"><tr><td>Your board${d.model ? ' · ' + escH(d.model) : ''}</td><td align="right"><b>${usd(d.quote.price)}</b></td></tr><tr><td style="color:#7e7869">Shipping &amp; freight <small>(free if you pick up at the shop)</small></td><td align="right" style="color:#7e7869">${usd(shipOfQ(d))}</td></tr><tr><td style="padding-top:6px;border-top:1px solid #c3d4cf"><b>Total</b></td><td align="right" style="padding-top:6px;border-top:1px solid #c3d4cf"><b>${usd(d.quote.price + shipOfQ(d))}</b></td></tr></table>`;
  const stop = reminder ? `<p style="color:#7e7869;font-size:13px">Not for you right now? <a href="https://escnewport.com/unsubscribe?r=${id}&t=${await sig(env, 'stop:' + id)}" style="color:#ae8942">Stop reminders</a>. This is the only reminder we send.</p>` : '';
  await sendMail(env, {
    to: d.email,
    subject: reminder ? `Your ${d.design} is still waiting` : `Your ESCN quote: ${d.design} · ${usd(d.quote.price)}`,
    html: shell(reminder ? 'Still thinking it over?' : 'Your quote', `${head}${pic}${note}${price}${await quoteButtons(env, id, d)}<p style="color:#7e7869;font-size:14px">${d.promo ? 'The button opens your exact design in the bag, ready to pay in full. ' + escH(PROMOS[d.promo] || 'Team pricing') + ' orders are paid in full. Custom boards take 4–8 weeks.' : 'Each button opens your exact design in the bag with that payment option ready. Custom boards take 4–8 weeks. The deposit is fully refundable until shaping starts.'} Sales tax is added in the bag. Questions? Just reply to this email.</p>${stop}`),
    text: `${reminder ? 'Your ' + d.design + ' is still waiting.' : 'Your ESCN quote for ' + d.design + '.'}\n\nBoard: ${usd(d.quote.price)}\nShipping: ${usd(shipOfQ(d))}\nTotal: ${usd(d.quote.price + shipOfQ(d))}\n${d.quote.note ? '\n' + d.quote.note + '\n' : ''}\n${d.promo ? 'Pay in full' : 'Reserve for ' + usd(depFor(d.quote.price))}: https://escnewport.com/?q=${id}&t=${await sig(env, 'quote:' + id)}&pay=${d.promo ? 'full' : 'dep'}\n\nQuestions? Reply to this email.\n\nESCNewport LLC · 864 Production Pl., Newport Beach, CA 92663 · escnewport.com`,
  });
}
async function sendQuote(req, env, me) {
  if (!me.owner) return json({ error: 'not_granted' }, 403);
  const b = await req.json().catch(() => ({}));
  const d = await getReq(env, b.id); if (!d) return json({ error: 'not_found' }, 404);
  const price = Math.round(+b.price);
  if (!(price >= 50 && price <= 100000)) return json({ error: 'price' }, 400);
  const ship = [0, 85, 125, 195].includes(+b.ship) ? +b.ship : SHIP_BOARD;
  d.quote = { price, ship, note: str(b.note, 2000), sentAt: Date.now() };
  delete d.reminded;
  await putReq(env, b.id, d);
  await quoteEmail(env, b.id, d, false);
  await audit(env, 'owner', 'quote-sent', 'requests', b.id);
  return json({ ok: true, quote: d.quote });
}
async function quoteView(env, url) {
  const id = url.searchParams.get('q') || '', t = url.searchParams.get('t') || '';
  const d = await getReq(env, id);
  if (!d || !d.quote || t !== await sig(env, 'quote:' + id)) return json({ error: 'not_found' }, 404);
  return json({ id, design: d.design, model: d.model, code: d.code, price: d.quote.price, note: d.quote.note || '', ordered: !!d.ordered });
}
async function quoteOrdered(req, env) {
  const b = await req.json().catch(() => ({}));
  const d = await getReq(env, b.q);
  if (!d || !d.quote || b.t !== await sig(env, 'quote:' + b.q)) return json({ error: 'not_found' }, 404);
  if (!d.ordered) {
    d.ordered = { at: Date.now(), pay: str(b.pay, 20), no: str(b.no, 40) };
    await putReq(env, b.q, d);
    await audit(env, 'customer', 'quote-ordered', 'requests', b.q);
    const job = sendMail(env, { to: SHOP.email, replyTo: d.email, subject: `Quote accepted: ${d.design} · ${usd(d.quote.price)}`,
      html: shell('Quote accepted', `<p><b>${escH(d.name || d.email)}</b> ordered their <b>${escH(d.design)}</b> at your quote of <b>${usd(d.quote.price)}</b>${d.ordered.pay ? ' · ' + escH({ dep: 'Reserve with deposit', full: 'Pay in full', mo: 'Monthly' }[d.ordered.pay] || d.ordered.pay) : ''}${d.ordered.no ? ' · order SO-' + escH(d.ordered.no) : ''}.</p><p><a href="https://escnewport.com/#designs" style="color:#ae8942">Design requests</a></p>`),
      text: `${d.name || d.email} ordered ${d.design} at ${usd(d.quote.price)}.` }).catch(() => {});
    if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(job); else await job;
  }
  return json({ ok: true });
}
async function stopReminders(req, env, id, t) {
  const d = await getReq(env, id);
  if (!d || t !== await sig(env, 'stop:' + id)) return page('Link not valid', '<p>This link is not complete. Reply to any of our emails and we\'ll stop reminders.</p>', 400);
  if (req.method === 'POST') {
    d.noRemind = Date.now(); await putReq(env, id, d); await audit(env, 'customer', 'stop-reminders', 'requests', id);
    return page('No more reminders', `<p>We won't send more reminders about your <b>${escH(d.design)}</b>. Your quote still works whenever you're ready.</p>`);
  }
  return page('Stop reminders?', `<p>Stop reminder emails about your <b>${escH(d.design)}</b>?</p><form method="post"><button style="margin-top:6px;width:100%;padding:14px;border:0;border-radius:999px;background:#ae8942;color:#fff;font:600 17px -apple-system,Helvetica,Arial,sans-serif">Stop reminders</button></form>`);
}
async function quoteReminders(env) {
  const cutoff = Date.now() - 5 * DAY * 1000;
  const { results } = await env.DB.prepare(`SELECT id, data FROM docs WHERE collection='requests'
    AND json_extract(data,'$.quote.sentAt') < ? AND json_extract(data,'$.ordered') IS NULL
    AND json_extract(data,'$.reminded') IS NULL AND json_extract(data,'$.noRemind') IS NULL LIMIT 50`).bind(cutoff).all();
  for (const r of results) {
    const d = JSON.parse(r.data);
    d.reminded = Date.now(); await putReq(env, r.id, d);           // mark first so a failure never sends twice
    try { await quoteEmail(env, r.id, d, true); await audit(env, 'system', 'reminder-sent', 'requests', r.id); }
    catch (e) { await audit(env, 'system', 'email-error', 'requests', String(e && e.message || e).slice(0, 200)); }
  }
  return results.length;
}

/* ---------------- owner sign-in by email: a one-time link goes to the shop inbox only ---------------- */
const OWNER_INBOX = 'info@escnewport.com';
async function ownerLogin(req, env, url) {
  if (req.method === 'POST') {
    const o = req.headers.get('origin');
    if (o && new URL(o).host !== url.host) return page('Not allowed', '<p>Please use the button on escnewport.com.</p>', 403);
    const n = await env.DB.prepare("SELECT COUNT(*) c FROM audit WHERE action='owner-link-emailed' AND at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')").first();
    if (!(n && n.c >= 5)) {
      const tok = b64u(crypto.getRandomValues(new Uint8Array(24)));
      const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tok)))).map(b => b.toString(16).padStart(2, '0')).join('');
      await env.DB.prepare('INSERT INTO owner_links (hash,label,expires_at) VALUES (?,?,?)').bind(h, 'email link', Date.now() + 30 * 60 * 1000).run();
      await audit(env, 'system', 'owner-link-emailed');
      const link = `https://escnewport.com/owner?k=${tok}`;
      await sendMail(env, { to: OWNER_INBOX, subject: 'Your ESCN owner sign-in link',
        html: shell('Owner sign-in', `<p>Tap to sign this phone or browser in as the ESCN owner for 30 days.</p><p style="margin:18px 0"><a href="${link}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:#ae8942;color:#fff;font-weight:700;text-decoration:none">Sign in as owner</a></p><p style="color:#7e7869;font-size:14px">The link works once and expires in 30 minutes. Open it in the browser you want signed in. If you didn't ask for this, ignore it: nobody can sign in without this email.</p>`),
        text: `Sign in as the ESCN owner (works once, expires in 30 minutes):\n${link}` });
    }
    return page('Check your email', `<p>If this is the shop, a sign-in link is on its way to <b>info@escnewport.com</b>. It works once and expires in 30 minutes.</p><p style="font-size:15px;color:#7e7869">Open the email on this phone, in the browser you want signed in. In Mail, press and hold the button and choose Open in Brave or Safari if needed.</p>`);
  }
  return page('Owner sign-in', `<p>We'll email a one-time sign-in link to the shop inbox. Only the person who can read that inbox can sign in.</p><form method="post"><button style="margin-top:6px;width:100%;padding:14px;border:0;border-radius:999px;background:#ae8942;color:#fff;font:600 17px -apple-system,Helvetica,Arial,sans-serif">Email me a sign-in link</button></form>`);
}

/* ---------------- order emails: new order, build steps, balance received ---------------- */
const STEP = { received: 'Order received', shaping: 'Shaping', glassing: 'Glassing', sanding: 'Sanding & finish', ready: 'Ready' };
const payLabel = p => !p ? '' : p.mode === 'deposit' ? `Reserved · ${usd(p.today || 250)} today · balance ${usd(p.balance || 0)} when ready` : p.mode === 'monthly' ? `Monthly plan (estimate) · ${usd(p.downAmt || 0)} down` : p.mode === 'stablecoin' ? 'Pay in USDC' : 'Pay in full';
const itemsHTML = o => `<ul style="padding-left:18px">${(o.items || []).map(it => `<li>${escH(it.name || '')}${it.kind === 'board' && it.L ? ` · ${escH(String(it.type || ''))}` : ''}${it.variant ? ' · ' + escH(it.variant) : ''}</li>`).join('')}</ul>`;
const firstName = o => { const n = (o.cu && o.cu.name || '').split(' ')[0].replace(/\.+$/, ''); return n ? ' ' + escH(n) : ''; };
const teamLine = o => o.team && o.team.code ? `${escH(o.team.label || 'Team price')} · code ${escH(o.team.code)}${o.team.cut ? ' · −' + usd(o.team.cut) : ''}` : '';
async function orderEmails(env, o) {
  const cu = o.cu || {}, total = usd(o.total || 0), pay = payLabel(o.pay), team = teamLine(o), tax = o.tax ? ` <span style="font-weight:400">(includes ${usd(o.tax)} sales tax)</span>` : '';
  await sendMail(env, { to: SHOP.email, replyTo: okEmail(cu.email) ? cu.email : SHOP.email,
    subject: `New order SO-${o.no} · ${total}${o.pay && o.pay.mode === 'deposit' ? ' (reserved)' : ''}`,
    html: shell(`New order SO-${escH(o.no)}`, `<p><b>${escH(cu.name || 'Customer')}</b>${cu.email ? ' · ' + escH(cu.email) : ''}${cu.phone ? ' · ' + escH(cu.phone) : ''}</p>${itemsHTML(o)}<p>Total <b>${total}</b>${tax}${pay ? '<br>' + escH(pay) : ''}${team ? '<br><b>' + team + '</b>' : ''}${o.pickup ? '<br><b>Pick up at the shop</b> (no shipping)' : ''}</p>${cu.addr ? `<p style="white-space:pre-wrap;color:#7e7869">${escH(cu.addr)}</p>` : ''}<p><a href="https://escnewport.com/#orders" style="color:#ae8942;font-weight:700">Open Shop orders</a></p>`),
    text: `New order SO-${o.no} · ${total}\n${cu.name || ''} ${cu.email || ''} ${cu.phone || ''}\n${(o.items || []).map(i => '- ' + i.name).join('\n')}\n${pay}` });
  if (okEmail(cu.email)) await sendMail(env, { to: cu.email,
    subject: `Your ESCN order SO-${o.no}`,
    html: shell('Thanks for your order', `<p>Hi${firstName(o)}, we've got your order <b>SO-${escH(o.no)}</b>.</p>${itemsHTML(o)}<p>Total <b>${total}</b>${tax}${pay ? '<br>' + escH(pay) : ''}${team ? '<br>' + team : ''}</p><p>Custom boards take 4–8 weeks. We'll email you as your board moves through shaping, glassing and finishing, and you can follow it anytime in <b>You › Orders</b> on escnewport.com.</p><p>Questions? Just reply to this email.</p>`),
    text: `We've got your order SO-${o.no}. Total ${total}. ${pay}\nWe'll email you at each build step. Questions? Reply to this email.` });
  await audit(env, 'system', 'email-sent', 'orders', o.no);
}
async function statusEmail(env, o) {
  const cu = o.cu || {}; if (!okEmail(cu.email) || !STEP[o.status] || o.status === 'received') return;
  const boards = (o.items || []).filter(i => i.kind === 'board').map(i => i.name).join(' and ') || 'order';
  const due = o.status === 'ready' && o.pay && o.pay.mode === 'deposit' && !o.balancePaid;
  const msg = { shaping: `Your ${escH(boards)} is on the shaping bench.`, glassing: `Your ${escH(boards)} is shaped and now being glassed.`, sanding: `Your ${escH(boards)} is in sanding and finishing, the last step before it's ready.`, ready: `Your ${escH(boards)} is finished and ready.` }[o.status];
  await sendMail(env, { to: cu.email,
    subject: o.status === 'ready' ? `Your ${boards} is ready` : `Your ${boards}: ${STEP[o.status]}`,
    html: shell(STEP[o.status], `<p>Hi${firstName(o)}, ${msg}</p>${due ? `<p>The balance of <b>${usd(o.pay.balance || 0)}</b> is due before it ships or is picked up. Reply to this email and we'll arrange it.</p>` : o.status === 'ready' ? `<p>Reply to this email to set up shipping or pick-up at 864 Production Pl., Newport Beach.</p>` : ''}<p>Order SO-${escH(o.no)} · follow it anytime in <b>You › Orders</b> on <a href="https://escnewport.com" style="color:#ae8942">escnewport.com</a>.</p>`),
    text: `${msg.replace(/<[^>]+>/g, '')}${due ? ' Balance ' + usd(o.pay.balance || 0) + ' is due before it ships. Reply to arrange it.' : ''} Order SO-${o.no}.` });
  await audit(env, 'system', 'email-sent', 'orders', o.no + ':' + o.status);
}
async function balanceEmail(env, o) {
  const cu = o.cu || {}; if (!okEmail(cu.email)) return;
  await sendMail(env, { to: cu.email, subject: `Balance received · SO-${o.no}`,
    html: shell('Paid in full', `<p>Hi${firstName(o)}, thanks. We've received the balance for order <b>SO-${escH(o.no)}</b>, and it's paid in full.</p><p>Reply to this email with any questions about shipping or pick-up.</p>`),
    text: `Thanks. The balance for SO-${o.no} is received and your order is paid in full.` });
  await audit(env, 'system', 'email-sent', 'orders', o.no + ':paid');
}

/* ---------------- AI shaper's assistant: rider info + this site's catalog -> a model and size ---------------- */
// glm-5.3-flash was retired Nov 2026; qwen3.8 is a slow reasoning model that returned nothing; llama's JSON mode garbled quotes
const AI_MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'];
async function advise(req, env, me) {
  if (!env.AI) return json({ error: 'not_configured' }, 503);
  const text = await req.text(); if (text.length > 60000) return json({ error: 'too_large' }, 413);
  let b; try { b = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  const n = await env.DB.prepare("SELECT COUNT(*) c FROM audit WHERE actor=? AND action='advise' AND at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')").bind(me.uid).first();
  if (n && n.c >= 25) return json({ error: 'too_many' }, 429);
  const r = b.rider || {}, cat = Array.isArray(b.catalog) ? b.catalog.slice(0, 40) : [];
  const rider = { weight_lb: +r.weight || null, height: str(r.height, 20), level: str(r.level, 30), waves: str(r.waves, 300), boards_now: str(r.now, 300), wants: str(r.wants, 600) };
  const catalog = cat.map(c => ({ id: str(c.id, 30), name: str(c.name, 40), type: str(c.type, 40), category: str(c.cat, 40), fins: str(c.fins, 20), about: str(c.blurb, 140), sizes: (Array.isArray(c.sizes) ? c.sizes.slice(0, 10) : []).map((z, i) => ({ i, size: str(z.d, 30), liters: +z.V || 0 })) }));
  const sys = `You are the shaper's assistant for ESCN Surfboards in Newport Beach, California. Recommend boards ONLY from the catalog JSON.
Use sound surfboard sizing: volume guide in liters ≈ weight in kg × (beginner 0.65–0.9, novice 0.5–0.6, intermediate 0.42–0.48, advanced 0.36–0.42, expert 0.33–0.37); add volume for small or mushy waves, older or less-fit riders and cold water; less for steep or powerful waves. Longboards and mid-lengths suit beginners and small waves; fish and twins suit small-to-medium waves and fun; shortboards suit good waves and advanced surfers; step-ups and guns suit big waves.
Answer in exactly this plain-text format, one item per line, nothing else:
PICK|<catalog id>|<size number i>|<why: two short friendly sentences for this rider>
(1 to 3 PICK lines, best first)
TIP|<one short practical tip>
SHOP|<yes if the rider's needs are unusual and the shaper should weigh in, otherwise no>
Never invent models, sizes or prices.`;
  const msgs = [{ role: 'system', content: sys + `\nThe catalog id must be exactly one of: ${catalog.map(c => c.id).join(', ')}. The size number is the i from that board's sizes list.` }, { role: 'user', content: JSON.stringify({ rider, catalog }) }];
  // match a pick to the catalog by id or by name (models sometimes answer with the name)
  const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const findC = p => { const keys = [p.id, p.board, p.model, p.name, p.board_id].filter(Boolean).map(norm); return catalog.find(c => keys.includes(norm(c.id))) || catalog.find(c => keys.includes(norm(c.name))); };
  const listOf = j => !j ? [] : Array.isArray(j) ? j : Array.isArray(j.picks) ? j.picks : Array.isArray(j.recommendations) ? j.recommendations : Array.isArray(j.boards) ? j.boards : [];
  const clean = j => listOf(j).map(p => {
    const c = p && findC(p); if (!c) return null;
    const n = parseInt(p.size != null ? p.size : p.size_index, 10), i = Number.isInteger(n) && c.sizes[n] ? n : null;
    return { id: c.id, size: i, why: str(p.why || p.reason || '', 400) };
  }).filter(Boolean).filter((p, k, A) => A.findIndex(x => x.id === p.id) === k).slice(0, 3);
  let out = null, used = '', picks = [], diag = [];
  for (const model of AI_MODELS) {
    try {
      const res = await env.AI.run(model, { messages: msgs, max_tokens: 380, temperature: 0.2 });
      const r0 = res && (res.response !== undefined ? res.response : res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content);
      let j;
      if (r0 && typeof r0 === 'object') j = r0;
      else {
        // plain-text lines (JSON from these models kept breaking on inch marks and quotes)
        const lines = String(r0 || '').split(/\r?\n/).map(l => l.trim().replace(/^[-*\d.\s]+(?=PICK|TIP|SHOP)/i, ''));
        j = { picks: [], tip: '', ask_shop: false };
        for (const l of lines) {
          const p = l.split('|').map(x => x.trim());
          if (/^PICK$/i.test(p[0]) && p[1]) j.picks.push({ id: p[1], size: p[2], why: p.slice(3).join(' | ') });
          else if (/^TIP$/i.test(p[0])) j.tip = p.slice(1).join(' | ');
          else if (/^SHOP$/i.test(p[0])) j.ask_shop = /^y/i.test(p[1] || '');
        }
        if (!j.picks.length) { try { j = JSON.parse((String(r0 || '').match(/\{[\s\S]*\}/) || ['{}'])[0]); } catch (e) { } }
      }
      const p = clean(j);
      if (p.length) { out = j; used = model; picks = p; break; }
      diag.push(model.split('/').pop().slice(0, 14) + ':' + String(typeof r0 === 'object' ? JSON.stringify(r0) : r0).slice(0, 120));
    } catch (e) { diag.push(model.split('/').pop().slice(0, 14) + '!' + String(e && e.message || e).slice(0, 90)); }
  }
  await audit(env, me.uid, 'advise', null, used ? used.slice(0, 60) : ('failed ' + diag.join(' || ')).slice(0, 480));
  if (!picks.length) return json({ error: 'no_answer' }, 502);
  return json({ picks, tip: str(out.tip || '', 300), ask_shop: !!out.ask_shop });
}

/* ---------------- weekly surf report (opt-in): Newport swell forecast + what it means for your board ---------------- */
const SWELL_CRON = '17 15 * * 4';   // Thursdays 7:17 AM Pacific (winter time)
const NEWPORT = { lat: 33.59, lon: -117.89 };
async function swellWeek(env) {
  const cached = await env.CONFIG.get('swell_week');
  if (cached) { const c = JSON.parse(cached); if (Date.now() - c.at < 3 * 3600e3) return c; }
  const u = `https://marine-api.open-meteo.com/v1/marine?latitude=${NEWPORT.lat}&longitude=${NEWPORT.lon}&daily=wave_height_max,wave_period_max,wave_direction_dominant&timezone=America%2FLos_Angeles&length_unit=imperial&forecast_days=7`;
  const r = await fetch(u, { headers: { 'user-agent': 'escnewport.com surf report' } });
  if (!r.ok) throw new Error('forecast ' + r.status);
  const j = await r.json(), d = j.daily || {};
  const days = (d.time || []).map((t, i) => ({ date: t, ft: +(d.wave_height_max[i] || 0).toFixed(1), sec: Math.round(d.wave_period_max[i] || 0), dir: Math.round(d.wave_direction_dominant[i] || 0) }));
  const out = { at: Date.now(), days };
  await env.CONFIG.put('swell_week', JSON.stringify(out));
  return out;
}
const compass = deg => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((deg % 360) / 45)) % 8];
// rough sweet spots in feet of swell for each kind of board
function sweetSpot(cat) {
  const c = String(cat || '').toLowerCase();
  if (/long|log|noserid/.test(c)) return [1, 3.5, 'longboard'];
  if (/mid|egg|funboard|retro/.test(c)) return [1.5, 4, 'mid-length'];
  if (/grovel|fish|twin|small/.test(c)) return [1.5, 4.5, 'small-wave board'];
  if (/step|gun|big/.test(c)) return [5, 12, 'step-up'];
  return [3, 6, 'shortboard'];
}
const dayName = s => new Date(s + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
function boardLine(b, days) {
  const [lo, hi, kind] = sweetSpot(b.cat), good = days.filter(x => x.ft >= lo && x.ft <= hi && x.sec >= 8);
  if (good.length) { const best = good.slice().sort((a, b2) => b2.sec - a.sec || b2.ft - a.ft)[0]; return `<b>${escH(b.name)}</b> (${kind}, happiest in about ${lo}–${hi} ft): <b>${good.length} good day${good.length > 1 ? 's' : ''}</b> this week. Best bet ${dayName(best.date)}, ${best.ft} ft at ${best.sec} s.`; }
  const max = Math.max(...days.map(x => x.ft));
  return `<b>${escH(b.name)}</b> (${kind}, happiest in about ${lo}–${hi} ft): ${max < lo ? 'a little small for it this week. A good week for something with more foam.' : 'bigger than its sweet spot this week. Pick your sessions carefully.'}`;
}
async function swellReports(env) {
  const wk = await swellWeek(env), days = wk.days;
  if (!days.length) return 0;
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:8px 0 14px">${days.map(x => `<tr><td style="padding:4px 0">${escH(dayName(x.date))}</td><td align="right" style="padding:4px 0"><b>${x.ft} ft</b> · ${x.sec} s · ${compass(x.dir)}</td></tr>`).join('')}</table>`;
  const { results } = await env.DB.prepare("SELECT id, data FROM docs WHERE collection='swell' LIMIT 1000").all();
  let n = 0;
  for (const r of results) {
    const d = JSON.parse(r.data); if (!okEmail(d.email) || !Array.isArray(d.boards) || !d.boards.length) continue;
    const stop = `https://escnewport.com/unsubscribe?s=${encodeURIComponent(r.id)}&t=${await sig(env, 'swell:' + r.id)}`;
    try {
      await sendMail(env, { to: d.email, subject: `Surf this week in Newport · best ${Math.max(...days.map(x => x.ft))} ft`,
        headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        html: shell('Your surf week', `<p>Swell forecast for Newport Beach this week:</p>${table}${d.boards.map(b => `<p>${boardLine(b, days)}</p>`).join('')}<p style="color:#7e7869;font-size:13px">Offshore swell height and period from Open-Meteo. Surf on the beach is often a little different, so check the cams before you paddle out.</p><p style="color:#7e7869;font-size:13px"><a href="${stop}" style="color:#ae8942">Stop surf reports</a></p>`),
        text: `Newport swell this week:\n${days.map(x => `${dayName(x.date)}: ${x.ft} ft, ${x.sec} s, ${compass(x.dir)}`).join('\n')}\n\nStop: ${stop}` });
      n++;
    } catch (e) { await audit(env, 'system', 'email-error', 'swell', String(e && e.message || e).slice(0, 200)); }
  }
  await audit(env, 'system', 'swell-sent', 'swell', String(n));
  return n;
}
async function stopSwell(req, env, id, t) {
  if (!ID_OK.test(id) || t !== await sig(env, 'swell:' + id)) return page('Link not valid', '<p>This link is not complete. Reply to any of our emails and we\'ll stop the surf reports.</p>', 400);
  if (req.method === 'POST') {
    await env.DB.prepare("DELETE FROM docs WHERE collection='swell' AND id=?").bind(id).run();
    await audit(env, 'customer', 'swell-stop', 'swell', id);
    if ((await req.clone().text().catch(() => '')).includes('List-Unsubscribe=One-Click')) return new Response('ok');
    return page('Surf reports stopped', '<p>You won’t get the weekly surf report anymore.</p>');
  }
  return page('Stop surf reports?', `<p>Stop the weekly Newport surf report?</p><form method="post"><button style="margin-top:6px;width:100%;padding:14px;border:0;border-radius:999px;background:#ae8942;color:#fff;font:600 17px -apple-system,Helvetica,Arial,sans-serif">Stop surf reports</button></form>`);
}

/* ---------------- AI artwork from a customer's photo (they confirm they own it; the shaper reviews every order) ---------------- */
const ART_STYLES = {
  woodcut: 'Redraw this photo as a bold hand-carved woodcut illustration in deep sea green, warm cream and metallic gold ink, crisp carved line texture, classic surf-shop art. Keep the main subject recognizable. No text, no letters, no logos.',
  watercolor: 'Repaint this photo as a loose watercolor with resin-tint washes in sea-glass blues, teal and warm sand tones, soft edges and paper texture, like surfboard resin art. Keep the main subject recognizable. No text, no letters, no logos.',
  poster: 'Turn this photo into a 1970s screen-printed surf poster with three or four flat colors (sunset orange, cream, deep teal), halftone dots and sun rays behind the subject. Keep the main subject recognizable. No text, no letters, no logos.',
  ink: 'Repaint this photo as a black sumi ink brush painting with expressive strokes, lots of cream negative space and a single coral accent color. Keep the main subject recognizable. No text, no letters, no logos.',
};
const ART_MODELS = [
  ['black-forest-labs/flux-1-kontext-pro', (p, img) => ({ prompt: p, input_image: img, aspect_ratio: '2:3', output_format: 'jpeg', safety_tolerance: 2 })],
  ['black-forest-labs/flux-3-image-klein', (p, img) => ({ prompt: p, images: [img], resolution: '1k' })],
];
async function aiArt(req, env, me) {
  if (!env.AI) return json({ error: 'not_configured' }, 503);
  const t = await req.text(); if (t.length > 2_000_000) return json({ error: 'too_large' }, 413);
  let b; try { b = JSON.parse(t); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.own !== true) return json({ error: 'rights' }, 400);
  const prompt = ART_STYLES[b.style]; if (!prompt) return json({ error: 'style' }, 400);
  if (typeof b.img !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.img)) return json({ error: 'image' }, 400);
  const n = await env.DB.prepare("SELECT COUNT(*) c FROM audit WHERE actor=? AND action='ai-art' AND at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')").bind(me.uid).first();
  if (n && n.c >= 8) return json({ error: 'too_many' }, 429);
  let out = '', used = ''; const errs = [];
  for (const [model, args] of ART_MODELS) {
    try {
      const r = await env.AI.run(model, args(prompt, b.img));
      const u = (r && r.result && r.result.image) || (r && r.image) || '';
      if (u.startsWith('data:image/')) { out = u; used = model; break; }
      if (/^https:\/\//.test(u)) {
        const im = await fetch(u); if (!im.ok) continue;
        const ct = im.headers.get('content-type') || 'image/jpeg', bytes = new Uint8Array(await im.arrayBuffer());
        if (bytes.length > 900_000) continue;
        let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        out = `data:${ct.split(';')[0]};base64,${btoa(bin)}`; used = model; break;
      }
    } catch (e) { errs.push(model.split('/').pop() + ':' + String(e && e.message || e).slice(0, 160)); }
  }
  // Cloudflare-hosted fallback (billed on the Workers AI plan, no partner credits needed): FLUX.2 klein takes the photo as a multipart upload, max 512px
  if (!out) {
    const src = (typeof b.small === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(b.small)) ? b.small : b.img;
    for (const model of ['@cf/black-forest-labs/flux-2-klein-9b', '@cf/black-forest-labs/flux-2-klein-4b']) {
      try {
        const m = /^data:([^;]+);base64,(.*)$/.exec(src); const raw = Uint8Array.from(atob(m[2]), ch => ch.charCodeAt(0));
        const form = new FormData(); form.append('prompt', prompt); form.append('input_image_0', new Blob([raw], { type: m[1] }), 'photo.jpg'); form.append('width', '768'); form.append('height', '1152');
        const fr = new Response(form);
        const r = await env.AI.run(model, { multipart: { body: fr.body, contentType: fr.headers.get('content-type') } });
        const im = (r && (r.image || (r.result && r.result.image))) || '';
        if (im) { out = im.startsWith('data:') ? im : 'data:image/jpeg;base64,' + im; used = model; break; }
        errs.push(model.split('/').pop() + ':no image');
      } catch (e) { errs.push(model.split('/').pop() + ':' + String(e && e.message || e).slice(0, 160)); }
    }
  }
  await audit(env, me.uid, 'ai-art', 'aiart', used || ('failed ' + errs.join(' || ')).slice(0, 900));
  if (!out) return json({ error: 'no_image' }, 502);
  const id = 'a' + Date.now().toString(36) + b64u(crypto.getRandomValues(new Uint8Array(6)));
  await env.DB.prepare('INSERT INTO docs (collection,id,data,created_by) VALUES (?,?,?,?)').bind('aiart', id, JSON.stringify({ img: out, style: b.style, model: used, at: Date.now() }), me.uid).run();
  return json({ id, img: out });
}
async function aiArtImage(env, url) {
  const id = url.pathname.split('/').pop().replace(/\.(jpg|png)$/, '');
  if (!ID_OK.test(id)) return new Response('Not found', { status: 404 });
  const row = await env.DB.prepare("SELECT data FROM docs WHERE collection='aiart' AND id=?").bind(id).first();
  if (!row) return new Response('Not found', { status: 404 });
  const src = JSON.parse(row.data).img, i = src.indexOf(',');
  return new Response(Uint8Array.from(atob(src.slice(i + 1)), c => c.charCodeAt(0)), { headers: { 'content-type': src.slice(5, src.indexOf(';')), 'cache-control': 'public, max-age=31536000, immutable' } });
}

async function audit(env, actor, action, collection = null, doc_id = null) {
  try { await env.DB.prepare('INSERT INTO audit (actor,action,collection,doc_id) VALUES (?,?,?,?)').bind(actor, action, collection, doc_id).run(); } catch (e) {}
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
