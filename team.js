/* Team codes (family and friends). A team code typed into the bag's "Gift card or referral code" box sets the
   boards on its list to the shop's team price. The list lives on the server (TEAM in src/worker.js) and is only
   sent to someone who enters a valid code. The team price covers the board as built (shape, size, build, colors);
   artwork, add-ons, shipping (or free local pickup) and sales tax are on top. Team orders are paid in full. */
(function () {
  if (typeof bagTotals !== 'function' || typeof bagRender !== 'function') return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const keep = () => { try { save(); } catch (e) {} };
  const again = () => { try { if (sheetKind === 'bag') renderSheet(); } catch (e) {} try { refresh(); } catch (e) {} };
  const team = () => (S.team && S.team.code && S.team.prices) ? S.team : null;

  /* ---------- what the code takes off each board ---------- */
  const artOf = b => { try { const c = cstOf(b); return artSides(c).reduce((t, sd) => t + artFee(c, sd), 0); } catch (e) { return 0; } };
  const builtOf = b => boardTotal(b) - exTotal(b) - artOf(b);
  const cutOn = k => {
    const tm = team(), b = BY[k]; if (!tm || !b) return 0;
    const p = +tm.prices[k]; if (!(p > 0)) return 0;
    if (S.quote && S.quote.board === k) return 0;   // a board already priced by a shop quote keeps the quote
    return Math.max(0, Math.round(builtOf(b) - p));
  };
  const info = keys => { const boards = []; let cut = 0; (keys || []).forEach(k => { const c = cutOn(k); if (c) { cut += c; boards.push({ id: k, name: BY[k].name, price: +team().prices[k], cut: c }); } }); return { cut, boards }; };

  const _bt = bagTotals;
  bagTotals = function (keys) {
    const T = _bt.apply(this, arguments);
    if (!team() || !Array.isArray(keys)) return T;
    const cut = Math.min(info(keys).cut, T.total);
    return cut ? Object.assign({}, T, { teamCut: cut, total: T.total - cut }) : T;
  };

  /* ---------- bag ---------- */
  const _bag = bagRender;
  bagRender = function (hd, bd, br) {
    const tm = team(), I = tm && S.cart ? info(S.cart) : { cut: 0, boards: [] }, full = !!(tm && tm.full && I.cut);
    if (full) { try { if (PAY.mode !== 'full') PAY.set('full'); } catch (e) {} }
    _bag.apply(this, arguments);
    if (!tm || !S.cart || !S.cart.length) return;
    try {
      const T = bagTotals(S.cart), rows = [...bd.querySelectorAll('.row')];
      const grow = r => { const g = r.querySelector('.grow'); return g ? g.textContent.trim() : ''; };
      if (T.teamCut) {
        const tot = rows.find(r => grow(r) === 'Total'), ship = rows.find(r => /^Shipping/.test(grow(r)));
        const r = document.createElement('div'); r.className = 'row';
        r.innerHTML = `<div class="grow">${esc(tm.label)}<small>${esc(I.boards.map(b => b.name + ' ' + money(b.price)).join(' · '))} · code ${esc(tm.code)}</small></div><span class="val num" style="color:var(--good)">−${money(T.teamCut)}</span>`;
        const at = ship || tot; if (at) at.before(r);
        if (tot) { const v = tot.querySelector('b.num'); if (v) v.textContent = money(T.total); const g = tot.querySelector('.grow'); if (g && !g.querySelector('small')) g.insertAdjacentHTML('beforeend', '<small>plus sales tax</small>'); }
      }
      // the code, shown as applied in the code box
      const box = bd.querySelector('.mxCodes .row');
      if (box) {
        const a = document.createElement('div'); a.className = 'mxApplied';
        const names = Object.keys(tm.prices).map(k => BY[k] && BY[k].name).filter(Boolean).join(', ');
        a.innerHTML = `<span><b class="num">${esc(tm.code)}</b> ${esc(tm.label.toLowerCase())}${I.cut ? '' : ' · applies to ' + esc(names || 'selected boards')}</span><span class="num">${I.cut ? '−' + money(I.cut) : ''}</span><button data-teamdel="1" aria-label="Remove code ${esc(tm.code)}">×</button>`;
        box.appendChild(a);
      }
      // team orders are paid in full
      if (full) {
        const pb = bd.querySelector('.payBox');
        if (pb) {
          pb.querySelectorAll('[data-paym="mo"],[data-paym="dep"]').forEach(x => x.remove());
          const cmp = pb.querySelector('.tzCmp'); if (cmp) cmp.classList.remove('three');
          const p = document.createElement('p'); p.className = 'tzFine'; p.textContent = `${tm.label.replace(/ price$/i, '')} orders are paid in full. Sales tax is added to your order.`; pb.appendChild(p);
        }
        const po = br.querySelector('#placeOrder'); if (po && !/tax/.test(po.textContent)) po.textContent += ' + tax';
      }
    } catch (e) {}
  };

  /* ---------- the code box: anything that isn't an ESCN- gift card or referral code is checked as a team code ---------- */
  document.addEventListener('click', async e => {
    const del = e.target.closest && e.target.closest('[data-teamdel]');
    if (del) { e.preventDefault(); e.stopImmediatePropagation(); delete S.team; keep(); again(); return; }
    const t = e.target.closest && e.target.closest('[data-mxapply]'); if (!t) return;
    const inp = document.getElementById('mxCodeIn'), code = String(inp && inp.value || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (!code || /^ESCN-/.test(code)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const wrap = t.closest('.mxCodes'), err = wrap && wrap.querySelector('.mxErr'), say = m => { if (err) err.textContent = m; };
    if (team() && team().code === code.replace(/-/g, '')) { say('That code is already applied'); return; }
    let j = null; t.disabled = true;
    try {
      const r = await fetch('/api/team?code=' + encodeURIComponent(code), { credentials: 'same-origin' });
      if (r.ok) j = await r.json(); else if (r.status !== 404) throw new Error('http_' + r.status);
    } catch (x) { t.disabled = false; say('That code can’t be checked right now. Try again in a moment'); return; }
    t.disabled = false;
    if (!j || !j.code || !j.prices) { say('That doesn’t look like an ESCN gift card or referral code'); return; }
    S.team = { code: String(j.code), label: String(j.label || 'Team price'), prices: j.prices, full: !!j.full, at: Date.now() };
    keep(); try { island(S.team.label + ' applied', 'buy'); } catch (x) {} again();
  }, true);

  /* ---------- the order: the code and what it took off are saved with it and printed on its documents ---------- */
  if (typeof PAY !== 'undefined') {
    const _ex = PAY._extra;
    PAY._extra = function () {
      const x = _ex ? _ex.apply(this, arguments) : {};
      try { const tm = team(), I = tm ? info(S.cart) : null;
        if (I && I.cut) { x.team = { code: tm.code, label: tm.label, cut: I.cut, boards: I.boards }; setTimeout(() => { delete S.team; keep(); }, 0); } } catch (e) {}
      return x;
    };
  }
  if (typeof totLines === 'function') {
    const _tl = totLines;
    totLines = function (o) {
      const L = _tl.apply(this, arguments); if (!o || !o.team || !o.team.cut) return L;
      const i = L.findIndex(l => typeof l === 'string' && /^TOTAL/.test(l)), row = lr(`${o.team.code} team price`, '-' + m2(o.team.cut));
      if (i >= 0) L.splice(i, 0, row); else L.push(row);
      return L;
    };
  }
})();
