/* The QR code of a shop link, and what a shop prints from it: a PNG, an SVG and an A5 page (PDF). Nothing is sent to another website.
   TN.qr(text) -> rows of true (dark) and false. TN.qrSvg(text) -> the picture. TN.shopQr(shop) -> { png(), svg(), a5() } download the files. */
(function () {
  'use strict';
  // Text as bytes, error level M (15% of the code can be damaged), versions 1 to 6. [error bytes in a block, blocks, data bytes in a block]
  const SIZES = [[10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27]];
  const EXP = []; const LOG = [];
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x << 1 ^ (x > 127 ? 285 : 0); }
  const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);
  function errorBytes(data, n) {
    let gen = [1];
    for (let i = 0; i < n; i++) { const next = [...gen, 0]; gen.forEach((g, j) => { next[j + 1] ^= mul(g, EXP[i]); }); gen = next; }
    const rest = [...data, ...Array(n).fill(0)];
    for (let i = 0; i < data.length; i++) { const k = rest[i]; if (k) gen.forEach((g, j) => { rest[i + j] ^= mul(g, k); }); }
    return rest.slice(data.length);
  }
  const MASKS = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2,
    (r, c) => (r * c) % 2 + (r * c) % 3, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2];
  // How hard a pattern is to scan: long runs, 2x2 blocks, shapes like the corner marks, and too much of one colour.
  function score(m) {
    const n = m.length; let s = 0; let dark = 0;
    for (const get of [(r, c) => m[r][c], (r, c) => m[c][r]]) {
      for (let r = 0; r < n; r++) {
        let run = 1; let line = '';
        for (let c = 0; c < n; c++) {
          line += get(r, c) ? 1 : 0;
          if (c && get(r, c) === get(r, c - 1)) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else run = 1;
        }
        for (const p of ['10111010000', '00001011101']) for (let i = line.indexOf(p); i >= 0; i = line.indexOf(p, i + 1)) s += 40;
      }
    }
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { if (m[r][c]) dark++; if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) s += 3; }
    return s + Math.floor(Math.abs(dark * 20 / (n * n) - 10)) * 10;
  }
  TN.qr = (text) => {
    const bytes = [...new TextEncoder().encode(text)];
    const v = SIZES.findIndex(([, blocks, size]) => bytes.length + 2 <= blocks * size) + 1;
    if (!v) throw new Error('This link is too long for a QR code');
    const [ec, blocks, size] = SIZES[v - 1];
    let bits = `0100${bytes.length.toString(2).padStart(8, '0')}${bytes.map((b) => b.toString(2).padStart(8, '0')).join('')}`;
    bits += '0'.repeat(Math.min(4, blocks * size * 8 - bits.length));
    bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0');
    const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
    for (let i = 0; data.length < blocks * size; i++) data.push(i % 2 ? 17 : 236);
    const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
    const errs = parts.map((p) => errorBytes(p, ec));
    const all = [];
    for (let i = 0; i < size; i++) parts.forEach((p) => all.push(p[i]));
    for (let i = 0; i < ec; i++) errs.forEach((p) => all.push(p[i]));
    const stream = all.map((b) => b.toString(2).padStart(8, '0')).join('');

    const n = 17 + 4 * v;
    const base = Array.from({ length: n }, () => Array(n).fill(null));
    const put = (r, c, on) => { if (r >= 0 && c >= 0 && r < n && c < n) base[r][c] = Boolean(on); };
    for (const [y, x] of [[0, 0], [0, n - 7], [n - 7, 0]]) for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) { const d = Math.max(Math.abs(r - 3), Math.abs(c - 3)); put(y + r, x + c, d !== 2 && d < 4); }
    if (v > 1) for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++) put(n - 7 + r, n - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    for (let i = 8; i < n - 8; i++) { put(6, i, i % 2 === 0); put(i, 6, i % 2 === 0); }
    // The mask number, written twice. 0 = error level M.
    const format = (m, mask) => {
      let d = mask << 10;
      for (let i = 14; i > 9; i--) if (d >> i & 1) d ^= 1335 << (i - 10);
      const f = (mask << 10 | d) ^ 21522;
      for (let i = 0; i < 15; i++) {
        const on = Boolean(f >> i & 1);
        if (i < 6) m[i][8] = on; else if (i < 8) m[i + 1][8] = on; else m[n - 15 + i][8] = on;
        if (i < 8) m[8][n - 1 - i] = on; else if (i < 9) m[8][7] = on; else m[8][14 - i] = on;
      }
      m[n - 8][8] = true;
    };
    format(base, 0); // keeps the places free
    let best = null;
    for (let k = 0; k < 8; k++) {
      const m = base.map((r) => [...r]);
      let i = 0;
      for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
        if (right === 6) right--;
        for (let j = 0; j < n; j++) for (const c of [right, right - 1]) { const r = up ? n - 1 - j : j; if (base[r][c] === null) m[r][c] = (stream[i++] === '1') !== (MASKS[k](r, c) === 0); }
      }
      format(m, k);
      const s = score(m);
      if (!best || s < best.s) best = { s, m };
    }
    return best.m;
  };

  const INK = '#0a1f3a'; const QUIET = 4; // the white edge a scanner needs
  TN.qrSvg = (text, label = 'QR code') => {
    const m = TN.qr(text); const n = m.length + QUIET * 2;
    const d = m.map((row, r) => row.map((on, c) => (on ? `M${c + QUIET} ${r + QUIET}h1v1h-1z` : '')).join('')).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="${TN.esc(label)}"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="${INK}" d="${d}"/></svg>`;
  };
  function drawQr(g, text, x, y, size) {
    const m = TN.qr(text); const n = m.length + QUIET * 2; const s = Math.floor(size / n); const off = Math.floor((size - s * n) / 2) + QUIET * s;
    g.fillStyle = '#fff'; g.fillRect(x, y, size, size); g.fillStyle = INK;
    m.forEach((row, r) => row.forEach((on, c) => { if (on) g.fillRect(x + off + c * s, y + off + r * s, s, s); }));
  }
  function save(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  }
  const picture = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  const FONT = '"Noto Sans Sinhala", "Noto Sans Tamil", Arial, sans-serif';

  // A page to draw on, W x H dots, with boxes and text in the letters of the store.
  async function sheet(W, H) {
    const cv = Object.assign(document.createElement('canvas'), { width: W, height: H }); const g = cv.getContext('2d');
    const box = (c, x, y, w, h, r = 0) => { g.fillStyle = c; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
    // Text that is too wide gets smaller, and after that is cut.
    const text = (t, x, y, size, color, max, weight = 700, face = 'Montserrat') => {
      g.fillStyle = color; g.textBaseline = 'alphabetic';
      for (let s = size; ; s -= 2) { g.font = `${weight} ${s}px ${face}, ${FONT}`; if (g.measureText(t).width <= max || s < size * 0.6) break; }
      let out = t; while (out.length > 3 && g.measureText(out).width > max) out = `${out.slice(0, -4)}...`;
      g.fillText(out, x, y);
    };
    // Longer text on more lines. Gives back where the next line starts.
    const lines = (t, x, y, size, color, max, weight = 500, step = 1.5) => {
      g.fillStyle = color; g.font = `${weight} ${size}px Montserrat, ${FONT}`;
      for (const part of String(t).split('\n')) {
        let row = '';
        for (const w of part.split(' ')) { if (row && g.measureText(`${row} ${w}`).width > max) { g.fillText(row, x, y); y += size * step; row = w; } else row = row ? `${row} ${w}` : w; }
        g.fillText(row, x, y); y += size * step;
      }
      return y;
    };
    await Promise.all([700, 600, 500].map((w) => document.fonts.load(`${w} 60px Montserrat`).catch(() => {})));
    return { cv, g, box, text, lines };
  }

  // The name of a shop is never cut. A long one gets smaller, and a very long one goes on two lines of "two" times the size (0 = always one line).
  function shopName(g, t, x, y, size, max, two = 0.45) {
    const wide = (row) => { g.font = `700 ${size}px Montserrat, ${FONT}`; return g.measureText(row).width; };
    let rows = [t];
    if (two && wide(t) > max * 1.6 && t.includes(' ')) {
      const words = t.split(' '); let best = Infinity;
      for (let i = 1; i < words.length; i++) { const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')]; const w = Math.max(...pair.map(wide)); if (w < best) { best = w; rows = pair; } }
      size *= two;
    }
    size = Math.floor(size * Math.min(1, max / Math.max(...rows.map(wide)))); wide('');
    rows.forEach((row, i) => g.fillText(row, x, y - (rows.length - 1 - i) * size * 1.12));
  }

  // A5, 148 x 210 mm at 300 dots an inch: the store on top, the products of this shop, and the QR with the name of the shop.
  async function a5(shop) {
    const W = 1748; const H = 2480; const P = 130;
    const { cv, g, box, text } = await sheet(W, H);
    const mark = await picture('/img/smarttime-mark-light.svg');
    const foot = 1700;
    box('#fff', 0, 0, W, H); box(INK, 0, 0, W, 430); box('#e6b04b', 0, 430, W, 14);
    if (mark) g.drawImage(mark, 400, 85, 250, 195);
    text('SmartTime', mark ? 690 : P, 228, 130, '#fff', 900);
    g.textAlign = 'center'; text('Gloma International (Pvt) Ltd', W / 2, 368, 52, '#fff', W - 2 * P, 600); g.textAlign = 'left';
    text('Business solutions', P, 610, 92, INK, W - 2 * P);
    const names = shop.products.slice(0, 6); const step = Math.min(190, 960 / Math.max(names.length, 1));
    names.forEach((n, i) => {
      const y = 690 + i * step;
      box(INK, P, y, 124, 124, 24);
      g.textAlign = 'center'; text(String(i + 1).padStart(2, '0'), P + 62, y + 81, 50, '#e6b04b', 110); g.textAlign = 'left';
      text(n, P + 180, y + 84, 62, INK, W - 2 * P - 180);
      if (i < names.length - 1) box('#d5dce6', P + 180, y + 124 + (step - 124) / 2, W - 2 * P - 180, 3);
    });
    box(INK, 0, foot, W, H - foot); box('#e6b04b', 0, H - 24, W, 24);
    const q = 600; box('#fff', W - P - q - 20, foot + 75, q + 40, q + 40, 36); drawQr(g, shop.link, W - P - q, foot + 95, q);
    const w = W - 2 * P - q - 80;
    text('AUTHORIZED DEALER', P, foot + 130, 46, '#e6b04b', w);
    text('Scan to visit', P, foot + 260, 88, '#fff', w); text('SmartTime', P, foot + 365, 88, '#fff', w);
    g.fillStyle = '#fff'; shopName(g, shop.shop, P, foot + 500, 58, w, 0.62); text(shop.city, P, foot + 570, 44, '#c8d3e2', w, 600);
    text(`Shop ID  ${shop.code}`, P, foot + 660, 46, '#e6b04b', w);
    return cv;
  }
  // A PDF with one page and one picture on it.
  async function pdf(cv, mmW, mmH) {
    const jpg = new Uint8Array(await (await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.94))).arrayBuffer());
    const [w, h] = [mmW, mmH].map((x) => (x * 72 / 25.4).toFixed(2));
    const put = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`;
    const parts = ['%PDF-1.4\n']; const at = []; let size = parts[0].length;
    const add = (x) => { parts.push(x); size += x.length; };
    const obj = (x) => { at.push(size); add(`${at.length} 0 obj\n${x}\nendobj\n`); };
    obj('<</Type/Catalog/Pages 2 0 R>>'); obj('<</Type/Pages/Kids[3 0 R]/Count 1>>');
    obj(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>>>>>`);
    obj(`<</Length ${put.length}>>stream\n${put}\nendstream`);
    at.push(size); add(`5 0 obj\n<</Type/XObject/Subtype/Image/Width ${cv.width}/Height ${cv.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>stream\n`); add(jpg); add('\nendstream\nendobj\n');
    const start = size;
    add(`xref\n0 6\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  TN.paper = { sheet, drawQr, picture, pdf, save, a5, shopName, INK, GOLD: '#e6b04b' }; // for kit-prints.js

  // shop: { shop, city, code, link, products: [names] }
  TN.shopQr = (shop) => {
    const name = `SmartTime-${shop.code}`;
    const canvas = () => { const n = (TN.qr(shop.link).length + QUIET * 2) * 40; const cv = Object.assign(document.createElement('canvas'), { width: n, height: n }); drawQr(cv.getContext('2d'), shop.link, 0, 0, n); return cv; };
    return {
      async png() { save(await new Promise((ok) => canvas().toBlob(ok, 'image/png')), `${name}.png`); },
      svg() { save(new Blob([TN.qrSvg(shop.link)], { type: 'image/svg+xml' }), `${name}.svg`); },
      async a5() { save(await pdf(await a5(shop), 148, 210), `${name}-A5.pdf`); },
      a5Canvas: () => a5(shop), a5Pdf: async () => pdf(await a5(shop), 148, 210), canvas,
    };
  };
})();
