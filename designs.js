/* Designs: notes on saved board designs, "Send to ESCN" (emails the shop the design, specs and notes),
   and the owner's "Designs" list of everything customers have sent. */
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const okEmail = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v || '');
  const find = k => (S.saved || []).find(x => x.key === k);
  const persist = () => { try { save(); } catch (e) {} try { refresh(); } catch (e) {} };

  // picture of the design (deck and bottom) for the email
  async function designPNG(d) {
    const cfg = { id: d.id, cfg: { cst: d.cst, ord: d.ord } };
    const sv = [withCfg(cfg, b => boardSVG(custB(sizedB(b)), { cust: true })), withCfg(cfg, b => boardSVG(custB(sizedB(b)), { cust: true, bottom: true }))];
    const cache = {};
    const toData = async u => cache[u] || (cache[u] = await new Promise(async r => { const bl = await (await fetch(u)).blob(); const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(bl); }));
    const one = async svg => {
      for (const m of [...svg.matchAll(/href="(blob:[^"]+)"/g)]) { try { svg = svg.split(m[1]).join(await toData(m[1])); } catch (e) {} }
      const vb = (/viewBox="([^"]+)"/.exec(svg) || [, '0 0 100 300'])[1].trim().split(/[\s,]+/).map(Number);
      svg = svg.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"');
      const img = new Image(); img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })); await img.decode(); return { img, vb };
    };
    const A = await one(sv[0]), B = await one(sv[1]), H = 720, wa = H * A.vb[2] / A.vb[3], wb = H * B.vb[2] / B.vb[3];
    const c = document.createElement('canvas'); c.width = Math.round(wa + wb + 110); c.height = H + 50; const x = c.getContext('2d');
    x.fillStyle = '#e1f1eb'; x.fillRect(0, 0, c.width, c.height); x.drawImage(A.img, 35, 25, wa, H); x.drawImage(B.img, 75 + wa, 25, wb, H);
    return c.toDataURL('image/jpeg', 0.86);
  }
  window.ESCN_designPNG = designPNG;

  function sheet(title, inner) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);display:flex;align-items:flex-end;justify-content:center';
    wrap.innerHTML = `<div style="width:100%;max-width:560px;max-height:90vh;overflow:auto;background:#1b2e2a;color:#f3ead8;border-radius:22px 22px 0 0;padding:18px 18px 28px;font:16px/1.45 -apple-system,system-ui,sans-serif"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b style="font-size:19px">${title}</b><button data-x style="background:transparent;border:1px solid rgba(255,255,255,.3);color:inherit;border-radius:999px;padding:7px 14px;font-size:15px">Close</button></div><div data-body>${inner}</div></div>`;
    wrap.addEventListener('click', e => { if (e.target === wrap || (e.target.hasAttribute && e.target.hasAttribute('data-x'))) wrap.remove(); });
    document.body.appendChild(wrap);
    return wrap;
  }
  const field = 'width:100%;box-sizing:border-box;margin:4px 0 12px;padding:12px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(0,0,0,.25);color:inherit;font:16px -apple-system,system-ui,sans-serif';
  const btn = 'width:100%;padding:14px;border:0;border-radius:999px;background:#d9893f;color:#1b1209;font:700 17px -apple-system,system-ui,sans-serif';
  const label = 'font-size:14px;opacity:.8';
  const PH = 'What do you want on it? A little more tail rocker, your dog’s name by the fin, a color like your old truck…';

  function notes(k) {
    const d = find(k); if (!d) return;
    const w = sheet('Notes · ' + esc(d.name), `<p style="${label};margin:0 0 6px">Anything the designer can’t show. Only you see these until you send the design to ESCN.</p><textarea data-n rows="6" maxlength="3000" style="${field}" placeholder="${esc(PH)}">${esc(d.note || '')}</textarea><button data-save style="${btn}">Save notes</button>`);
    const ta = w.querySelector('[data-n]'); setTimeout(() => ta.focus(), 50);
    w.querySelector('[data-save]').addEventListener('click', () => { d.note = ta.value.trim(); persist(); w.remove(); try { island('Notes saved'); } catch (e) {} });
  }

  async function send(k) {
    const d = find(k); if (!d) return;
    const cu = S.cprof || {}, em = cu.email || localStorage.getItem('escn_notify_email') || '';
    const w = sheet('Send to ESCN', `<div data-pic style="background:#e1f1eb;border-radius:14px;min-height:120px;display:grid;place-items:center;color:#50493a;margin-bottom:12px">Drawing your board…</div>
      <p style="margin:0 0 12px"><b>${esc(d.name)}</b><br><span style="${label}">${esc(BY[d.id] ? BY[d.id].name : '')} · the shop gets the picture, every spec and your notes</span></p>
      <label style="${label}">Your name<input data-name autocomplete="name" style="${field}" value="${esc(cu.name || '')}"></label>
      <label style="${label}">Email for our reply<input data-email type="email" inputmode="email" autocomplete="email" style="${field}" value="${esc(em)}" placeholder="you@example.com"></label>
      <label style="${label}">Notes for the shaper<textarea data-note rows="5" maxlength="3000" style="${field}" placeholder="${esc(PH)}">${esc(d.note || '')}</textarea></label>
      <p data-err style="color:#ffb4a0;margin:0 0 10px;display:none"></p>
      <button data-dsgo style="${btn}">Send to ESCN</button>
      <p style="${label};font-size:13px;margin:10px 2px 0">We reply by email with questions and a quote. Nothing is charged until you decide to order.</p>`);
    let img = '';
    designPNG(d).then(u => { img = u; const p = w.querySelector('[data-pic]'); if (p) p.innerHTML = `<img src="${u}" alt="" style="width:100%;border-radius:14px;display:block">`; }).catch(() => { const p = w.querySelector('[data-pic]'); if (p) p.style.display = 'none'; });
    const go = w.querySelector('[data-dsgo]'), err = w.querySelector('[data-err]');
    go.addEventListener('click', async () => {
      const name = w.querySelector('[data-name]').value.trim(), email = w.querySelector('[data-email]').value.trim(), note = w.querySelector('[data-note]').value.trim();
      if (!okEmail(email)) { err.textContent = 'Please enter an email so we can reply.'; err.style.display = 'block'; return; }
      err.style.display = 'none'; go.disabled = true; go.textContent = 'Sending…';
      d.note = note; S.cprof = Object.assign({}, S.cprof || {}, { name: name || (S.cprof || {}).name, email }); try { localStorage.setItem('escn_notify_email', email); } catch (e) {}
      try {
        if (!img) { try { img = await designPNG(d); } catch (e) {} }
        let code = ''; try { code = await designCode(d); } catch (e) {}
        let spec = ''; try { spec = withCfg({ id: d.id, cfg: { cst: d.cst, ord: d.ord } }, b => specLines(buildSpec(b)).join('\n')); } catch (e) {}
        const r = await fetch('/api/design-request', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, email, note, design: d.name, model: BY[d.id] ? BY[d.id].name : '', spec, code: /^D[A-Z0-9]{4,10}$/.test(code) ? code : '', img }) });
        if (!r.ok) throw new Error(r.status === 429 ? 'You’ve sent a lot today. Please try again tomorrow, or email info@escnewport.com.' : 'Could not send. Check your connection and try again.');
        d.sentAt = Date.now(); persist();
        w.querySelector('[data-body]').innerHTML = `<div style="text-align:center;padding:10px 4px 6px"><div style="font-size:42px">✓</div><p style="font-size:18px;margin:6px 0"><b>Sent to ESCN</b></p><p style="opacity:.85;margin:0 0 16px">We emailed a copy to ${esc(email)}. We’ll reply there with any questions and a quote.</p><button data-x style="${btn}">Done</button></div>`;
      } catch (e) { go.disabled = false; go.textContent = 'Send to ESCN'; err.textContent = e.message || 'Could not send.'; err.style.display = 'block'; }
    });
  }

  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('[data-dsnote],[data-dssend]'); if (!t) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (t.hasAttribute('data-dsnote')) notes(t.getAttribute('data-dsnote')); else send(t.getAttribute('data-dssend'));
  }, true);

  /* Owner: every design customers have sent */
  async function openList() {
    const w = sheet('Design requests', 'Loading…'), body = w.querySelector('[data-body]');
    try {
      const r = await fetch('/api/list?p=requests&order=at&dir=desc&limit=200', { credentials: 'same-origin' });
      if (!r.ok) throw new Error();
      const L = (await r.json()).docs;
      if (!L.length) { body.innerHTML = '<p style="opacity:.8">No designs yet. When a customer taps “Send to ESCN” on a saved design, it shows up here and in your info@ inbox.</p>'; return; }
      body.innerHTML = `<p style="opacity:.75;margin:0 0 12px">${L.length} design${L.length > 1 ? 's' : ''}, newest first.</p>` + L.map(({ id, data: d }) => `
        <div data-req style="border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:12px 14px;margin-bottom:12px">
          ${d.img ? `<img src="/d/${esc(id)}.jpg" alt="" loading="lazy" style="width:100%;border-radius:12px;display:block;margin-bottom:10px;background:#e1f1eb">` : ''}
          <div style="display:flex;justify-content:space-between;gap:10px"><b>${esc(d.design)}</b><span style="opacity:.6;white-space:nowrap">${new Date(d.at).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' })}</span></div>
          <div style="opacity:.8;font-size:14px">${esc(d.model)} · ${esc(d.name ? d.name + ' · ' : '')}${esc(d.email)}</div>
          ${d.note ? `<p style="white-space:pre-wrap;background:rgba(0,0,0,.2);border-radius:10px;padding:10px 12px;margin:10px 0">${esc(d.note)}</p>` : '<p style="opacity:.6;margin:8px 0">No notes.</p>'}
          ${d.ordered ? `<div style="color:#9be29b;font-weight:600;margin:0 0 8px">✓ Ordered${d.quote ? ' at $' + Math.round(d.quote.price).toLocaleString('en-US') : ''} · ${new Date(d.ordered.at).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' })}</div>` : d.quote ? `<div style="color:#e0b25a;font-weight:600;margin:0 0 8px">Quoted $${Math.round(d.quote.price).toLocaleString('en-US')} · ${new Date(d.quote.sentAt).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' })}${d.reminded ? ' · reminder sent' : ''}${d.noRemind ? ' · reminders off' : ''}</div>` : ''}
          <div style="display:flex;gap:8px;flex-wrap:wrap">${d.ordered ? '' : `<button data-quote="${esc(id)}" data-code="${esc(d.code || '')}" style="flex-basis:100%;padding:10px;border-radius:999px;border:0;background:#e0b25a;color:#1b1209;font:700 15px -apple-system,system-ui,sans-serif">${d.quote ? 'Send new quote' : 'Send quote'}</button>`}${d.code ? `<button data-shaperdesign="${esc(d.code)}" style="flex-basis:100%;padding:10px;border-radius:999px;border:1px solid rgba(224,178,90,.6);background:transparent;color:#e0b25a;font:600 15px -apple-system,system-ui,sans-serif">⬇ Shaper file (DXF + stations)</button>` : ''}${d.code ? `<a href="/?d=${esc(d.code)}#d=${esc(d.code)}" style="flex:1;text-align:center;padding:10px;border-radius:999px;border:1px solid rgba(255,255,255,.3);color:inherit;text-decoration:none">Open design</a>` : ''}<a href="mailto:${esc(d.email)}?subject=${encodeURIComponent('Your ESCN ' + d.design)}" style="flex:1;text-align:center;padding:10px;border-radius:999px;background:#d9893f;color:#1b1209;font-weight:700;text-decoration:none">Reply</a></div><div data-qform></div>
        </div>`).join('');
    } catch (e) { body.innerHTML = '<p>Only the signed-in owner can see design requests.</p>'; }
  }
  window.ESCN_openDesigns = openList;
  const tryHash = () => { if (location.hash === '#designs') fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).then(m => { if (m && m.owner) openList(); else alert('Sign in as the owner first to see design requests.'); }).catch(() => {}); };
  window.addEventListener('hashchange', tryHash); setTimeout(tryHash, 1500);
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-designslist]'); if (b) { e.preventDefault(); e.stopPropagation(); openList(); } }, true);
})();
