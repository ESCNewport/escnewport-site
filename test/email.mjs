// Checks the Notify me emails with a fake email service.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';
const sq = new DatabaseSync(':memory:'); sq.exec(fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const D1 = { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async first() { return sq.prepare(sql).get(...a) ?? null; }, async all() { return { results: sq.prepare(sql).all(...a) }; }, async run() { const r = sq.prepare(sql).run(...a); return { meta: { changes: r.changes } }; } }; return st; } };
const kv = new Map([['session_key', btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))]]); const sent = [];
const env = { DB: D1, CONFIG: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v) }, EMAIL: { send: async m => { sent.push(m); return { messageId: 'm' + sent.length }; } } };
const call = (m, p, body) => worker.fetch(new Request('https://escnewport.com' + p, { method: m, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), env, { waitUntil: () => {} });
let r = await call('PUT', '/api/doc?p=notify/soon-ap-cap_aaa', { item: 'soon-ap-cap', name: 'Griffin Flat-Brim Snapback', email: 'fan@example.com', at: 1 });
await new Promise(r => setTimeout(r, 50));
console.log('status', r.status, 'emails', sent.length);
for (const m of sent) console.log(' ->', m.to, '|', m.subject, '| from', m.from.email);
r = await call('PUT', '/api/doc?p=notify/soon-ap-cap_bad', { item: 'x', email: 'not-an-email' });
console.log('bad email status', r.status, 'emails still', sent.length);
fs.writeFileSync('/tmp/mail_customer.html', sent[0].html); fs.writeFileSync('/tmp/mail_owner.html', sent[1].html);

// --- unsubscribe ---
const link = sent[0].html.match(/https:\/\/escnewport\.com\/unsubscribe\?[^"]+/)[0].replace(/&amp;/g, '&');
console.log('header', sent[0].headers && sent[0].headers['List-Unsubscribe'] === `<${link}>`);
const path = link.replace('https://escnewport.com', '');
let g = await call('GET', path); let gt = await g.text();
console.log('GET page', g.status, gt.includes('Unsubscribe?'), 'doc still there', !!sq.prepare("SELECT 1 FROM docs WHERE collection='notify'").get());
let bad = await call('GET', path.replace(/t=[^&]+/, 't=AAAAAAAAAAAAAAAAAAAAAAAA')); console.log('forged link', bad.status);
const before = sent.length;
let p = await worker.fetch(new Request('https://escnewport.com' + path, { method: 'POST' }), env, { waitUntil: () => {} });
await new Promise(r => setTimeout(r, 50));
console.log('POST', p.status, (await p.text()).includes("You're unsubscribed"), 'doc gone', !sq.prepare("SELECT 1 FROM docs WHERE collection='notify'").get(), 'owner alert', sent.length - before, sent[sent.length - 1].subject);
fs.writeFileSync('/tmp/unsub_page.html', gt.replace('/email/griffin.png', 'file://' + process.cwd() + '/public/email/griffin.png'));
// one-click from mail app on a fresh sign-up
await call('PUT', '/api/doc?p=notify/soon-ap-cap_bbb', { item: 'soon-ap-cap', name: 'Griffin Flat-Brim Snapback', email: 'two@example.com', at: 2 });
await new Promise(r => setTimeout(r, 50));
const l2 = sent.filter(m => m.to === 'two@example.com')[0].headers['List-Unsubscribe'].slice(1, -1).replace('https://escnewport.com', '');
let oc = await worker.fetch(new Request('https://escnewport.com' + l2, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' }), env, { waitUntil: () => {} });
console.log('one-click', oc.status, await oc.text(), 'gone', !sq.prepare("SELECT 1 FROM docs WHERE id='soon-ap-cap_bbb'").get());
// service refuses headers -> still sends
const realSend = env.EMAIL.send; let n0 = sent.length;
env.EMAIL.send = async m => { if (m.headers) throw new Error('E_HEADER_NOT_ALLOWED'); return realSend(m); };
await call('PUT', '/api/doc?p=notify/soon-ap-cap_ccc', { item: 'soon-ap-cap', name: 'Griffin Flat-Brim Snapback', email: 'three@example.com', at: 3 });
await new Promise(r => setTimeout(r, 50));
console.log('fallback sent', sent.length - n0);

// --- design request ---
let nd = sent.length;
const px = 'data:image/jpeg;base64,' + Buffer.from('fakejpeg').toString('base64');
let dr = await call('POST', '/api/design-request', { name: 'R.S.', email: 'fan@example.com', note: 'More tail rocker <b>please</b>', design: 'Racemosa · summer', model: 'Racemosa', spec: 'Size: 5′10″', code: 'DABC123', img: px });
await new Promise(r => setTimeout(r, 50));
const dj = await dr.json();
console.log('design request', dr.status, 'emails', sent.length - nd, sent.slice(nd).map(m => m.to + ' | ' + m.subject).join(' || '));
console.log('note escaped', sent[nd].html.includes('&lt;b&gt;please'), 'img link', sent[nd].html.includes(`/d/${dj.id}.jpg`), 'open link', sent[nd].html.includes('#d=DABC123'), 'replyTo', sent[nd].replyTo);
const im = await worker.fetch(new Request(`https://escnewport.com/d/${dj.id}.jpg`), env, { waitUntil: () => {} });
console.log('image', im.status, im.headers.get('content-type'), Buffer.from(await im.arrayBuffer()).toString());
let bad2 = await call('POST', '/api/design-request', { email: 'nope' }); console.log('bad email', bad2.status);
let ls = await call('GET', '/api/list?p=requests'); console.log('visitor cannot list requests', ls.status);
fs.writeFileSync('/tmp/mail_design.html', sent[nd].html); fs.writeFileSync('/tmp/mail_design_cust.html', sent[nd + 1].html);
