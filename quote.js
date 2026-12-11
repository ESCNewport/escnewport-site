/* Quotes. Owner: price a customer's design request and email it with Reserve / Pay in full / Monthly buttons.
   Customer: those buttons open escnewport.com with the exact design in the bag at the quoted price. */
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = n => '$' + Math.round(n).toLocaleString('en-US');
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- customer: quoted price in the bag ---------- */
  const _bt = bagTotals;
  bagTotals = function (keys) {
    const T = _bt.apply(this, arguments), Q = S.quote;
    if (!Q || !Array.isArray(keys) || !keys.includes(Q.board) || !BY[Q.board]) return T;
    const adj = Q.price - _bt([Q.board]).sub;
    return adj ? Object.assign({}, T, { sub: T.sub + adj, total: T.total + adj, quoteAdj: adj }) : T;
  };
  const _bag = bagRender;
  bagRender = function (hd, bd, br) {
    _bag.apply(this, arguments);
    const Q = S.quote; if (!Q) return;
    if (!S.cart.includes(Q.board)) { delete S.quote; try { save(); } catch (e) {} return; }
    try {
      const T = bagTotals(S.cart), adj = T.quoteAdj || 0;
      const top = document.createElement('div'); top.className = 'group'; top.style.marginBottom = '12px';
      top.innerHTML = `<div class="row"><div class="grow"><b style="color:var(--accent)">Your ESCN quote</b><small>${esc(Q.name)} · ${usd(Q.price)} for the board, as quoted by the shop</small></div></div>`;
      bd.prepend(top);
      const rows = [...bd.querySelectorAll('.row')];
      const tot = rows.find(r => { const g = r.querySelector('.grow'); return g && g.textContent.trim() === 'Total'; });
      if (tot) { const v = tot.querySelector('b.num'); if (v) v.textContent = money(T.total); }
      const ship = rows.find(r => { const g = r.querySelector('.grow'); return g && /^Shipping/.test(g.textContent.trim()); });
      if (ship && adj) { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<div class="grow">ESCN quote adjustment</div><span class="val num">${adj > 0 ? '+' : '−'}${money(Math.abs(adj))}</span>`; ship.before(r); }
    } catch (e) {}
  };
  // tell the shop when a quoted design is ordered (also stops the reminder)
  document.addEventListener('click', e => {
    if (!e.target.closest || !e.target.closest('#placeOrder')) return;
    const Q = S.quote; if (!Q || !S.cart.includes(Q.board)) return;
    const pay = (typeof PAY !== 'undefined' && PAY.mode) || 'full';
    setTimeout(() => {
      const o = (S.orders || [])[(S.orders || []).length - 1];
      fetch('/api/quote-ordered', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q: Q.q, t: Q.t, pay, no: o && o.no }) }).catch(() => {});
      delete S.quote; try { save(); } catch (e) {}
    }, 60);
  }, true);

  // landing from a quote email: ?q=ID&t=SIG&pay=dep|full|mo
  (async () => {
    const P = new URLSearchParams(location.search), q = P.get('q'), t = P.get('t'), pay = P.get('pay') || 'dep';
    if (!q || !t) return;
    try {
      const r = await fetch('/api/quote-view?q=' + encodeURIComponent(q) + '&t=' + encodeURIComponent(t), { credentials: 'same-origin' });
      if (!r.ok) { island('That quote link has expired. Reply to our email and we’ll send a new one.'); return; }
      const j = await r.json();
      let d = null;
      for (let i = 0; i < 30 && !d; i++) { try { d = await designFromCode(j.code); } catch (e) {} if (!d) await sleep(250); }
      if (!d || !BY[d.id]) { island('Could not open that design. Reply to our email and we’ll help.'); return; }
      S.cst[d.id] = JSON.parse(JSON.stringify(d.cst || {})); if (d.ord) S.ord[d.id] = d.ord; else delete S.ord[d.id]; S.sel[d.id] = (d.sel || []).slice();
      if (!S.cart.includes(d.id)) S.cart.push(d.id);
      S.quote = { q, t, board: d.id, price: j.price, name: j.design };
      if (typeof PAY !== 'undefined' && PAY.set) PAY.set(['dep', 'full', 'mo'].includes(pay) ? pay : 'dep');
      save(); history.replaceState(null, '', '/'); refresh(); openSheet('bag');
    } catch (e) {}
  })();

  /* ---------- owner: "Send quote" inside the Designs list ---------- */
  async function suggested(code) {
    try { const d = await designFromCode(code); if (!d || !BY[d.id]) return null; return withCfg({ id: d.id, cfg: { cst: d.cst, ord: d.ord } }, b => ({ price: Math.round(boardTotal(b)), ship: (() => { const k = S.pickup; S.pickup = false; try { return shipBoard(b); } finally { S.pickup = k; } })() })); } catch (e) { return null; }
  }
  const field = 'width:100%;box-sizing:border-box;margin:4px 0 10px;padding:11px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(0,0,0,.25);color:inherit;font:16px -apple-system,system-ui,sans-serif';
  document.addEventListener('click', async e => {
    const b = e.target.closest && e.target.closest('[data-quote]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const id = b.getAttribute('data-quote'), code = b.getAttribute('data-code'), box = b.closest('[data-req]').querySelector('[data-qform]');
    if (box.innerHTML) { box.innerHTML = ''; return; }
    box.innerHTML = `<div style="margin-top:10px;padding:12px;border-radius:12px;background:rgba(0,0,0,.2)"><label style="font-size:14px;opacity:.8">Board price (shipping $85 is added)<input data-price type="number" inputmode="numeric" min="50" step="5" style="${field}" placeholder="Working it out…"></label><label style="font-size:14px;opacity:.8">Shipping<select data-qship style="${field}"><option value="85">$85 · under 7′</option><option value="125">$125 · 7′ to 8′11″</option><option value="195">$195 · 9′ and over</option><option value="0">Free · pick up at the shop</option></select></label><label style="font-size:14px;opacity:.8">Note to the customer (optional)<textarea data-qnote rows="3" maxlength="2000" style="${field}" placeholder="Love it. Koa’s name in gold leaf by the fin is included."></textarea></label><p data-qerr style="color:#ffb4a0;margin:0 0 8px;display:none"></p><button data-qsend style="width:100%;padding:12px;border:0;border-radius:999px;background:#d9893f;color:#1b1209;font:700 16px -apple-system,system-ui,sans-serif">Email quote</button><p style="font-size:12px;opacity:.65;margin:8px 2px 0">They get Reserve ($250 today, $500 on boards over $2,500), Pay in full and Monthly buttons. If they haven’t ordered in 5 days, one reminder goes out automatically.</p></div>`;
    const pr = box.querySelector('[data-price]');
    if (code) suggested(code).then(v => { if (v && !pr.value) pr.value = v.price; if (v) box.querySelector('[data-qship]').value = String(v.ship); pr.placeholder = v ? '' : 'Enter a price'; }); else pr.placeholder = 'Enter a price';
    box.querySelector('[data-qsend]').addEventListener('click', async ev => {
      const btn = ev.currentTarget, err = box.querySelector('[data-qerr]'), price = Math.round(+pr.value);
      if (!(price >= 50)) { err.textContent = 'Enter the board price.'; err.style.display = 'block'; return; }
      btn.disabled = true; btn.textContent = 'Sending…';
      const r = await fetch('/api/quote', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, price, ship: +box.querySelector('[data-qship]').value, note: box.querySelector('[data-qnote]').value.trim() }) }).catch(() => null);
      if (r && r.ok) { box.innerHTML = `<p style="color:#9be29b;font-weight:600;margin:10px 0 0">✓ Quote for ${usd(price)} emailed.</p>`; b.textContent = 'Send new quote'; }
      else { btn.disabled = false; btn.textContent = 'Email quote'; err.textContent = 'Could not send. Try again.'; err.style.display = 'block'; }
    });
  }, true);
})();
