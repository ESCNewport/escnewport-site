/* Likes: when a visitor taps a heart, count it on the site (no name or email) so the owner can see
   which pieces people want. The heart itself still works the same for the visitor. */
(function () {
  if (!/(^|\.)escnewport\.com$|\.workers\.dev$|^localhost$/.test(location.hostname)) return;
  let uid = null;
  const ready = fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).then(m => { uid = m && m.uid; }).catch(() => {});
  const safe = k => String(k).replace(/[^A-Za-z0-9_\-.]/g, '_').slice(0, 60);
  const nameOf = id => { try { const n = window.ESCN_likeName && window.ESCN_likeName(id); if (n) return n; } catch (e) {} try { if (typeof BY !== 'undefined' && BY[id]) return BY[id].name; } catch (e) {} try { if (typeof PROD !== 'undefined' && PROD[id]) return PROD[id].name; } catch (e) {} return id; };
  const likedNow = () => { try { return (typeof S !== 'undefined' && Array.isArray(S.liked)) ? S.liked : []; } catch (e) { return []; } };
  async function put(id, on) {
    await ready; if (!uid) return;
    const p = encodeURIComponent('likes/' + safe(id) + '__' + uid);
    await fetch('/api/doc?p=' + p, on
      ? { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ item: String(id), name: String(nameOf(id)).slice(0, 110), at: Date.now() }) }
      : { method: 'DELETE', credentials: 'same-origin' });
  }
  // after the app flips the heart, record the new state
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-like]'); if (!b) return;
    const id = b.getAttribute('data-like');
    setTimeout(() => { put(id, likedNow().includes(id)).catch(() => {}); }, 0);
  }, true);
  // count hearts this browser already had before likes were counted (once)
  setTimeout(() => { try { if (localStorage.getItem('escn_likes_synced')) return; const l = likedNow().slice(); Promise.all(l.map(id => put(id, true))).then(() => localStorage.setItem('escn_likes_synced', '1')).catch(() => {}); } catch (e) {} }, 2500);
})();

/* Owner: "Likes" — which pieces have the most hearts. Opens from the owner line on the Shop page. */
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function open() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);display:flex;align-items:flex-end;justify-content:center';
    wrap.innerHTML = '<div style="width:100%;max-width:560px;max-height:86vh;overflow:auto;background:#1b2e2a;color:#f3ead8;border-radius:22px 22px 0 0;padding:18px 18px 28px;font:15px/1.45 -apple-system,system-ui,sans-serif"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b style="font-size:19px">Likes</b><button data-x style="background:transparent;border:1px solid rgba(255,255,255,.3);color:inherit;border-radius:999px;padding:7px 14px;font-size:15px">Done</button></div><div data-body>Loading…</div></div>';
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.hasAttribute('data-x')) wrap.remove(); });
    document.body.appendChild(wrap);
    const body = wrap.querySelector('[data-body]');
    try {
      const r = await fetch('/api/likes', { credentials: 'same-origin' });
      if (!r.ok) throw new Error('not_owner');
      const items = (await r.json()).items || [];
      if (!items.length) { body.innerHTML = '<p style="opacity:.8">No likes yet. When visitors tap the heart on a board, the count shows up here.</p>'; return; }
      const total = items.reduce((a, x) => a + x.n, 0), max = items[0].n;
      body.innerHTML = `<p style="opacity:.75;margin:0 0 12px">${total} like${total > 1 ? 's' : ''} across ${items.length} piece${items.length > 1 ? 's' : ''}. Most liked first.</p>` + items.map(x => `
        <div style="padding:9px 0;border-top:1px solid rgba(255,255,255,.08)">
          <div style="display:flex;justify-content:space-between;gap:10px"><span>${esc(x.name || x.item)}</span><b>${x.n}</b></div>
          <div style="height:6px;border-radius:99px;background:rgba(255,255,255,.08);margin-top:6px"><div style="height:6px;border-radius:99px;background:#e0b25a;width:${Math.max(4, Math.round(x.n / max * 100))}%"></div></div>
        </div>`).join('') + '<p style="opacity:.6;font-size:13px;margin-top:12px">Each heart counts once per phone or browser. No names or emails are kept.</p>';
    } catch (e) { body.innerHTML = '<p>Only the signed-in owner can see likes.</p>'; }
  }
  window.ESCN_openLikes = open;
  const tryHash = () => { if (location.hash === '#likes') fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).then(m => { if (m && m.owner) open(); else alert('Sign in as the owner first to see likes.'); }).catch(() => {}); };
  window.addEventListener('hashchange', tryHash); setTimeout(tryHash, 1500);
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-likeslist]'); if (b) { e.preventDefault(); e.stopPropagation(); open(); } }, true);
})();
