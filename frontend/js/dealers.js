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
        <div class="fd-acts"><a class="btn primary" href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}" aria-label="Call ${esc(x.shop)}">${icon('phoneCall', 'sm')}<span>Call</span></a><a class="btn ghost" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(x.spot || `${x.address}, ${x.city}, Sri Lanka`)}">${icon('pin', 'sm')}<span>Directions</span></a></div></article>`).join('')}</div>`
      : '<div class="card fd-none"><h3>No shop found</h3><p class="muted">Try another district or product.</p></div>';
  }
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
