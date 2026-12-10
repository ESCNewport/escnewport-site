/* "Notify me": ask for an email the first time, save the sign-up to the shop's database
   (collection "notify", readable only by the owner), then let the app mark the item as followed. */
(function () {
  const KEY = 'escn_notify_email';
  const okEmail = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v || '');
  const itemName = k => {
    const id = String(k || '').replace(/^soon-/, '');
    try { if (typeof PROD !== 'undefined' && PROD[id]) return PROD[id].name; } catch (e) {}
    try { if (typeof BY !== 'undefined' && BY[id]) return BY[id].name; } catch (e) {}
    return id;
  };
  const hash = async s => {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(b)).slice(0, 10).map(x => x.toString(16).padStart(2, '0')).join('');
  };
  async function save(k, email) {
    try {
      const c = window.claude && window.claude.use ? window.claude : null;
      const db = c ? await c.use('db') : null;
      if (!db) return;
      const safe = String(k).replace(/[^A-Za-z0-9_\-.]/g, '_').slice(0, 60);
      await db.doc('notify/' + safe + '_' + (await hash(email.toLowerCase() + '|' + k))).set({
        item: k, name: itemName(k), email: email.trim(), at: Date.now(), page: location.hash || '/'
      });
    } catch (e) {}
  }

  function ask(k, done) {
    const prev = (function () { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } })() ||
      ((typeof S !== 'undefined' && S.cu && S.cu.email) || '');
    const wrap = document.createElement('div');
    wrap.setAttribute('role', 'dialog');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.45);padding:16px';
    wrap.innerHTML = `<form style="width:100%;max-width:440px;background:#1b2e2a;color:#f3ead8;border-radius:22px;padding:20px 18px 16px;box-shadow:0 20px 60px rgba(0,0,0,.5);font:15px/1.4 -apple-system,system-ui,sans-serif">
      <div style="font-weight:700;font-size:18px;margin-bottom:4px">Notify me</div>
      <div style="opacity:.8;margin-bottom:14px">We'll email you when <b></b> is ready. One email, no spam.</div>
      <input type="email" required autocomplete="email" placeholder="you@email.com" style="width:100%;box-sizing:border-box;padding:13px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08);color:inherit;font-size:16px">
      <div style="display:flex;gap:10px;margin-top:14px">
        <button type="button" data-x style="flex:1;padding:13px;border-radius:999px;border:1px solid rgba(255,255,255,.25);background:transparent;color:inherit;font-size:15px">Cancel</button>
        <button type="submit" style="flex:1.4;padding:13px;border-radius:999px;border:0;background:#d9893f;color:#1b1209;font-weight:700;font-size:15px">Notify me</button>
      </div></form>`;
    wrap.querySelector('b').textContent = itemName(k);
    const input = wrap.querySelector('input');
    input.value = prev;
    const close = () => wrap.remove();
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.hasAttribute('data-x')) close(); });
    wrap.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const v = input.value.trim();
      if (!okEmail(v)) { input.focus(); return; }
      try { localStorage.setItem(KEY, v); } catch (er) {}
      close(); save(k, v); done();
    });
    document.body.appendChild(wrap);
    setTimeout(() => input.focus(), 50);
  }

  let pass = false;
  document.addEventListener('click', e => {
    if (pass) return;
    const el = e.target.closest && e.target.closest('[data-notify]');
    if (!el) return;
    const k = el.getAttribute('data-notify');
    const on = typeof S !== 'undefined' && S.notify && S.notify[k];
    if (on) return; // turning it off: let the app handle it
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    ask(k, () => { pass = true; try { el.click(); } finally { pass = false; } });
  }, true);
})();

/* Owner: "Notify list" — who signed up for which piece. Opens from the owner line on the Shop page. */
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function load() {
    const r = await fetch('/api/list?p=notify&order=at&dir=desc&limit=500', { credentials: 'same-origin' });
    if (!r.ok) throw new Error('not_owner');
    return (await r.json()).docs.map(d => d.data);
  }
  async function open() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);display:flex;align-items:flex-end;justify-content:center';
    wrap.innerHTML = '<div style="width:100%;max-width:560px;max-height:86vh;overflow:auto;background:#1b2e2a;color:#f3ead8;border-radius:22px 22px 0 0;padding:18px 18px 28px;font:15px/1.45 -apple-system,system-ui,sans-serif"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b style="font-size:19px">Notify list</b><button data-x style="background:transparent;border:1px solid rgba(255,255,255,.3);color:inherit;border-radius:999px;padding:7px 14px;font-size:15px">Done</button></div><div data-body>Loading…</div></div>';
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.hasAttribute('data-x')) wrap.remove(); });
    document.body.appendChild(wrap);
    const body = wrap.querySelector('[data-body]');
    try {
      const rows = await load();
      if (!rows.length) { body.innerHTML = '<p style="opacity:.8">No sign-ups yet. When visitors tap “Notify me” on a coming-soon piece, they appear here.</p>'; return; }
      const by = {};
      rows.forEach(r => { const k = r.name || r.item; (by[k] = by[k] || []).push(r); });
      const keys = Object.keys(by).sort((a, b) => by[b].length - by[a].length);
      body.innerHTML = `<p style="opacity:.75;margin:0 0 12px">${rows.length} sign-up${rows.length > 1 ? 's' : ''} across ${keys.length} piece${keys.length > 1 ? 's' : ''}.</p>` + keys.map(k => {
        const list = by[k], emails = [...new Set(list.map(x => x.email))];
        const mail = 'mailto:info@escnewport.com?bcc=' + encodeURIComponent(emails.join(',')) + '&subject=' + encodeURIComponent(k + ' is ready at ESCN');
        return `<div style="border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:12px 14px;margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline"><b>${esc(k)}</b><span style="opacity:.7">${emails.length}</span></div>
          <div style="margin:8px 0;opacity:.9">${list.map(x => `<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-top:1px solid rgba(255,255,255,.06)"><span style="word-break:break-all">${esc(x.email)}</span><span style="opacity:.6;white-space:nowrap">${new Date(x.at).toLocaleDateString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric'})}</span></div>`).join('')}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><a href="${mail}" style="flex:1;text-align:center;padding:10px;border-radius:999px;background:#d9893f;color:#1b1209;font-weight:700;text-decoration:none">Email them</a><button data-copy="${esc(emails.join(', '))}" style="flex:1;padding:10px;border-radius:999px;border:1px solid rgba(255,255,255,.3);background:transparent;color:inherit;font-size:15px">Copy emails</button></div></div>`;
      }).join('') + '<p style="opacity:.6;font-size:13px">“Email them” opens a message from info@escnewport.com with everyone in BCC, so they can’t see each other’s addresses.</p>';
      body.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(b.getAttribute('data-copy')); b.textContent = 'Copied'; } catch (e) { b.textContent = 'Copy failed'; } }));
    } catch (e) { body.innerHTML = '<p>Only the signed-in owner can see this list.</p>'; }
  }
  window.ESCN_openNotifyList = open;
  // direct link: escnewport.com/#notify opens the list (owner only)
  const tryHash = () => { if (location.hash === '#notify') fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).then(m => { if (m && m.owner) open(); else alert('Sign in as the owner first to see the Notify list.'); }).catch(() => {}); };
  window.addEventListener('hashchange', tryHash); setTimeout(tryHash, 1500);
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-notifylist]'); if (b) { e.preventDefault(); e.stopPropagation(); open(); } }, true);
})();
