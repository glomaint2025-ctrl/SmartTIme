/* Find a dealer shop. The list comes once; the filters and the distance are worked out here, so the customer's place is never sent to us. */
(async () => {
  'use strict';
  const { esc, icon, $, api } = TN;
  const list = $('#list');
  const store = TN.mountStore('dealers');
  let data;
  try { data = await api('/api/dealers'); } catch (ex) { list.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; return; }
  await store;
  if (!data.shops.length) {
    list.innerHTML = `<div class="card fd-none"><h3>No dealer shops yet</h3><p class="muted">The first shops come here soon. You can order on this site now.</p><div class="row wrap-row"><a class="btn primary" href="/products">See all products</a><a class="btn ghost" href="/register?shop=1">Become a dealer shop</a></div></div>`;
    return;
  }
  const names = new Map(data.services.map((s) => [s.id, s.name]));
  const some = data.services.filter((s) => data.shops.some((x) => x.services.includes(s.id)));
  $('#district').innerHTML = `<option value="">All districts</option>${[...new Set(data.shops.map((x) => x.district))].sort().map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}`;
  $('#product').innerHTML = `<option value="">All products</option>${some.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}`;
  $('#bar').hidden = false;
  let here = null;
  const km = (spot) => {
    if (!here || !spot) return Infinity;
    const [a, b] = spot.split(',').map(Number); const rad = Math.PI / 180;
    const h = Math.sin((a - here[0]) * rad / 2) ** 2 + Math.cos(a * rad) * Math.cos(here[0] * rad) * Math.sin((b - here[1]) * rad / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  };
  function draw() {
    const d = $('#district').value; const p = Number($('#product').value); const q = $('#q').value.trim().toLowerCase();
    const rows = data.shops.filter((x) => (!d || x.district === d) && (!p || x.services.includes(p)) && (!q || `${x.shop} ${x.city} ${x.address} ${x.district}`.toLowerCase().includes(q)))
      .map((x) => ({ ...x, km: km(x.spot) })).sort((a, b) => (a.km === b.km ? 0 : a.km - b.km));
    $('#count').textContent = rows.length === 1 ? '1 shop' : `${rows.length} shops`;
    list.innerHTML = rows.length ? `<div class="fd-list">${rows.map((x) => `<article class="card fd-shop"><div class="fd-top"><h2>${esc(x.shop)}</h2>${x.km < Infinity ? `<span class="badge">${x.km < 10 ? x.km.toFixed(1) : Math.round(x.km)} km</span>` : ''}</div>
        <p class="fd-place">${icon('pin', 'sm')}<span>${esc(x.address)}<br><span>${esc(x.city)}</span>, <span>${esc(x.district)}</span></span></p>${x.hours ? `<p class="fd-place">${icon('clock', 'sm')}<span>${esc(x.hours)}</span></p>` : ''}
        <ul class="fd-has" aria-label="Products">${x.services.map((s) => `<li>${esc(names.get(s))}</li>`).join('')}</ul>
        <div class="fd-acts"><button type="button" class="btn primary" data-book="${x.id}">${icon('calendar', 'sm')}<span>Book a demo</span></button><a class="btn ghost" href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}" aria-label="Call ${esc(x.shop)}">${icon('phoneCall', 'sm')}<span>Call</span></a><a class="btn ghost" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(x.spot || `${x.address}, ${x.city}, Sri Lanka`)}">${icon('pin', 'sm')}<span>Directions</span></a></div></article>`).join('')}</div>`
      : '<div class="card fd-none"><h3>No shop found</h3><p class="muted">Try another district or product.</p></div>';
  }
  // A demo: the shop calls the customer and they agree on the time. The request key stays the same when the form is sent again after a lost connection.
  function book(x) {
    const field = (label, html, more) => `<label class="field"><span><span>${label}</span>${more ? ' <span class="hint">(optional)</span>' : ''}</span>${html}</label>`;
    const key = [...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, '0')).join('');
    const on = Number($('#product').value); const mine = data.services.filter((s) => x.services.includes(s.id));
    const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const m = TN.modal({ title: 'Book a demo', body: `<form id="fdBook" class="form-grid" novalidate><p style="margin:0"><b>${esc(x.shop)}</b>, <span>${esc(x.city)}</span></p>
        ${field('What do you want to see?', `<select class="select" name="product_id" required><option value="">Choose a product</option>${mine.map((s) => `<option value="${s.id}"${s.id === on || mine.length === 1 ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`)}
        <div class="grid-2">${field('Your name', '<input class="input" name="person" maxlength="80" autocomplete="name" required>')}${field('Phone number', '<input class="input" name="phone" type="tel" maxlength="20" autocomplete="tel" placeholder="07X XXX XXXX" required>')}</div>
        <div class="grid-2">${field('Business name', '<input class="input" name="business" maxlength="100" autocomplete="organization">', true)}${field('Day and time you like', `<input class="input" name="wish" type="datetime-local" min="${now}">`, true)}</div>
        ${field('Note', '<textarea class="textarea" name="note" rows="2" maxlength="500"></textarea>', true)}
        <label class="check-row"><input type="checkbox" name="consent" required><span>I agree that this shop gets these details and calls me about the demo.</span></label>
        <div id="fdRobot"></div><div class="form-error" role="alert" hidden></div></form>`,
      foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="fdBook" class="btn primary" id="fdOk">Ask for the demo</button>' });
    const check = TN.robot($('#fdRobot', m.el));
    $('#fdBook', m.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target; const btn = $('#fdOk', m.el); const err = $('.form-error', m.el);
      if (!f.reportValidity() || btn.disabled) return;
      err.hidden = true; TN.setBusy(btn, true, 'Sending...');
      const robot = await check;
      try {
        await api('/api/demos', { method: 'POST', body: { ...Object.fromEntries(new FormData(f)), branch_id: x.id, consent: f.consent.checked, request_key: key, robot: robot ? robot.token() : undefined } });
        m.close();
        TN.modal({ title: 'The shop has your request', body: `<p style="margin:0"><span>${esc(x.shop)} calls you to agree on the time.</span> <span>A demo is free.</span></p>`, foot: `<a class="btn ghost" href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}">${icon('phoneCall', 'sm')}<span>Call</span></a><button type="button" class="btn primary" data-close>Close</button>` });
      } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); if (robot && robot.reset) robot.reset(); }
    });
  }
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-book]'); if (b) book(data.shops.find((x) => x.id === Number(b.dataset.book))); });
  for (const id of ['district', 'product', 'q']) $(`#${id}`).addEventListener('input', draw);
  $('#near').onclick = () => {
    const btn = $('#near');
    const fail = () => { TN.setBusy(btn, false); TN.toast('We could not get your place. Choose your district.', 'error'); };
    if (!navigator.geolocation) return fail();
    TN.setBusy(btn, true, 'Looking for your place...');
    navigator.geolocation.getCurrentPosition((g) => { here = [g.coords.latitude, g.coords.longitude]; TN.setBusy(btn, false); $('#district').value = ''; draw(); }, fail, { timeout: 15000, maximumAge: 600000 });
  };
  draw();
})();
