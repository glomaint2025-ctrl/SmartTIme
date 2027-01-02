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
  const load = async () => { shops = (await api('/api/dealer/home')).shops; shell.setBadge('demos', shops.reduce((t, x) => t + x.demos_new, 0)); if (!active().some((x) => x.id === pick)) pick = (active()[0] || {}).id || null; };
  // The normal prices, without the agent of a link that was opened on this phone before.
  const products = async () => (await api('/api/products')).products;
  const tel = (p) => esc(String(p || '').replace(/[^\d+]/g, ''));
  const nums = (x) => (x.dealer ? `<p class="dl-nums"><span>Dealer <b>${x.dealer}</b></span><span>Branch <b>${x.branch}</b></span>${x.code ? `<span>Shop code <b>${esc(x.code)}</b></span>` : ''}</p>` : `<p class="dl-nums"><span>Application <b>${x.application}</b></span></p>`);

  async function overview(view) {
    await load();
    const on = active(); const sum = (k) => shops.reduce((t, x) => t + x[k], 0);
    const boss = [...new Map(shops.filter((x) => x.manager).map((x) => [x.manager, x])).values()];
    const fresh = sum('demos_new');
    view.innerHTML = `${fresh ? `<a class="ld-say ds-new" href="#demos">${icon('calendar', 'sm')}<span>${fresh === 1 ? '1 new demo request' : `${fresh} new demo requests`}</span></a>` : ''}${shops.some((x) => x.dealer) ? `<div class="stats ds-stats">${TN.statCard({ label: 'Active branches', value: on.length, ic: 'store', tone: 'blue' })}${TN.statCard({ label: 'Phones that opened your link', value: sum('visits'), ic: 'phone', tone: 'green' })}${TN.statCard({ label: 'In the last 7 days', value: sum('visits_week'), ic: 'chart', tone: 'amber' })}${TN.statCard({ label: 'Demos booked', value: sum('demos_booked'), ic: 'calendar', tone: 'blue' })}</div>` : ''}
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

  // ---------- demos ----------
  const DEMO = { new: ['New', 'info'], accepted: ['Accepted', 'brand'], booked: ['Booked', 'ok'], noshow: ['Nobody came', 'warn'], done: ['Done', 'ok'], declined: ['You said no', ''], cancelled: ['Cancelled', ''] };
  const ORDER = ['new', 'accepted', 'noshow', 'booked'];
  const time = (d) => TN.fmtDate(`${d}:00`, true);
  const wa = (p) => { const d = String(p).replace(/\D/g, ''); return d.startsWith('0') ? `94${d.slice(1)}` : d; };
  const field = (label, html, more) => `<label class="field"><span><span>${label}</span>${more ? ' <span class="hint">(optional)</span>' : ''}</span>${html}</label>`;
  async function demos(view) {
    const [data] = await Promise.all([api('/api/dealer/demos'), load()]);
    const many = new Set(data.demos.map((d) => `${d.shop} ${d.city}`)).size > 1 || shops.length > 1;
    const over = (d) => d.at && d.at <= data.now.slice(0, 16);
    const btn = (to, label, kind = 'ghost') => `<button type="button" class="btn sm ${kind}" data-to="${to}">${label}</button>`;
    const acts = (d) => (!d.can ? '' : d.state === 'new' ? btn('accepted', 'Accept', 'primary') + btn('declined', 'Decline') : d.state === 'booked' ? (d.at.slice(0, 10) <= data.now.slice(0, 10) ? btn('done', 'Write the result', 'primary') : '') + (over(d) ? btn('noshow', 'Nobody came') : '') + btn('booked', 'Change the time') + btn('cancelled', 'Cancel')
      : ['accepted', 'noshow'].includes(d.state) ? btn('booked', 'Set the time', 'primary') + btn('cancelled', 'Cancel') : '');
    const card = (d) => `<section class="card ds-demo" data-id="${d.id}"><div class="ds-top"><div><h2>${esc(d.business)}</h2><p class="muted">${esc(d.product)}</p></div><span class="badge ${DEMO[d.state][1]}">${DEMO[d.state][0]}</span></div>
        ${d.at && ['booked', 'done', 'noshow'].includes(d.state) ? `<p class="ds-when">${icon('calendar', 'sm')}<b>${time(d.at)}</b></p>` : d.wish && ORDER.includes(d.state) ? `<p class="ds-when">${icon('calendar', 'sm')}<span>Wants to come:</span> <b>${time(d.wish)}</b></p>` : ''}
        ${d.note ? `<p>${esc(d.note)}</p>` : ''}${d.result ? `<p>${esc(d.result)}</p>` : ''}${d.next_step ? `<p class="small"><span>Next step:</span> ${esc(d.next_step)}</p>` : ''}${d.reason ? `<p class="small muted">${esc(d.reason)}</p>` : ''}
        ${d.phone ? `<div class="row wrap-row"><a class="btn sm ghost" href="tel:${tel(d.phone)}">${icon('phoneCall', 'sm')}<span>${esc(d.phone)}</span></a><a class="btn sm ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(wa(d.phone))}">${icon('whatsapp', 'sm')}<span>WhatsApp</span></a></div>` : d.state === 'new' && d.can ? '<p class="small muted">You see the phone number after you accept.</p>' : ''}
        <p class="small muted ds-by">${d.agent ? `<span>Agent</span> <span>${esc(d.agent)}</span>${d.agent_phone ? ` <a href="tel:${tel(d.agent_phone)}">${esc(d.agent_phone)}</a>` : ''}` : '<span>The customer asked for it</span>'}${many ? ` · <span>${esc(d.city)}</span>` : ''} · <span>${TN.fmtDate(d.created_at)}</span></p>
        ${acts(d) ? `<div class="row wrap-row ds-acts">${acts(d)}</div>` : ''}</section>`;
    const open = data.demos.filter((d) => ORDER.includes(d.state)).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || (a.state === 'booked' ? a.at.localeCompare(b.at) : a.id - b.id));
    const past = data.demos.filter((d) => !ORDER.includes(d.state));
    view.innerHTML = `${open.length ? `<div class="ds-list">${open.map(card).join('')}</div>` : `<div class="empty card"><div class="ei">${icon('calendar', 'lg')}</div><b>No demos are waiting</b><span>Agents and customers can ask your shop to show a product.</span></div>`}
      ${past.length ? `<h3 class="ds-h">Finished</h3><div class="ds-list">${past.slice(0, 60).map(card).join('')}</div>` : ''}`;
    const send = async (d, body) => { await api(`/api/dealer/demos/${d.id}`, { method: 'POST', body }); toast('Saved'); await demos(view); };
    view.onclick = async (e) => {
      const b = e.target.closest('[data-to]');
      if (!b) return;
      const d = data.demos.find((x) => x.id === Number(b.closest('[data-id]').dataset.id)); const to = b.dataset.to;
      if (to === 'accepted' || to === 'noshow') {
        b.disabled = true;
        try { await send(d, { state: to }); } catch (ex) { toast(ex.message, 'error'); await demos(view); }
        return;
      }
      const why = field('Reason', '<input class="input" name="reason" maxlength="300" required>');
      const [title, ok, html] = {
        booked: [d.state === 'booked' ? 'Change the time' : 'Set the time', 'Save', `<p style="margin:0">Call the customer first and agree on the time.</p>${field('Day and time', `<input class="input" type="datetime-local" name="at" min="${esc(data.now.slice(0, 16).replace(' ', 'T'))}" value="${esc((d.state === 'booked' ? d.at : d.wish > data.now ? d.wish : '').replace(' ', 'T'))}" required>`)}`],
        done: ['Write the result', 'Save', `${field('What did the customer say?', '<textarea class="textarea" name="result" rows="3" maxlength="1000" required></textarea>')}${field('Next step', '<input class="input" name="next_step" maxlength="300">', true)}`],
        declined: ['Decline this demo', 'Decline', `<p style="margin:0">${d.agent ? 'The agent gets your reason and can choose another shop.' : 'The office gets your reason and helps the customer.'}</p>${why}`],
        cancelled: ['Cancel this demo', 'Cancel the demo', `<p style="margin:0">${d.agent ? 'The agent gets your reason and can choose another shop.' : 'The office gets your reason and helps the customer.'}</p>${why}`] }[to];
      const m = TN.modal({ title, body: `<form id="dsDemo" class="form-grid" novalidate>${html}<div class="form-error" role="alert" hidden></div></form>`, foot: `<button type="button" class="btn ghost" data-close>Close</button><button type="submit" form="dsDemo" class="btn ${['declined', 'cancelled'].includes(to) ? 'danger' : 'primary'}" id="dsDemoOk">${ok}</button>` });
      $('#dsDemo', m.el).addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = ev.target; const go = $('#dsDemoOk', m.el); const err = $('.form-error', m.el);
        if (!f.reportValidity() || go.disabled) return;
        err.hidden = true; TN.setBusy(go, true, 'Saving...');
        try { await send(d, { state: to, ...Object.fromEntries(new FormData(f)) }); m.close(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(go, false); }
      });
    };
  }

  // ---------- orders ----------
  // What happened with the shop's part of the commission.
  const MONEY = { unpaid: ['Not paid yet', ''], hold: ['On hold', 'warn'], pending: ['Pending', 'info'], approved: ['Approved', 'ok'], alone: ['No commission', ''], none: ['None', ''] };
  async function orders(view) {
    const [data] = await Promise.all([api('/api/dealer/orders'), load()]);
    view.onclick = null;
    const many = shops.length > 1;
    const card = (o) => `<section class="card ds-order"><div class="ds-top"><div><h2>${esc(o.customer)}</h2><p class="muted">${esc(o.product || '')}</p></div>${TN.statusPill(o.status)}</div>
        <dl><div><dt>Order total</dt><dd>${money(o.total)}</dd></div><div><dt>Your commission</dt><dd><b>${['none', 'alone'].includes(o.money) ? '-' : money(o.amount)}</b> <span class="badge ${MONEY[o.money][1]}">${MONEY[o.money][0]}</span></dd></div></dl>
        ${o.reason ? `<p class="small">${esc(o.reason)}</p>` : ''}
        <p class="small muted"><span>${o.kind === 'direct' ? 'You sold it' : 'You helped an agent'}</span>${o.agent ? `: <span>${esc(o.agent)}</span>` : ''}${many ? ` · <span>${esc(o.city)}</span>` : ''} · <span>${esc(o.order_no)}</span> · <span>${TN.fmtDate(o.created_at)}</span></p></section>`;
    view.innerHTML = `<div class="stats ds-stats">${TN.statCard({ label: 'Paid orders', value: data.sold, ic: 'receipt', tone: 'blue' })}${TN.statCard({ label: 'On hold', value: money(data.hold), ic: 'clock', tone: 'amber' })}${TN.statCard({ label: 'Pending', value: money(data.pending), ic: 'calendar', tone: 'blue' })}${TN.statCard({ label: 'Approved', value: money(data.approved), ic: 'check', tone: 'green' })}</div>
      ${data.hold ? `<div class="notice" style="margin-bottom:16px">${icon('info', 'sm')}<div>On hold: our office checks each order and decides about the commission.</div></div>` : ''}
      ${data.orders.length ? `<div class="ds-list">${data.orders.map(card).join('')}</div>` : `<div class="empty card"><div class="ei">${icon('receipt', 'lg')}</div><b>No orders yet</b><span>Orders show here when a customer uses your QR or link, or comes to you for a demo.</span></div>`}`;
  }

  const PAGES = { overview, orders, demos, qr, prices, account };
  const shell = TN.shell({
    user, settings, roleLabel: 'Dealer shop', subtitle: 'Dealer shop',
    nav: [{ key: 'overview', label: 'Overview', icon: 'home', title: `Hi, ${user.name.split(' ')[0]}` }, { key: 'orders', label: 'Orders', icon: 'receipt' }, { key: 'demos', label: 'Demos', icon: 'calendar' }, { key: 'qr', label: 'My QR', icon: 'grid', title: 'My QR and link' }, { key: 'prices', label: 'Prices', icon: 'tag' }, { key: 'account', label: 'Account', icon: 'user' }],
    onRoute: async (key, view) => { try { await PAGES[key](view); } catch (ex) { view.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; } },
  });
})();
