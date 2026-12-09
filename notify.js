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
