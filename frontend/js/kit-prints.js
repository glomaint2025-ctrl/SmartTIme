/* What is printed for the package of a dealer shop: the outdoor board, the A5 stand, the certificate, the invoice and the receipt.
   Every one is drawn here in the browser, and saved as a PDF in its real size. TN.kitPrints(kit, company) gives { board, stand, certificate, invoice, receipt }
   and each has canvas() and save(). kit is what /api/dealer/kits and /api/admin/kits give. qr.js has to be loaded first. */
(function () {
  'use strict';
  const { sheet, drawQr, picture, pdf, save, a5, shopName, INK, GOLD } = TN.paper;
  const day = (t) => new Date(`${String(t).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const MM = 300 / 25.4; // dots in a millimetre
  const place = (a) => (a.address.toLowerCase().includes(a.city.toLowerCase()) ? a.address : `${a.address}, ${a.city}`);
  const mid = (g, fn) => { g.textAlign = 'center'; fn(); g.textAlign = 'left'; };

  // 4 x 2 feet at 100 dots an inch. Navy, gold and white.
  async function board(a) {
    const W = 4800; const H = 2400; const P = 200;
    const { cv, g, box, text } = await sheet(W, H);
    const mark = await picture('/img/smarttime-mark-light.svg');
    box(INK, 0, 0, W, H); box(GOLD, 0, H - 300, W, 300); box(GOLD, 0, 0, W, 36);
    if (mark) g.drawImage(mark, P, 190, 540, 421);
    const left = 3060; // where the white panel with the QR starts
    text('SmartTime', P + (mark ? 620 : 0), 500, 330, '#fff', left - P - 820);
    text('AUTHORIZED DEALER', P, 900, 210, GOLD, left - 2 * P);
    text('නිල අලෙවි නියෝජිත', P, 1125, 175, '#fff', left - 2 * P, 600);
    box('#33496a', P, 1210, left - 2 * P, 6);
    g.fillStyle = '#fff'; shopName(g, a.shop, P, 1480, 250, left - 2 * P);
    text(place(a), P, 1630, 96, '#c8d3e2', left - 2 * P, 600);
    // As many products as fit on two lines.
    g.font = '600 96px Montserrat, Arial, sans-serif'; const rows = [''];
    for (const n of a.products) { const next = rows.at(-1) ? `${rows.at(-1)}  •  ${n}` : n; if (g.measureText(next).width <= left - 2 * P) rows[rows.length - 1] = next; else if (rows.length < 2) rows.push(n); else break; }
    rows.forEach((r, i) => text(r, P, 1830 + i * 140, 96, GOLD, left - 2 * P, 600));
    box('#fff', left, 160, W - left - 160, H - 620, 70);
    const q = 1330; const x = left + (W - left - 160 - q) / 2; drawQr(g, a.link, x, 200, q);
    mid(g, () => { text('Scan to see our products', x + q / 2, 1620, 92, INK, W - left - 260); text(`Shop ID ${a.code}`, x + q / 2, 1735, 72, '#50627c', W - left - 260, 600); });
    text('smarttime.lk', P, H - 105, 160, INK, 2000); g.textAlign = 'right'; text(`${a.dealer}  /  ${a.branch}`, W - P, H - 110, 120, INK, 2000); g.textAlign = 'left';
    return cv;
  }

  // A4 on its side, 297 x 210 mm.
  async function certificate(k) {
    const W = 3508; const H = 2480; const c = W / 2;
    const { cv, g, box, text } = await sheet(W, H);
    const mark = await picture('/img/smarttime-mark.svg');
    box('#fff', 0, 0, W, H); box(INK, 90, 90, W - 180, H - 180); box('#fff', 120, 120, W - 240, H - 240); box(GOLD, 150, 150, W - 300, H - 300); box('#fff', 158, 158, W - 316, H - 316);
    if (mark) g.drawImage(mark, c - 150, 260, 300, 234);
    mid(g, () => {
      text('SmartTime', c, 610, 100, INK, 1600); text('Gloma International (Pvt) Ltd', c, 680, 46, '#50627c', 1600, 600);
      text('Dealer Certificate', c, 920, 190, INK, W - 800); box(GOLD, c - 160, 975, 320, 10);
      text('This is to certify that', c, 1110, 58, '#50627c', 2000, 500);
      g.fillStyle = INK; shopName(g, k.cert.shop, c, 1290, 160, W - 700);
      text(k.cert.city, c, 1385, 70, '#50627c', 2000, 600);
      text('is an authorized dealer shop of SmartTime.', c, 1520, 62, INK, W - 800, 500);
    });
    const P = 330; const y = 1790;
    [['Certificate number', k.cert.serial], ['Dealer / Branch', `${k.dealer} / ${k.branch}`], ['Issued on', day(k.cert.created_at)]].forEach(([a, b], i) => { text(a, P, y + i * 150, 40, '#50627c', 1000, 600); text(b, P, y + 62 + i * 150, 60, INK, 1000); });
    box(INK, c - 400, 2105, 800, 4); mid(g, () => text('Authorized signature', c, 2165, 42, '#50627c', 800, 600));
    const q = 420; const x = W - P - q; drawQr(g, k.cert.link, x, 1690, q);
    mid(g, () => { text('Scan to check', x + q / 2, 2145, 40, INK, 560); text('this certificate', x + q / 2, 2195, 40, INK, 560); });
    return cv;
  }

  // The invoice, and the receipt when everything is paid. A4, 210 x 297 mm at 200 dots an inch.
  async function paper(k, company, receipt) {
    const W = 1654; const H = 2339; const P = 130; const R = W - P;
    const { cv, g, box, text, lines } = await sheet(W, H);
    const mark = await picture('/img/smarttime-mark.svg');
    const right = (fn) => { g.textAlign = 'right'; fn(); g.textAlign = 'left'; };
    box('#fff', 0, 0, W, H); box(INK, 0, 0, W, 22); box('#e6b04b', 0, 22, W, 6);
    if (mark) g.drawImage(mark, P, 95, 130, 101);
    text('SmartTime', P + (mark ? 155 : 0), 165, 62, INK, 600);
    let y = lines([company.name || 'Gloma International (Pvt) Ltd', company.address, company.phone].filter(Boolean).join('\n'), P, 250, 26, '#50627c', 760);
    right(() => { text(receipt ? 'Receipt' : 'Invoice', R, 165, 76, INK, 600); text(receipt ? k.receipt : k.invoice, R, 225, 34, '#50627c', 600, 600); text(day(receipt ? k.paid_at : k.created_at), R, 275, 30, '#50627c', 600, 500); });
    y = Math.max(y, 400) + 30; box('#d5dce6', P, y, R - P, 3); y += 70;
    text(receipt ? 'Received from' : 'To', P, y, 26, '#50627c', 400, 600); g.fillStyle = INK; shopName(g, k.shop, P, y + 55, 42, 900, 0);
    lines(`${k.owner}\n${place(k)}\n${k.dealer} / ${k.branch}`, P, y + 105, 27, '#50627c', 900);
    right(() => { text('Order', R, y, 26, '#50627c', 400, 600); text(k.no, R, y + 55, 42, INK, 400); if (receipt) text(`For ${k.invoice}`, R, y + 105, 27, '#50627c', 400, 500); });
    y += 260; box(INK, P, y, R - P, 70, 10); text('What', P + 30, y + 46, 28, '#fff', 500); right(() => text('Amount', R - 30, y + 46, 28, '#fff', 300)); y += 130;
    text('Dealer Branding and Training package', P + 30, y, 34, INK, 950); right(() => text(TN.money(k.price), R - 30, y, 34, INK, 400));
    y = lines(`${k.sku}. One payment, one branch. It is never charged again by itself.`, P + 30, y + 48, 25, '#50627c', 950) + 10;
    const rows = [['Total', k.price], ...k.payments.map((p) => [`${p.kind === 'in' ? 'Paid' : 'Given back'} on ${day(p.created_at)}, ref ${p.ref}`, p.kind === 'in' ? -p.amount : p.amount])];
    const bal = k.state === 'open' ? k.due : 0;
    for (const [l, v] of rows) { box('#e7ebf1', P, y, R - P, 2); y += 58; text(l, P + 30, y, 28, '#33496a', 950, 600); right(() => text(`${v < 0 ? '- ' : ''}${TN.money(Math.abs(v))}`, R - 30, y, 28, '#33496a', 400, 600)); y += 28; }
    box(k.paid_at ? '#e2f4ea' : '#fdf1d8', P, y + 10, R - P, 96, 12); text(k.state !== 'open' ? (k.state === 'refunded' ? 'All the money was given back' : 'Cancelled') : 'Still to pay', P + 30, y + 72, 36, INK, 900); right(() => text(TN.money(bal), R - 30, y + 72, 40, INK, 500)); y += 190;
    if (!receipt) {
      text(`What you get, and the terms (version ${k.version})`, P, y, 32, INK, R - P); y += 54;
      for (const [key, l] of Object.entries(TN.KIT_TERMS)) if (k.terms[key]) { text(l, P, y, 25, INK, 330, 600); y = lines(k.terms[key], P + 360, y, 25, '#33496a', R - P - 360, 500, 1.4) + 12; }
      text(`Agreed by ${k.agreed_by} on ${day(k.agreed_at)}`, P, y + 16, 24, '#50627c', R - P, 500);
    }
    box('#d5dce6', P, H - 130, R - P, 2); text('Made by the SmartTime system. smarttime.lk', P, H - 82, 24, '#50627c', R - P, 500);
    return cv;
  }

  TN.KIT_TERMS = { board: 'Outdoor board', certificate: 'Printed certificate', stand: 'A5 counter stand', training: 'Training', delivery: 'Delivery', fitting: 'Fitting the board', tax: 'Tax', cancel: 'Cancelling and refunds' };
  TN.kitPrints = (k, company = {}) => {
    const art = k.proof && k.proof.art; const v = k.proof ? `-v${k.proof.version}` : '';
    const file = (canvas, name, w, h) => ({ canvas, save: async () => save(await pdf(await canvas(), w, h), `${name}.pdf`) });
    return {
      board: file(() => board(art), `${k.no}-board${v}`, 1219.2, 609.6), stand: file(() => a5(art), `${k.no}-A5-stand${v}`, 148, 210),
      certificate: file(() => certificate(k), k.cert ? k.cert.serial : k.no, 3508 / MM, 2480 / MM),
      invoice: file(() => paper(k, company, false), k.invoice, 210, 297), receipt: file(() => paper(k, company, true), k.receipt, 210, 297),
    };
  };
  // Show one of them small inside an element.
  TN.kitPicture = async (el, print, label) => {
    const cv = await print.canvas(); const w = Math.min(cv.width, 1600);
    const small = Object.assign(document.createElement('canvas'), { width: w, height: Math.round(cv.height * w / cv.width) });
    const g = small.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, small.width, small.height);
    small.setAttribute('role', 'img'); small.setAttribute('aria-label', label);
    if (el.isConnected) el.replaceChildren(small);
  };
})();
