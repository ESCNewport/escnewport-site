/* Photo to art: the customer turns their own photo into ESCN-style deck or bottom art (AI), then places it like any artwork */
(function () {
  const STY = [['woodcut', 'Gold woodcut', 'Carved lines in green, cream and gold'], ['watercolor', 'Resin watercolor', 'Sea-glass washes, soft edges'], ['poster', 'Retro surf poster', '70s screen print, sun rays'], ['ink', 'Sumi ink', 'Black brush, one coral accent']];
  const shrink = (src, M, type, q) => new Promise((res, rej) => { const im = new Image(); im.onload = () => { const k = Math.min(1, M / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); res({ src: c.toDataURL(type, q), ar: c.width / c.height }); }; im.onerror = rej; im.src = src; });
  function open(id, sd) {
    const w = document.createElement('div');
    w.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);display:flex;align-items:flex-end;justify-content:center';
    w.innerHTML = `<div style="width:100%;max-width:560px;max-height:92vh;overflow:auto;background:#1b2e2a;color:#f3ead8;border-radius:22px 22px 0 0;padding:18px 18px 28px;font:16px/1.45 -apple-system,system-ui,sans-serif">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b style="font-size:19px">Photo to art · ${sd === 'deck' ? 'deck' : 'bottom'}</b><button data-x style="background:transparent;border:1px solid rgba(255,255,255,.3);color:inherit;border-radius:999px;padding:7px 14px;font-size:15px">Close</button></div>
      <div data-body><p style="opacity:.8;margin:0 0 12px">Your dog, your beach, your truck: pick a photo and a style, and we'll turn it into art for your ${esc(BY[id].name)}.</p>
      <label data-pick style="display:grid;place-items:center;min-height:120px;border:1.5px dashed rgba(255,255,255,.35);border-radius:16px;margin-bottom:12px;cursor:pointer;text-align:center;padding:10px"><span data-ph>📷 Choose a photo</span><input type="file" accept="image/*" hidden></label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px">${STY.map(([k, t, d], i) => `<button data-sty="${k}" style="text-align:left;padding:10px 12px;border-radius:14px;border:1.5px solid ${i ? 'rgba(255,255,255,.18)' : '#e0b25a'};background:rgba(0,0,0,.2);color:inherit;font:inherit"><b style="display:block;font-size:15px">${t}</b><small style="opacity:.7">${d}</small></button>`).join('')}</div>
      <label style="display:flex;gap:10px;align-items:flex-start;font-size:14px;margin-bottom:12px"><input data-own type="checkbox" style="width:20px;height:20px;margin-top:1px"><span>This is my photo, or I have permission to use it.</span></label>
      <p data-err style="color:#ffb4a0;margin:0 0 10px;display:none"></p>
      <button data-make style="width:100%;padding:14px;border:0;border-radius:999px;background:#d9893f;color:#1b1209;font:700 17px -apple-system,system-ui,sans-serif">Make my art</button>
      <p style="font-size:12px;opacity:.6;margin:10px 2px 0">Made with AI. The ESCN shop reviews all artwork before shaping, and the usual artwork fee applies.</p></div></div>`;
    w.addEventListener('click', e => { if (e.target === w || (e.target.hasAttribute && e.target.hasAttribute('data-x'))) w.remove(); });
    document.body.appendChild(w);
    let photo = '', style = 'woodcut';
    const err = w.querySelector('[data-err]'), say = m => { err.textContent = m; err.style.display = 'block'; };
    w.querySelector('[data-pick] input').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      const fr = new FileReader(); fr.onload = async () => { try { const r = await shrink(fr.result, 1024, 'image/jpeg', 0.85); photo = r.src; w.querySelector('[data-ph]').innerHTML = `<img src="${photo}" alt="" style="max-height:180px;max-width:100%;border-radius:12px">`; err.style.display = 'none'; } catch (x) { say('That file could not be read as a photo.'); } }; fr.readAsDataURL(f);
    });
    w.querySelectorAll('[data-sty]').forEach(b => b.addEventListener('click', () => { style = b.getAttribute('data-sty'); w.querySelectorAll('[data-sty]').forEach(x => x.style.borderColor = x === b ? '#e0b25a' : 'rgba(255,255,255,.18)'); }));
    const make = async btn => {
      if (!photo) return say('Choose a photo first.');
      if (!w.querySelector('[data-own]') || !w.querySelector('[data-own]').checked) return say('Please confirm the photo is yours to use.');
      err.style.display = 'none'; btn.disabled = true; btn.textContent = 'Painting… about 20 seconds';
      try {
        const r = await fetch('/api/art', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ img: photo, style, own: true }) });
        if (!r.ok) throw new Error(r.status === 429 ? 'That’s a lot of art for one day. Try again tomorrow.' : r.status === 503 ? 'Photo to art isn’t switched on yet. Upload your own artwork instead.' : 'Couldn’t make art from that photo. Try another photo or style.');
        const j = await r.json();
        const body = w.querySelector('[data-body]');
        body.innerHTML = `<img src="${j.img}" alt="Your new artwork" style="width:100%;border-radius:16px;display:block;margin-bottom:12px">
          <button data-use style="width:100%;padding:14px;border:0;border-radius:999px;background:#d9893f;color:#1b1209;font:700 17px -apple-system,system-ui,sans-serif">Put it on my ${sd === 'deck' ? 'deck' : 'bottom'}</button>
          <button data-again style="width:100%;margin-top:10px;padding:12px;border-radius:999px;border:1px solid rgba(255,255,255,.3);background:transparent;color:inherit;font:600 15px -apple-system,system-ui,sans-serif">Try another style</button>`;
        body.querySelector('[data-again]').addEventListener('click', () => { w.remove(); open(id, sd); });
        body.querySelector('[data-use]').addEventListener('click', async () => {
          const s2 = await shrink(j.img, 900, 'image/webp', 0.86);
          const c = S.cst[id] || (S.cst[id] = {}); c.art = c.art || {};
          c.art[sd] = { src: s2.src, ar: s2.ar, t: sd === 'deck' ? .45 : .5, u: 0, s: 1, ai: { id: j.id, style } };
          window._dside = sd; window._lgSel = sd === 'deck' ? 'ad' : 'ab';
          try { save(); renderSheet(); refresh(); } catch (x) {}
          w.remove(); island('Artwork added · drag it to place it', 'buy');
        });
      } catch (e2) { btn.disabled = false; btn.textContent = 'Make my art'; say(e2.message); }
    };
    w.querySelector('[data-make]').addEventListener('click', e => make(e.currentTarget));
  }
  window.ESCN_openPhotoArt = open;
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-aiart]'); if (!b) return; e.preventDefault(); e.stopPropagation(); const [id, sd] = b.getAttribute('data-aiart').split(':'); if (BY[id]) open(id, sd); }, true);
})();
