// Checks the Notify me emails with a fake email service.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';
const sq = new DatabaseSync(':memory:'); sq.exec(fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const D1 = { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async first() { return sq.prepare(sql).get(...a) ?? null; }, async all() { return { results: sq.prepare(sql).all(...a) }; }, async run() { const r = sq.prepare(sql).run(...a); return { meta: { changes: r.changes } }; } }; return st; } };
const kv = new Map(); const sent = [];
const env = { DB: D1, CONFIG: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v) }, EMAIL: { send: async m => { sent.push(m); return { messageId: 'm' + sent.length }; } } };
const call = (m, p, body) => worker.fetch(new Request('https://escnewport.com' + p, { method: m, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), env, { waitUntil: () => {} });
let r = await call('PUT', '/api/doc?p=notify/soon-ap-cap_aaa', { item: 'soon-ap-cap', name: 'Griffin Flat-Brim Snapback', email: 'fan@example.com', at: 1 });
await new Promise(r => setTimeout(r, 50));
console.log('status', r.status, 'emails', sent.length);
for (const m of sent) console.log(' ->', m.to, '|', m.subject, '| from', m.from.email);
r = await call('PUT', '/api/doc?p=notify/soon-ap-cap_bad', { item: 'x', email: 'not-an-email' });
console.log('bad email status', r.status, 'emails still', sent.length);
fs.writeFileSync('/tmp/mail_customer.html', sent[0].html); fs.writeFileSync('/tmp/mail_owner.html', sent[1].html);
