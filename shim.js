/* ESCN on escnewport.com: gives the studio app the same db/user calls it has inside Claude,
   backed by the site's own server (/api). Inside Claude this does nothing. */
(function () {
  if (window.claude && window.claude.use) return;
  if (!/(^|\.)escnewport\.com$|\.workers\.dev$|^localhost$|^127\.0\.0\.1$/.test(location.hostname)) return;

  const err = (code, message) => Object.assign(new Error(message || code), { code });
  async function call(method, path, body) {
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok) throw err((j && j.error) || 'http_' + r.status, j && j.message);
    return j;
  }
  let meP = null;
  const me = () => meP || (meP = call('GET', '/api/me').catch(e => { meP = null; throw e; }));
  const q = p => encodeURIComponent(p);

  const snap = (id, data) => ({ id, exists: data != null, data: () => data });

  function doc(path) {
    path = String(path).replace(/^\/+|\/+$/g, '');
    const id = path.split('/').pop();
    return {
      id, path,
      async get() { const j = await call('GET', '/api/doc?p=' + q(path)); return snap(id, j.exists ? j.data : null); },
      async set(data) { await call('PUT', '/api/doc?p=' + q(path), data); },
      async update(data) { await call('PUT', '/api/doc?p=' + q(path) + '&merge=1', data); },
      async delete() { await call('DELETE', '/api/doc?p=' + q(path)); },
      onSnapshot(next, onErr) { return poll(() => this.get(), next, onErr); },
    };
  }

  function collection(path, opts) {
    path = String(path).replace(/^\/+|\/+$/g, '');
    opts = opts || {};
    const self = {
      path,
      doc: id => doc(path + '/' + id),
      orderBy(field, dir) { return collection(path, Object.assign({}, opts, { order: field, dir: dir || 'asc' })); },
      limit(n) { return collection(path, Object.assign({}, opts, { limit: n })); },
      where(field, op, value) { return collection(path, Object.assign({}, opts, { where: (opts.where || []).concat([[field, op, value]]) })); },
      async get() {
        let u = '/api/list?p=' + q(path);
        if (opts.order) u += '&order=' + q(opts.order) + '&dir=' + (opts.dir === 'desc' ? 'desc' : 'asc');
        if (opts.limit) u += '&limit=' + opts.limit;
        const j = await call('GET', u);
        let docs = j.docs.map(d => snap(d.id, d.data));
        (opts.where || []).forEach(([f, op, v]) => {
          const t = { '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, 'in': (a, b) => b.includes(a), 'array-contains': (a, b) => Array.isArray(a) && a.includes(b) }[op];
          if (t) docs = docs.filter(d => t((d.data() || {})[f], v));
        });
        return { docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn) };
      },
      async add(data) { const j = await call('POST', '/api/list?p=' + q(path), data); return doc(path + '/' + j.id); },
      onSnapshot(next, onErr) { return poll(() => self.get(), next, onErr); },
    };
    return self;
  }

  // live updates: check every 20 seconds while the page is open and visible
  function poll(read, next, onErr) {
    let stop = false, last = null, t = null;
    const tick = async () => {
      if (stop) return;
      if (document.visibilityState !== 'hidden') {
        try {
          const v = await read();
          const sig = JSON.stringify(v.docs ? v.docs.map(d => [d.id, d.data()]) : [v.exists, v.data()]);
          if (sig !== last) { last = sig; next(v); }
        } catch (e) { if (onErr) try { onErr(e); } catch (_) {} }
      }
      t = setTimeout(tick, 20000);
    };
    tick();
    const vis = () => { if (document.visibilityState === 'visible' && !stop) { clearTimeout(t); tick(); } };
    document.addEventListener('visibilitychange', vis);
    return () => { stop = true; clearTimeout(t); document.removeEventListener('visibilitychange', vis); };
  }

  const db = { doc, collection };
  const user = {
    async id() { return (await me()).uid; },
    async me() { const m = await me(); return { id: m.uid, name: '', guest: false }; },
    async isOwner() { try { return !!(await me()).owner; } catch (e) { return false; } },
    async canEdit() { try { return !!(await me()).owner; } catch (e) { return false; } },
    async can(name) { try { return name === 'data.write' ? true : !!(await me()).owner; } catch (e) { return false; } },
    async profiles(ids) { const o = {}; (ids || []).forEach(i => (o[i] = { id: i, name: '' })); return o; },
  };

  window.claude = Object.freeze({
    use: async name => {
      if (name === 'db') { try { await me(); return db; } catch (e) { return null; } }
      if (name === 'user') { try { await me(); return user; } catch (e) { return null; } }
      return null; // downloads, sample and the rest fall back to the app's own handling
    },
  });
})();
