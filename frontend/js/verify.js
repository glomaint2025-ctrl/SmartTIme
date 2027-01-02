/* Is this dealer certificate real? The QR on the certificate opens this page with its number (?c=). It shows only the shop, the branch and the status now. */
(function () {
  'use strict';
  const { icon, esc, $, api } = TN;
  TN.mountStore('dealers');
  const SAY = { valid: ['ok', 'check', 'This certificate is valid', 'The shop is an authorized dealer now.'], hold: ['warn', 'alert', 'Not valid now', 'This shop is not an active dealer at the moment.'], stopped: ['bad', 'x', 'Not valid any more', 'This certificate was stopped or replaced. Ask the shop for the new one.'] };
  async function check(c) {
    const out = $('#out');
    out.innerHTML = '<div class="skel" style="height:180px;border-radius:20px"></div>';
    try {
      const r = await api(`/api/verify?c=${encodeURIComponent(c)}`);
      const [tone, ic, title, text] = r.found ? SAY[r.status] : ['bad', 'x', 'We do not know this number', 'Check the letters and numbers on the certificate and try again.'];
      out.innerHTML = `<section class="card vf-card vf-${tone}"><span class="vf-ic">${icon(ic, 'lg')}</span><h2>${title}</h2><p>${text}</p>
        ${r.found ? `<dl class="kt-terms"><div><dt>Shop</dt><dd><b>${esc(r.shop)}</b></dd></div><div><dt>Town</dt><dd>${esc(r.city)}</dd></div><div><dt>Branch</dt><dd>${esc(r.branch)}</dd></div><div><dt>Certificate number</dt><dd>${esc(r.serial)}</dd></div><div><dt>Issued on</dt><dd>${TN.fmtDate(`${r.issued} 00:00:00`)}</dd></div></dl>` : ''}
        <a class="btn ghost" href="/dealers">Find a dealer shop</a></section>`;
    } catch (ex) { out.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; }
  }
  const first = new URLSearchParams(location.search).get('c') || '';
  $('#c').value = first;
  $('#form').addEventListener('submit', (e) => { e.preventDefault(); const c = $('#c').value.trim(); history.replaceState(null, '', `/verify?c=${encodeURIComponent(c)}`); check(c); });
  if (first) check(first);
})();
