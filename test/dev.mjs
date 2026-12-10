// Local stand-in for Cloudflare: runs src/worker.js with a SQLite "D1", an in-memory "KV" and static assets.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';

const sq = new DatabaseSync(':memory:');
sq.exec(fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const D1 = { prepare(sql) { let args = []; const st = {
  bind(...a) { args = a; return st; },
  async first() { return sq.prepare(sql).get(...args) ?? null; },
  async all() { return { results: sq.prepare(sql).all(...args) }; },
  async run() { sq.prepare(sql).run(...args); return { success: true }; } }; return st; } };
const kv = new Map();
const KV = { async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, v); } };
const pub = path.resolve(new URL('../public', import.meta.url).pathname);
const ASSETS = { async fetch(req) { const u = new URL(req.url); let f = path.join(pub, u.pathname === '/' ? 'index.html' : u.pathname);
  if (!f.startsWith(pub) || !fs.existsSync(f)) return new Response('not found', { status: 404 });
  return new Response(fs.readFileSync(f), { headers: { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' } }); } };
const env = { DB: D1, CONFIG: KV, ASSETS, ACCESS_TEAM: '', ACCESS_AUD: '', OWNER_EMAILS: '', AI: { run: async (m, i) => { if (/flux/.test(m)) return { result: { image: i.input_image || i.images[0] } }; const c = JSON.parse(i.messages[1].content).catalog; return { response: JSON.stringify({ picks: [{ id: 'nope', size: 0, why: 'x' }, { id: c[2].id, size: 2, why: 'Plenty of foam to paddle into small Newport waves, and the twin fins keep it loose and fun.' }, { id: c[5].id, size: 3, why: 'A step toward performance surfing once the twin feels easy.' }], tip: 'Ride it in knee-to-chest high surf for the first month.', ask_shop: false }) }; } }, EMAIL: { send: async m => { const f = '/tmp/dev-mail.json'; let a = []; try { a = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {} a.push(m); fs.writeFileSync(f, JSON.stringify(a)); return { messageId: 'dev' }; } } };
globalThis.__env = env; globalThis.__sq = sq;
if (process.env.SEED_OWNER) { const { createHash } = await import('node:crypto');
  sq.prepare('INSERT INTO owner_links (hash,label,expires_at) VALUES (?,?,?)').run(createHash('sha256').update(process.env.SEED_OWNER).digest('hex'), 'test', Date.now() + 864e5); }

const port = +(process.env.PORT || 8787);
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const r = await worker.fetch(new Request('http://localhost:' + port + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }), env);
  const h = {}; r.headers.forEach((v, k) => { if (k === 'set-cookie') (h[k] = h[k] || []).push(v); else h[k] = v; });
  // local http: drop Secure so the cookie sticks
  if (h['set-cookie']) h['set-cookie'] = h['set-cookie'].map(c => c.replace('; Secure', ''));
  res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log('dev on', port));
