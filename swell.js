/* Weekly surf report sign-up: Newport swell + what it means for the customer's boards (opt-in, stop anytime) */
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const field = 'width:100%;box-sizing:border-box;margin:4px 0 12px;padding:12px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(0,0,0,.25);color:inherit;font:16px -apple-system,system-ui,sans-serif';
  const me = () => fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json());
  async function open() {
    const m = await me().catch(() => null); if (!m || !m.uid) { island('Open escnewport.com to sign up'); return; }
    const p = '/api/doc?p=' + encodeURIComponent('swell/' + m.uid);
    const cur = await fetch(p, { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({}));
    const on = cur && cur.exists ? cur.data : null;
    const mine = [...new Set([...(S.owned || []), ...((typeof reservedList === 'function' ? reservedList() : []).map(r => r.b.id)), ...(S.cart || []).filter(k => BY[k])])].filter(id => BY[id]);
    const pre = on ? on.boards.map(b => b.id) : mine;
    const email = (on && on.email) || (S.cprof && S.cprof.email) || localStorage.getItem('escn_notify_email') || '';
    const w = document.createElement('div');
    w.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);display:flex;align-items:flex-end;justify-content:center';
    const opts = Object.values(BY).filter(b => b && b.id && b.name).map(b => `<label style="display:flex;gap:10px;align-items:center;padding:8px 2px;border-top:1px solid rgba(255,255,255,.08)"><input type="checkbox" value="${esc(b.id)}" ${pre.includes(b.id) ? 'checked' : ''} style="width:20px;height:20px"><span style="flex:1">${esc(b.name)} <small style="opacity:.65">${esc(b.type || '')}</small></span></label>`).join('');
    w.innerHTML = `<div style="width:100%;max-width:560px;max-height:92vh;overflow:auto;background:#1b2e2a;color:#f3ead8;border-radius:22px 22px 0 0;padding:18px 18px 28px;font:16px/1.45 -apple-system,system-ui,sans-serif">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b style="font-size:19px">Weekly surf report</b><button data-x style="background:transparent;border:1px solid rgba(255,255,255,.3);color:inherit;border-radius:999px;padding:7px 14px;font-size:15px">Close</button></div>
      <p style="opacity:.8;margin:0 0 10px">Every Thursday morning: the Newport swell for the week ahead, and which days suit your boards.</p>
      <div data-prev style="background:rgba(0,0,0,.2);border-radius:12px;padding:10px 12px;margin-bottom:12px;font-size:14px;opacity:.9">Loading this week’s swell…</div>
      <label style="font-size:14px;opacity:.8">Email<input data-email type="email" inputmode="email" style="${field}" value="${esc(email)}" placeholder="you@example.com"></label>
      <div style="font-size:14px;opacity:.8;margin-bottom:4px">Your boards (up to 6)</div><div data-boards style="max-height:260px;overflow:auto;margin-bottom:12px">${opts}</div>
      <p data-err style="color:#ffb4a0;margin:0 0 10px;display:none"></p>
      <button data-save style="width:100%;padding:14px;border:0;border-radius:999px;background:#d9893f;color:#1b1209;font:700 17px -apple-system,system-ui,sans-serif">${on ? 'Update my surf report' : 'Send me the surf report'}</button>
      ${on ? '<button data-off style="width:100%;margin-top:10px;padding:12px;border-radius:999px;border:1px solid rgba(255,255,255,.3);background:transparent;color:inherit;font:600 15px -apple-system,system-ui,sans-serif">Stop surf reports</button>' : ''}
      <p style="font-size:12px;opacity:.6;margin:10px 2px 0">One email a week. Every email has a one-tap stop link.</p></div>`;
    w.addEventListener('click', e => { if (e.target === w || (e.target.hasAttribute && e.target.hasAttribute('data-x'))) w.remove(); });
    document.body.appendChild(w);
    fetch('/api/swell-preview', { credentials: 'same-origin' }).then(r => r.json()).then(j => {
      const d = (j.days || []).slice(0, 7), el = w.querySelector('[data-prev]');
      if (!d.length) { el.style.display = 'none'; return; }
      el.innerHTML = '<b>This week in Newport</b><br>' + d.map(x => `${new Date(x.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' })} ${x.ft} ft · ${x.sec} s`).join(' &nbsp;·&nbsp; ');
    }).catch(() => { const el = w.querySelector('[data-prev]'); if (el) el.style.display = 'none'; });
    const err = w.querySelector('[data-err]');
    w.querySelector('[data-save]').addEventListener('click', async ev => {
      const em = w.querySelector('[data-email]').value.trim(), ids = [...w.querySelectorAll('[data-boards] input:checked')].map(i => i.value).slice(0, 6);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { err.textContent = 'Please enter your email.'; err.style.display = 'block'; return; }
      if (!ids.length) { err.textContent = 'Pick at least one board.'; err.style.display = 'block'; return; }
      ev.currentTarget.disabled = true;
      const boards = ids.map(id => ({ id, name: BY[id].name, cat: String(BY[id].cat || BY[id].type || '').slice(0, 39) }));
      const r = await fetch(p, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: em, boards, at: Date.now() }) }).catch(() => null);
      if (r && r.ok) { try { localStorage.setItem('escn_notify_email', em); } catch (e) {} w.remove(); island('Surf report on · Thursdays', 'buy'); }
      else { ev.currentTarget.disabled = false; err.textContent = 'Could not save. Try again.'; err.style.display = 'block'; }
    });
    const off = w.querySelector('[data-off]');
    if (off) off.addEventListener('click', async () => { await fetch(p, { method: 'DELETE', credentials: 'same-origin' }).catch(() => {}); w.remove(); island('Surf reports stopped'); });
  }
  window.ESCN_openSwell = open;
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-swell]'); if (b) { e.preventDefault(); e.stopPropagation(); open(); } }, true);
})();
