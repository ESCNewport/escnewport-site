/* Owner: shaper files for a board (outline, rocker and deck lines as DXF in inches, plus a station table CSV),
   zipped for Shape3d or any CAD program. Built from the exact design on the order or design request. */
(function () {
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = crcT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {
    const parts = [], cen = []; let off = 0;
    for (const [name, text] of files) {
      const data = new TextEncoder().encode(text), nm = new TextEncoder().encode(name), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true);
      parts.push(new Uint8Array(h.buffer), nm, data);
      const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      cen.push(new Uint8Array(c.buffer), nm); off += 30 + nm.length + data.length;
    }
    const sz = cen.reduce((a, x) => a + x.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, sz, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...cen, new Uint8Array(e.buffer)], { type: 'application/zip' });
  }
  const f3 = v => (+v).toFixed(3);
  function measure(b) {
    const prof = outline(b), len = b.len, st = [];
    for (let x = 0; x <= len + 1e-6; x += 0.5) { const xx = Math.min(Math.max(x, 0.01), len - 0.01); st.push({ x: +x.toFixed(2), w: prof.at(xx) || 0, r: rockerAt(b, xx), t: thickAt(b, xx) }); }
    const at = x => { const xx = Math.min(Math.max(x, 0.01), len - 0.01); return prof.at(xx) || 0; };
    const wp = st.reduce((a, s) => s.w > a.w ? s : a, st[0]), tk = st.reduce((a, s) => s.t > a.t ? s : a, st[0]);
    return { len, st, wide: wp, thick: tk, n12: at(12), t12: at(len - 12), nr: rockerAt(b, 0.01), tr: rockerAt(b, len - 0.01) };
  }
  function dxf(m) {
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '1', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '3',
      ...['OUTLINE', 'ROCKER', 'DECK'].flatMap((n, i) => ['0', 'LAYER', '2', n, '70', '0', '62', String([1, 5, 3][i]), '6', 'CONTINUOUS']), '0', 'ENDTAB', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES'];
    const poly = (layer, pts, closed) => { out.push('0', 'POLYLINE', '8', layer, '66', '1', '70', closed ? '1' : '0', '10', '0', '20', '0', '30', '0'); pts.forEach(([x, y]) => out.push('0', 'VERTEX', '8', layer, '10', f3(x), '20', f3(y), '30', '0')); out.push('0', 'SEQEND', '8', layer); };
    // plan view: nose at x=0, tail at x=length, centerline y=0
    const R = m.st.map(s => [s.x, s.w / 2]), L = m.st.slice().reverse().map(s => [s.x, -s.w / 2]);
    poly('OUTLINE', R.concat(L), true);
    // side view drawn 12" below the outline: bottom rocker and deck line
    const off = -(m.wide.w / 2 + 12);
    poly('ROCKER', m.st.map(s => [s.x, off + s.r]), false);
    poly('DECK', m.st.map(s => [s.x, off + s.r + s.t]), false);
    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\r\n');
  }
  function csv(m, sp) {
    const rows = [['station_in_from_nose', 'width_in', 'bottom_rocker_in', 'thickness_in', 'deck_height_in']].concat(m.st.map(s => [s.x, f3(s.w), f3(s.r), f3(s.t), f3(s.r + s.t)]));
    return `# ESCN Surfboards shaper file · ${sp.name}${sp.no ? ' · order SO-' + sp.no : ''}\n# Length ${f3(m.len)} in · wide point ${f3(m.wide.w)} in at ${m.wide.x} in from nose · N12 ${f3(m.n12)} · T12 ${f3(m.t12)} · max thickness ${f3(m.thick.t)} in at ${m.thick.x} in · nose rocker ${f3(m.nr)} · tail rocker ${f3(m.tr)}\n` + rows.map(r => r.join(',')).join('\n') + '\n';
  }
  async function make(sn, label) {
    const b0 = BY[sn.id]; if (!b0) throw new Error('unknown board');
    const m = withCfg(sn, b => measure(custB(sizedB(BY[sn.id]))));
    const spec = withCfg(sn, b => { try { return specLines(buildSpec(BY[sn.id])).join('\n'); } catch (e) { return ''; } });
    const base = `${label.replace(/[^A-Za-z0-9._-]+/g, '-')}`;
    const readme = `ESCN Surfboards · shaper files · ${label}\n\n${base}-outline.dxf\n  Inches. Layer OUTLINE: full plan shape, nose at X=0, tail at X=length, centerline Y=0.\n  Layers ROCKER and DECK: side profile (bottom rocker and deck line), drawn below the outline.\n  In Shape3d X, import the DXF as a reference curve for the outline and profile, then fit your curves to it.\n  (Which imports your Shape3d licence allows depends on the version; check File > Import.)\n${base}-stations.csv\n  Width, bottom rocker and thickness every 1/2 inch from the nose, plus N12, T12, wide point and rocker.\n\nThe outline is the plan shape up to the tail block; tail cut-outs (swallow, wings, bumps), rails, bottom contours and fin placement are in the specs below and in the work order.\n\n${spec}\n`;
    return zip([[`${base}-outline.dxf`, dxf(m)], [`${base}-stations.csv`, csv(m, { name: label, no: sn.no })], [`${base}-README.txt`, readme]]);
  }
  window.ESCN_shaperZip = make;
  // iPhone and iPad browsers other than Safari fail to save a file the page builds itself, so there the file is
  // parked on the server for a few minutes and opened as an ordinary download link.
  const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const viaLink = async (blob, name) => {
    const r = await fetch('/api/dl?name=' + encodeURIComponent(name), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream' }, body: blob });
    if (!r.ok) throw new Error('dl_' + r.status);
    location.href = (await r.json()).url;
  };
  const save = async (blob, name) => {
    if (IOS) { try { await viaLink(blob, name); return; } catch (e) {} }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1000);
  };
  document.addEventListener('click', async e => {
    const t = e.target.closest && e.target.closest('[data-shaperfile],[data-shaperdesign]'); if (!t) return;
    e.preventDefault(); e.stopPropagation();
    try {
      if (t.hasAttribute('data-shaperfile')) {
        const [no, i] = t.getAttribute('data-shaperfile').split(':'), o = (window._shopOrders || []).find(x => x.no === no), it = o && (o.items || [])[+i];
        if (!it || !it.cfg) return island('This order has no design data');
        const label = `SO-${no}-${it.name}`; await save(await make({ id: it.id, cfg: it.cfg, no }, label), label + '-shaper.zip');
      } else {
        const code = t.getAttribute('data-shaperdesign'), d = await designFromCode(code);
        if (!d || !BY[d.id]) return island('Could not open that design');
        const label = `${BY[d.id].name}-${code}`; await save(await make({ id: d.id, cfg: { cst: d.cst, ord: d.ord } }, label), label + '-shaper.zip');
      }
      island(IOS ? 'Shaper file downloading · DXF + stations' : 'Shaper file saved · DXF + stations', 'buy');
    } catch (err) { island('Could not make the shaper file'); }
  }, true);
})();
