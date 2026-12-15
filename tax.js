/* Sales tax. The shop is in Newport Beach, California, and charges the Newport Beach rate on every order.
   Taxed: boards, add-ons, artwork, apparel and goods, after member savings, team prices, quotes and referral credit.
   Not taxed: shipping and freight, and gift cards (tax is charged when a gift card is spent, on what it buys).
   Tax is rounded to the whole dollar, like every other price on the site. To change the rate, edit RATE and
   RATE_LABEL below; each order saves its own tax amount, so the emails need no change. */
(function () {
  if (typeof bagTotals !== 'function' || typeof bagRender !== 'function') return;
  const RATE = 0.0775, RATE_LABEL = '7.75%', PLACE = 'Newport Beach, CA';

  const taxable = (keys, T) => {
    let gifts = 0, ref = 0;
    try { keys.forEach(k => { if (String(k).startsWith('gift-')) { const p = pOf(k); if (p) gifts += netOf(p); } }); } catch (e) {}
    try { if (keys.some(k => BY[k])) (S.codes || []).forEach(c => { if (c && c.kind === 'ref') ref += +c.amt || 0; }); } catch (e) {}
    return Math.max(0, (T.sub || 0) - gifts - (T.teamCut || 0) - ref);
  };
  const _bt = bagTotals;
  bagTotals = function (keys) {
    const T = _bt.apply(this, arguments);
    if (!T || !Array.isArray(keys)) return T;
    const tax = Math.round(taxable(keys, T) * RATE);
    return tax > 0 ? Object.assign({}, T, { tax, taxRate: RATE, total: T.total + tax }) : T;
  };

  /* ---------- bag: a Sales tax row above the total ---------- */
  const _bag = bagRender;
  bagRender = function (hd, bd, br) {
    _bag.apply(this, arguments);
    try {
      if (!S.cart || !S.cart.length) return;
      const T = bagTotals(S.cart); if (!T.tax) return;
      const tot = [...bd.querySelectorAll('.row')].find(r => { const g = r.querySelector('.grow'); return g && /^Total/.test(g.textContent.trim()); });
      if (!tot) return;
      const r = document.createElement('div'); r.className = 'row';
      r.innerHTML = `<div class="grow">Sales tax<small>${PLACE} · ${RATE_LABEL} · not charged on shipping</small></div><span class="val num">${money(T.tax)}</span>`;
      tot.before(r);
      const v = tot.querySelector('b.num'); if (v) v.textContent = money(T.total);
    } catch (e) {}
  };

  /* ---------- order documents ---------- */
  if (typeof totLines === 'function') {
    const _tl = totLines;
    totLines = function (o) {
      const L = _tl.apply(this, arguments); if (!o || !o.tax) return L;
      const i = L.findIndex(l => typeof l === 'string' && /^TOTAL/.test(l)), row = lr(`Sales tax ${RATE_LABEL}`, m2(o.tax));
      if (i >= 0) L.splice(i, 0, row); else L.push(row);
      return L;
    };
  }
})();
