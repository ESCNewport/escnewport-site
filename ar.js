/* AR: build a life-size 3D model (USDZ) of the customer's exact board in the browser and open it in
   iPhone AR Quick Look, so they can see it standing in their room before ordering. */
(function () {
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = crcT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  // USDZ = uncompressed zip whose file data starts on 64-byte boundaries
  function usdz(files) {
    const parts = [], cen = []; let off = 0;
    for (const [name, data] of files) {
      const nm = new TextEncoder().encode(name), crc = crc32(data);
      const hdr = 30 + nm.length, pad = (64 - ((off + hdr + 4) % 64)) % 64, extra = 4 + pad;
      const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true); h.setUint16(28, extra, true);
      const ex = new Uint8Array(extra); new DataView(ex.buffer).setUint16(0, 0x1986, true); new DataView(ex.buffer).setUint16(2, pad, true);
      parts.push(new Uint8Array(h.buffer), nm, ex, data);
      const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      cen.push(new Uint8Array(c.buffer), nm);
      off += 30 + nm.length + extra + data.length;
    }
    const csz = cen.reduce((a, x) => a + x.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csz, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...cen, new Uint8Array(e.buffer)], { type: 'model/vnd.usdz+zip' });
  }
  // board side as a JPEG texture, cropped to the drawing area; returns {bytes, vb}
  async function sideTex(b, bottom) {
    let svg = boardSVG(b, { cust: true, bottom });
    for (const m of [...svg.matchAll(/href="(blob:[^"]+)"/g)]) { try { const bl = await (await fetch(m[1])).blob(); const d = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(bl); }); svg = svg.split(m[1]).join(d); } catch (e) {} }
    const vb = (/viewBox="([^"]+)"/.exec(svg) || [, '0 0 120 300'])[1].trim().split(/[\s,]+/).map(Number);
    svg = svg.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"');
    const img = new Image(); img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })); await img.decode();
    const H = 2048, W = Math.round(H * vb[2] / vb[3]), c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.fillStyle = '#f3ead8'; x.fillRect(0, 0, W, H); x.drawImage(img, 0, 0, W, H);
    const bl = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
    return { bytes: new Uint8Array(await bl.arrayBuffer()), vb };
  }
  function meshUSDA(b) {
    const prof = outline(b), len = b.len, N = 90, M = 28, k = 284 / len;
    const pts = [], stD = [], stB = [], fD = [], fB = [];
    const vb = [0, 0, 120, 300];
    // cross-section: boxy rails, domed deck, flatter bottom
    for (let i = 0; i <= N; i++) {
      const s = i / N, xx = len * (0.5 - 0.5 * Math.cos(Math.PI * s)), x = Math.min(Math.max(xx, 0.02), len - 0.02);
      const hw = Math.max(0.05, (prof.at(x) || 0) / 2), t = thickAt(b, x), z0 = rockerAt(b, x);
      for (let j = 0; j < M; j++) {
        const u = (j / M) * 2 * Math.PI, cu = Math.cos(u), su = Math.sin(u);
        const y = hw * Math.sign(cu) * Math.pow(Math.abs(cu), 0.55);
        const z = z0 + (su >= 0 ? t * (0.38 + 0.62 * Math.pow(su, 0.7)) : t * 0.38 * (1 - Math.pow(-su, 1.6)));
        pts.push([y, z, x - len / 2]);
        stD.push([(60 + y * k) / vb[2], 1 - (8 + x * k) / vb[3]]);
        stB.push([(60 - y * k) / vb[2], 1 - (8 + x * k) / vb[3]]);
      }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
      const a = i * M + j, b2 = i * M + (j + 1) % M, c = (i + 1) * M + (j + 1) % M, d = (i + 1) * M + j;
      const mid = ((j + 0.5) / M) * 2 * Math.PI;
      (Math.sin(mid) >= 0 ? fD : fB).push([a, d, c, b2]);
    }
    const f = a => a.map(p => `(${p.map(v => +v.toFixed(4)).join(', ')})`).join(', ');
    const mesh = (name, faces, st, mat) => {
      const fv = faces.flat(), stFV = fv.map(i => st[i]);
      return `    def Mesh "${name}"
    {
        int[] faceVertexCounts = [${faces.map(() => 4).join(', ')}]
        int[] faceVertexIndices = [${fv.join(', ')}]
        point3f[] points = [${f(pts)}]
        texCoord2f[] primvars:st = [${f(stFV)}] (interpolation = "faceVarying")
        uniform token subdivisionScheme = "none"
        rel material:binding = </Board/Looks/${mat}>
    }`;
    };
    const look = (name, file) => `        def Material "${name}"
        {
            token outputs:surface.connect = </Board/Looks/${name}/PBR.outputs:surface>

            def Shader "PBR"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor.connect = </Board/Looks/${name}/Tex.outputs:rgb>
                float inputs:roughness = 0.28
                float inputs:clearcoat = 1
                float inputs:clearcoatRoughness = 0.05
                token outputs:surface
            }

            def Shader "St"
            {
                uniform token info:id = "UsdPrimvarReader_float2"
                token inputs:varname = "st"
                float2 outputs:result
            }

            def Shader "Tex"
            {
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @${file}@
                token inputs:sourceColorSpace = "sRGB"
                float2 inputs:st.connect = </Board/Looks/${name}/St.outputs:result>
                token inputs:wrapS = "clamp"
                token inputs:wrapT = "clamp"
                float3 outputs:rgb
            }
        }`;
    return { make: (vbD, vbB) => {
      // re-normalise texture coordinates to each side's real viewBox
      const fix = (st, v) => st.map(([u, w]) => [u * 120 / v[2] - v[0] / v[2], 1 - ((1 - w) * 300 - v[1]) / v[3]]);
      return `#usda 1.0
(
    defaultPrim = "Board"
    metersPerUnit = 0.0254
    upAxis = "Y"
)
def Xform "Board" (
    kind = "component"
)
{
    float3 xformOp:rotateXYZ = (90, 0, 0)
    float3 xformOp:translate = (0, ${(len / 2).toFixed(2)}, 0)
    uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:rotateXYZ"]
${mesh('Deck', fD, fix(stD, vbD), 'DeckLook')}
${mesh('Bottom', fB, fix(stB, vbB), 'BottomLook')}
    def Scope "Looks"
    {
${look('DeckLook', 'deck.jpg')}
${look('BottomLook', 'bottom.jpg')}
    }
}
`; } };
  }
  async function buildUSDZ(id) {
    const b = custB(sizedB(BY[id]));
    const [D, B] = await Promise.all([sideTex(b, false), sideTex(b, true)]);
    const usda = meshUSDA(b).make(D.vb, B.vb);
    return usdz([['board.usda', new TextEncoder().encode(usda)], ['deck.jpg', D.bytes], ['bottom.jpg', B.bytes]]);
  }
  window.ESCN_buildUSDZ = buildUSDZ;
  // AR chip in the 3D studio. Safari only opens AR from a real tap on a ready link, so the model is
  // built in the background and the chip becomes an <a rel="ar"> pointing at it.
  const keyOf = id => JSON.stringify([S.cst[id] || {}, S.ord[id] || null]);
  const ready = {};   // id -> {key, url}
  async function prep(id, chip) {
    const k = keyOf(id); if (ready[id] && ready[id].key === k) return ready[id];
    if (chip) chip.textContent = 'AR…';
    const blob = await buildUSDZ(id), url = URL.createObjectURL(blob);
    if (ready[id] && ready[id].url) URL.revokeObjectURL(ready[id].url);
    ready[id] = { key: k, url, blob };
    if (chip) { chip.textContent = 'AR'; if (canAR) { chip.href = url + '#allowsContentScaling=0'; } }
    return ready[id];
  }
  const addChip = () => {
    document.querySelectorAll('.tz[role=dialog] .tzViews').forEach(v => {
      if (v.querySelector('[data-archip]')) return;
      const d = v.closest('.tz'), nm = (d.getAttribute('aria-label') || '').replace(/ design studio$/, '');
      const b = Object.values(BY).find(x => x && x.name === nm); if (!b) return;
      const c = document.createElement(canAR ? 'a' : 'button');
      c.setAttribute('data-archip', b.id); c.setAttribute('aria-label', 'See it life-size in your room (opens the camera)');
      if (canAR) { c.rel = 'ar'; c.href = '#'; const im = document.createElement('img'); im.alt = ''; im.style.cssText = 'width:0;height:0;position:absolute'; c.appendChild(im); }
      c.appendChild(document.createTextNode('AR'));
      c.style.cssText = 'font-weight:700;color:#e0b25a;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;padding:0 12px';
      v.appendChild(c);
      setTimeout(() => prep(b.id, c).catch(() => {}), 1200);
      c.addEventListener('click', async e => {
        const r = ready[b.id];
        if (canAR && r && r.key === keyOf(b.id)) { setTimeout(() => island('Point at the floor and move your phone slowly. Pinch or drag to place it.'), 400); return; }   // let Safari open AR
        e.preventDefault(); e.stopPropagation();
        island('Building your board in 3D…');
        try {
          const x = await prep(b.id, c);
          if (canAR) island('Ready · tap AR again to see it in your room', 'buy');
          else { const a = document.createElement('a'); a.href = URL.createObjectURL(x.blob); a.download = `${b.name}-ESCN.usdz`; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1000); island('Saved a 3D model. Open escnewport.com in Safari on an iPhone to see it in your room.'); }
        } catch (err) { island('Could not build the 3D view on this device'); }
      }, true);
    });
  };
  new MutationObserver(addChip).observe(document.documentElement, { childList: true, subtree: true });

  const canAR = (() => { try { return document.createElement('a').relList.supports('ar'); } catch (e) { return false; } })();
  document.addEventListener('click', async e => {
    const t = e.target.closest && e.target.closest('[data-arview]'); if (!t) return;
    e.preventDefault(); e.stopPropagation();
    const id = t.getAttribute('data-arview'); if (!BY[id]) return;
    const lbl = t.querySelector('small'), old = lbl ? lbl.textContent : '';
    if (lbl) lbl.textContent = 'Building your board in 3D…'; else island('Building your board in 3D…');
    try {
      const blob = await buildUSDZ(id), url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      if (canAR) { a.rel = 'ar'; a.href = url + '#allowsContentScaling=0'; a.appendChild(document.createElement('img')); }
      else { a.href = url; a.download = `${BY[id].name}-ESCN.usdz`; }
      document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1000);
      if (canAR) setTimeout(() => island('Point at the floor and move your phone slowly. Pinch or drag to place it.'), 400);
      if (!canAR) island('Saved a 3D model. Open escnewport.com in Safari on an iPhone or iPad to see it in your room.');
    } catch (err) { island('Could not build the 3D view on this device'); }
    if (lbl) lbl.textContent = old;
  }, true);
})();
