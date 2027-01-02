/* The page of a dealer shop: its places, its QR and link, the prices, and the owner's password.
   An agent who also has a shop opens it with the agent sign-in. */
(async function () {
  'use strict';
  const { icon, esc, $, $$, money, api, toast } = TN;
  const auth = await TN.requireRole('dealer');
  if (!auth) return;
  const { user, settings } = auth;
  const STATE = { submitted: ['We have your application', 'info'], review: ['We are checking', 'info'], needs_info: ['We need more details', 'warn'], approved: ['Approved', 'brand'], active: ['Active', 'ok'], suspended: ['On hold', 'bad'], rejected: ['Not accepted', ''], closed: ['Closed', ''] };
  const WHY = { submitted: 'We check your shop and call you.', review: 'We check your shop and call you.', needs_info: 'Open the link in our email and send the details.', approved: 'We call you about the training. Then we switch your shop on.', suspended: 'Your QR and link do not work now. Please contact us.', closed: 'This shop is closed. You can still see it here.', rejected: '' };
  const pill = (s) => `<span class="badge ${STATE[s][1]}">${STATE[s][0]}</span>`;
  let shops = []; let pick = null;
  const active = () => shops.filter((x) => x.state === 'active');
  const load = async () => { shops = (await api('/api/dealer/home')).shops; if (!active().some((x) => x.id === pick)) pick = (active()[0] || {}).id || null; };
  // The normal prices, without the agent of a link that was opened on this phone before.
  const products = async () => (await api('/api/products')).products;
  const tel = (p) => esc(String(p || '').replace(/[^\d+]/g, ''));
  const nums = (x) => (x.dealer ? `<p class="dl-nums"><span>Dealer <b>${x.dealer}</b></span><span>Branch <b>${x.branch}</b></span>${x.code ? `<span>Shop code <b>${esc(x.code)}</b></span>` : ''}</p>` : `<p class="dl-nums"><span>Application <b>${x.application}</b></span></p>`);

  async function overview(view) {
    await load();
    const on = active(); const sum = (k) => shops.reduce((t, x) => t + x[k], 0);
    const boss = [...new Map(shops.filter((x) => x.manager).map((x) => [x.manager, x])).values()];
    view.innerHTML = `${shops.some((x) => x.dealer) ? `<div class="stats ds-stats">${TN.statCard({ label: 'Active branches', value: on.length, ic: 'store', tone: 'blue' })}${TN.statCard({ label: 'Phones that opened your link', value: sum('visits'), ic: 'phone', tone: 'green' })}${TN.statCard({ label: 'In the last 7 days', value: sum('visits_week'), ic: 'chart', tone: 'amber' })}</div>` : ''}
      <div class="ds-list">${shops.map((x) => `<section class="card ds-shop"><div class="ds-top"><div><h2>${esc(x.shop)}</h2><p class="muted"><span>${esc(x.city)}</span>, <span>${esc(x.district)}</span></p></div>${pill(x.state)}</div>${nums(x)}
          ${x.state !== 'active' ? `<p>${WHY[x.state]}</p>${x.reason ? `<div class="notice">${icon('info', 'sm')}<div>${esc(x.reason)}</div></div>` : ''}` : `<p class="muted small">${esc(x.address)}</p>${shops.length > 1 ? `<p class="small"><b>${x.visits}</b> <span>phones opened your link</span></p>` : ''}
          <div class="row wrap-row"><button type="button" class="btn primary" data-qr="${x.id}">${icon('grid', 'sm')}<span>Show my QR</span></button><button type="button" class="btn ghost" data-copy="${esc(x.link)}">${icon('link', 'sm')}<span>Copy link</span></button></div>`}</section>`).join('')
        || `<div class="card empty"><b>No shop yet</b><a class="btn primary" href="/register?shop=1">Become a dealer shop</a></div>`}</div>
      <section class="card ds-help"><h3>Need help?</h3><div class="row wrap-row">${boss.filter((x) => x.manager_phone).map((x) => `<a class="btn ghost" href="tel:${tel(x.manager_phone)}">${icon('phoneCall', 'sm')}<span>Call your manager, ${esc(x.manager)}</span></a>`).join('')}
        ${settings.contact_phone || settings.hotline ? `<a class="btn ghost" href="tel:${tel(settings.contact_phone || settings.hotline)}">${icon('phoneCall', 'sm')}<span>Call the office</span></a>` : ''}${settings.whatsapp ? `<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(settings.whatsapp)}">${icon('whatsapp', 'sm')}<span>WhatsApp us</span></a>` : ''}</div></section>`;
    view.onclick = (e) => {
      const b = e.target.closest('[data-qr], [data-copy]');
      if (!b) return;
      if (b.dataset.copy) TN.copyText(b.dataset.copy); else { pick = Number(b.dataset.qr); location.hash = 'qr'; }
    };
  }

  async function qr(view) {
    await load();
    const x = active().find((s) => s.id === pick);
    if (!x) { view.innerHTML = `<div class="empty card"><div class="ei">${icon('store', 'lg')}</div><b>Your QR comes here</b><span>You get it when your shop is active.</span></div>`; return; }
    const share = `${x.shop}, ${x.city}: ${x.link}`;
    view.innerHTML = `${active().length > 1 ? `<label class="field ds-pick"><span>Branch</span><select class="select" id="dsPick">${active().map((s) => `<option value="${s.id}"${s.id === x.id ? ' selected' : ''}>${esc(s.shop)}, ${esc(s.city)}</option>`).join('')}</select></label>` : ''}
      <div class="ds-qr card"><div class="ds-qr-pic">${TN.qrSvg(x.link, `QR code of ${x.shop}`)}</div><div><h2>${esc(x.shop)}</h2><p class="muted">${esc(x.city)}</p><p>Customers scan this with the phone camera. It opens our products with the name of your shop.</p>
        <div class="ds-link"><code>${esc(x.link)}</code></div>
        <div class="row wrap-row"><button type="button" class="btn primary" data-copy>${icon('link', 'sm')}<span>Copy link</span></button><a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(share)}">${icon('whatsapp', 'sm')}<span>Send on WhatsApp</span></a></div></div></div>
      <section class="card"><h3>Print it</h3><div class="ds-files"><div><b>A5 page for your counter</b><p class="muted small">With your shop name and products. Print it at 100% size.</p><button type="button" class="btn ghost" data-file="a5">${icon('download', 'sm')}<span>Download PDF</span></button></div>
        <div><b>Only the QR</b><p class="muted small">PNG for WhatsApp and posts. SVG for a print shop.</p><div class="row wrap-row"><button type="button" class="btn ghost" data-file="png">PNG</button><button type="button" class="btn ghost" data-file="svg">SVG</button></div></div></div>
        <p class="muted small">Keep the white edge around the QR. Test it with your phone before you print many.</p></section>`;
    if ($('#dsPick')) $('#dsPick').onchange = (e) => { pick = Number(e.target.value); qr(view); };
    view.onclick = async (e) => {
      const b = e.target.closest('[data-copy], [data-file]');
      if (!b) return;
      if (b.dataset.copy !== undefined) return void TN.copyText(x.link);
      b.disabled = true;
      try { const all = new Map((await products()).map((p) => [p.id, p.name])); await TN.shopQr({ ...x, products: x.services.map((i) => all.get(i)).filter(Boolean) })[b.dataset.file](); } catch (ex) { toast(ex.message, 'error'); }
      b.disabled = false;
    };
  }

  async function prices(view) {
    const [all] = await Promise.all([products(), load()]);
    view.onclick = null;
    const mine = new Set(shops.filter((x) => !['rejected', 'closed'].includes(x.state)).flatMap((x) => x.services));
    const every = { month: 'every month', year: 'every year' };
    const rows = all.filter((p) => mine.has(p.id));
    view.innerHTML = rows.length ? `<p class="muted">Every shop sells at the same price.</p><div class="ds-prices">${rows.map((p) => `<section class="card"><h3>${esc(p.name)}</h3><ul>${p.plans.map((l) => `<li><span>${esc(l.name)}</span><span>${l.billing === 'ask' ? '<b>Price on request</b>' : `<b>${money(l.price)}</b>${every[l.billing] ? ` <small>${every[l.billing]}</small>` : ''}${l.setup_fee ? `<small class="ds-setup"><span>Setup fee, once</span> ${money(l.setup_fee)}</small>` : ''}`}</span></li>`).join('')}</ul></section>`).join('')}</div>` : '<div class="empty card"><b>No products yet</b></div>';
  }

  function account(view) {
    view.onclick = null;
    view.innerHTML = `<div class="ds-list"><section class="card"><h3>Your details</h3><dl class="ap-facts"><div><dt>Name</dt><dd>${esc(user.name)}</dd></div><div><dt>Email</dt><dd>${esc(user.email)}</dd></div><div><dt>Phone</dt><dd>${esc(user.phone)}</dd></div></dl><p class="muted small">Something wrong? Call us and we change it.</p></section>
      <form class="card" id="pw"><h3>Change password</h3><div style="display:grid;gap:12px"><label class="field"><span>Current password</span><input class="input" type="password" name="current" autocomplete="current-password" required></label>
        <label class="field"><span>New password</span><input class="input" type="password" name="password" autocomplete="new-password" minlength="8" required></label><div><button class="btn ghost">Update password</button></div></div></form></div>`;
    $('#pw').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target; const b = f.querySelector('button');
      TN.setBusy(b, true, 'Updating...');
      try { await api('/api/account/password', { method: 'PUT', body: { current: f.current.value, password: f.password.value } }); toast('Password updated'); f.reset(); } catch (ex) { toast(ex.message, 'error'); }
      TN.setBusy(b, false);
    });
  }

  const PAGES = { overview, qr, prices, account };
  TN.shell({
    user, settings, roleLabel: 'Dealer shop', subtitle: 'Dealer shop',
    nav: [{ key: 'overview', label: 'Overview', icon: 'home', title: `Hi, ${user.name.split(' ')[0]}` }, { key: 'qr', label: 'My QR', icon: 'grid', title: 'My QR and link' }, { key: 'prices', label: 'Prices', icon: 'tag' }, { key: 'account', label: 'Account', icon: 'user' }],
    onRoute: async (key, view) => { try { await PAGES[key](view); } catch (ex) { view.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; } },
  });
})();
