/* The page of a dealer shop: its places, its QR and link, the prices, orders and demos. The owner also has the wallet, the reports and the staff.
   A helper of the shop (user.shop_staff = their jobs) sees one branch, and no money. An agent who also has a shop opens it with the agent sign-in. */
(async function () {
  'use strict';
  const { icon, esc, $, $$, money, api, toast } = TN;
  const auth = await TN.requireRole('dealer');
  if (!auth) return;
  const { user, settings } = auth;
  const owner = !user.shop_staff; // this only hides the menu: the server decides what each person gets
  const does = (job) => owner || user.shop_staff.includes(job);
  const STATE = { submitted: ['We have your application', 'info'], review: ['We are checking', 'info'], needs_info: ['We need more details', 'warn'], approved: ['Approved', 'brand'], active: ['Active', 'ok'], suspended: ['On hold', 'bad'], rejected: ['Not accepted', ''], closed: ['Closed', ''] };
  const WHY = { submitted: 'We check your shop and call you.', review: 'We check your shop and call you.', needs_info: 'Open the link in our email and send the details.', approved: 'We call you about the training. Then we switch your shop on.', suspended: 'Your QR and link do not work now. Please contact us.', closed: 'This shop is closed. You can still see it here.', rejected: '' };
  const pill = (s) => `<span class="badge ${STATE[s][1]}">${STATE[s][0]}</span>`;
  let shops = []; let pick = null;
  const active = () => shops.filter((x) => x.state === 'active');
  const load = async () => { shops = (await api('/api/dealer/home')).shops; shell.setBadge('demos', shops.reduce((t, x) => t + x.demos_new, 0)); if (does('customers')) shell.setBadge('customers', shops.reduce((t, x) => t + x.customers_due, 0)); if (!active().some((x) => x.id === pick)) pick = (active()[0] || {}).id || null; };
  // The normal prices, without the agent of a link that was opened on this phone before.
  const products = async () => (await api('/api/products')).products;
  const tel = (p) => esc(String(p || '').replace(/[^\d+]/g, ''));
  const nums = (x) => (x.dealer ? `<p class="dl-nums"><span>Dealer <b>${x.dealer}</b></span><span>Branch <b>${x.branch}</b></span>${x.code ? `<span>Shop code <b>${esc(x.code)}</b></span>` : ''}</p>` : `<p class="dl-nums"><span>Application <b>${x.application}</b></span></p>`);

  async function overview(view) {
    await load();
    const on = active(); const sum = (k) => shops.reduce((t, x) => t + x[k], 0);
    const fresh = sum('demos_new'); const due = does('customers') ? sum('customers_due') : 0;
    view.innerHTML = `${due ? `<a class="ld-say ds-new" href="#customers">${icon('users', 'sm')}<span>${due === 1 ? 'Talk to 1 customer today' : `Talk to ${due} customers today`}</span></a>` : ''}${fresh && does('demos') ? `<a class="ld-say ds-new" href="#demos">${icon('calendar', 'sm')}<span>${fresh === 1 ? '1 new demo request' : `${fresh} new demo requests`}</span></a>` : ''}${shops.some((x) => x.dealer) ? `<div class="stats ds-stats">${TN.statCard({ label: 'Active branches', value: on.length, ic: 'store', tone: 'blue' })}${TN.statCard({ label: 'Phones that opened your link', value: sum('visits'), ic: 'phone', tone: 'green' })}${TN.statCard({ label: 'In the last 7 days', value: sum('visits_week'), ic: 'chart', tone: 'amber' })}${TN.statCard({ label: 'Asked on WhatsApp', value: sum('whatsapp'), ic: 'whatsapp', tone: 'green' })}${TN.statCard({ label: 'Open customers', value: sum('customers'), ic: 'users', tone: 'amber' })}${TN.statCard({ label: 'Demos booked', value: sum('demos_booked'), ic: 'calendar', tone: 'blue' })}</div>` : ''}
      <div class="ds-list">${shops.map((x) => `<section class="card ds-shop"><div class="ds-top"><div><h2>${esc(x.shop)}</h2><p class="muted">${TN.townOf(x.city, x.district)}</p></div>${pill(x.state)}</div>${nums(x)}
          ${x.state !== 'active' ? `<p>${WHY[x.state]}</p>${x.reason ? `<div class="notice">${icon('info', 'sm')}<div>${esc(x.reason)}</div></div>` : ''}` : `<p class="muted small">${esc(x.address)}</p>${shops.length > 1 ? `<p class="small"><b>${x.visits}</b> <span>phones opened your link</span></p>` : ''}
          <div class="row wrap-row"><button type="button" class="btn primary" data-qr="${x.id}">${icon('grid', 'sm')}<span>Show my QR</span></button><button type="button" class="btn ghost" data-copy="${esc(x.link)}">${icon('link', 'sm')}<span>Copy link</span></button></div>`}</section>`).join('')
        || `<div class="card empty"><b>No shop yet</b><a class="btn primary" href="/register?shop=1">Become a dealer shop</a></div>`}</div>`;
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
    if (data.staff) for (const o of data.orders) o.money = '';
    const card = (o) => `<section class="card ds-order"><div class="ds-top"><div><h2>${esc(o.customer)}</h2><p class="muted">${esc(o.product || '')}</p></div>${TN.statusPill(o.status)}</div>
        <dl><div><dt>Order total</dt><dd>${money(o.total)}</dd></div>${o.money ? `<div><dt>Your commission</dt><dd><b>${['none', 'alone'].includes(o.money) ? '-' : money(o.amount)}</b> <span class="badge ${MONEY[o.money][1]}">${MONEY[o.money][0]}</span></dd></div>` : ''}</dl>
        ${o.reason ? `<p class="small">${esc(o.reason)}</p>` : ''}
        <p class="small muted"><span>${o.kind === 'direct' ? (owner ? 'You sold it' : 'The shop sold it') : owner ? 'You helped an agent' : 'The shop helped an agent'}</span>${o.agent ? `: <span>${esc(o.agent)}</span>` : ''}${many ? ` · <span>${esc(o.city)}</span>` : ''} · <span>${esc(o.order_no)}</span> · <span>${TN.fmtDate(o.created_at)}</span></p></section>`;
    view.innerHTML = `<div class="stats ds-stats">${TN.statCard({ label: 'Paid orders', value: data.sold, ic: 'receipt', tone: 'blue' })}${data.staff ? '' : `${TN.statCard({ label: 'On hold', value: money(data.hold), ic: 'clock', tone: 'amber' })}${TN.statCard({ label: 'Pending', value: money(data.pending), ic: 'calendar', tone: 'blue' })}${TN.statCard({ label: 'Approved', value: money(data.approved), ic: 'check', tone: 'green' })}`}</div>
      ${data.hold ? `<div class="notice" style="margin-bottom:16px">${icon('info', 'sm')}<div>On hold: our office checks each order and decides about the commission.</div></div>` : ''}
      ${data.orders.length ? `<div class="ds-list">${data.orders.map(card).join('')}</div>` : `<div class="empty card"><div class="ei">${icon('receipt', 'lg')}</div><b>No orders yet</b><span>Orders show here when a customer uses your QR or link, or comes to you for a demo.</span></div>`}`;
  }

  // ---------- plans the customers pay again ----------
  const PLAN = { overdue: ['Payment is late', 'bad'], soon: ['Payment is due soon', 'warn'], active: ['Running', 'ok'], stopped: ['Stopped', ''] };
  let subTab = '';
  async function subs(view) {
    const [data] = await Promise.all([api('/api/dealer/subs'), load()]);
    const many = shops.length > 1; const all = data.subs; const n = (k) => all.filter((x) => !k || x.state === k).length;
    const card = (x) => `<section class="card ds-order"><div class="ds-top"><div><h2>${esc(x.customer)}</h2><p class="muted">${esc(x.product)} <span>${esc(x.plan.replace(/, 1 (month|year)$/, ''))}</span></p></div><span class="badge ${PLAN[x.state][1]}">${PLAN[x.state][0]}</span></div>
        <dl><div><dt>Customer pays</dt><dd>${x.billing === 'year' ? `${money(x.price)} every year` : `${money(x.price)} every month`}</dd></div>${x.state === 'stopped' ? `<div><dt>Stopped on</dt><dd>${date(x.ended_at)}</dd></div>` : `<div><dt>Next payment</dt><dd><b>${date(x.next_at)}</b></dd></div>`}<div><dt>Started on</dt><dd>${date(x.start_at)}</dd></div></dl>
        ${x.phone ? `<div class="row wrap-row"><a class="btn sm ghost" href="tel:${tel(x.phone)}">${icon('phoneCall', 'sm')}<span>${esc(x.phone)}</span></a></div>` : ''}
        <p class="small muted">${x.agent ? `<span>Agent</span>: <span>${esc(x.agent)}</span>` : `<span>${owner ? 'You sold it' : 'The shop sold it'}</span>`}${many ? ` · <span>${esc(x.city)}</span>` : ''} · <span>${esc(x.order_no)}</span></p></section>`;
    const draw = () => {
      if (subTab && !n(subTab)) subTab = '';
      const rows = all.filter((x) => !subTab || x.state === subTab);
      view.innerHTML = `<p class="muted" style="margin:0 0 14px;max-width:62ch"><span>These customers pay every month or every year.</span>${owner ? ' <span>The shop gets no commission from these next payments.</span>' : ''}</p>
        ${all.length ? `<div class="chips sc-tabs" role="group">${[['', 'All'], ...Object.entries(PLAN).map(([k, v]) => [k, v[0]])].filter(([k]) => !k || n(k)).map(([k, l]) => `<button type="button" class="chip ${subTab === k ? 'active' : ''}" data-tab="${k}" aria-pressed="${subTab === k}"><span>${l}</span> <span class="count">${n(k)}</span></button>`).join('')}</div><div class="ds-list">${rows.map(card).join('')}</div>`
          : `<div class="empty card"><div class="ei">${icon('refresh', 'lg')}</div><b>No subscriptions yet</b><span>They show here when a customer of your shop pays for a monthly or yearly plan.</span></div>`}`;
    };
    draw();
    view.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) { subTab = b.dataset.tab; draw(); } };
  }

  // ---------- wallet (only the owner) ----------
  const date = (d) => TN.fmtDate(`${d} 00:00:00`);
  const LINE = { earn: ['A customer paid', 'clock', 'warn'], approve: ['Commission approved', 'check', 'ok'], reverse: ['Commission taken back', 'refresh', 'bad'], payout: ['Paid to you', 'wallet', 'brand'], payout_back: ['Payment undone', 'refresh', 'bad'], settle: ['Owed money settled', 'check', 'ok'] };
  const ASK = { open: ['We are checking', 'warn'], paid: ['Paid', 'ok'], declined: ['Declined', 'bad'], cancelled: ['You cancelled it', ''], undone: ['Payment undone', 'bad'] };
  async function wallet(view) {
    view.onclick = null;
    if (user.role === 'agent') {
      view.innerHTML = `<div class="empty card"><div class="ei">${icon('wallet', 'lg')}</div><b>Your shop money is in your agent wallet</b><span>All your commission comes to one place.</span><a class="btn primary" href="/agent#payouts">Open my wallet</a></div>`;
      return;
    }
    const w = await api('/api/dealer/wallet');
    const step = (ic, tone, label, value, text) => `<div class="w-step tone-${tone}"><span class="si">${icon(ic, 'sm')}</span><small>${label}</small><b class="tnum">${money(value)}</b><p>${text}</p></div>`;
    const why = !w.bank ? 'Add your bank details first.' : w.available && w.available < w.min ? `The smallest payout is ${money(w.min)}.` : '';
    view.innerHTML = `<div class="wallet"><section class="w-main"><small>${w.owes ? 'You owe the store' : 'Available now'}</small><b class="tnum">${money(w.owes || w.available)}</b>
        <p>${w.owes ? 'An order was refunded after we paid you. Your next commission fills it up.' : w.ask ? 'You can ask again after this payout.' : w.available ? 'You can ask for this money now.' : 'Approved commission comes here on the payout day.'}</p>
        ${w.ask || w.owes || !w.available ? '' : `<div><button type="button" class="btn brand" id="wAsk" ${why ? 'disabled' : ''}>Ask for a payout</button></div>${why ? `<p>${why}</p>` : ''}`}</section>
      <section class="w-steps w-six">${step('alert', 'warn', 'On hold', w.hold, 'Our office decides')}${step('clock', 'warn', 'Pending', w.pending, 'Waits for the delivery')}${step('check', 'info', 'Approved', w.soon, w.soon_at ? `Ready on ${date(w.soon_at)}` : 'Waits for the payout day')}
        ${step('calendar', 'info', 'Reserved', w.reserved, 'You asked for it')}${step('wallet', 'ok', 'Paid to you', w.paid, 'Up to now')}${step('refresh', 'bad', 'Taken back', w.reversed, 'Refunds and corrections')}</section></div>
      ${w.ask ? `<section class="card ds-ask"><div class="grow"><b>${money(w.ask.amount)}</b> <span class="badge warn">We are checking</span><p class="muted small"><span>You asked on</span> <span>${TN.fmtDate(w.ask.created_at)}</span>. <span>We pay it to your bank account.</span></p></div><button type="button" class="btn ghost" id="wStop">Cancel the request</button></section>` : ''}
      <section class="card ds-ask"><div class="grow"><b>Bank account for payouts</b>${w.bank ? `<p class="muted small" style="white-space:pre-line">${esc(w.bank)}</p>` : '<p class="muted small">We need it before we can pay you.</p>'}</div><button type="button" class="btn ${w.bank ? 'ghost' : 'primary'}" id="wBank">${w.bank ? 'Change' : 'Add bank details'}</button></section>
      ${w.asks.some((a) => a.state !== 'open') ? `<section class="card ds-gap"><h3>Payout requests</h3><div class="list-rows">${w.asks.filter((a) => a.state !== 'open').map((a) => `<div><div style="flex:1;min-width:0"><b>${money(a.amount)}</b><div class="small muted" style="overflow-wrap:anywhere"><span>${TN.fmtDate(a.created_at)}</span>${a.reason ? ` · <span>${esc(a.reason)}</span>` : ''}</div></div><span class="badge ${ASK[a.state][1]}">${ASK[a.state][0]}</span></div>`).join('')}</div></section>` : ''}
      <section class="card ds-gap"><h3>Wallet history</h3>${w.lines.length ? `<div class="list-rows">${w.lines.map((x) => { const [text, ic, tone] = LINE[x.kind]; const v = x.amount; return `<div><span class="w-ic tone-${tone}">${icon(ic, 'sm')}</span><div style="flex:1;min-width:0"><b>${text}</b><div class="small muted" style="overflow-wrap:anywhere">${[TN.fmtDate(x.at), x.order_no, x.kind === 'approve' && x.ready_at && `Ready on ${date(x.ready_at)}`, x.method, x.ref, x.kind !== 'approve' && x.note].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join(' · ')}${x.receipt ? ` · <a class="linkish" href="${esc(x.receipt)}" target="_blank" rel="noopener">View receipt</a>` : ''}</div></div>
          <b class="tnum ${x.kind === 'approve' ? 'muted' : ''}" style="white-space:nowrap">${x.kind === 'approve' ? money(x.base) : `${v < 0 ? '&minus; ' : '+ '}${money(Math.abs(v))}`}</b></div>`; }).join('')}</div>` : '<p class="muted small">Nothing here yet.</p>'}</section>`;
    $('#wBank').onclick = () => TN.bankForm({ details: user.bank_details, url: '/api/dealer/bank', onSaved: async () => { user.bank_details = (await api('/api/auth/me')).user.bank_details; await wallet(view); } });
    if ($('#wStop')) $('#wStop').onclick = async () => {
      if (!(await TN.confirmBox('The money goes back to your wallet.', { title: 'Cancel the request?', okText: 'Cancel the request', danger: true }))) return;
      try { await api(`/api/dealer/payouts/${w.ask.id}`, { method: 'DELETE' }); toast('Saved'); } catch (ex) { toast(ex.message, 'error'); }
      await wallet(view);
    };
    if ($('#wAsk')) $('#wAsk').onclick = () => {
      const top = w.max ? Math.min(w.max, w.available) : w.available;
      dialog({ title: 'Ask for a payout', ok: 'Send the request', html: `${field('Amount', `<input class="input" name="amount" type="number" inputmode="numeric" min="${w.min || 1}" max="${top}" value="${top}" required>`)}<p class="small muted" style="margin:0"><span>At most ${money(top)}.</span> <span>We check your bank account and pay it there:</span></p><p class="notice" style="white-space:pre-line;margin:0">${esc(w.bank)}</p>`,
        save: async (f) => { await api('/api/dealer/payouts', { method: 'POST', body: { amount: f.amount.value } }); toast('We got your request'); await wallet(view); } });
    };
  }
  // A small window with a form. save gets the form, and its error shows inside the window.
  function dialog({ title, ok, html, save, danger }) {
    const m = TN.modal({ title, body: `<form id="dsForm" class="form-grid" novalidate>${html}<div class="form-error" role="alert" hidden></div></form>`, foot: `<button type="button" class="btn ghost" data-close>Close</button><button type="submit" form="dsForm" class="btn ${danger ? 'danger' : 'primary'}" id="dsFormOk">${ok}</button>` });
    $('#dsForm', m.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target; const go = $('#dsFormOk', m.el); const err = $('.form-error', m.el);
      if (!f.reportValidity() || go.disabled) return;
      err.hidden = true; TN.setBusy(go, true, 'Saving...');
      try { await save(f); m.close(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(go, false); }
    });
    return m;
  }

  // ---------- reports (only the owner) ----------
  const WHEN = [['month', 'This month'], ['last', 'Last month'], ['year', 'This year'], ['', 'All time'], ['custom', 'Choose dates']];
  const rp = { when: 'month', from: '', to: '', branch: '', product: '' };
  const span = () => {
    const n = new Date(); const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { month: [ymd(new Date(n.getFullYear(), n.getMonth(), 1)), ymd(n)], last: [ymd(new Date(n.getFullYear(), n.getMonth() - 1, 1)), ymd(new Date(n.getFullYear(), n.getMonth(), 0))], year: [`${n.getFullYear()}-01-01`, ymd(n)], custom: [rp.from, rp.to] }[rp.when] || ['', ''];
  };
  async function reports(view) {
    view.onclick = null;
    const [all] = await Promise.all([products(), load()]);
    const mine = shops.filter((x) => x.dealer); const sells = new Set(mine.flatMap((x) => x.services));
    view.innerHTML = `<div class="ds-filter"><label class="field"><span>Dates</span><select class="select" data-k="when">${WHEN.map(([k, l]) => `<option value="${k}"${rp.when === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field" data-own hidden><span>From</span><input class="input" type="date" data-k="from" value="${rp.from}"></label><label class="field" data-own hidden><span>To</span><input class="input" type="date" data-k="to" value="${rp.to}"></label>
        ${mine.length > 1 ? `<label class="field"><span>Branch</span><select class="select" data-k="branch"><option value="">All branches</option>${mine.map((x) => `<option value="${x.id}"${rp.branch === String(x.id) ? ' selected' : ''}>${esc(x.shop)}, ${esc(x.city)}</option>`).join('')}</select></label>` : ''}
        <label class="field"><span>Product</span><select class="select" data-k="product"><option value="">All products</option>${all.filter((p) => sells.has(p.id)).map((p) => `<option value="${p.id}"${rp.product === String(p.id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label></div><div id="rpOut"></div>`;
    let turn = 0;
    const draw = async () => {
      const me = ++turn; const [from, to] = span();
      $$('[data-own]', view).forEach((x) => { x.hidden = rp.when !== 'custom'; });
      const r = await api(`/api/dealer/report?from=${from}&to=${to}&branch=${rp.branch}&product=${rp.product}`);
      if (me !== turn || !$('#rpOut')) return;
      const t = r.total; const stat = (label, value, ic, tone) => TN.statCard({ label, value, ic, tone });
      const type = (x) => (x.kind === 'direct' ? 'Direct' : 'Assisted');
      $('#rpOut').innerHTML = `<div class="stats ds-stats">${stat('Direct sales', money(t.direct), 'store', 'blue')}${stat('Assisted sales', money(t.assisted), 'users', 'blue')}${stat('Refunds', money(t.refund), 'refresh', 'amber')}${stat('Net sales', money(t.net), 'chart', 'green')}</div>
        <div class="stats ds-stats">${stat('Your commission', money(t.commission), 'wallet', 'green')}${stat('On hold', money(t.hold), 'clock', 'amber')}${stat('Phones that opened your link', r.visits, 'phone', 'blue')}${stat('Asked on WhatsApp', r.whatsapp, 'whatsapp', 'green')}${stat('Customers added', r.customers, 'users', 'amber')}${stat('Demo requests', r.demos, 'calendar', 'blue')}${stat('Demos done', r.demos_done, 'check', 'green')}</div>
        ${r.rows.length ? `<div class="ds-bar"><span><b>${t.orders}</b> <span>paid orders</span></span><button type="button" class="btn ghost" id="rpCsv">${icon('download', 'sm')}<span>Download CSV</span></button></div>
          <div class="table-wrap d-only"><table class="t"><thead><tr><th>Order</th><th>Branch</th><th>Type</th><th class="num">Sales</th><th class="num">Refunds</th><th class="num">Your commission</th><th></th></tr></thead><tbody>${r.rows.map((x) => `<tr><td><b>${esc(x.order_no)}</b><div class="small muted"><span>${date(x.day)}</span></div><div class="small muted">${esc(x.product)}</div></td><td>${esc(x.city)}</td><td>${type(x)}</td><td class="num">${money(x.gross)}</td><td class="num">${x.refund ? money(x.refund) : '-'}</td><td class="num">${['none', 'alone'].includes(x.money) ? '-' : money(x.amount)}</td><td><span class="badge ${MONEY[x.money][1]}">${MONEY[x.money][0]}</span></td></tr>`).join('')}</tbody></table></div>
          <div class="m-list m-only">${r.rows.map((x) => `<div class="m-item"><div class="grow"><b>${esc(x.order_no)}</b><div class="small muted">${esc(x.product)}</div><small><span>${date(x.day)}</span> · <span>${type(x)}</span> · <span>${esc(x.city)}</span></small>${x.refund ? `<div class="small"><span>Refunds</span> ${money(x.refund)}</div>` : ''}</div><div class="end"><b class="tnum">${money(x.gross)}</b><div class="small" style="margin-top:6px">${['none', 'alone'].includes(x.money) ? '' : money(x.amount)}</div><span class="badge ${MONEY[x.money][1]}">${MONEY[x.money][0]}</span></div></div>`).join('')}</div>`
          : `<div class="empty card"><div class="ei">${icon('chart', 'lg')}</div><b>No paid orders in these dates</b><span>Choose other dates to see more.</span></div>`}
        <p class="muted small" style="margin:14px 2px 0">An order counts on the day the customer paid. Each order counts once.</p>`;
      if ($('#rpCsv')) $('#rpCsv').onclick = () => TN.downloadCsv(`shop-orders-${from || 'start'}-to-${to || 'today'}.csv`, ['Order', 'Paid on', 'Shop', 'Branch', 'Branch no.', 'Products', 'Sold by', 'Sale district', 'Type', 'Sales', 'Refunds', 'Net sales', 'Your commission', 'Commission status'],
        r.rows.map((x) => [x.order_no, x.day, x.shop, x.city, x.branch, x.product, x.seller, x.district, type(x), x.gross, x.refund, x.net, x.amount, MONEY[x.money][0]]));
    };
    view.onchange = (e) => { const k = e.target.dataset.k; if (k) { rp[k] = e.target.value; draw().catch((ex) => toast(ex.message, 'error')); } };
    await draw();
  }

  // ---------- staff (only the owner) ----------
  async function staff(view) {
    const [data] = await Promise.all([api('/api/dealer/staff'), load()]);
    const on = active(); const JOB = { customers: 'Customers', demos: 'Demos', orders: 'Orders' };
    view.innerHTML = `<div class="ds-bar"><p class="muted">Your staff see only the work you choose. They never see commission, the wallet or your bank account.</p>${on.length ? `<button type="button" class="btn primary" data-add>${icon('plus', 'sm')}<span>Add a person</span></button>` : ''}</div>
      ${data.staff.length ? `<div class="ds-list">${data.staff.map((p) => `<section class="card ds-order" data-id="${p.id}"><div class="ds-top"><div><h2>${esc(p.name)}</h2><p class="muted">${esc(p.email)}</p></div><span class="badge ${p.active ? 'ok' : ''}">${p.active ? 'Active' : 'Stopped'}</span></div>
          <dl><div><dt>Branch</dt><dd>${esc(p.city)}</dd></div><div><dt>Can see</dt><dd>${p.jobs.map((j) => `<span>${JOB[j]}</span>`).join(', ')}</dd></div>${p.phone ? `<div><dt>Phone</dt><dd><a href="tel:${tel(p.phone)}">${esc(p.phone)}</a></dd></div>` : ''}</dl>
          ${p.office ? '<p class="small">Our office stopped this person. Please call us.</p>' : `<div class="row wrap-row">${p.active ? '<button type="button" class="btn sm ghost" data-edit>Change</button><button type="button" class="btn sm ghost" data-link>Send the link again</button><button type="button" class="btn sm ghost" data-stop>Stop</button>' : '<button type="button" class="btn sm ghost" data-start>Start again</button>'}</div>`}</section>`).join('')}</div>`
        : `<div class="empty card"><div class="ei">${icon('users', 'lg')}</div><b>Nobody yet</b><span>${on.length ? 'Add a person who helps you in the shop. They get an own sign-in.' : 'You can add people when your shop is active.'}</span></div>`}`;
    const boxes = (p) => `${on.length > 1 || (p && !on.some((x) => x.id === p.branch_id)) ? field('Branch', `<select class="select" name="branch_id" required>${on.map((x) => `<option value="${x.id}"${p && p.branch_id === x.id ? ' selected' : ''}>${esc(x.shop)}, ${esc(x.city)}</option>`).join('')}</select>`) : ''}
      <fieldset class="ds-jobs"><legend>What can they see?</legend><label class="check"><input type="checkbox" name="customers"${!p || p.jobs.includes('customers') ? ' checked' : ''}><span>Customers: write them down and talk to them</span></label><label class="check"><input type="checkbox" name="demos"${!p || p.jobs.includes('demos') ? ' checked' : ''}><span>Demos: accept them and write the result</span></label><label class="check"><input type="checkbox" name="orders"${p && p.jobs.includes('orders') ? ' checked' : ''}><span>Orders: the list, without commission</span></label></fieldset>`;
    const jobs = (f) => ['customers', 'demos', 'orders'].filter((j) => f[j].checked);
    const sent = (r) => { if (r.emailed) return void toast('The link is sent'); TN.modal({ title: 'The email did not go out', body: `<p>Send this link to the person yourself. It works once, for 48 hours.</p><input class="input" readonly value="${esc(r.link)}" aria-label="Link" onfocus="this.select()">`, foot: '<button type="button" class="btn primary" data-close>Close</button>' }); };
    view.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.add !== undefined) {
        return void dialog({ title: 'Add a person', ok: 'Send the link', html: `<p style="margin:0">They get an email with a link to choose a password.</p>${field('Name', '<input class="input" name="name" minlength="2" maxlength="80" required>')}${field('Email', '<input class="input" name="email" type="email" maxlength="120" required>')}${field('Phone', '<input class="input" name="phone" type="tel" maxlength="20">', true)}${boxes()}`,
          save: async (f) => { const r = await api('/api/dealer/staff', { method: 'POST', body: { name: f.elements.name.value, email: f.email.value, phone: f.phone.value, branch_id: f.branch_id ? f.branch_id.value : on[0].id, jobs: jobs(f) } }); await staff(view); sent(r); } });
      }
      const card = b.closest('[data-id]'); if (!card) return;
      const p = data.staff.find((x) => x.id === Number(card.dataset.id)); const put = (body) => api(`/api/dealer/staff/${p.id}`, { method: 'PUT', body });
      if (b.dataset.edit !== undefined) {
        return void dialog({ title: p.name, ok: 'Save', html: boxes(p), save: async (f) => { await put({ jobs: jobs(f), ...(f.branch_id ? { branch_id: f.branch_id.value } : {}) }); toast('Saved'); await staff(view); } });
      }
      if (b.dataset.stop !== undefined && !(await TN.confirmBox('They are signed out now and cannot sign in. You can start them again later.', { title: 'Stop this person?', okText: 'Stop', danger: true }))) return;
      b.disabled = true;
      try { if (b.dataset.link !== undefined) sent(await api(`/api/dealer/staff/${p.id}/link`, { method: 'POST', body: {} })); else { await put({ active: b.dataset.start !== undefined }); toast('Saved'); await staff(view); } } catch (ex) { toast(ex.message, 'error'); }
      b.disabled = false;
    };
  }

  // The package is in the menu only when it can be ordered, or when this owner has one.
  const kit = owner ? await api('/api/dealer/kits').catch(() => null) : null;
  const pack = TN.dealerPackage({ dialog, field, badge: (n) => shell.setBadge('package', n) });
  const more = TN.dealerMore({ dialog, field, settings, badge: (k, n) => shell.setBadge(k, n), home: async (all) => { const [list] = await Promise.all([all ? products() : [], load()]); return { shops, products: list }; } });
  const PAGES = { overview, orders, subs, customers: more.customers, training: more.training, support: more.support, demos, wallet, reports, staff, qr, prices, account, package: pack };
  const shell = TN.shell({
    user, settings, roleLabel: owner ? 'Dealer shop' : 'Shop staff', subtitle: 'Dealer shop',
    nav: [{ key: 'overview', label: 'Overview', icon: 'home', title: `Hi, ${user.name.split(' ')[0]}` }, ...(does('orders') ? [{ label: 'Orders', icon: 'receipt', tabs: [{ key: 'orders', label: 'Orders', icon: 'receipt' }, { key: 'subs', label: 'Subscriptions', icon: 'refresh' }] }] : []), ...(does('customers') ? [{ key: 'customers', label: 'Customers', icon: 'user' }] : []), ...(does('demos') ? [{ key: 'demos', label: 'Demos', icon: 'calendar' }] : []),
      ...(owner ? [{ label: 'Money', icon: 'wallet', tabs: [{ key: 'wallet', label: 'Wallet', icon: 'wallet' }, { key: 'reports', label: 'Reports', icon: 'chart' }] }] : []),
      { key: 'qr', label: 'My QR', icon: 'grid', title: 'My QR and link' }, { key: 'prices', label: 'Prices', icon: 'tag' }, ...(kit && (kit.plan || kit.kits.length) ? [{ key: 'package', label: 'Package', icon: 'box' }] : []), ...(owner ? [{ key: 'staff', label: 'Staff', icon: 'users' }] : []), { label: 'Help', icon: 'chat', tabs: [{ key: 'support', label: 'Support', icon: 'chat' }, { key: 'training', label: 'Training', icon: 'book' }] }, { key: 'account', label: 'Account', icon: 'user' }],
    onRoute: async (key, view) => { view.onchange = null; try { await PAGES[key](view); } catch (ex) { view.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; } },
  });
  more.watch();
})();
