/* AI shaper's assistant: "tell us how you surf" -> 1–3 boards from this shop, sized, opening the designer set up */
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const field = 'width:100%;box-sizing:border-box;margin:4px 0 12px;padding:12px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(0,0,0,.25);color:inherit;font:16px -apple-system,system-ui,sans-serif';
  const lab = 'font-size:14px;opacity:.8';
  const catalog = () => Object.values(BY).filter(b => b && b.id && b.name).map(b => ({ id: b.id, name: b.name, type: b.type, cat: b.cat, fins: b.fins, blurb: (b.blurb || '').slice(0, 260),
    sizes: sizes(b).map(z => ({ d: dimsOf(z.L, z.W, z.T), V: +z.V.toFixed(1) })) }));
  function open() {
    const R = (() => { try { return JSON.parse(localStorage.getItem('escn_rider') || '{}'); } catch (e) { return {}; } })();
    const w = document.createElement('div');
    w.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);display:flex;align-items:flex-end;justify-content:center';
    w.innerHTML = `<div style="width:100%;max-width:560px;max-height:92vh;overflow:auto;background:#1b2e2a;color:#f3ead8;border-radius:22px 22px 0 0;padding:18px 18px 28px;font:16px/1.45 -apple-system,system-ui,sans-serif">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b style="font-size:19px">Find my board</b><button data-x style="background:transparent;border:1px solid rgba(255,255,255,.3);color:inherit;border-radius:999px;padding:7px 14px;font-size:15px">Close</button></div>
      <div data-body><p style="opacity:.8;margin:0 0 12px">Tell us how you surf. The ESCN shaper's assistant picks from our boards and sizes it for you.</p>
      <div style="display:flex;gap:10px"><label style="${lab};flex:1">Weight (lb)<input data-f="weight" type="number" inputmode="numeric" style="${field}" value="${esc(R.weight || (S.lb || ''))}" placeholder="175"></label><label style="${lab};flex:1">Height<input data-f="height" style="${field}" value="${esc(R.height || '')}" placeholder="5′10″"></label></div>
      <label style="${lab}">How long have you surfed?<select data-f="level" style="${field}">${['Just starting', 'A year or two (catching green waves)', 'Intermediate (turning, mostly unbroken waves)', 'Advanced (surf most conditions)', 'Expert'].map(o => `<option ${R.level === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>
      <label style="${lab}">Where and what waves?<input data-f="waves" style="${field}" value="${esc(R.waves || '')}" placeholder="Newport beach breaks, knee to chest high"></label>
      <label style="${lab}">What do you ride now? (optional)<input data-f="now" style="${field}" value="${esc(R.now || '')}" placeholder="7′2″ funboard, feels slow"></label>
      <label style="${lab}">What do you want from the new board?<textarea data-f="wants" rows="3" style="${field}" placeholder="More fun on small days, easier paddling, something to grow into…">${esc(R.wants || '')}</textarea></label>
      <p data-err style="color:#ffb4a0;margin:0 0 10px;display:none"></p>
      <button data-advgo style="width:100%;padding:14px;border:0;border-radius:999px;background:#d9893f;color:#1b1209;font:700 17px -apple-system,system-ui,sans-serif">Find my board</button>
      <p style="font-size:12px;opacity:.6;margin:10px 2px 0">Suggestions come from an AI assistant and are a starting point. The shaper reviews every custom order.</p></div></div>`;
    w.addEventListener('click', e => { if (e.target === w || (e.target.hasAttribute && e.target.hasAttribute('data-x'))) w.remove(); });
    document.body.appendChild(w);
    const body = w.querySelector('[data-body]');
    w.querySelector('[data-advgo]').addEventListener('click', async ev => {
      const btn = ev.currentTarget, err = w.querySelector('[data-err]'), rider = {};
      w.querySelectorAll('[data-f]').forEach(i => rider[i.getAttribute('data-f')] = i.value.trim());
      if (!rider.weight && !rider.wants) { err.textContent = 'Add at least your weight and what you want.'; err.style.display = 'block'; return; }
      try { localStorage.setItem('escn_rider', JSON.stringify(rider)); } catch (e) {}
      btn.disabled = true; err.style.display = 'none';
      // show the shop's quick sizing right away, then swap in the assistant's picks when they arrive
      const render = (j, mode) => {
        const head = mode === 'ai' ? '<div style="display:flex;align-items:center;gap:8px;margin:0 0 10px"><span style="color:#9be29b">✓</span><b>Your shaper’s assistant picks</b></div>'
          : mode === 'wait' ? `<div style="margin:0 0 12px"><div style="display:flex;justify-content:space-between;align-items:center"><b>Quick match</b><small data-msg style="opacity:.75">Reading how you surf…</small></div><div style="height:4px;border-radius:9px;background:rgba(255,255,255,.12);overflow:hidden;margin-top:8px"><div class="advBar" style="height:4px;width:40%;border-radius:9px;background:#e0b25a"></div></div><small style="display:block;opacity:.65;margin-top:6px">The shaper’s assistant is fine-tuning these. You can open one now.</small></div>`
          : '<p style="opacity:.8;margin:0 0 10px">Here’s what we’d shape for you:</p>';
        body.innerHTML = head + j.picks.map((p, n) => {
          const b = BY[p.id], z = p.size != null ? sizes(b)[p.size] : null;
          return `<div style="display:flex;gap:12px;align-items:flex-start;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:12px;margin-bottom:10px;${mode === 'wait' ? 'opacity:.85' : ''}">
            <div style="width:54px;flex-shrink:0">${boardSVG(b)}</div>
            <div style="flex:1"><div style="font-size:12px;color:#e0b25a;font-weight:700;letter-spacing:.04em">${n === 0 ? 'BEST FIT' : 'ALSO GREAT'}</div><b style="font-size:17px">${esc(b.name)}</b><div style="opacity:.75;font-size:14px">${esc(b.type || '')}${z ? ' · ' + esc(dimsOf(z.L, z.W, z.T)) + ' · ' + z.V.toFixed(1) + ' L' : ''}</div>
            <p style="margin:6px 0 8px">${esc(p.why)}</p>
            <button data-advopen="${esc(p.id)}:${p.size == null ? '' : p.size}" style="padding:9px 14px;border-radius:999px;border:0;background:#d9893f;color:#1b1209;font:700 15px -apple-system,system-ui,sans-serif">Open in designer</button></div></div>`;
        }).join('') + (mode !== 'wait' && j.tip ? `<p style="background:rgba(0,0,0,.2);border-radius:12px;padding:10px 12px"><b>Shaper tip:</b> ${esc(j.tip)}</p>` : '') +
          (j.ask_shop ? `<p style="opacity:.85">Your needs are a little special. Save a design and tap <b>Send to ESCN</b> so the shaper can weigh in.</p>` : '') +
          (mode !== 'wait' ? `<button data-again style="width:100%;margin-top:6px;padding:12px;border-radius:999px;border:1px solid rgba(255,255,255,.3);background:transparent;color:inherit;font:600 15px -apple-system,system-ui,sans-serif">Change my answers</button>` : '');
        const ag = body.querySelector('[data-again]'); if (ag) ag.addEventListener('click', () => { w.remove(); open(); });
        if (mode === 'wait') { const bar = body.querySelector('.advBar'); if (bar && bar.animate) bar.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(250%)' }], { duration: 1400, iterations: Infinity }); }
      };
      const msgs = ['Reading how you surf…', 'Checking our boards…', 'Sizing the volume…', 'Asking the shaper’s assistant…', 'Almost there…'];
      render(quick(rider), 'wait');
      let mi = 0; const tick = setInterval(() => { const m = body.querySelector('[data-msg]'); if (!m) return clearInterval(tick); mi = Math.min(mi + 1, msgs.length - 1); m.textContent = msgs[mi]; }, 2200);
      try {
        const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 25000);
        const r = await fetch('/api/advise', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rider, catalog: catalog() }), signal: ctl.signal }).catch(() => null);
        clearTimeout(to); clearInterval(tick);
        if (!document.body.contains(w)) return;
        const j = r && r.ok ? await r.json().catch(() => null) : null;
        if (j && j.picks && j.picks.length) render(j, 'ai');
        else render(Object.assign(quick(rider), r && r.status === 429 ? { tip: 'That’s a lot of questions today, so these come from the shop’s volume guide.' } : {}), 'done');
      } catch (e) { clearInterval(tick); render(quick(rider), 'done'); }
    });
    w.addEventListener('click', e => {
      const t = e.target.closest && e.target.closest('[data-advopen]'); if (!t) return;
      const [id, i] = t.getAttribute('data-advopen').split(':');
      e.preventDefault(); e.stopPropagation();
      if (i !== '') S.ord[id] = { i: +i }; try { save(); } catch (x) {}
      w.remove(); setTimeout(() => openSheet('detail', id), 30);
    });
  }
  // if the AI can't answer, fall back to the shop's own sizing math (same as "Help me pick a board")
  function quick(R) {
    const lv = /start|year or two/i.test(R.level) ? 'beg' : /intermediate/i.test(R.level) ? 'int' : 'adv';
    const t = (R.waves + ' ' + R.wants).toLowerCase(), wave = /overhead|big|heavy|double|steep|powerful/.test(t) ? 'big' : /knee|waist|small|mellow|soft|mushy|small days/.test(t) ? 'small' : 'every';
    const lb = +R.weight || 170, P = quizPicks(lv, lb, wave);
    return { picks: P.map((p, n) => ({ id: p.b.id, size: p.i, why: `${n === 0 ? 'Closest match' : 'Also fits'} for ${lb} lb at ${LEVELS[lv].l.toLowerCase()} level in ${WAVES.find(w => w[0] === wave)[1].toLowerCase()} waves: about ${p.z.V.toFixed(1)} liters.` })),
      tip: 'Sized with the shop’s volume guide. Send your design to ESCN if you want the shaper to fine-tune it.', ask_shop: false };
  }
  window.ESCN_openAdvisor = open;
  // entry card on the Boards page
  const place = () => {
    try {
      if (S.tab !== 'shop' || (S.sseg || 'boards') !== 'boards' || document.getElementById('escnAdvisor')) return;
      const hb = document.querySelector('#app .quizBanner'); if (!hb) return;
      const c = document.createElement('button'); c.id = 'escnAdvisor'; c.setAttribute('data-advisor', '1');
      c.style.cssText = 'position:relative;z-index:3;display:flex;align-items:center;gap:12px;width:100%;box-sizing:border-box;margin:10px 0 4px;padding:14px 16px;border-radius:18px;border:1px solid rgba(224,178,90,.45);background:rgba(224,178,90,.12);color:inherit;text-align:left;font:inherit;cursor:pointer';
      c.innerHTML = '<span style="font-size:26px">✦</span><span style="flex:1"><b style="display:block;color:#e0b25a">Ask the shaper’s assistant</b><small style="opacity:.8">Describe how you surf in your own words. AI picks and sizes your board.</small></span><span style="opacity:.6">›</span>';
      hb.after(c);
    } catch (e) {}
  };
  const start = () => { const a = document.getElementById('app'); if (a) new MutationObserver(place).observe(a, { childList: true, subtree: true }); place(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else setTimeout(start, 0);
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-advisor]'); if (b) { e.preventDefault(); e.stopPropagation(); open(); } }, true);
})();
