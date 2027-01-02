/* Admin panel: profit overview, orders (slips + delivery), products (plans, photos, video, keys), categories,
   agents (with per-agent custom pricing), payouts, settings. */
(async function () {
  'use strict';
  const { icon, esc, $, $$, money, api, toast } = TN;
  const auth = await TN.requireRole('admin');
  if (!auth) return;
  const { user } = auth;
  let settings = auth.settings;

  // Search box -> open a section with its own search filled in (orders, agents and products each read this).
  let pendingQuery = '';
  const takeQuery = () => { const q = pendingQuery; pendingQuery = ''; return q; };
  const goSearch = (section, q) => { pendingQuery = q; if (location.hash === `#${section}`) shell.refresh(); else location.hash = section; };
  let searchCache = null;
  async function findAnything(q) {
    if (!searchCache || Date.now() - searchCache.at > 30000) {
      const [o, a, p] = await Promise.all([api('/api/admin/orders'), api('/api/admin/agents'), api('/api/admin/products')]);
      searchCache = { at: Date.now(), orders: o.orders, agents: a, products: p };
    }
    const s = q.toLowerCase();
    const has = (...v) => v.join(' ').toLowerCase().includes(s);
    return [
      ...searchCache.orders.filter((x) => has(x.order_no, x.customer_name, x.phone, x.email)).slice(0, 5).map((x) => ({
        group: 'Orders', icon: 'receipt', label: `${x.order_no} · ${x.customer_name}`, sub: `${money(x.total)} · ${TN.STATUS_LABEL[x.status] || x.status}`, go: () => goSearch('orders', x.order_no) })),
      ...searchCache.agents.filter((x) => has(x.name, x.email, x.phone, x.agent_code)).slice(0, 5).map((x) => ({
        group: 'Agents', icon: 'users', label: x.name, sub: `${x.agent_code}${x.parent_name ? ` · under ${x.parent_name}` : ' · manager'}`, go: () => goSearch('agents', x.agent_code) })),
      ...searchCache.products.filter((x) => has(x.name, x.brand)).slice(0, 5).map((x) => ({
        group: 'Products', icon: 'tag', label: x.name, sub: `${TN.TYPE_LABEL[x.type]} · ${x.brand}`, go: () => goSearch('products', x.name) })),
    ];
  }

  // The bell: what is waiting now, then everything from the last 7 days. The menu numbers come from the same answer.
  const BELL = { order: ['receipt', 'brand', 'orders'], slip: ['bank', 'warn', 'orders'], paid: ['wallet', 'ok', 'orders'], delivered: ['check', 'ok', 'orders'],
    agent: ['users', 'info', 'agents'], message: ['chat', 'info', 'messages'], payout: ['wallet', 'accent', 'payouts'], refund: ['refresh', 'bad', 'orders'], security: ['shield', 'warn', 'security'] };
  async function bellItems() {
    const { wait: w, feed } = await api('/api/admin/notifications');
    shell.setBadge('orders', w.slips + w.deliver);
    shell.setBadge('applicants', w.agents + w.new_shops);
    shell.setBadge('renewals', w.renewals);
    shell.setBadge('leads', w.leads + w.demos + w.shop_customers);
    shell.setBadge('dealers', w.dealers);
    shell.setBadge('packages', w.kits);
    shell.setBadge('messages', w.unread);
    shell.setBadge('errors', w.errors);
    const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
    const todo = [];
    if (w.slips) todo.push({ icon: 'bank', tone: 'warn', label: `${many(w.slips, 'payment slip', 'payment slips')} to check`, sub: 'Confirm the money is in your bank', href: '#orders' });
    if (w.deliver) todo.push({ icon: 'code', tone: 'info', label: `${many(w.deliver, 'order', 'orders')} to deliver`, sub: 'Paid, waiting for the website or files', href: '#orders' });
    if (w.renewals) todo.push({ icon: 'refresh', tone: 'warn', label: `${many(w.renewals, 'plan', 'plans')} to be paid again`, sub: 'The next payment is due', href: '#renewals' });
    if (w.agents) todo.push({ icon: 'users', tone: 'brand', label: `${many(w.agents, 'agent', 'agents')} to approve`, sub: 'New sign-ups waiting', href: '#applicants' });
    if (w.calls) todo.push({ icon: 'phone', tone: 'warn', label: `Call ${many(w.calls, 'applicant', 'applicants')}`, sub: 'The day of the next call is here', href: '#applicants' });
    if (w.dealers) todo.push({ icon: 'store', tone: 'brand', label: `${many(w.dealers, 'dealer shop', 'dealer shops')} to check`, sub: 'New, or without an active manager', href: '#dealers' });
    if (w.kits) todo.push({ icon: 'box', tone: 'warn', label: `${many(w.kits, 'dealer package', 'dealer packages')} to do`, sub: 'A payment, artwork, printing or a question', href: '#packages' });
    if (w.leads) todo.push({ icon: 'briefcase', tone: 'warn', label: `${many(w.leads, 'customer lead', 'customer leads')} to check`, sub: 'The days are over, or an agent asks', href: '#leads' });
    if (w.demos) todo.push({ icon: 'store', tone: 'warn', label: `${many(w.demos, 'demo', 'demos')} to check`, sub: 'The shop did not answer, said no, or is not active', href: '#leads' });
    if (w.shop_customers) todo.push({ icon: 'store', tone: 'warn', label: `${many(w.shop_customers, 'shop customer', 'shop customers')} to check`, sub: 'An agent or another shop talks to them too', href: '#leads' });
    if (w.checks) todo.push({ icon: 'briefcase', tone: 'warn', label: `Decide who gets the commission of ${many(w.checks, 'order', 'orders')}`, sub: 'Lead of another agent, or an own order', href: '#payouts', go: () => { payTab = 'check'; if (location.hash === '#payouts') shell.refresh(); else location.hash = 'payouts'; } });
    if (w.shop_sales) todo.push({ icon: 'store', tone: 'warn', label: `Decide the shop commission of ${many(w.shop_sales, 'order', 'orders')}`, sub: 'The order came through a dealer shop', href: '#payouts', go: () => { payTab = 'shop'; if (location.hash === '#payouts') shell.refresh(); else location.hash = 'payouts'; } });
    if (w.asks) todo.push({ icon: 'wallet', tone: 'warn', label: `Pay ${many(w.asks, 'dealer shop', 'dealer shops')}`, sub: 'The owner asked for a payout', href: '#payouts', go: () => { payTab = 'pay'; if (location.hash === '#payouts') shell.refresh(); else location.hash = 'payouts'; } });
    if (w.no_cost) todo.push({ icon: 'alert', tone: 'warn', label: `Add your cost: commission of ${many(w.no_cost, 'order', 'orders')} waits`, sub: 'It cannot be approved without the cost', href: '#payouts' });
    if (w.commissions) todo.push({ icon: 'wallet', tone: 'ok', label: `Approve commission of ${many(w.commissions, 'order', 'orders')}`, sub: 'The time for refunds is over', href: '#payouts' });
    if (w.unread) todo.push({ icon: 'chat', tone: 'info', label: many(w.unread, 'unread message', 'unread messages'), sub: 'From your agents and shops', href: '#messages' });
    if (w.low_keys.length) todo.push({ icon: 'key', tone: 'bad', label: 'Running low on keys', sub: w.low_keys.slice(0, 3).map((k) => `${k.name} (${k.keys})`).join(', '), href: '#products' });
    if (w.errors) todo.push({ icon: 'alert', tone: 'bad', label: `${many(w.errors, 'error', 'errors')} on the site`, sub: 'Something broke and is not marked as fixed', href: '#errors' });
    if (w.backup) todo.push({ icon: 'shield', tone: w.backup === 'failed' ? 'bad' : 'warn', label: { off: 'Turn on backups', failed: 'The last backup failed', late: 'No new backup in 2 days' }[w.backup], sub: 'A copy of the shop, if something goes wrong', href: '#backup' });
    if (w.unpaid) todo.push({ icon: 'clock', tone: 'brand', label: `${many(w.unpaid, 'order', 'orders')} without a payment slip`, sub: 'Waiting for the customer to pay', href: '#orders' });
    return { todo, feed: feed.map((x) => {
      const [ic, tone, page] = BELL[x.kind];
      return { icon: ic, tone: x.bad ? 'bad' : tone, label: x.what, t: x.t, href: `#${page}`,
        sub: [x.who, x.amount && money(x.amount), x.note, x.agent && `agent ${x.agent}`, x.office && `for ${x.office}`, x.place].filter(Boolean).join(' · '),
        go: x.order ? () => goSearch('orders', x.order) : x.agent_code ? () => goSearch('agents', x.agent_code) : null };
    }) };
  }

  const promo = `<div class="pi">${icon('store')}</div><b>Your store</b><p>See what customers see, and share your link.</p><a href="/" target="_blank" rel="noopener" class="btn sm brand block">View store</a>`;

  const isTest = document.documentElement.hasAttribute('data-test-site');
  // A finance account only pays the agents. The server refuses everything else (finance: true in backend/server.js).
  const finance = user.role === 'finance';
  const shell = TN.shell({
    user, settings, roleLabel: finance ? 'Finance' : 'Administrator', subtitle: 'Admin panel', promo,
    search: finance ? null : { placeholder: 'Search orders, agents, products...', find: findAnything },
    bell: finance ? null : bellItems,
    nav: finance ? [
      { key: 'payouts', label: 'Payouts', icon: 'wallet', title: 'Commission and payouts' },
      { key: 'packages', label: 'Packages', icon: 'box', title: 'Dealer packages' },
      { key: 'account', label: 'My account', icon: 'shield' },
    ] : [
      // One short list, like the picture the owner chose. An item with tabs shows them under it.
      { key: 'overview', label: 'Overview', icon: 'home' },
      { label: 'Sales network', icon: 'users', tabs: [
        { key: 'agents', label: 'Agents' },
        { key: 'districts', label: 'Districts', title: 'District network' },
        { key: 'training', label: 'Training', title: 'Training and marketing' }] },
      { label: 'Dealer shops', icon: 'store', tabs: [
        { key: 'dealers', label: 'Shops', title: 'Dealer shops' },
        { key: 'packages', label: 'Packages', title: 'Dealer packages' }] },
      { key: 'applicants', label: 'Applications', icon: 'file' },
      { key: 'leads', label: 'Customer leads', icon: 'target' },
      { key: 'messages', label: 'Messages', icon: 'chat' },
      { key: 'orders', label: 'Orders', icon: 'cart' },
      { label: 'Products', icon: 'box', tabs: [
        { key: 'products', label: 'All products', title: 'Products' },
        { key: 'categories', label: 'Categories' },
        { key: 'discounts', label: 'Discounts', title: 'Discount codes' }] },
      { key: 'renewals', label: 'Subscriptions', icon: 'layers', title: 'Monthly and yearly plans' },
      { key: 'payouts', label: 'Payouts', icon: 'wallet', title: 'Commission and payouts' },
      { key: 'reports', label: 'Reports', icon: 'chart' },
      { key: 'connections', label: 'Integrations', icon: 'puzzle', title: 'Connected products' },
      { label: 'Settings', icon: 'cog', tabs: [
        { key: 'settings', label: 'Store settings' },
        { key: 'security', label: 'Security' },
        { key: 'backup', label: 'Backup' },
        { key: 'errors', label: 'Errors' },
        ...(isTest ? [{ key: 'test', label: 'Test data' }] : [])] },
    ],
    onRoute: (key, view) => ({ account, overview, approvals: orders, orders, renewals, products, agents, messages: messagesView, payouts, categories, settings: settingsView, security: (el) => security.view(el), districts: (el) => districts.view(el), applicants: (el) => applicants.view(el), dealers: (el) => dealers.view(el), packages: (el) => packages.view(el), leads: (el) => leads.view(el), reports: (el) => reports.view(el), discounts: (el) => discounts.view(el), backup: (el) => backup.view(el), errors: (el) => errors.view(el), test: (el) => testData.view(el), training: (el) => training.view(el), connections: (el) => connections.view(el) }[key](view)),
  });

  async function refreshBadges(range) {
    if (finance) return null;
    try {
      const o = await api(`/api/admin/overview${range ? `?range=${encodeURIComponent(range)}` : ''}`);
      security.badge(); connections.badge();
      shell.refreshBell();
      return o;
    } catch { return null; }
  }
  // The Security page is in admin-security.js. dateSpan and the CSV helper are defined below.
  const security = TN.security({ shell, dateSpan: (...a) => dateSpan(...a), datePresets: () => DATE_PRESETS, downloadCsv: (...a) => downloadCsv(...a), finance });
  // The Districts page (map and district teams) is in admin-districts.js.
  const districts = TN.districts({ shell, dateSpan: (...a) => dateSpan(...a), datePresets: () => DATE_PRESETS, openAgent: (code) => goSearch('agents', code), approve: (...a) => approveAgent(...a) });
  // The Applicants page (steps, notes and next calls) is in admin-applicants.js.
  const applicants = TN.applicants({ shell, approve: (...a) => approveAgent(...a), reject: (...a) => rejectAgent(...a), shops: { approve: (...a) => dealers.approve(...a), open: (x) => dealers.open(x) } });
  // The Dealer shops page is in admin-dealers.js.
  const dealers = TN.dealers({ shell, chat: (id) => openStoreChat(id) });
  const packages = TN.packages({ shell, finance }); // admin-packages.js
  // The Leads page (customers agents are talking to, and meetings) is in leads.js.
  const leads = TN.leads.office({ shell });
  // The Reports page is in admin-reports.js.
  const reports = TN.reports({ dateSpan: (...a) => dateSpan(...a), datePresets: () => DATE_PRESETS, downloadCsv: (...a) => downloadCsv(...a), shell });
  // The Training page (lessons and marketing files for the agents) is in admin-training.js.
  const training = TN.training({ shell });
  // The Connections page (products like OnlineXco that send their payments here) is in admin-connections.js.
  const connections = TN.connections({ shell });
  // The Discounts page (codes for the checkout) is in admin-discounts.js.
  const discounts = TN.discounts({ shell });
  // The Backup page is in admin-backup.js.
  const backup = TN.backup({ shell });
  // The Errors page is in admin-errors.js.
  const errors = TN.errors({ shell });
  // The Test data page (only on the test site) is in admin-test.js.
  const testData = TN.testData({ shell });
  // The commission limit from Settings: at most pct % of the price less your cost (priceFor() in backend/server.js). No known cost = no limit yet.
  let caps = { first: 0, renew: 0 };
  const loadCaps = async () => { const s = await api('/api/admin/settings'); caps = { first: Number(s.comm_cap_first) || 0, renew: Number(s.comm_cap_renew) || 0 }; };
  if (!finance) loadCaps().catch(() => {}); // only for the previews in the forms; the server uses its own
  refreshBadges();

  const waPhone = (p) => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '94' + d.slice(1); return d; };
  const pctOf = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '0%');
  const commLabel = (type, val) => (type === 'percent' ? `${+Number(val).toFixed(2)}%` : 'Fixed');
  const field = (label, html, hint) => `<label class="field"><span>${label}${hint ? ` <span class="hint">${hint}</span>` : ''}</span>${html}</label>`;

  // ============================================================ FILTERS (Orders, Agents, Payouts, Products)
  // A "Filters" button opens a panel of choices; each active filter shows as a chip with an x; "Clear all" resets.
  // defs: [{ key, label, type: 'select' | 'date', options: [[value, label], ...] (select), all: 'Any ...' }]
  const DATE_PRESETS = [['', 'Any time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'],
    ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year'], ['custom', 'Pick dates']];
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // A date choice -> { from, to } as 'YYYY-MM-DD' (either may be empty), or null for "any time".
  function dateSpan(preset, from, to) {
    const now = new Date();
    const day = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return ymd(d); };
    switch (preset) {
      case 'today': return { from: ymd(now), to: ymd(now) };
      case 'yesterday': return { from: day(1), to: day(1) };
      case '7d': return { from: day(6), to: ymd(now) };
      case '30d': return { from: day(29), to: ymd(now) };
      case 'month': return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: ymd(now) };
      case 'lastmonth': return { from: ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: ymd(new Date(now.getFullYear(), now.getMonth(), 0)) };
      case 'year': return { from: `${now.getFullYear()}-01-01`, to: ymd(now) };
      case 'custom': return from || to ? { from: from || '', to: to || '' } : null;
      default: return null;
    }
  }
  const inSpan = (when, span) => { if (!span) return true; const d = String(when || '').slice(0, 10); return (!span.from || d >= span.from) && (!span.to || d <= span.to); };
  const fmtDay = (s) => (s ? TN.fmtDate(`${s} 00:00:00`) : '');

  function filterBar(box, defs, state, onChange) {
    let open = false;
    const isOn = (d) => (d.type === 'date' ? !!dateSpan(state[d.key], state[`${d.key}_from`], state[`${d.key}_to`]) : !!state[d.key]);
    const chipText = (d) => {
      if (d.type === 'date') {
        const v = state[d.key];
        if (v !== 'custom') return `${d.label}: ${(DATE_PRESETS.find(([k]) => k === v) || ['', v])[1]}`;
        const f = state[`${d.key}_from`]; const t = state[`${d.key}_to`];
        return `${d.label}: ${f && t ? `${fmtDay(f)} - ${fmtDay(t)}` : f ? `from ${fmtDay(f)}` : `until ${fmtDay(t)}`}`;
      }
      const flat = (d.options || []).flatMap((o) => (o.group ? o.items : [o]));
      const opt = flat.find(([k]) => String(k) === String(state[d.key]));
      return `${d.label}: ${opt ? opt[1] : state[d.key]}`;
    };
    const inputFor = (d) => {
      if (d.type === 'date') {
        const custom = state[d.key] === 'custom';
        return `<label class="field"><span>${esc(d.label)}</span><select class="select" data-fk="${d.key}">${DATE_PRESETS.map(([k, l]) => `<option value="${k}" ${state[d.key] === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <div class="fdates" ${custom ? '' : 'hidden'}><input class="input" type="date" data-fk="${d.key}_from" value="${esc(state[`${d.key}_from`] || '')}" aria-label="From">
          <span class="small muted">to</span><input class="input" type="date" data-fk="${d.key}_to" value="${esc(state[`${d.key}_to`] || '')}" aria-label="To"></div></label>`;
      }
      return `<label class="field"><span>${esc(d.label)}</span><select class="select" data-fk="${d.key}"><option value="">${esc(d.all || 'Any')}</option>
        ${(d.options || []).map((o) => (o.group ? `<optgroup label="${esc(o.group)}">${o.items.map(([k, l]) => `<option value="${esc(k)}" ${String(state[d.key]) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</optgroup>`
          : `<option value="${esc(o[0])}" ${String(state[d.key]) === String(o[0]) ? 'selected' : ''}>${esc(o[1])}</option>`)).join('')}</select></label>`;
    };
    const draw = () => {
      const on = defs.filter(isOn);
      box.innerHTML = `<div class="fbar">
          <button type="button" class="btn sm ${on.length ? 'brand' : 'ghost'}" data-ftoggle aria-expanded="${open}">${icon('sliders', 'sm')}Filters${on.length ? ` <span class="fcount">${on.length}</span>` : ''}</button>
          ${on.map((d) => `<span class="fchip">${esc(chipText(d))}<button type="button" data-fx="${d.key}" aria-label="Remove filter ${esc(d.label)}">${icon('x', 'sm')}</button></span>`).join('')}
          ${on.length > 1 ? '<button type="button" class="linkish small" data-fall>Clear all</button>' : ''}</div>
        <div class="fpanel" ${open ? '' : 'hidden'}>${defs.map(inputFor).join('')}</div>`;
    };
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-ftoggle]')) { open = !open; draw(); return; }
      const x = e.target.closest('[data-fx]');
      const all = e.target.closest('[data-fall]');
      if (!x && !all) return;
      for (const d of defs) {
        if (all || d.key === x.dataset.fx) { state[d.key] = ''; if (d.type === 'date') { state[`${d.key}_from`] = ''; state[`${d.key}_to`] = ''; } }
      }
      draw(); onChange();
    });
    box.addEventListener('redraw', draw);
    box.addEventListener('change', (e) => {
      const k = e.target.dataset.fk;
      if (!k) return;
      state[k] = e.target.value;
      const d = defs.find((y) => y.key === k);
      if (d && d.type === 'date') { const fd = e.target.closest('.field').querySelector('.fdates'); if (fd) fd.hidden = e.target.value !== 'custom'; }
      // Keep the open panel as it is (so focus stays put); only the chips row is redrawn.
      const panel = box.querySelector('.fpanel');
      draw();
      box.querySelector('.fpanel').replaceWith(panel);
      onChange();
    });
    draw();
    return { redraw: draw, active: () => defs.filter(isOn).length };
  }
  const { downloadCsv } = TN;
  const limited = (comm, price, cost, known, pct) => (pct && known ? Math.max(0, Math.min(comm, Math.floor((price - cost) * pct / 100))) : comm);
  const commOf = (price, type, val) => Math.max(0, Math.min(price, Math.round(type === 'percent' ? price * (Number(val) || 0) / 100 : Number(val) || 0)));

  // ============================================================ OVERVIEW
  // ---------- small SVG / HTML charts for the dashboard (colours follow the colour theme)
  let gid = 0;
  const shortMoney = (n) => { const v = Math.abs(n); const s = v >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : v >= 1e3 ? `${+(n / 1e3).toFixed(v >= 1e5 ? 0 : 1)}k` : String(Math.round(n)); return `${settings.currency} ${s}`; };
  // Smooth path through points (Catmull-Rom turned into cubic curves).
  function smoothPath(pts) {
    if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : '';
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0]},${p2[1]}`;
    }
    return d;
  }
  function sparkSvg(values, color = 'var(--brand)') {
    const W = 220, H = 56, vals = values.length ? values : [0, 0];
    const max = Math.max(1, ...vals);
    const pts = vals.map((v, i) => [+(i * (W / Math.max(1, vals.length - 1))).toFixed(1), +(H - 6 - (Math.max(0, v) / max) * (H - 18)).toFixed(1)]);
    const id = `sg${++gid}`;
    const line = smoothPath(pts);
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${line} L${W},${H} L0,${H} Z" fill="url(#${id})"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2.2" vector-effect="non-scaling-stroke"/></svg>`;
  }
  function donutSvg(segs, center, sub) {
    const R = 62, C = 2 * Math.PI * R, total = segs.reduce((s, x) => s + x.v, 0);
    let off = 0;
    const rings = total ? segs.map((s) => {
      const len = (s.v / total) * C;
      const gap = segs.filter((x) => x.v).length > 1 ? 3 : 0;
      const el = `<circle class="seg" r="${R}" cx="85" cy="85" fill="none" stroke="${s.c}" stroke-width="22" stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 85 85)"><title>${esc(s.label)}</title></circle>`;
      off += len;
      return el;
    }).join('') : '';
    return `<svg class="donut" viewBox="0 0 170 170" role="img" aria-label="${esc(sub)}"><circle r="${R}" cx="85" cy="85" fill="none" stroke="var(--surface-2)" stroke-width="22"/>${rings}
      <text class="d-total" x="85" y="88" text-anchor="middle">${esc(center)}</text><text class="d-sub" x="85" y="108" text-anchor="middle">${esc(sub)}</text></svg>`;
  }
  function lineSvg(labels, a, b) {
    const W = 600, H = 220, L = 52, B = 26, T = 22;
    const max = Math.max(4, ...a, ...b);
    let nice = (() => { const p = 10 ** Math.floor(Math.log10(max)); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= max) return m * p; return 10 * p; })();
    if (nice < 100) nice = Math.ceil(nice / 4) * 4; // whole-number grid lines on tiny scales
    const x = (i) => L + (i * (W - L - 16)) / Math.max(1, labels.length - 1);
    const y = (v) => T + (H - T - B) * (1 - Math.max(0, v) / nice);
    let g = '';
    for (let i = 0; i <= 4; i++) { const yy = T + (H - T - B) * (i / 4); g += `<line class="grid" x1="${L}" x2="${W - 8}" y1="${yy}" y2="${yy}"/><text x="${L - 8}" y="${yy + 4}" text-anchor="end">${esc(shortMoney(nice * (1 - i / 4)).replace(`${settings.currency} `, ''))}</text>`; }
    labels.forEach((l, i) => { g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(l)}</text>`; });
    const pa = a.map((v, i) => [x(i), y(v)]), pb = b.map((v, i) => [x(i), y(v)]);
    const id = `lg${++gid}`;
    const last = pa[pa.length - 1];
    const tip = shortMoney(a[a.length - 1]);
    const tw = tip.length * 7 + 14;
    return `<svg class="lchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Revenue and profit by month">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--brand)" stop-opacity=".22"/><stop offset="1" stop-color="var(--brand)" stop-opacity="0"/></linearGradient></defs>${g}
      <path d="${smoothPath(pa)} L${last[0]},${H - B} L${L},${H - B} Z" fill="url(#${id})"/>
      <path d="${smoothPath(pb)}" fill="none" stroke="var(--chart-2)" stroke-width="2.4" stroke-dasharray="6 5"/>
      <path d="${smoothPath(pa)}" fill="none" stroke="var(--brand)" stroke-width="3"/>
      ${pa.map(([px, py], i) => `<circle cx="${px}" cy="${py}" r="${i === pa.length - 1 ? 6 : 4}" fill="var(--surface)" stroke="var(--brand)" stroke-width="2.5"><title>${esc(labels[i])}: ${esc(money(a[i]))} sales, ${esc(money(b[i]))} profit</title></circle>`).join('')}
      <g class="tip"><rect x="${Math.min(W - tw - 4, last[0] - tw / 2)}" y="${last[1] - 34}" width="${tw}" height="22" rx="7"/><text x="${Math.min(W - tw - 4, last[0] - tw / 2) + tw / 2}" y="${last[1] - 19}" text-anchor="middle">${esc(tip)}</text></g></svg>`;
  }
  const trendHtml = (c) => (c == null ? '<span class="trend flat">&mdash;</span>'
    : `<span class="trend ${c > 0 ? 'up' : c < 0 ? 'down' : 'flat'}">${icon(c >= 0 ? 'trendUp' : 'trendDown')}${Math.abs(c)}%</span>`);
  // Fill missing days/months with zeros so sparklines span the whole range.
  function series(rows, key, dash) {
    const by = new Map(rows.map((r) => [r.d, r[key] || 0]));
    const out = [];
    const pad = (n) => String(n).padStart(2, '0');
    if (dash.range === 'all') return rows.map((r) => r[key] || 0);
    const now = new Date();
    const start = dash.range === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getFullYear(), now.getMonth(), now.getDate() - (dash.days - 1));
    for (let d = new Date(start); d <= now; d.setDate(d.getDate() + 1)) out.push(by.get(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`) || 0);
    return out;
  }
  const RANGES = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['month', 'This month'], ['all', 'All time']];

  const OV_TABS = [['team', 'Team'], ['districts', 'Districts'], ['sales', 'Sales'], ['dealers', 'Dealer shops']];

  async function overview(view) {
    shell.actions(`<button class="btn sm brand" data-new-product>${icon('plus', 'sm')}<span class="desktop-only">Add product</span></button>`);
    const range = TN.store.get('ovRange', 'month');
    const [oRes, distData] = await Promise.all([
      refreshBadges(range).then((r) => r || api(`/api/admin/overview?range=${range}`)),
      api('/api/admin/districts').catch(() => null),
    ]);
    const o = oRes;
    const d = o.dash;

    // Last 6 months bar chart
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`, label: m.toLocaleDateString('en-GB', { month: 'short' }) });
    }
    const mBy = new Map(d.monthly.map((m) => [m.m, m]));
    const monthVals = months.map((m) => ({ label: m.label, rev: (mBy.get(m.key) || {}).rev || 0 }));
    const maxRev = Math.max(1, ...monthVals.map((x) => x.rev));
    const barsHtml = `<div class="exec-bars">${monthVals.map((x) => {
      const pct = x.rev ? Math.max(10, Math.round((x.rev / maxRev) * 100)) : 4;
      const lbl = x.rev >= 100000 ? shortMoney(x.rev) : x.rev ? money(x.rev) : '0';
      return `<div class="exec-bar"><span class="exec-bar-val">${esc(lbl)}</span><div class="exec-bar-fill ${x.rev ? '' : 'zero'}" style="height:${pct}%" title="${esc(`${x.label}: ${money(x.rev)}`)}"></div><span class="exec-bar-lbl">${esc(x.label)}</span></div>`;
    }).join('')}</div>`;

    // Live Sri Lanka district coverage map
    const M = TN.DISTRICT_MAP;
    const dByName = new Map(((distData && distData.districts) || []).map((x) => [x.name, x]));
    const mapPaths = Object.entries(M.paths).map(([name, path]) => {
      const row = dByName.get(name) || { active: 0 };
      const cls = row.active >= 5 ? 'c-hi' : row.active >= 2 ? 'c-mid' : row.active >= 1 ? 'c-low' : 'c-zero';
      return `<path d="${path}" class="${cls}" data-go-dist="${esc(name)}"><title>${esc(`${name}: ${row.active} active agent${row.active === 1 ? '' : 's'}`)}</title></path>`;
    }).join('');
    const mapHtml = `<svg class="exec-map-svg" viewBox="${M.box}" role="img" aria-label="Sri Lanka district coverage map">${mapPaths}</svg>`;

    // Needs attention rows
    const att = [];
    if (o.slips_to_check) att.push(['#orders', 'bank', 'Payment slips to check', o.slips_to_check, 'c-red']);
    if (o.to_deliver) att.push(['#orders', 'code', 'Orders to deliver', o.to_deliver, 'c-blue']);
    if (o.pending_agents) att.push(['#applicants', 'users', 'Agent applications', o.pending_agents, 'c-red']);
    if (o.renewals) att.push(['#renewals', 'refresh', 'Renewals due', o.renewals, 'c-amber']);
    if (o.to_check) att.push(['#payouts', 'briefcase', 'Ownership / commission reviews', o.to_check, 'c-amber']);
    if (o.to_approve) att.push(['#payouts', 'wallet', 'Commissions ready to approve', o.to_approve, 'c-green']);
    if (o.no_cost) att.push(['#payouts', 'alert', 'Orders missing product cost', o.no_cost, 'c-amber']);
    if (o.low_keys && o.low_keys.length) att.push(['#products', 'key', 'Products low on keys', o.low_keys.length, 'c-red']);
    const attHtml = att.length
      ? `<div class="exec-att">${att.map(([href, ic, label, n, tone]) => `<a href="${href}">${icon(ic, 'sm')}<span class="lbl">${esc(label)}</span><span class="cnt ${tone}">${n}</span></a>`).join('')}</div>`
      : `<div class="ov-empty" style="padding:20px 10px">${icon('check', 'lg')}<b>All caught up</b>Nothing needs attention right now.</div>`;

    const recentHtml = d.recent.length ? `<div class="table-scroll"><table class="ptable"><thead><tr><th>Order</th><th>Customer</th><th>Agent</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>
      ${d.recent.map((r) => `<tr class="go" data-go-order="${esc(r.order_no)}"><td><b style="color:var(--brand)">${esc(r.order_no)}</b><div class="small muted">${TN.fmtDate(r.created_at)}</div></td>
        <td><b>${esc(r.customer_name)}</b>${r.email ? `<div class="small muted">${esc(r.email)}</div>` : ''}</td>
        <td>${r.agent_name ? esc(r.agent_name) : '<span class="muted">Direct</span>'}</td>
        <td class="num"><b>${money(r.total)}</b></td><td>${TN.statusPill(r.status)}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="ov-empty">${icon('receipt', 'lg')}<b>No orders yet</b>New orders will appear here.</div>`;

    const topProducts = o.top_products || [];
    const topProductMax = Math.max(1, ...topProducts.map((p) => p.rev));
    const topProductsHtml = topProducts.length ? `<div class="admin-product-list">${topProducts.map((p, i) => `<div class="admin-product">
      <span class="admin-product-rank">${i + 1}</span><span class="admin-product-info"><b>${esc(p.name)}</b><small>${p.qty} sold</small><span class="admin-product-track"><i style="width:${Math.round((p.rev / topProductMax) * 100)}%"></i></span></span>
      <strong>${money(p.rev)}</strong></div>`).join('')}</div>`
      : `<div class="ov-empty">${icon('tag', 'lg')}<b>No products sold yet</b>Sales will appear here.</div>`;

    const teamMax = Math.max(1, ...d.team.map((t) => t.sales));
    const teamHtml = d.team.length ? `<div class="table-scroll"><table class="ptable"><thead><tr><th>Agent</th><th class="num">Orders</th><th class="num">Sales</th><th class="num">Earned</th><th>Share</th></tr></thead><tbody>
      ${d.team.map((t) => `<tr class="go" data-go-agent="${esc(t.agent_code)}"><td><div class="who"><span class="avatar lv-${t.level || 1}">${esc(TN.initials(t.name))}</span><span><b>${esc(t.name)}</b><div class="small lv-text-${t.level || 1}">${TN.LEVEL_NAME[t.level] || 'Agent'}</div></span></div></td>
        <td class="num">${t.orders}</td><td class="num">${money(t.sales)}</td><td class="num">${money(t.earned)}</td>
        <td><div class="bar-track"><i style="width:${Math.round((t.sales / teamMax) * 100)}%"></i></div></td></tr>`).join('')}</tbody></table></div>`
      : `<div class="ov-empty">${icon('users', 'lg')}<b>No active agents yet</b></div>`;

    const execKpi = (href, ic, tone, label, val) => `<a href="${href}" class="exec-kpi"><div class="exec-kpi-top"><span class="exec-kpi-ic ${tone}">${icon(ic, 'sm')}</span><span>${esc(label)}</span></div><div class="exec-kpi-val">${val}</div></a>`;

    view.innerHTML = `
      <div class="exec-head">
        <div><h2>Network overview</h2><p>Manage partners, orders and sales across Sri Lanka.</p></div>
        <label class="range-select">${icon('calendar', 'sm')}<span class="sr-only">Date range</span><select id="ovRange">${RANGES.map(([k, l]) => `<option value="${k}" ${k === d.range ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <div class="exec-kpis">
        ${execKpi('#districts', 'pin', 't-blue', 'District coverage', `${d.network.districts} / 25`)}
        ${execKpi('#agents', 'users', 't-indigo', 'Business Development Managers', d.network.managers)}
        ${execKpi('#agents', 'users', 't-sky', 'Team Leaders', d.network.leaders)}
        ${execKpi('#agents', 'users', 't-teal', 'Sales Partners', d.network.partners)}
        ${execKpi('#orders', 'chart', 't-blue', 'Confirmed sales', money(d.kpis.revenue.value))}
        ${execKpi('#payouts', 'wallet', 't-amber', 'Commissions payable', money(o.commission_owed))}
      </div>
      <div class="sec-tabs exec-tabs" role="tablist" aria-label="Overview">${OV_TABS.map(([k, l]) => `<button type="button" role="tab" id="ovTab-${k}" data-tab="${k}" aria-controls="ovPanel">${l}</button>`).join('')}</div>
      <div id="ovPanel" role="tabpanel"></div>`;
    const card = (title, side, body) => `<section class="exec-card"><div class="exec-card-head"><h3>${title}</h3>${side}</div>${body}</section>`;
    const more = (href, label) => `<a href="${href}" class="link-arrow">${label} ${icon('arrowRight', 'sm')}</a>`;
    const attention = card('Needs attention', `<span class="small muted">${att.length ? `${att.length} item${att.length === 1 ? '' : 's'}` : 'All clear'}</span>`, attHtml);
    const recent = card('Recent orders', more('#orders', 'View all'), recentHtml);
    const top = [...dByName.values()].filter((x) => x.active).sort((a, b) => b.active - a.active || a.name.localeCompare(b.name)).slice(0, 5);
    const topHtml = top.length ? `<div class="exec-att">${top.map((x) => `<a href="#districts">${icon('pin', 'sm')}<span class="lbl">${esc(x.name)}<small>${esc((x.manager || []).map((m) => m.name).join(', ')) || 'No manager lives here'}</small></span><span class="cnt c-blue">${x.active}</span></a>`).join('')}</div>`
      : `<div class="ov-empty">${icon('pin', 'lg')}<b>No active people yet</b></div>`;
    const PANELS = {
      districts: () => `<div class="exec-grid">
        <section class="exec-card">
          <div class="exec-card-head"><h3>District coverage</h3><a href="#districts" class="link-arrow">Full map ${icon('arrowRight', 'sm')}</a></div>
          <div class="exec-map-body">
            <div>${mapHtml}</div>
            <div class="exec-map-stats">
              <div class="exec-mstat"><span class="exec-kpi-ic t-blue">${icon('users', 'sm')}</span><div><b>${o.active_agents}</b><small>Active agents</small></div></div>
              <div class="exec-mstat"><span class="exec-kpi-ic t-teal">${icon('pin', 'sm')}</span><div><b>${d.network.districts} / 25</b><small>Districts covered</small></div></div>
              <div class="exec-mstat"><span class="exec-kpi-ic t-amber">${icon('receipt', 'sm')}</span><div><b>${d.kpis.orders.value}</b><small>Orders (${esc(d.label)})</small></div></div>
              <a href="#districts" class="link-arrow" style="margin-top:4px">View district map ${icon('arrowRight', 'sm')}</a>
            </div>
          </div>
          <div class="exec-legend">
            <span><i style="background:#2563eb"></i>5+ agents</span>
            <span><i style="background:#4caf50"></i>2–4 agents</span>
            <span><i style="background:#e8b339"></i>1 agent</span>
            <span><i style="background:#cbd5e1"></i>No agents</span>
          </div>
        </section>
        <div class="exec-col">${card('Top districts', '<span class="small muted">Active people</span>', topHtml)}${attention}</div>
      </div>${recent}`,
      team: () => `<div class="exec-grid wide-l">${card('Team performance', more('#agents', 'All agents'), teamHtml)}<div class="exec-col">${attention}</div></div>`,
      dealers: () => '<div class="skel" style="height:420px;border-radius:16px"></div>',
      sales: () => `<div class="exec-grid"><div class="exec-col">${card('Sales in the last 6 months', `<span class="exec-pill-total">${esc(d.label[0].toUpperCase() + d.label.slice(1))}: ${money(d.kpis.revenue.value)}</span>`, barsHtml)}${attention}</div>
        <div class="exec-col">${card('Top products', more('#products', 'View all'), topProductsHtml)}</div></div>${recent}`,
    };
    const tabs = $$('.exec-tabs button', view);
    const openTab = (key) => {
      TN.store.set('ovTab', key);
      tabs.forEach((b) => { const on = b.dataset.tab === key; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
      const panel = $('#ovPanel');
      panel.setAttribute('aria-labelledby', `ovTab-${key}`);
      panel.onclick = null;
      panel.innerHTML = PANELS[key]();
      if (key === 'dealers') {
        const box = document.createElement('div');
        panel.replaceChildren(box);
        box.innerHTML = PANELS.dealers();
        dealers.panel(box).catch((ex) => { box.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; });
        return;
      }
      panel.querySelectorAll('[data-go-order]').forEach((r) => r.addEventListener('click', () => goSearch('orders', r.dataset.goOrder)));
      panel.querySelectorAll('[data-go-agent]').forEach((r) => r.addEventListener('click', () => goSearch('agents', r.dataset.goAgent)));
      panel.querySelectorAll('[data-go-dist]').forEach((p) => p.addEventListener('click', () => { location.hash = 'districts'; }));
    };
    tabs.forEach((b, i) => {
      b.addEventListener('click', () => openTab(b.dataset.tab));
      b.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const to = tabs[(i + step + tabs.length) % tabs.length];
        openTab(to.dataset.tab); to.focus();
      });
    });
    openTab(PANELS[TN.store.get('ovTab', '')] ? TN.store.get('ovTab', '') : 'districts');
    $('#ovRange').addEventListener('change', (e) => { TN.store.set('ovRange', e.target.value); overview(view); });
  }

  // ============================================================ ORDERS
  const ORDER_TABS = [['slip', '1. Check slips'], ['in_progress', '2. To deliver'], ['awaiting_payment', '3. Waiting payment'], ['delivered', '4. Delivered'], ['', 'All'], ['refunded', 'Refunded'], ['cancelled', 'Cancelled']];

  async function orders(view) {
    const [first, team, agentList, prodList] = await Promise.all([api('/api/admin/orders'), api('/api/admin/admins').then((l) => l.filter((x) => x.role === 'admin')).catch(() => []), api('/api/admin/agents').catch(() => []), api('/api/admin/products').catch(() => [])]);
    let data = first;
    let filter = data.counts.slip ? 'slip' : (data.counts.in_progress ? 'in_progress' : '');
    let q = '';
    // More filters: date, agent (one agent, or a leader with their whole team), product, the agent's district, direct/agent sales.
    const fs = { date: '', date_from: '', date_to: '', agent: '', product: '', dist: '', kind: '', to: '', pay: '' };
    const kidsAll = childrenMap(agentList);
    const teamIds = (id) => new Set([id, ...descendants(id, kidsAll).map((x) => x.a.id)]);
    const leaders = agentList.filter((a) => (kidsAll.get(a.id) || []).length).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    const productNames = [...new Set([...prodList.map((p) => p.name), ...data.orders.flatMap((o) => o.items.map((i) => i.product_name))])].sort();
    const agentDists = [...new Set(agentList.map((a) => a.district).filter(Boolean))];
    view.innerHTML = `<div class="chips" id="chips" style="margin-bottom:14px"></div>
      <div class="toolbar"><div class="input-group">${icon('search', 'sm')}<input class="input" id="q" type="search" placeholder="Order no, customer, phone, email or agent" aria-label="Search orders"></div></div>
      <div id="fbox"></div><div id="fsum"></div>
      <div id="list"></div>`;
    let span = null;
    const load = async () => {
      const qs = span ? `?${new URLSearchParams({ ...(span.from ? { from: span.from } : {}), ...(span.to ? { to: span.to } : {}) })}` : '';
      data = await api(`/api/admin/orders${qs}`);
    };
    const reload = async () => { await load(); render(); refreshBadges(); };
    const fb = filterBar($('#fbox'), [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'agent', label: 'Agent', all: 'Any agent', options: [
        ...(leaders.length ? [{ group: 'Whole team (leader + everyone under them)', items: leaders.map((a) => [`t${a.id}`, `${a.name} + team`]) }] : []),
        { group: 'One agent only', items: agentList.slice().sort((a, b) => a.name.localeCompare(b.name)).map((a) => [`a${a.id}`, `${a.name} (${a.agent_code})`]) }] },
      { key: 'to', label: 'Assigned to', all: 'Anyone', options: [['none', 'Nobody yet'], ...team.map((t) => [String(t.id), t.me ? `${t.name} (you)` : t.name])] },
      { key: 'kind', label: 'Sold by', all: 'Anyone', options: [['direct', 'Direct (no agent)'], ['agent', 'Through an agent'], ['shop', 'Through a dealer shop']] },
      { key: 'pay', label: 'Payment', all: 'Any payment', options: [['first', 'First payments'], ['renewal', 'Renewals']] },
      { key: 'product', label: 'Product', all: 'Any product', options: productNames.map((n) => [n, n]) },
      { key: 'dist', label: "Agent's district", all: 'Any district', options: TN.DISTRICTS.filter((d) => agentDists.includes(d)).map((d) => [d, d]) },
    ], fs, async () => {
      const next = dateSpan(fs.date, fs.date_from, fs.date_to);
      if (JSON.stringify(next) !== JSON.stringify(span)) { span = next; $('#list').innerHTML = '<div class="skel" style="height:220px;border-radius:18px"></div>'; await load(); }
      render();
    });
    const match = (o) => !filter || (filter === 'slip' ? o.status === 'awaiting_payment' && o.slip : filter === 'in_progress' ? ['paid', 'in_progress'].includes(o.status) : filter === 'refunded' ? o.refunded > 0 : o.status === filter);
    const nextStep = (o) => (o.status === 'awaiting_payment' ? (o.slip ? `<span class="badge warn">${icon('bank', 'sm')}Check slip</span>` : TN.payBadge(o) || '<span class="badge">No slip yet</span>')
      : ['paid', 'in_progress'].includes(o.status) ? `<span class="badge info">${icon('code', 'sm')}Deliver</span>` : '');
    const who = (o) => (o.assigned_name ? `<span class="badge brand">${icon('user', 'sm')}${esc(o.assigned_name)}</span>`
      : ['delivered', 'cancelled', 'refunded'].includes(o.status) ? '' : '<span class="badge">Not assigned</span>');
    const shopLine = (o) => (o.shop ? `<div class="small ord-shop">${icon('store', 'sm')}<span>${esc(o.shop.shop)}</span></div>` : '');
    const partLine = (o) => (o.status === 'awaiting_payment' && o.received ? `<div class="small" style="color:var(--warn)">${money(o.received)} came</div>` : '');
    const backLine = (o) => (o.refunded ? `<div class="small" style="color:var(--bad);white-space:nowrap">&minus; ${money(o.refunded)} back</div>` : '');
    // Everything except the status tabs (so the tab counts show what each tab would hold).
    const passes = (o) => {
      const s = q.trim().toLowerCase();
      if (s && !`${o.order_no} ${o.customer_name} ${o.phone} ${o.email} ${o.customer_district} ${o.agent_name || ''} ${o.agent_code || ''} ${o.shop ? `${o.shop.shop} ${o.shop.dealer} ${o.shop.branch}` : ''} ${o.assigned_name || ''}`.toLowerCase().includes(s)) return false;
      if (!inSpan(o.created_at, span)) return false;
      if (fs.to && (fs.to === 'none' ? o.assigned_to || o.status === 'cancelled' : String(o.assigned_to) !== fs.to)) return false;
      if (fs.pay && (fs.pay === 'renewal') !== !!o.sub_id) return false;
      if (fs.kind === 'direct' && o.agent_id) return false;
      if (fs.kind === 'agent' && !o.agent_id) return false;
      if (fs.kind === 'shop' && !o.shop) return false;
      if (fs.agent) {
        const id = Number(fs.agent.slice(1));
        if (fs.agent[0] === 'a' ? o.agent_id !== id : !teamIds(id).has(o.agent_id)) return false;
      }
      if (fs.product && !o.items.some((i) => i.product_name === fs.product)) return false;
      if (fs.dist && o.agent_district !== fs.dist) return false;
      return true;
    };
    let shown = [];

    function render() {
      const base = data.orders.filter(passes);
      const cnt = { '': base.length, slip: 0, awaiting_payment: 0, in_progress: 0, delivered: 0, cancelled: 0, refunded: 0 };
      for (const o of base) {
        if (o.status === 'awaiting_payment' && o.slip) cnt.slip++;
        if (['paid', 'in_progress'].includes(o.status)) cnt.in_progress++; else if (o.status !== 'refunded' && cnt[o.status] !== undefined) cnt[o.status]++;
        if (o.refunded) cnt.refunded++;
      }
      $('#chips').innerHTML = ORDER_TABS.map(([k, l]) => `<button class="chip ${filter === k ? 'active' : ''}" data-f="${k}">${l} <span class="count">${cnt[k]}</span></button>`).join('');
      const rows = base.filter(match);
      shown = rows;
      // Totals of what is shown (cancelled orders count, but not their money).
      const live = rows.filter((o) => o.status !== 'cancelled');
      const sum = (f) => live.reduce((t, o) => t + f(o), 0);
      $('#fsum').innerHTML = rows.length ? `<div class="fsum"><span><b>${rows.length}</b> order${rows.length === 1 ? '' : 's'}</span>
          <span>Sales <b>${money(sum((o) => o.total - o.refunded))}</b></span><span>Profit <b style="color:var(--ok)">${money(sum((o) => o.profit))}</b></span>
          <span>Commission <b>${money(sum((o) => o.total_commission - o.comm_back))}</b></span>
          ${data.limited ? '<span class="small muted">Newest 2,000 only: pick a date range to see older orders</span>' : ''}
          <span class="spacer"></span><button type="button" class="btn sm ghost" id="csv">${icon('download', 'sm')}Export CSV</button></div>` : '';
      if (!rows.length) { $('#list').innerHTML = `<div class="empty card"><div class="ei">${icon('receipt', 'lg')}</div><b>${filter === 'slip' ? 'All payment slips checked' : 'No orders here'}</b>${fb.active() || q ? 'Try removing a filter.' : ''}</div>`; return; }
      if (filter === 'slip') {
        $('#list').innerHTML = `<div class="pay-app-grid">${rows.map((o) => {
          const items = (o.items || []).map((i) => `${i.product_name} (${i.plan_name})${i.qty > 1 ? ` ×${i.qty}` : ''}`).join(', ');
          const allAuto = !o.items.some((i) => i.delivery_mode === 'manual');
          return `<article class="card pay-app-card">
            <div class="pay-app-head">
              <div><b>${esc(o.order_no)}</b><div class="small muted">${TN.fmtDate(o.created_at, true)}</div></div>
              <b class="tnum" style="font-size:18px;color:var(--brand)">${money(o.total)}</b>
            </div>
            <div class="small" style="margin-bottom:8px"><b>${esc(o.customer_name)}</b> &middot; ${esc(o.phone || '')}${o.agent_name ? `<div class="muted">Agent: ${esc(o.agent_name)} (${esc(o.agent_code || '')})</div>` : ''}</div>
            <div class="small muted" style="margin-bottom:10px">${esc(items)}</div>
            ${TN.isPdf(o.slip) ? `<a class="pay-app-slip" href="${esc(o.slip)}" target="_blank" rel="noopener" style="display:flex;align-items:center;justify-content:center;gap:10px;padding:28px 14px;color:var(--brand);font-weight:700">${icon('receipt')}<span>Open PDF payment slip</span></a>` : `<a class="pay-app-slip" href="${esc(o.slip)}" target="_blank" rel="noopener" title="Open full slip"><img src="${esc(o.slip)}" alt="Payment slip" loading="lazy"></a>`}
            <div class="row wrap-row" style="gap:8px;margin-top:auto">
              <button type="button" class="btn sm primary" data-quick-approve="${o.id}" style="flex:1">${icon('check', 'sm')}${allAuto ? 'Approve & deliver' : 'Approve payment'}</button>
              <button type="button" class="btn sm ghost" data-open="${o.id}">Details</button>
            </div>
          </article>`;
        }).join('')}</div>`;
        return;
      }
      $('#list').innerHTML = `<div class="table-wrap d-only"><table class="t"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Agent</th><th>Assigned to</th><th class="num">Total</th><th class="num">Profit</th><th>Status</th></tr></thead><tbody>
        ${rows.map((o) => `<tr class="clickable" data-open="${o.id}"><td><b>${esc(o.order_no)}</b><div class="small muted">${TN.fmtDate(o.created_at, true)}</div></td>
          <td>${esc(o.customer_name)}<div class="small muted">${esc(o.phone)}</div></td>
          <td class="small">${o.items.map((i) => `${esc(i.product_name)} <span class="muted">${esc(i.plan_name)}${i.qty > 1 ? ` &times;${i.qty}` : ''}</span>`).join('<br>')}</td>
          <td>${o.agent_name ? `${esc(o.agent_name)}<div class="small muted">${esc(o.agent_code)}</div>` : o.shop ? '' : '<span class="muted small">Direct</span>'}${shopLine(o)}</td>
          <td>${who(o)}</td>
          <td class="num"><b>${money(o.total)}</b>${partLine(o)}${backLine(o)}</td>
          <td class="num"><b style="color:${o.status === 'cancelled' ? 'var(--ink-3)' : o.profit < 0 ? 'var(--bad)' : 'var(--ok)'}">${money(o.profit)}</b></td>
          <td><div class="stack" style="gap:4px">${TN.statusPill(o.status)}${nextStep(o)}${o.sub_id ? `<span class="small muted">${o.sub_change ? 'Plan change' : 'Renewal'}</span>` : ''}</div></td></tr>`).join('')}</tbody></table></div>
        <div class="m-list m-only">${rows.map((o) => `<div class="m-item" data-open="${o.id}" style="cursor:pointer"><div class="grow"><b>${esc(o.customer_name)}</b>
          <small>${esc(o.order_no)} &middot; ${TN.timeAgo(o.created_at)}${o.agent_name ? ` &middot; ${esc(o.agent_name)} (${esc(o.agent_code)})` : ''}${o.shop ? ` &middot; ${esc(o.shop.shop)}` : ''}</small>
          <div class="row wrap-row" style="margin-top:6px;gap:6px">${TN.statusPill(o.status)}${nextStep(o)}${who(o)}</div></div>
          <div class="end"><b class="tnum">${money(o.total)}</b>${partLine(o)}${backLine(o)}<div class="small" style="color:var(--${o.profit < 0 ? 'bad' : 'ok'});font-weight:700">${o.profit < 0 ? '' : '+'}${money(o.profit)}</div></div></div>`).join('')}</div>`;
    }

    async function act(o, action, extra, m) {
      try {
        const r = await api(`/api/admin/orders/${o.id}`, { method: 'PUT', body: { action, ...extra } });
        const msg = r.part ? `${money(r.part)} saved. ${money(r.left)} is still to pay.` : action === 'confirm_payment' ? (r.status === 'delivered' ? 'Payment confirmed. Keys sent to the order page.' : 'Payment confirmed. Now deliver the work.')
          : action === 'deliver' ? 'Marked as delivered' : action === 'cancel' ? 'Order cancelled' : 'Saved';
        const ways = [r.emailed && 'email', r.texted && 'SMS'].filter(Boolean).join(' and ');
        const failed = [r.email_error && `The customer email failed: ${r.email_error}.`, r.sms_error && `The customer SMS failed: ${r.sms_error}.`].filter(Boolean).join(' ');
        toast(`${msg}${ways ? ` The customer was told by ${ways}.` : ''} ${failed}`.trim(), failed ? 'error' : undefined);
        if (m) m.close();
        await reload();
        const fresh = data.orders.find((x) => x.id === o.id);
        if (fresh && action !== 'cancel') openOrder(fresh);
        return '';
      } catch (e) { if (action !== 'confirm_payment') toast(e.message, 'error'); return e.message; }
    }

    // Give money back: all or a part. Shows what each agent loses before it is saved.
    function refundForm(o) {
      const left = o.total - o.refunded;
      const m = TN.modal({
        title: `Refund ${o.order_no}`,
        body: `<div class="form-grid">
          <div class="notice">${icon('info')}<div>Send the money to ${esc(o.customer_name)} at your bank. This records it and takes the commission back.</div></div>
          ${field('Amount to give back', `<input class="input" id="rAmt" type="number" min="1" max="${left}" inputmode="numeric" value="${left}">`, `(at most ${money(left)})`)}
          <div class="row wrap-row" id="rQuick" style="gap:8px;margin-top:-6px"><button type="button" class="chip" data-v="${left}">Everything</button>${left > 1 ? `<button type="button" class="chip" data-v="${Math.round(left / 2)}">Half</button>` : ''}</div>
          ${field('Reason', '<input class="input" id="rWhy" maxlength="200" placeholder="e.g. The key does not work">', '(agents see this)')}
          ${field('Bank reference', '<input class="input" id="rRef" maxlength="60" autocomplete="off">', '(optional)')}
          <div id="rSee"></div><div id="rErr" class="form-error" hidden></div></div>`,
        foot: '<button class="btn ghost" data-close>Close</button><button class="btn danger" id="rGo">Record refund</button>',
      });
      const amt = $('#rAmt', m.el);
      const see = () => {
        const v = Number(amt.value) || 0;
        const ok = v >= 1 && v <= left;
        $$('#rQuick .chip', m.el).forEach((b) => b.classList.toggle('active', Number(b.dataset.v) === v));
        // The same sum as reverse() in backend/src/ledger.js.
        const lose = o.splits.map((x) => ({ ...x, now: Math.max(0, (o.refunded + v >= o.total ? x.gross : Math.round((x.gross * (o.refunded + v)) / o.total)) - (x.gross - x.amount)) }));
        $('#rSee', m.el).innerHTML = !ok ? '' : `<div class="calc"><div class="sum-row"><span>Order after this</span><b>${v === left ? 'Refunded' : `${money(left - v)} kept`}</b></div>
          ${lose.map((x) => `<div class="sum-row"><span class="muted">${esc(x.name)}, commission</span><span style="color:var(--bad)">&minus; ${money(x.now)}</span></div>`).join('')}</div>
          ${v === left && o.items.some((i) => i.delivered) ? '<p class="small muted" style="margin:8px 0 0">The order page stops showing the keys and links. Switch the key off at its maker too, if you can.</p>' : ''}`;
        $('#rGo', m.el).disabled = !ok;
      };
      amt.addEventListener('input', see);
      $('#rQuick', m.el).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { amt.value = b.dataset.v; see(); } });
      see();
      $('#rGo', m.el).onclick = async (e) => {
        const b = e.currentTarget; const err = $('#rErr', m.el); err.hidden = true;
        TN.setBusy(b, true);
        try {
          const x = await api(`/api/admin/orders/${o.id}/refund`, { method: 'POST', body: { amount: amt.value, reason: $('#rWhy', m.el).value, ref: $('#rRef', m.el).value, before: o.refunded } });
          toast(`Refund recorded.${x.emailed ? ' The customer was told by email.' : ''}${x.email_error ? ` The customer email failed: ${x.email_error}.` : ''}`, x.email_error ? 'error' : undefined);
          m.close(); await reload();
          const fresh = data.orders.find((y) => y.id === o.id);
          if (fresh) openOrder(fresh);
        } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(b, false); }
      };
    }

    // A discount for this one order, before it is paid. The profit and the commission with it are shown before it is saved.
    function discountForm(o) {
      const list = o.asked || o.total;
      const m = TN.modal({
        title: `Discount on ${o.order_no}`,
        body: `<form class="form-grid" id="dForm" novalidate>
          <div class="sum-row"><span class="muted">Price</span><b>${money(list)}</b></div>
          <label class="field"><span>Discount in rupees <span class="hint">(0 = no discount)</span></span><input class="input" id="dAmt" type="number" inputmode="numeric" min="0" value="${o.discount || ''}"></label>
          <div class="chips">${[5, 10, 15, 20].map((p) => `<button type="button" class="chip" data-p="${p}">${p}%</button>`).join('')}</div>
          <label class="field"><span>Reason <span class="hint">(optional, only admins see it)</span></span><input class="input" id="dWhy" maxlength="200" value="${esc(o.discount_note)}"></label>
          ${o.discount_code ? `<p class="small muted" style="margin:0">This takes the place of the code ${esc(o.discount_code)}.</p>` : ''}
          <div class="calc" id="dSee"></div><div class="form-error" id="dErr" role="alert" hidden></div></form>`,
        foot: `<button class="btn ghost" data-close>Close</button><button class="btn primary" type="submit" form="dForm" id="dGo">${icon('check', 'sm')}Save discount</button>`,
      });
      const amt = $('#dAmt', m.el); const err = $('#dErr', m.el);
      let turn = 0;
      const see = async () => {
        const n = Number(amt.value || 0); const mine = ++turn;
        if (!Number.isInteger(n) || n < 0 || n >= list) { $('#dSee', m.el).innerHTML = `<span class="muted">Type an amount less than ${money(list)}.</span>`; return; }
        try {
          const c = await api(`/api/admin/orders/${o.id}/commission?discount=${n}`);
          if (mine !== turn) return;
          $('#dSee', m.el).innerHTML = `<div class="sum-row"><span>Customer pays</span><b>${money(list - n)}</b></div>
            ${o.agent_name || o.shop ? `<div class="sum-row"><span class="muted">Agent commission</span><span>${c.commission !== c.full ? `<s class="muted">${money(c.full)}</s> ` : ''}${money(c.commission)}</span></div>` : ''}
            <div class="sum-row total"><span>Your profit</span><span style="color:var(--${c.profit < 0 ? 'bad' : 'ok'})">${money(c.profit)}</span></div>`;
        } catch (ex) { if (mine === turn) $('#dSee', m.el).textContent = ex.message; }
      };
      const soon = TN.debounce(see, 250);
      amt.oninput = soon; see();
      $('.chips', m.el).onclick = (e) => { const c = e.target.closest('[data-p]'); if (c) { amt.value = Math.round(list * c.dataset.p / 100); see(); } };
      $('#dForm', m.el).onsubmit = async (e) => {
        e.preventDefault(); err.hidden = true;
        const b = $('#dGo', m.el); TN.setBusy(b, true);
        try {
          await api(`/api/admin/orders/${o.id}/discount`, { method: 'PUT', body: { amount: amt.value || 0, note: $('#dWhy', m.el).value } });
          data = await api('/api/admin/orders');
          m.close(); toast('Saved. The order page shows the new total'); render();
          openOrder(data.orders.find((x) => x.id === o.id));
        } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(b, false); }
      };
    }
    // The money that came in. Less than the price: wait for the rest, or accept it and pay commission only for what came.
    // When the customer already has this plan, it also asks if this is its next payment: the commission is different.
    function payForm(o, allAuto) {
      const had = o.received || 0; const due = o.total - had;
      const pick = (name, value, on, title, text) => `<label class="pick"><input type="radio" name="${name}" value="${value}" ${on ? 'checked' : ''}><span><b>${title}</b><small>${text}</small></span></label>`;
      const m = TN.modal({
        title: `Payment for ${o.order_no}`,
        body: `<div class="form-grid">
          ${had ? `<div class="notice">${icon('info')}<div>${money(had)} of ${money(o.total)} came before. ${money(due)} is still to pay.</div></div>` : ''}
          ${field('Amount received now', `<input class="input" id="pAmt" type="number" min="${had ? 0 : 1}" inputmode="numeric" value="${due}">`, 'as it is in your bank')}
          ${field('Bank reference', '<input class="input" id="pRef" maxlength="60" autocomplete="off">', '(optional)')}
          <div class="stack" style="gap:10px" id="pLess" role="radiogroup" aria-label="The rest" hidden>
            ${pick('pl', 'wait', true, 'Wait for the rest', '<span id="pWait"></span>')}${pick('pl', 'accept', false, 'Accept it as the full payment', 'The order goes on. The commission is counted from what came in.')}</div>
          ${o.again.length ? `<div class="stack" style="gap:10px" id="pRenew"><b>${esc(o.customer_name)} already has ${esc(o.items[0].product_name)}. What is this payment for?</b>
            ${o.again.map((x, i) => pick('rn', x.id, !i, x.status === 'active' ? 'The next payment of that plan' : 'Start the stopped plan again',
              `${x.status === 'active' ? `Due on ${niceDay(x.next_at)}` : `Stopped on ${niceDay(x.ended_at)}`}. Renewal commission${x.seller ? ` goes to ${esc(x.seller)}, who sold it first` : ''}.`)).join('')}
            ${pick('rn', '', false, 'One more plan', 'A new sale with the full commission.')}</div>` : ''}
          <div id="pSee"></div><div class="form-error" id="pErr" role="alert" hidden></div></div>`,
        foot: `<button class="btn ghost" data-close>Close</button><button class="btn primary" id="pGo">${icon('check', 'sm')}<span id="pGoText"></span></button>`,
      });
      const el = (id) => $(`#${id}`, m.el);
      const val = (name) => ($(`[name=${name}]:checked`, m.el) || {}).value;
      let turn = 0;
      const see = async () => {
        const me = ++turn;
        const raw = el('pAmt').value; const v = Number(raw); const got = had + v;
        const ok = raw !== '' && Number.isInteger(v) && v >= 0 && got >= 1;
        const less = ok && got < o.total;
        const wait = less && val('pl') === 'wait';
        el('pLess').hidden = !less;
        if (less) el('pWait').textContent = `${money(o.total - got)} is still to pay. Nothing is delivered and there is no commission yet.`;
        if (el('pRenew')) el('pRenew').hidden = wait;
        el('pGoText').textContent = wait ? 'Save part payment' : allAuto ? 'Save and send keys' : 'Save payment';
        el('pGo').disabled = !ok || (wait && !v);
        el('pErr').hidden = true;
        if (!ok || wait) { el('pSee').innerHTML = ''; return; }
        const over = got > o.total ? `<p class="small muted" style="margin:6px 0 0">${money(got - o.total)} more than the price. It pays no commission. Give it back, or agree with the customer what it is for.</p>` : '';
        let c;
        try { c = await api(`/api/admin/orders/${o.id}/commission?amount=${v}&renew=${val('rn') || ''}`); } catch (ex) { if (me === turn) el('pSee').innerHTML = `<div class="form-error">${esc(ex.message)}</div>`; return; }
        if (me !== turn) return;
        el('pSee').innerHTML = `<div class="calc"><div class="sum-row"><span>Commission</span><b>${c.commission < c.full ? `<s class="muted">${money(c.full)}</s> ` : ''}${money(c.commission)}</b></div>
          ${c.split.map((x) => `<div class="sum-row"><span class="muted">${esc(x.name)}</span><span>${money(x.amount)}</span></div>`).join('')}</div>${c.full && !c.commission ? '<p class="small muted" style="margin:6px 0 0">This does not cover your cost, so there is no commission.</p>' : c.commission < Math.floor(c.full * got / o.total) - 1 ? '<p class="small muted" style="margin:6px 0 0">It is lower because of the limit in Settings: a part of what is left after your cost.</p>' : ''}${over}`;
      };
      const soon = TN.debounce(see, 200);
      el('pAmt').addEventListener('input', () => { turn++; el('pGo').disabled = true; soon(); });
      m.el.addEventListener('change', (e) => { if (e.target.type === 'radio') see(); });
      see();
      el('pGo').onclick = async (e) => {
        const b = e.currentTarget;
        TN.setBusy(b, true);
        const error = await act(o, 'confirm_payment', { amount: el('pAmt').value, ref: el('pRef').value, before: had, less: el('pLess').hidden ? undefined : val('pl'), ...(o.again.length ? { renew: Number(val('rn')) || 0 } : {}) }, m);
        TN.setBusy(b, false);
        if (error) { el('pErr').textContent = error; el('pErr').hidden = false; }
      };
    }

    // The dealer shop an order came through.
    const SHOP_STATE = { hold: ['On hold', 'warn'], shared: ['Shared', 'ok'], alone: ['Not shared', ''] };
    const shopBox = ({ shop: s }) => (s ? `<div class="ord-shop-box"><div class="row"><b style="flex:1;min-width:0;overflow-wrap:anywhere">${icon('store', 'sm')} ${esc(s.shop)}, ${esc(s.city)}</b><span class="badge ${SHOP_STATE[s.state][1]}">${s.kind === 'direct' && s.state === 'shared' ? 'Shop sold it' : s.kind === 'direct' && s.state === 'alone' ? 'No commission' : SHOP_STATE[s.state][0]}</span></div>
      <p class="small muted">${s.dealer}, ${s.branch}. ${s.kind === 'direct' ? 'Direct: the customer came with the link of the shop and no agent.' : s.via === 'demo' ? `Assisted: the shop had a demo with this customer. Share ${s.pct}% of the seller's part.` : `Assisted: the customer came with the link of the shop. Share ${s.pct}% of the seller's part.`}</p>${s.reason ? `<p class="small">${esc(s.reason)}</p>` : ''}</div>` : '');

    function openOrder(o) {
      const fullLink = `${location.origin}${o.link}`;
      const hasManual = o.items.some((i) => i.delivery_mode === 'manual');
      const allAuto = !hasManual;
      const waText = o.status === 'delivered'
        ? `Hi ${o.customer_name}, your ${settings.store_name} order ${o.order_no} is ready. Open it here: ${fullLink}`
        : o.status === 'awaiting_payment'
          ? `Hi ${o.customer_name}, thanks for your order ${o.order_no}. ${o.received ? `We got ${money(o.received)}. Please transfer the other ${money(o.total - o.received)}` : `Please pay ${money(o.total)} by bank transfer`} and upload the slip here: ${fullLink}`
          : `Hi ${o.customer_name}, we got your payment for order ${o.order_no}. We are working on it. You can follow it here: ${fullLink}`;
      const itemsHtml = o.items.map((i) => `<div style="padding:12px 0;border-bottom:1px solid var(--line)">
          <div class="row" style="align-items:flex-start"><div style="flex:1;min-width:0"><b>${esc(i.product_name)}</b> <span class="muted small">${esc(i.plan_name)} &times; ${i.qty}</span>
            <div class="small muted">${i.delivery_mode === 'auto' ? `${icon('key', 'sm')} Auto delivery from key list` : `${icon('code', 'sm')} You deliver`}</div></div>
          <div class="small" style="text-align:right">${money(i.unit_price * i.qty)}<div class="muted">cost ${money(i.unit_cost * i.qty)} &middot; comm. ${money(i.unit_commission * i.qty)}</div></div></div>
          ${i.requirements ? `<div class="notice" style="margin-top:8px;padding:10px 12px">${icon('info', 'sm')}<div class="small" style="white-space:pre-line"><b>Customer's project details:</b><br>${esc(i.requirements)}</div></div>` : ''}
          ${i.delivered ? `<div class="key-box" style="margin-top:8px"><pre>${esc(i.delivered)}</pre></div>` : ''}</div>`).join('');
      const deliverBox = ['paid', 'in_progress', 'delivered'].includes(o.status) && hasManual || o.status === 'delivered'
        ? `<label class="field" style="margin-top:14px"><span>Delivery message to the customer <span class="hint">(website link, logins, download link, instructions)</span></span>
            <textarea class="textarea" id="dNote" style="min-height:110px" placeholder="Your website is live: https://...&#10;Admin login: ...">${esc(o.delivery_note)}</textarea></label>` : '';

      const canRefund = ['paid', 'in_progress', 'delivered'].includes(o.status);
      const refundBtn = `<button class="btn ghost" data-refund>${icon('refresh', 'sm')}Refund</button>`;
      let foot = '<button class="btn ghost" data-close>Close</button>';
      if (o.status === 'awaiting_payment') {
        foot = `<button class="btn danger" data-act="cancel">Cancel order</button><span class="spacer"></span>
          <button class="btn primary" data-act="confirm_payment">${icon('check', 'sm')}${allAuto ? 'Payment received: send keys' : 'Payment received'}</button>`;
      } else if (['paid', 'in_progress'].includes(o.status)) {
        foot = `<button class="btn danger" data-act="cancel">Cancel order</button>${refundBtn}<span class="spacer"></span><button class="btn primary" data-act="deliver">${icon('check', 'sm')}Mark as delivered</button>`;
      } else if (o.status === 'delivered') {
        foot = `${refundBtn}<span class="spacer"></span><button class="btn ghost" data-close>Close</button><button class="btn primary" data-act="note">Save message</button>`;
      }

      const m = TN.modal({
        title: `Order ${o.order_no}`, wide: true,
        body: `<div class="dash-grid" style="margin-top:0">
          <div>
            <div class="row wrap-row">${TN.statusPill(o.status)}${o.sub_id ? `<span class="badge info">${o.sub_change ? 'Plan change' : 'Renewal'}</span>` : ''}<span class="muted small">${TN.fmtDate(o.created_at, true)}</span></div>
            <div style="margin-top:6px">${itemsHtml}</div>
            <div class="calc" style="margin-top:14px">
              ${o.asked ? `<div class="sum-row"><span class="muted">Price</span><span class="muted">${money(o.asked)}</span></div>` : ''}
              ${o.discount ? `<div class="sum-row"><span class="muted">&minus; Discount${o.discount_code ? ` (${esc(o.discount_code)})` : ''}${o.discount_note ? `<br><small>${esc(o.discount_note)}</small>` : ''}</span><span>${money(o.discount)}</span></div>` : ''}
              <div class="sum-row"><span>${o.status === 'awaiting_payment' || o.status === 'cancelled' ? 'Total to pay' : o.asked - o.discount > o.total ? 'Accepted as full payment' : 'Total paid by customer'}</span><b>${money(o.total)}</b></div>
              ${o.status === 'awaiting_payment' && o.received ? `<div class="sum-row"><span class="muted">Received up to now</span><span style="color:var(--ok)">${money(o.received)}</span></div><div class="sum-row"><span>Still to pay</span><b style="color:var(--warn)">${money(o.total - o.received)}</b></div>` : ''}
              ${o.received > o.total ? `<div class="sum-row"><span class="muted">Received more than the price</span><span>${money(o.received - o.total)}</span></div>` : ''}
              ${o.refunded ? `<div class="sum-row"><span class="muted">&minus; Given back</span><span style="color:var(--bad)">${money(o.refunded)}</span></div>` : ''}
              <div class="sum-row"><span class="muted">&minus; Cost</span><span>${money(o.cost)}</span></div>
              <div class="sum-row"><span class="muted">&minus; Agent commission</span><span>${money(o.total_commission - o.comm_back)}</span></div>
              <div class="sum-row total"><span>Your profit</span><span style="color:var(--${o.profit < 0 ? 'bad' : 'ok'})">${money(o.profit)}</span></div>
            </div>
            ${o.status === 'awaiting_payment' ? `<button type="button" class="btn sm ghost" data-discount style="margin-top:10px">${icon('percent', 'sm')}${o.discount ? 'Change the discount' : 'Give a discount'}</button>` : ''}
            ${o.status === 'cancelled' && o.received && !o.paid_at ? `<div class="notice warn" style="margin-top:14px">${icon('alert')}<div>${money(o.received)} came for this order before it was cancelled. Give it back to the customer.</div></div>` : ''}
            ${o.payments.length ? `<div class="card" style="padding:16px;margin-top:14px"><h3>Money received</h3><div class="list-rows small">${o.payments.map((x) => `<div><div style="flex:1;min-width:0"><b>${TN.fmtDate(x.created_at, true)}</b>
              <div class="muted">${[x.who && esc(x.who), x.ref && `ref ${esc(x.ref)}`, x.slip && `<a href="${esc(x.slip)}" target="_blank" rel="noopener">Slip</a>`].filter(Boolean).join(' &middot; ')}</div></div><b class="tnum">${money(x.amount)}</b></div>`).join('')}</div></div>` : ''}
            ${o.refunds.length ? `<div class="card" style="padding:16px;margin-top:14px"><h3>Refunds</h3><div class="list-rows small">${o.refunds.map((x) => `<div><div style="flex:1;min-width:0"><b>${esc(x.reason)}</b>
              <div class="muted">${TN.fmtDate(x.created_at, true)}${x.who ? ` &middot; ${esc(x.who)}` : ''}${x.ref ? ` &middot; ref ${esc(x.ref)}` : ''}${x.commission ? ` &middot; ${money(x.commission)} commission taken back` : ''}</div></div><b class="tnum">${money(x.amount)}</b></div>`).join('')}</div></div>` : ''}
            ${deliverBox}
            ${o.notes ? `<div class="notice" style="margin-top:12px">${icon('info', 'sm')}<div class="small" style="white-space:pre-line;overflow-wrap:anywhere"><b>From the customer</b>\n${esc(o.notes)}</div></div>` : ''}
          </div>
          <div class="stack">
            <div class="card" style="padding:18px"><h3>Assigned to</h3>
              <select class="select" id="asg" aria-label="Assigned to"><option value="">Nobody yet</option>${team.map((t) => `<option value="${t.id}" ${t.id === o.assigned_to ? 'selected' : ''}>${esc(t.name)}${t.me ? ' (you)' : ''}</option>`).join('')}</select>
              <p class="small muted" style="margin:8px 0 0">They get an email. Add team members in Settings, Office accounts.</p></div>
            <div class="card" style="padding:18px"><h3>Payment slip</h3>
              ${o.slip ? `${TN.isPdf(o.slip) ? `<a class="btn sm ghost" href="${esc(o.slip)}" target="_blank" rel="noopener">${icon('receipt', 'sm')}Open PDF payment slip</a>` : `<a href="${esc(o.slip)}" target="_blank" rel="noopener"><img class="slip-thumb" src="${esc(o.slip)}" alt="Payment slip"></a>`}
                <p class="small muted" style="margin:8px 0 0">Check the amount (${money(o.total - (o.status === 'awaiting_payment' && o.received || 0))}) against your bank before confirming. Tap to open full size.</p>`
                : `<p class="muted small" style="margin:0">${o.status === 'awaiting_payment' ? 'No slip uploaded yet. You can still confirm if you see the money in your bank.' : 'No slip was uploaded.'}</p>`}</div>
            <div class="card" style="padding:18px"><h3>Customer</h3>
              <div class="stack small"><div><b>${esc(o.customer_name)}</b></div>
              <div>${icon('phoneCall', 'sm')} <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></div>
              <div>${icon('receipt', 'sm')} <a href="mailto:${esc(o.email)}">${esc(o.email)}</a></div></div>
              <label class="field" style="margin-top:12px"><span>District</span><select class="select" id="cdi"><option value="">Unknown</option>${TN.DISTRICTS.map((d) => `<option ${d === o.customer_district ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
              <p class="small muted" style="margin:6px 0 0">For the reports. The agent and the commission do not change.</p>
              <div class="row wrap-row" style="margin-top:12px">
                <a class="btn sm brand" target="_blank" rel="noopener" href="https://wa.me/${waPhone(o.phone)}?text=${encodeURIComponent(waText)}">${icon('whatsapp', 'sm')}WhatsApp order link</a>
                <button class="btn sm ghost" data-copy-link>${icon('link', 'sm')}Copy order link</button></div></div>
            <div class="card" style="padding:18px"><h3>Agent commission</h3>${shopBox(o)}${o.agent_name || o.splits.length ? `${o.agent_name ? `<b>${esc(o.agent_name)}</b> <span class="code-pill" style="font-size:12px;padding:3px 8px">${esc(o.agent_code)}</span>` : ''}
              <div class="list-rows small" style="margin-top:8px">${o.splits.map((x) => `<div><span style="flex:1">${esc(x.name)} <span class="muted">&middot; ${x.helper ? 'helped with the sale' : x.role === 'shop' ? 'dealer shop' : x.role === 'seller' ? 'seller' : x.role === 'parent' ? 'leader' : 'top leader'}</span></span>${x.gross !== x.amount ? `<s class="muted tnum">${money(x.gross)}</s>` : ''}<b class="tnum">${money(x.amount)}</b></div>`).join('')}
                ${o.open.map((x) => `<div class="open-share"><span style="flex:1">${x.role === 'parent' ? 'Team Leader' : 'Business Development Manager'} share <span class="muted">&middot; stays with the company</span>${canRefund && o.agent_name ? `<button type="button" class="linkish" data-helper="${x.role}">Give it to a helper</button>` : ''}</span><b class="tnum muted">${money(x.amount)}</b></div>`).join('')}</div>
              <p class="small muted" style="margin:6px 0 0">Total ${money(o.total_commission - o.comm_back)}. ${o.status === 'cancelled' ? 'The order is cancelled, so nothing is paid.' : o.status === 'refunded' ? 'The commission was taken back.'
                : o.status === 'awaiting_payment' ? 'Pending when the payment is confirmed.' : o.shop && o.shop.state === 'hold' ? 'On hold until you decide (Payouts, Shop sales).' : o.splits.every((x) => x.ok) ? 'Approved.' : o.status === 'delivered' ? 'Pending: approved when the time for refunds is over (Payouts page).' : 'Pending until the order is delivered.'}</p>
              <p class="small muted" style="margin:6px 0 0">${o.policy_id ? `Made with <button type="button" class="linkish inline" data-policy>commission rules no. ${o.policy_id}</button>` : 'Made before the commission rules were saved with each order.'}</p>` : `<p class="muted small" style="margin:0">${o.shop ? 'Nobody gets commission for this order.' : 'Direct sale, no commission.'}</p>`}</div>
          </div></div>`,
        foot,
      });
      $('#asg', m.el).onchange = async (e) => {
        const s = e.currentTarget;
        s.disabled = true;
        try {
          const r = await api(`/api/admin/orders/${o.id}/assign`, { method: 'PUT', body: { admin_id: s.value || null } });
          o.assigned_to = Number(s.value) || null; o.assigned_name = r.assigned_name;
          if (r.email_error) toast(`Assigned, but the email failed: ${r.email_error}`, 'error');
          else toast(r.assigned_name ? `Assigned to ${r.assigned_name}${r.emailed ? '. They were emailed' : ''}` : 'Nobody is assigned now');
          render();
        } catch (ex) { s.value = o.assigned_to || ''; toast(ex.message, 'error'); }
        s.disabled = false;
      };
      $('#cdi', m.el).onchange = async (e) => {
        const s = e.currentTarget;
        s.disabled = true;
        try {
          const r = await api(`/api/admin/orders/${o.id}/district`, { method: 'PUT', body: { district: s.value } });
          o.customer_district = r.district;
          toast(r.renewals ? `Saved, also for ${r.renewals} later ${r.renewals === 1 ? 'renewal' : 'renewals'}` : 'District saved');
        } catch (ex) { s.value = o.customer_district; toast(ex.message, 'error'); }
        s.disabled = false;
      };
      $$('[data-helper]', m.el).forEach((b) => { b.onclick = async () => {
        const share = o.open.find((x) => x.role === b.dataset.helper);
        TN.setBusy(b, true);
        let people;
        try { people = (await api('/api/admin/agents')).filter((a) => a.status === 'active' && a.id !== o.agent_id && !o.splits.some((x) => x.agent_id === a.id)).sort((x, y) => x.name.localeCompare(y.name)); }
        catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); return; }
        m.close();
        askForm({ title: `Who helped with ${o.order_no}?`, ok: 'Give the share',
          body: `<p style="margin:0">${money(share.amount)} stays with the company, because nobody has this post above the seller. Give it only to an agent who really helped to make this sale. Coming to a meeting is not enough.</p>
            ${field('Agent', `<select class="select" id="hpA"><option value="">Choose the agent</option>${people.map((a) => `<option value="${a.id}">${esc(a.name)} (${esc(a.agent_code)})</option>`).join('')}</select>`)}
            ${field('What they did', '<input class="input" id="hpR" maxlength="200" placeholder="e.g. Did the demo and closed the sale">', '(only the office sees it)')}
            <p class="small muted" style="margin:0">It is for this order only and cannot be changed afterwards.</p>`,
          save: async (el) => {
            if (!$('#hpA', el).value) throw new Error('Choose the agent');
            const r = await api(`/api/admin/orders/${o.id}/helper`, { method: 'POST', body: { role: share.role, agent_id: $('#hpA', el).value, reason: $('#hpR', el).value } });
            toast(`${r.name} gets ${money(r.amount)}`);
          } });
      }; });
      $('[data-copy-link]', m.el).onclick = () => TN.copyText(fullLink);
      const pol = $('[data-policy]', m.el);
      if (pol) pol.onclick = () => policyWindow(o.policy_id);
      if (o.status === 'awaiting_payment') $('[data-discount]', m.el).onclick = () => { m.close(); discountForm(o); };
      if (canRefund) $('[data-refund]', m.el).onclick = () => { m.close(); refundForm(o); };
      $$('[data-act]', m.el).forEach((b) => b.addEventListener('click', async () => {
        const a = b.dataset.act;
        if (a === 'cancel' && !(await TN.confirmBox(`Cancel order ${o.order_no}? ${o.status === 'awaiting_payment' && o.received ? `${money(o.received)} already came: give it back to the customer. ` : ''}The agent will not get commission. Keys already shown to the customer stay with them.`, { okText: 'Cancel order', danger: true }))) return;
        if (a === 'confirm_payment') { m.close(); payForm(o, allAuto); return; }
        const note = $('#dNote', m.el);
        TN.setBusy(b, true);
        await act(o, a, { delivery_note: note ? note.value : '' }, m);
        TN.setBusy(b, false);
      }));
    }

    $('#chips').addEventListener('click', (e) => { const c = e.target.closest('[data-f]'); if (c) { filter = c.dataset.f; render(); } });
    $('#q').addEventListener('input', TN.debounce((e) => { q = e.target.value; render(); }, 150));
    $('#list').addEventListener('click', async (e) => {
      const qa = e.target.closest('[data-quick-approve]');
      if (qa) {
        const id = Number(qa.dataset.quickApprove);
        const o = data.orders.find((x) => x.id === id);
        if (!o) return;
        if (!(await TN.confirmBox(`Confirm payment of ${money(o.total)} received for ${o.order_no} (${o.customer_name})?`, { title: 'Approve payment?', okText: 'Approve payment' }))) return;
        TN.setBusy(qa, true, 'Approving...');
        try {
          const res = await api(`/api/admin/orders/${id}`, { method: 'PUT', body: { action: 'confirm_payment' } });
          toast(res.status === 'delivered' ? `${o.order_no} approved & delivered` : `${o.order_no} approved — ready to deliver`);
          await reload();
          const fresh = data.orders.find((x) => x.id === id);
          if (fresh && res.status !== 'delivered') openOrder(fresh);
        } catch (ex) { toast(ex.message, 'error'); TN.setBusy(qa, false); }
        return;
      }
      const r = e.target.closest('[data-open]'); if (r) openOrder(data.orders.find((o) => o.id === Number(r.dataset.open)));
    });
    $('#fsum').addEventListener('click', (e) => {
      if (!e.target.closest('#csv')) return;
      downloadCsv(`orders-${ymd(new Date())}.csv`,
        ['Order', 'Date', 'Status', 'Customer', 'Phone', 'Email', "Customer's district", 'Agent', 'Agent code', "Agent's district", 'Dealer shop', 'Shop sale', 'Assigned to', 'Items', 'Discount', 'Discount code', 'Total', 'Given back', 'Cost', 'Commission', 'Profit', 'Commission rules no.'],
        shown.map((o) => [o.order_no, o.created_at, TN.STATUS_LABEL[o.status] || o.status, o.customer_name, o.phone, o.email, o.customer_district || 'Unknown', o.agent_name || 'Direct', o.agent_code || '', o.agent_district || '', o.shop ? `${o.shop.shop} (${o.shop.dealer}, ${o.shop.branch})` : '', o.shop ? (o.shop.kind === 'direct' ? 'Direct' : 'Assisted') : '', o.assigned_name || '',
          o.items.map((i) => `${i.product_name} (${i.plan_name}) x${i.qty}`).join('; '), o.discount, o.discount_code, o.total, o.refunded, o.cost, o.total_commission - o.comm_back, o.status === 'cancelled' ? 0 : o.profit, (o.agent_name && o.policy_id) || '']));
    });
    // Coming from the top search or the dashboard: show all orders matching it, and open it if it is one order.
    const fromSearch = takeQuery();
    if (fromSearch) {
      q = fromSearch; filter = ''; $('#q').value = fromSearch;
      const exact = data.orders.find((o) => o.order_no === fromSearch);
      render();
      if (exact) openOrder(exact);
      return;
    }
    render();
  }

  // ============================================================ RENEWALS
  // Plans customers pay every month or year. Recording a payment makes an order, and its commission is the renewal commission.
  const PLAN_STATE = { overdue: ['Overdue', 'bad'], soon: ['Due soon', 'warn'], active: ['Active', 'ok'], stopped: ['Stopped', ''] };
  let subTab = '';
  async function renewals(view) {
    const { subs, today, months, cap, remind } = await api('/api/admin/subs');
    let q = '';
    const every = (x) => (x.billing === 'year' ? 'year' : 'month');
    const live = subs.filter((x) => x.state !== 'stopped');
    const n = (k) => subs.filter((x) => x.state === k).length;
    const late = subs.filter((x) => x.state === 'overdue');
    const TABS = [['', 'All', subs.length], ['overdue', 'Overdue', n('overdue')], ['soon', 'Due in 7 days', n('soon')], ['active', 'Active', n('active')], ['stopped', 'Stopped', n('stopped')]];
    // Payment reminders: are they on, when did they last go out, and how many wait for today.
    const off = !remind.when ? 'Payment reminders are off.' : !remind.mail && !remind.sms ? 'Payment reminders cannot be sent: email and SMS are both off.' : !remind.auto ? 'Payment reminders do not go out by themselves yet.' : '';
    const l = remind.last;
    const remindBar = `<div class="notice cost-note ${off && remind.when ? 'warn' : ''}" style="margin:0 0 14px">${icon('bell')}<div><b>${off || `Reminders go out ${remind.when} the payment`}</b><div class="small">${off
      ? `${remind.when && !remind.auto && (remind.mail || remind.sms) ? 'Settings shows how to turn it on. Until then, send them here when some are due.' : 'See Settings.'}`
      : `By ${[remind.mail && 'email', remind.sms && 'SMS'].filter(Boolean).join(' and ')}, every morning.`}${l ? ` Last time ${TN.fmtDate(l.at)}: ${l.sent} sent${l.failed ? `, ${l.failed} failed` : ''}.` : ''}</div></div>
      ${remind.when && (remind.mail || remind.sms) && remind.due ? `<button type="button" class="btn sm primary" id="rmAll">Send ${remind.due} now</button>` : off ? '<a class="btn sm ghost" href="#settings">Settings</a>' : ''}</div>`;
    const canRemind = remind.mail || remind.sms;
    const told = (x) => (x.state === 'stopped' ? '' : `<div class="small">${x.remind_at === today ? '<span class="muted">Reminded today</span>'
      : `${x.remind_at ? `<span class="muted">Reminded ${niceDay(x.remind_at)}</span> ` : ''}${canRemind && !x.ext && (x.state === 'soon' || x.state === 'overdue') ? `<button type="button" class="linkish" data-remind="${x.id}">${x.remind_at ? 'Again' : 'Send reminder'}</button>` : ''}`}</div>${x.remind_error ? `<div class="small" style="color:var(--bad)">${esc(x.remind_error)}</div>` : ''}`);
    view.innerHTML = `<div id="subWrap"><div class="stats">
        ${TN.statCard({ label: 'Every month', value: money(live.reduce((t, x) => t + x.price / (x.billing === 'year' ? 12 : 1), 0)), sub: `${live.length} running plan${live.length === 1 ? '' : 's'}`, ic: 'refresh', hl: true })}
        ${TN.statCard({ label: 'Overdue', value: money(late.reduce((t, x) => t + x.price, 0)), sub: `${late.length} plan${late.length === 1 ? '' : 's'}`, ic: 'alert', tone: 'bad' })}
        ${TN.statCard({ label: 'Due in 7 days', value: money(subs.filter((x) => x.state === 'soon').reduce((t, x) => t + x.price, 0)), sub: `${n('soon')} plan${n('soon') === 1 ? '' : 's'}`, ic: 'calendar', tone: 'warn' })}
        ${TN.statCard({ label: 'Renewals paid', value: money(subs.reduce((t, x) => t + x.payments.reduce((a, o) => a + (o.status === 'cancelled' ? 0 : o.total - o.refunded), 0), 0)), sub: 'Up to now', ic: 'check', tone: 'ok' })}
      </div>
      <div class="chips" id="subTabs" role="tablist" style="margin:16px 0 14px"></div>
      <div class="toolbar"><div class="input-group">${icon('search', 'sm')}<input class="input" id="sq" type="search" placeholder="Customer, phone, product or agent" aria-label="Search plans"></div></div>
      ${remindBar}<div id="subSum"></div><div id="subList"></div>
      <p class="small muted" style="margin:14px 2px 0">${months ? `A renewal pays commission for ${months} months after the first payment.` : 'A renewal always pays commission.'} Change it in Settings, and the rate of each plan in Products.</p></div>`;
    let shown = [];
    const state = (x) => `<span class="badge ${PLAN_STATE[x.state][1]}">${PLAN_STATE[x.state][0]}</span>`;
    const next = (x) => (x.state === 'stopped' ? `<span class="muted">${niceDay(x.ended_at)}</span><div class="small muted">${esc(x.end_note)}</div>` : `${niceDay(x.next_at)}<div class="small muted">Paid ${x.cycles} ${every(x)}${x.cycles === 1 ? '' : 's'}</div>${told(x)}`);
    const acts = (x) => (x.ext ? `<span class="small muted">Payments come from ${esc(x.product_name)}</span>` : `<div class="row" style="gap:6px;justify-content:flex-end"><button class="btn sm ${x.state === 'overdue' || x.state === 'soon' ? 'primary' : 'ghost'}" data-pay="${x.id}">${x.state === 'stopped' ? 'Start again' : 'Record payment'}</button>${x.state === 'stopped' ? '' : `<button class="btn sm ghost" data-change="${x.id}">Change plan</button><button class="btn sm ghost" data-stop="${x.id}">Stop</button>`}</div>`);
    const seller = (x) => (x.seller ? `${esc(x.seller)}<div class="small muted">${esc(x.agent_code)}${x.seller_off ? ', suspended' : ''}</div>` : '<span class="muted">-</span>');
    const until = (x) => (x.was_plan && x.state !== 'stopped' ? `<div class="small" style="color:var(--warn)">${esc(x.was_plan)} until the next payment</div>` : '');
    const plan = (x) => `${esc(x.product_name)}<div class="small muted">${esc(x.plan_name.replace(/, 1 (month|year)$/, ''))}${x.qty > 1 ? ` &times; ${x.qty}` : ''}</div>${until(x)}`;
    const draw = () => {
      $('#subTabs').innerHTML = TABS.map(([k, l, c]) => `<button type="button" role="tab" aria-selected="${subTab === k}" class="chip ${subTab === k ? 'active' : ''}" data-tab="${k}">${l} <span class="count">${c}</span></button>`).join('');
      const s = q.trim().toLowerCase();
      shown = subs.filter((x) => (!subTab || x.state === subTab) && (!s || `${x.customer_name} ${x.phone} ${x.product_name} ${x.plan_name} ${x.seller} ${x.agent_code} ${x.order_no} ${x.payments.map((o) => o.order_no).join(' ')}`.toLowerCase().includes(s)));
      $('#subSum').innerHTML = shown.length ? `<div class="fsum"><span><b>${shown.length}</b> plan${shown.length === 1 ? '' : 's'}</span><span class="spacer"></span><button type="button" class="btn sm ghost" id="scsv">${icon('download', 'sm')}Export CSV</button></div>` : '';
      $('#subList').innerHTML = shown.length ? `<div class="table-wrap d-only"><table class="t"><thead><tr><th>Customer</th><th>Plan</th><th>Sold by</th><th class="num">Price</th><th>Next payment</th><th>Status</th><th></th></tr></thead><tbody>
          ${shown.map((x) => `<tr><td><b>${esc(x.customer_name)}</b><div class="small muted">${esc(x.phone)}</div></td><td>${plan(x)}</td><td>${seller(x)}</td><td class="num"><b>${money(x.price)}</b><div class="small muted">every ${every(x)}</div></td><td>${next(x)}</td><td>${state(x)}</td><td class="num">${acts(x)}</td></tr>`).join('')}</tbody></table></div>
        <div class="m-list m-only">${shown.map((x) => `<div class="m-item" style="flex-wrap:wrap"><div class="grow"><b>${esc(x.customer_name)}</b><small>${esc(x.product_name)} &middot; ${esc(x.plan_name.replace(/, 1 (month|year)$/, ''))}</small><small style="display:block">${x.state === 'stopped' ? `Stopped ${niceDay(x.ended_at)}` : `Next payment ${niceDay(x.next_at)}`}${x.seller ? ` &middot; ${esc(x.seller)}` : ''}</small>${until(x)}</div>
          <div class="end"><b class="tnum">${money(x.price)}</b><div style="margin-top:6px">${state(x)}</div></div><div style="flex-basis:100%;display:grid;gap:8px">${told(x)}${acts(x)}</div></div>`).join('')}</div>`
        : `<div class="empty card"><div class="ei">${icon('refresh', 'lg')}</div><b>No plans here</b>${subs.length ? 'Try another tab or search.' : 'When a customer pays for a monthly or yearly plan, it shows here.'}</div>`;
    };
    function payForm(x) {
      const late2 = x.state === 'overdue';
      const m = TN.modal({
        title: x.state === 'stopped' ? 'Start the plan again' : 'Record payment',
        body: `<div class="form-grid"><div class="notice">${icon('info')}<div><b>${esc(x.customer_name)}</b>, ${esc(x.product_name)} ${esc(x.plan_name.replace(/, 1 (month|year)$/, ''))}. Check that the money is in your bank first.</div></div>
          <div class="grid-2">${field(x.billing === 'year' ? 'Years paid' : 'Months paid', `<input class="input" id="sn" type="number" min="1" max="12" value="1" inputmode="numeric">`)}${field('Amount', `<input class="input" id="sa" type="number" min="1" value="${x.price}" inputmode="numeric">`)}</div>
          ${late2 ? `<label class="check"><input type="checkbox" id="st"><span>Count from today, not from ${niceDay(x.next_at)}</span></label>` : ''}
          ${field('Bank reference', '<input class="input" id="sr" maxlength="60" autocomplete="off">', '(optional)')}
          <div id="see"></div><div class="form-error" id="se" hidden></div></div>`,
        foot: '<button class="btn ghost" data-close>Close</button><button class="btn primary" id="sgo">Save payment</button>',
      });
      const el = (id) => $(`#${id}`, m.el);
      const see = () => {
        const k = Number(el('sn').value) || 0; const v = Number(el('sa').value) || 0;
        // The same sum as commission() in backend/src/subs.js.
        const paid = x.left === null ? k : Math.min(k, x.left);
        const full = k && v ? Math.min(v, Math.round(x.renew_type === 'fixed' ? x.renew_value * x.qty * paid : (v * paid / k) * x.renew_value / 100)) : 0;
        const comm = k && cap && x.cost_known ? Math.max(0, Math.min(full, Math.floor((v - x.cost * k) * paid * cap / (k * 100)))) : full;
        el('see').innerHTML = `<div class="calc"><div class="sum-row"><span>Renewal commission</span><b>${money(comm)}</b></div>
          <p class="small muted" style="margin:6px 0 0">${paid < k ? `The ${months} months with commission are over${paid ? ' for a part of this payment' : ''}.` : x.seller_off ? 'The seller is suspended, so their part stays with you.' : `Shared between ${esc(x.seller || 'nobody')} and their leaders.`}${comm < full ? ` It is less than ${money(full)} because of the limit in Settings.` : ''}${full && !x.cost_known ? ' It waits until you add your cost of this product.' : ''}</p></div>`;
        el('sgo').disabled = !(k >= 1 && k <= 12 && v >= 1);
      };
      el('sn').addEventListener('input', () => { el('sa').value = x.price * (Number(el('sn').value) || 0) || ''; see(); });
      el('sa').addEventListener('input', see);
      see();
      el('sgo').onclick = async (e) => {
        const b = e.currentTarget; el('se').hidden = true;
        TN.setBusy(b, true);
        try {
          const o = await api(`/api/admin/subs/${x.id}/pay`, { method: 'POST', body: { n: el('sn').value, amount: el('sa').value, ref: el('sr').value, from_today: !!(el('st') && el('st').checked), cycle: x.cycles + 1 } });
          toast(`Payment saved as order ${o.order_no}. Next payment ${niceDay(o.next_at)}.${o.emailed ? ' The customer was told by email.' : ''}${o.email_error ? ` The customer email failed: ${o.email_error}.` : ''}`, o.email_error ? 'error' : undefined);
          m.close(); shell.refresh(); refreshBadges();
        } catch (ex) { el('se').textContent = ex.message; el('se').hidden = false; TN.setBusy(b, false); }
      };
    }
    // Basic -> Standard: from the next payment, or today with the difference for the days that are left.
    async function changeForm(x) {
      let d;
      try { d = await api(`/api/admin/subs/${x.id}/plans`); } catch (ex) { toast(ex.message, 'error'); return; }
      const oldName = x.plan_name.replace(/, 1 (month|year)$/, '');
      const notNow = d.late ? ' (the payment is late, so use the next payment)' : x.was_plan ? ` (change back to ${esc(x.was_plan)} first)` : '';
      if (!d.plans.length) { TN.modal({ title: 'Change plan', body: `<p style="margin:0">${esc(x.product_name)} has no other plan that is paid every ${every(x)}. Add one in Products first.</p>`, foot: '<button class="btn ghost" data-close>Close</button>' }); return; }
      const pick = d.plans.find((p) => p.active && p.price > x.price) || d.plans.find((p) => p.active) || d.plans[0];
      const m = TN.modal({
        title: 'Change plan',
        body: `<div class="form-grid"><div class="notice">${icon('info')}<div><b>${esc(x.customer_name)}</b>, ${esc(x.product_name)}. ${x.was_plan ? `Now ${esc(x.was_plan)}. From ${niceDay(x.next_at)}: ${esc(oldName)}, ${money(x.price)} every ${every(x)}.` : `Now ${esc(oldName)}, ${money(x.price)} every ${every(x)}. Next payment ${niceDay(x.next_at)}.`}</div></div>
          ${field('New plan', `<select class="select" id="cp">${d.plans.map((p) => `<option value="${p.id}" ${p === pick ? 'selected' : ''}>${esc(p.name)}, ${money(p.price)}${p.active ? '' : ' (not on the site)'}</option>`).join('')}</select>`)}
          <div class="field"><span>When</span><div class="cp-when"><label class="check"><input type="radio" name="cw" value="now" ${notNow ? 'disabled' : 'checked'}><span>Today${notNow}</span></label>
            <label class="check"><input type="radio" name="cw" value="next" ${notNow ? 'checked' : ''}><span>From the next payment, ${niceDay(x.next_at)}</span></label></div></div>
          <div class="grid-2" id="cnow">${field('Customer paid now', '<input class="input" id="ca" type="number" min="0" inputmode="numeric">')}${field('Bank reference', '<input class="input" id="cr" maxlength="60" autocomplete="off">', '(optional)')}</div>
          <div id="csee"></div><div class="form-error" id="ce" hidden></div></div>`,
        foot: '<button class="btn ghost" data-close>Close</button><button class="btn primary" id="cgo">Change plan</button>',
      });
      const el = (id) => $(`#${id}`, m.el);
      const plan2 = () => d.plans.find((p) => p.id === Number(el('cp').value));
      const now = () => $('[name=cw]:checked', m.el).value === 'now';
      const see = () => {
        const p = plan2(); const v = Number(el('ca').value) || 0;
        el('cnow').hidden = !now();
        // The same sum as changeCommission() in backend/server.js.
        const comm = Math.max(0, Math.min(v, Math.round(v * p.rate / 100), p.cap && p.known ? Math.floor((v - p.cost) * p.cap / 100) : v));
        el('csee').innerHTML = `<div class="calc">${now() ? `<div class="sum-row"><span>Difference for the ${d.days} day${d.days === 1 ? '' : 's'} left</span><b>${money(p.diff)}</b></div>${v ? `<div class="sum-row"><span>Commission</span><b>${money(comm)}</b></div>` : ''}` : ''}
          <div class="sum-row"><span>From ${niceDay(x.next_at)}</span><b>${money(p.price)} every ${every(x)}</b></div>
          <p class="small muted" style="margin:6px 0 0">${now() ? (v ? `Check that the money is in your bank first. It is saved as an order with the renewal commission.${p.known ? '' : ' The commission waits until you add your cost.'}` : 'Nothing is paid now, so there is no order and no commission.') : `The customer keeps ${esc(x.was_plan || oldName)} until then. No commission before that payment.`}</p></div>`;
        el('cgo').disabled = now() && !(v >= 0 && el('ca').value !== '');
      };
      const fill = () => { el('ca').value = plan2().diff; see(); };
      el('cp').onchange = fill;
      el('ca').addEventListener('input', see);
      $$('[name=cw]', m.el).forEach((r) => { r.onchange = see; });
      fill();
      el('cgo').onclick = async (e) => {
        const b = e.currentTarget; el('ce').hidden = true;
        TN.setBusy(b, true);
        try {
          const o = await api(`/api/admin/subs/${x.id}/change`, { method: 'POST', body: { plan_id: plan2().id, when: now() ? 'now' : 'next', amount: now() ? el('ca').value : 0, ref: el('cr').value, from: x.plan_id, cycle: x.cycles } });
          toast(`${o.who} ${now() ? `has ${o.now} now` : `gets ${o.now} from ${niceDay(o.next_at)}`}.${o.order_no ? ` Payment saved as order ${o.order_no}.` : ''}${o.emailed ? ' The customer was told by email.' : ''}${o.email_error ? ` The customer email failed: ${o.email_error}.` : ''}`, o.email_error ? 'error' : undefined);
          m.close(); shell.refresh(); refreshBadges();
        } catch (ex) { el('ce').textContent = ex.message; el('ce').hidden = false; TN.setBusy(b, false); }
      };
    }
    draw();
    $('#sq').addEventListener('input', TN.debounce((e) => { q = e.target.value; draw(); }, 150));
    $('#subWrap').addEventListener('click', (e) => {
      const hit = (k) => e.target.closest(`[data-${k}]`);
      const of = (k) => subs.find((x) => x.id === Number(hit(k).dataset[k]));
      const rm = e.target.closest('#rmAll') || hit('remind');
      if (rm) {
        TN.setBusy(rm, true, 'Sending...');
        const one = rm.id !== 'rmAll';
        api(`/api/admin/subs/${one ? `${rm.dataset.remind}/` : ''}remind`, { method: 'POST', body: {} }).then((r) => {
          toast(one ? `Reminder sent to ${r.who} by ${[r.email && 'email', r.sms && 'SMS'].filter(Boolean).join(' and ')}.${r.error ? ` ${r.error}.` : ''}`
            : `${r.sent} reminder${r.sent === 1 ? '' : 's'} sent.${r.failed ? ` ${r.failed} failed.` : ''}${r.left ? ` ${r.left} left, press again.` : ''}`, r.error || r.failed ? 'error' : undefined);
          shell.refresh();
        }).catch((ex) => { toast(ex.message, 'error'); TN.setBusy(rm, false); });
      } else if (hit('tab')) { subTab = hit('tab').dataset.tab; draw(); }
      else if (hit('pay')) payForm(of('pay'));
      else if (hit('change')) changeForm(of('change'));
      else if (hit('stop')) {
        const x = of('stop');
        askForm({ title: 'Stop this plan', ok: 'Stop plan', danger: true,
          body: `<p style="margin:0">${esc(x.customer_name)} does not pay for ${esc(x.product_name)} any more. Commission that was already earned stays. You can start the plan again later.</p>${field('Reason', '<input class="input" id="sw" maxlength="200" placeholder="e.g. The customer closed the business">')}`,
          save: async (el) => { await api(`/api/admin/subs/${x.id}/stop`, { method: 'POST', body: { reason: $('#sw', el).value } }); toast('Plan stopped'); } });
      } else if (e.target.closest('#scsv')) {
        downloadCsv(`renewals-${today}.csv`, ['Customer', 'Phone', 'Product', 'Plan', 'Quantity', 'Price', 'Paid every', 'Sold by', 'Agent code', 'Started', 'Payments', 'Next payment', 'Status', 'Stopped', 'Reason', 'First order'],
          shown.map((x) => [x.customer_name, x.phone, x.product_name, x.plan_name, x.qty, x.price, every(x), x.seller, x.agent_code, x.start_at, x.cycles, x.state === 'stopped' ? '' : x.next_at, PLAN_STATE[x.state][0], x.ended_at, x.end_note, x.order_no]));
      }
    });
  }

  // ============================================================ PRODUCTS
  let catCache = null;
  async function getCats(force) { if (!catCache || force) catCache = await api('/api/admin/categories'); return catCache; }

  async function products(view) {
    shell.actions(`<button class="btn sm ghost" id="loadDemoP" hidden>${icon('sparkle', 'sm')}<span class="desktop-only">Load demo products</span></button>
      <button class="btn sm ghost" id="samplesP" hidden>${icon('eyeOff', 'sm')}<span>Hide samples</span></button>
      <button class="btn sm ghost" id="glomaP" hidden>${icon('box', 'sm')}<span>Gloma products</span></button>
      <button class="btn sm brand" data-new-product>${icon('plus', 'sm')}<span class="desktop-only">Add product</span></button>`);
    let list = await api('/api/admin/products');
    const demoBtn = $('#loadDemoP');
    demoBtn.hidden = !!list.length; // only for an empty store
    demoBtn.onclick = async () => {
      TN.setBusy(demoBtn, true, 'Adding...');
      try {
        const r = await api('/api/admin/products/demo', { method: 'POST', body: {} });
        toast(r.count ? `Added ${r.count} demo product${r.count === 1 ? '' : 's'}` : 'All demo products are already in your store');
        shell.refresh();
      } catch (ex) { toast(ex.message || 'Could not load demo products', 'error'); TN.setBusy(demoBtn, false); }
    };
    const cats = await getCats(true);
    api('/api/admin/products/gloma').then((rows) => {
      const b = $('#glomaP');
      if (b && rows.some((r) => r.todo)) { b.hidden = false; b.onclick = () => glomaModal(rows); }
    }).catch(() => {});
    api('/api/admin/products/samples').then((rows) => {
      const b = $('#samplesP');
      if (b && rows.length) { b.hidden = false; b.onclick = () => samplesModal(rows); }
    }).catch(() => {});
    const state = { q: '', type: '', show: '', sel: null };
    const TYPES = [['', 'All'], ['software', 'Software'], ['website', 'Websites'], ['digital', 'Downloads']];
    view.innerHTML = `<div id="pl"><div class="toolbar">
        <div class="pl-tabs" id="types" role="group" aria-label="Type"></div>
        <div class="input-group">${icon('search', 'sm')}<input class="input" id="q" type="search" placeholder="Search products" aria-label="Search"></div>
        <select class="select" id="show" aria-label="Show"><option value="">Shown and hidden</option><option value="active">On the site</option><option value="hidden">Hidden</option><option value="low">Low on keys</option></select>
      </div><div id="pfbox"></div><div id="psum"></div><div id="list"></div></div>`;
    const lowKeys = (p) => p.delivery_mode === 'auto' && p.plans.some((pl) => pl.active && pl.available !== null && pl.available <= 2);
    // More filters: category, price, stock, featured/video, and sorting.
    const pr = { cat: '', price: '', stock: '', extra: '', sort: '' };
    const priced = (p) => p.plans.filter((x) => x.billing !== 'ask');
    const fromPrice = (p) => (priced(p).length ? Math.min(...priced(p).map((x) => x.price)) : 0);
    const soldOut = (p) => p.delivery_mode === 'auto' && p.plans.filter((pl) => pl.active).every((pl) => pl.available !== null && pl.available <= 0);
    const PRICE_BANDS = [['0-2000', 'Under 2,000'], ['2000-10000', '2,000 - 10,000'], ['10000-50000', '10,000 - 50,000'], ['50000-', '50,000 and up']];
    const extraOkP = (p) => {
      if (pr.cat && String(p.category_id || '') !== pr.cat) return false;
      if (pr.price) { const [lo, hi] = pr.price.split('-').map((x) => (x === '' ? null : Number(x))); const v = fromPrice(p); if (v < lo || (hi != null && v >= hi)) return false; }
      if (pr.stock === 'in' && soldOut(p)) return false;
      if (pr.stock === 'out' && !soldOut(p)) return false;
      if (pr.stock === 'low' && !lowKeys(p)) return false;
      if (pr.stock === 'manual' && p.delivery_mode !== 'manual') return false;
      if (pr.extra === 'featured' && !p.featured) return false;
      if (pr.extra === 'video' && !p.video) return false;
      if (pr.extra === 'novideo' && p.video) return false;
      if (pr.extra === 'noimage' && p.images.length) return false;
      return true;
    };
    const bestProfit = (p) => Math.max(...p.plans.map((x) => x.profit), 0);
    const SORTS = { sold: (a, b) => b.sold - a.sold, newest: (a, b) => b.id - a.id, name: (a, b) => a.name.localeCompare(b.name),
      cheap: (a, b) => fromPrice(a) - fromPrice(b), dear: (a, b) => fromPrice(b) - fromPrice(a), profit: (a, b) => bestProfit(b) - bestProfit(a) };
    const pfb = filterBar($('#pfbox'), [
      { key: 'cat', label: 'Category', all: 'Any category', options: [...cats.map((c) => [String(c.id), c.name]), ['', 'No category']].filter(([k]) => k) },
      { key: 'price', label: 'Price (from)', all: 'Any price', options: PRICE_BANDS.map(([k, l]) => [k, `${settings.currency} ${l}`]) },
      { key: 'stock', label: 'Stock', all: 'Any', options: [['in', 'Has stock'], ['out', 'Sold out'], ['low', 'Low on keys (2 or less)'], ['manual', 'You deliver (no keys)']] },
      { key: 'extra', label: 'Shows', all: 'Anything', options: [['featured', 'Featured on home page'], ['video', 'Has a video'], ['novideo', 'No video'], ['noimage', 'No photos']] },
      { key: 'sort', label: 'Sort by', all: 'Newest first', options: [['sold', 'Best selling'], ['profit', 'Most profit'], ['cheap', 'Price: low to high'], ['dear', 'Price: high to low'], ['name', 'Name A-Z']] },
    ], pr, () => render());
    const keyCount = (p) => p.plans.reduce((n, pl) => n + (pl.available || 0), 0);
    const nKeys = (n) => `${n} key${n === 1 ? '' : 's'}`;
    // One plan: its price as a bar, split into cost, agent and what is left for the store.
    const planBlock = (p, pl) => {
      const part = (cls, n) => (n > 0 ? `<i class="${cls}" style="flex:${n}"></i>` : '');
      if (pl.billing === 'ask') return `<div class="pl-plan ${pl.active ? '' : 'off'}"><div class="pl-plan-top"><b>${esc(pl.name)}${pl.active ? '' : ' <span class="badge">Off</span>'}</b><b>${TN.ASK_PRICE}</b></div><div class="pl-parts"><span>Customers message you on WhatsApp for the price.</span></div></div>`;
      return `<div class="pl-plan ${pl.active ? '' : 'off'}"><div class="pl-plan-top"><b>${esc(pl.name)}${pl.active ? '' : ' <span class="badge">Off</span>'}</b><b>${money(pl.price)}${pl.billing === 'month' || pl.billing === 'year' ? ` <small class="muted">every ${pl.billing}</small>` : ''}</b></div>
        <div class="pl-bar" aria-hidden="true">${part('cost', pl.cost_price)}${part('agent', pl.commission)}${part('keep', pl.profit)}</div>
        <div class="pl-parts"><span class="cost">Your cost <b>${pl.cost_known ? money(pl.cost_price) : 'not added'}</b></span><span class="agent">Agent gets <b>${money(pl.commission)}</b></span>
          <span class="${pl.profit < 0 ? 'loss' : 'keep'}">${pl.profit < 0 ? 'You lose' : 'You keep'} <b>${money(Math.abs(pl.profit))}</b></span>
          ${p.delivery_mode === 'auto' && p.plans.length > 1 ? `<span>${nKeys(pl.available || 0)}</span>` : ''}</div>
        ${pl.setup_fee ? `<div class="pl-parts pl-setup"><span>Setup fee <b>${money(pl.setup_fee)}</b>, one time</span><span class="cost">Your cost <b>${pl.setup_known ? money(pl.setup_cost) : 'not added'}</b></span><span class="agent">Agent gets <b>${money(pl.setup_commission)}</b></span>
          <span class="${pl.setup_profit < 0 ? 'loss' : 'keep'}">${pl.setup_profit < 0 ? 'You lose' : 'You keep'} <b>${money(Math.abs(pl.setup_profit))}</b></span></div>` : ''}</div>`;
    };
    const rowHtml = (p) => {
      const note = !p.active ? '<span class="badge">Hidden</span>' : soldOut(p) ? '<span class="badge bad">No keys</span>' : lowKeys(p) ? '<span class="badge warn">Low keys</span>' : '';
      return `<button type="button" class="pl-row ${p.active ? '' : 'off'}" data-sel="${p.id}">${TN.smallPicture(p)}<span class="pl-row-t"><b>${esc(p.name)}</b><small>${priced(p).length ? `${p.plans.length > 1 ? 'from ' : ''}${money(fromPrice(p))}` : TN.ASK_PRICE}</small></span>${note}</button>`;
    };
    const detailHtml = (p) => `<button type="button" class="btn sm ghost pl-back" data-back>${icon('arrowLeft', 'sm')}All products</button>
      <div class="pl-photo">${TN.smallPicture(p)}</div>
      <div class="pl-body">
        <div class="pl-top"><div><h2>${esc(p.name)}</h2><p class="muted">${esc([p.category_name || 'No category', p.brand, p.code].filter(Boolean).join(', '))}</p></div>
          <label class="pl-switch"><span>On the site</span><input type="checkbox" role="switch" data-active="${p.id}" ${p.active ? 'checked' : ''}></label></div>
        <div class="pl-facts"><span><b>${p.sold}</b> sold</span>${p.images.length ? `<span>${icon('image', 'sm')}${p.images.length} photo${p.images.length === 1 ? '' : 's'}</span>` : `<span>${icon('image', 'sm')}No photos</span>`}${p.video ? `<span>${icon('play', 'sm')}Video</span>` : ''}${p.featured ? `<span>${icon('sparkle', 'sm')}Featured</span>` : ''}</div>
        <div class="pl-plans">${p.plans.map((pl) => planBlock(p, pl)).join('')}</div>
        <div class="pl-actions"><button type="button" class="btn brand" data-edit="${p.id}">${icon('edit', 'sm')}Edit product</button>
          ${p.delivery_mode === 'auto' ? `<button type="button" class="btn ${lowKeys(p) ? 'danger' : 'ghost'}" data-keys="${p.id}">${icon('key', 'sm')}${nKeys(keyCount(p))}</button>` : ''}
          ${p.active ? `<a class="btn ghost" href="/product?id=${p.id}" target="_blank" rel="noopener">${icon('eye', 'sm')}See on the site</a>` : ''}
          ${p.delivery_mode === 'auto' ? '' : '<span class="muted">You deliver this one yourself.</span>'}</div>
      </div>`;
    const showDetail = () => {
      const p = list.find((x) => x.id === state.sel);
      $('#plDetail').innerHTML = detailHtml(p);
      $$('#list [data-sel]').forEach((b) => { const on = Number(b.dataset.sel) === state.sel; b.classList.toggle('on', on); b.setAttribute('aria-current', String(on)); });
    };
    const render = () => {
      const q = state.q.toLowerCase();
      $('#types').innerHTML = TYPES.map(([k, l]) => `<button type="button" data-type="${k}" class="${state.type === k ? 'on' : ''}" aria-pressed="${state.type === k}">${l}<small>${list.filter((p) => !k || p.type === k).length}</small></button>`).join('');
      const rows = list.filter((p) => (!state.type || p.type === state.type) && (!q || `${p.name} ${p.brand}`.toLowerCase().includes(q))
        && (state.show !== 'active' || p.active) && (state.show !== 'hidden' || !p.active) && (state.show !== 'low' || lowKeys(p)) && extraOkP(p));
      if (pr.sort && SORTS[pr.sort]) rows.sort(SORTS[pr.sort]);
      const filtered = state.q || state.type || state.show || pfb.active();
      $('#psum').innerHTML = list.length && filtered ? `<div class="fsum"><span><b>${rows.length}</b> of ${list.length} product${list.length === 1 ? '' : 's'}</span>
        <span>Sold <b>${rows.reduce((n, p) => n + p.sold, 0)}</b></span></div>` : '';
      if (!rows.length && list.length) { $('#list').innerHTML = `<div class="empty card"><div class="ei">${icon('tag', 'lg')}</div><b>No products match</b>Try removing a filter.</div>`; return; }
      if (!rows.length) { $('#list').innerHTML = `<div class="empty card"><div class="ei">${icon('tag', 'lg')}</div><b>No products</b><br><button class="btn brand" data-new-product>${icon('plus', 'sm')}Add product</button></div>`; return; }
      if (!rows.some((p) => p.id === state.sel)) { state.sel = rows[0].id; $('#pl').classList.remove('pl-open'); }
      $('#list').innerHTML = `<div class="pl-split"><div class="pl-list" role="group" aria-label="Products">${rows.map(rowHtml).join('')}</div><section class="pl-detail" id="plDetail" aria-live="polite" tabindex="-1"></section></div>`;
      showDetail();
    };
    const reload = async () => {
      const had = new Set(list.map((p) => p.id));
      list = await api('/api/admin/products');
      const added = list.find((p) => !had.has(p.id));
      if (added) state.sel = added.id; // open the product that was just added
      if (location.hash === '#products' && $('#types')) render();
    };
    $('#q').addEventListener('input', TN.debounce((e) => { state.q = e.target.value; render(); }, 150));
    $('#types').addEventListener('click', (e) => { const b = e.target.closest('[data-type]'); if (b) { state.type = b.dataset.type; render(); $(`#types [data-type="${state.type}"]`).focus(); } });
    $('#show').addEventListener('change', (e) => { state.show = e.target.value; render(); });
    const phone = matchMedia('(max-width: 899px)');
    let listY = 0; // phones: the list and the product take turns, so remember where the list was
    $('#list').addEventListener('click', (e) => {
      const at = (sel) => e.target.closest(sel);
      if (at('[data-sel]')) {
        state.sel = Number(at('[data-sel]').dataset.sel);
        showDetail();
        if (phone.matches) { listY = scrollY; $('#pl').classList.add('pl-open'); scrollTo(0, 0); $('#plDetail').focus({ preventScroll: true }); }
      } else if (at('[data-back]')) {
        $('#pl').classList.remove('pl-open');
        scrollTo(0, listY);
        $(`#list [data-sel="${state.sel}"]`).focus({ preventScroll: true });
      } else if (at('[data-keys]')) keysModal(Number(at('[data-keys]').dataset.keys), reload);
      else if (at('[data-edit]')) productForm(list.find((p) => p.id === Number(at('[data-edit]').dataset.edit)), reload);
    });
    $('#list').addEventListener('change', async (e) => {
      const id = Number(e.target.dataset.active);
      if (!id) return;
      const p = list.find((x) => x.id === id);
      const active = e.target.checked;
      e.target.disabled = true;
      try {
        await api(`/api/admin/products/${id}/active`, { method: 'PUT', body: { active } });
        p.active = active;
        toast(active ? `${p.name} is on the site` : `${p.name} is hidden from the site`);
      } catch (ex) { toast(ex.message, 'error'); }
      if (!$('#plDetail')) return; // moved to another page meanwhile
      const row = $(`#list [data-sel="${id}"]`);
      if (row) row.outerHTML = rowHtml(p);
      showDetail();
      const sw = $(`#plDetail [data-active="${id}"]`);
      if (sw) sw.focus({ preventScroll: true });
    });
    TN.onProductSaved = reload;
    const fromSearch = takeQuery();
    if (fromSearch) { state.q = fromSearch; $('#q').value = fromSearch; }
    render();
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-new-product]')) productForm(null, () => { if (TN.onProductSaved && location.hash === '#products') TN.onProductSaved(); else location.hash = 'products'; });
  });

  // Upload a video file with a progress bar (raw body, not JSON).
  function uploadVideo(file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/admin/upload-video');
      xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => {
        let d = {};
        try { d = JSON.parse(xhr.responseText); } catch { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(d); else reject(new Error(d.error || 'Upload failed'));
      };
      xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'));
      xhr.send(file);
    });
  }

  const LENGTHS = ['1 Month', '2 Months', '3 Months', '6 Months', '1 Year', '2 Years', 'Lifetime'];
  const WORD_LANGS = [['si', 'සිංහල', 'Sinhala'], ['ta', 'தமிழ்', 'Tamil']];
  const TYPE_DEFAULTS = {
    software: { delivery_mode: 'auto', delivery_time: 'Right after your payment is confirmed', plans: [['1 Month'], ['1 Year']] },
    website: { delivery_mode: 'manual', delivery_time: '5–7 working days after payment', plans: [['Standard']],
      requirements_prompt: 'Your business name, what you sell or do, colours you like, a link to your logo, and the domain name you want (if any).' },
    digital: { delivery_mode: 'auto', delivery_time: 'Right after your payment is confirmed', plans: [['Full pack']] },
  };

  // Gloma's own products from the list in backend/src/gloma.js: shows what will be added before anything is saved.
  function glomaModal(rows) {
    const every = { month: ' every month', year: ' every year' };
    const comm = (pl) => (pl.commission_type === 'fixed' ? money(pl.commission_value) : `${pl.commission_value}%`);
    const m = TN.modal({
      title: 'Gloma products', wide: true,
      body: `<div class="form-grid"><p style="margin:0">Check the prices and commission, then add them. You can change everything later in Edit product.</p>
        <div class="gl-list">${rows.map((r) => `<div class="gl-row"><div class="gl-name"><b>${esc(r.name)}</b>${r.todo === 'add' ? `<span class="badge ${r.hidden ? 'warn' : 'ok'}">${r.hidden ? 'New, hidden' : 'New'}</span>` : r.todo === 'fix' ? '<span class="badge warn">Fix the texts</span>' : r.todo === 'plan' ? '<span class="badge ok">New plan</span>' : '<span class="badge">In the store</span>'}</div>
          ${r.hidden && r.todo === 'add' ? `<small class="muted">${esc(r.hidden)}, then show it on the site.</small>` : ''}
          ${r.todo === 'fix' ? '<small class="muted">Its texts are filled in. The price stays as it is.</small>' : ''}
          ${r.pro ? '<small class="muted">The Pro plan is added. The old Premium plan, which was off, goes away. The other plans stay as they are.</small>' : ''}
          ${r.todo ? r.plans.filter((pl) => r.todo !== 'plan' || pl.code === 'PRO').map((pl) => `<div class="gl-plan"><span>${esc(pl.name)}${pl.active ? '' : ' <span class="badge">Off</span>'}</span><span>${pl.billing === 'ask' ? TN.ASK_PRICE : `<b>${money(pl.price)}</b>${every[pl.billing] || ''}`}</span><span class="muted">${pl.billing === 'ask' ? '' : `Commission ${comm(pl)}`}</span></div>`).join('') : ''}</div>`).join('')}</div>
        <p class="small muted" style="margin:0">Your cost is empty for these. Add it in Edit product, so the profit shown is right.</p><div class="form-error" id="glErr" hidden></div></div>`,
      foot: `<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="glOk">${rows.some((r) => r.todo === 'add' || r.pro) ? 'Add to the store' : 'Fill in the texts'}</button>`,
    });
    $('#glOk', m.el).onclick = async (ev) => {
      const btn = ev.currentTarget; TN.setBusy(btn, true, 'Adding');
      try { const r = await api('/api/admin/products/gloma', { method: 'POST', body: {} }); toast(`${r.count} product${r.count === 1 ? '' : 's'} saved`); m.close(); shell.refresh(); }
      catch (ex) { const e = $('#glErr', m.el); e.textContent = ex.message; e.hidden = false; TN.setBusy(btn, false); }
    };
  }

  // The sample products of the first days: hide them together. Untick what is really sold.
  function samplesModal(rows) {
    const m = TN.modal({
      title: 'Hide the sample products',
      body: `<div class="form-grid"><p style="margin:0">These came with the store as samples. Take the tick off the ones you really sell.</p>
        <div class="sm-list">${rows.map((r) => `<label class="check-row"><input type="checkbox" value="${r.id}" checked><span><b>${esc(r.name)}</b><br><span class="small muted">${r.orders ? `${r.orders} order${r.orders === 1 ? '' : 's'}` : 'No orders'}${r.plans ? `, ${r.plans} running plan${r.plans === 1 ? '' : 's'}` : ''}</span></span></label>`).join('')}</div>
        <p class="small muted" style="margin:0">Nothing is deleted. Old orders and commissions stay, and you can show a product again with its "On the site" switch.</p><div class="form-error" id="smErr" hidden></div></div>`,
      foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="smOk"></button>',
    });
    const ok = $('#smOk', m.el);
    const ids = () => $$('.sm-list input:checked', m.el).map((x) => Number(x.value));
    const count = () => { const n = ids().length; ok.disabled = !n; ok.textContent = `Hide ${n} product${n === 1 ? '' : 's'}`; };
    count();
    $('.sm-list', m.el).addEventListener('change', count);
    ok.onclick = async () => {
      TN.setBusy(ok, true, 'Hiding');
      try { const r = await api('/api/admin/products/samples', { method: 'POST', body: { ids: ids() } }); toast(`${r.count} product${r.count === 1 ? '' : 's'} hidden`); m.close(); shell.refresh(); }
      catch (ex) { const e = $('#smErr', m.el); e.textContent = ex.message; e.hidden = false; TN.setBusy(ok, false); }
    };
  }

  async function productForm(p, onSaved) {
    const cats = await getCats();
    const isNew = !p;
    p = p ? JSON.parse(JSON.stringify(p)) : {
      name: '', brand: '', type: 'software', category_id: cats[0] ? cats[0].id : '', tagline: '', description: '', images: [], video: '',
      features: [], specs: [], delivery_mode: 'manual', delivery_time: '', requirements_prompt: '',
      featured: false, active: true,
      plans: [{ name: 'Standard', price: '', compare_price: '', cost_price: '', commission_type: 'percent', commission_value: 10, active: true }],
    };
    let images = [...p.images];
    const m = TN.modal({
      title: isNew ? 'Add product' : `Edit ${p.name}`, wide: true,
      body: `<form id="pform" class="product-wizard" novalidate>
        <div class="product-wizard-intro"><span class="product-wizard-icon">${icon('box')}</span><div><b>${isNew ? 'Add Product' : 'Edit Product'}</b><p>${isNew ? 'Enter the product details, price and photos below.' : 'Update the details shown in your store.'}</p></div></div>
        <nav class="product-stepper" aria-label="Product setup steps" hidden>
          ${['Basic Info', 'Media', 'Pricing', 'Description', 'Delivery', 'Publish'].map((label, i) => `<button type="button" class="product-step ${i === 0 ? 'active' : ''}" data-product-step="${i}" aria-current="${i === 0 ? 'step' : 'false'}"><span>${i + 1}</span><small>${label}</small></button>`).join('')}
        </nav>
        <div class="product-wizard-grid">
          <div class="product-wizard-col">
            <section class="product-form-card" id="product-basic" data-product-section="0">
              <header class="product-form-card-head"><span class="product-form-icon">${icon('info')}</span><div><b>Basic Info</b><small>Name, category and description</small></div></header>
              <div class="product-form-fields">
                <input type="hidden" name="type" value="${esc(p.type || 'software')}">
                <div class="grid-2">
                  <label class="field"><span>Product name <b class="req">*</b></span><div class="input-with-status"><input class="input" name="name" value="${esc(p.name)}" required maxlength="140" placeholder="e.g. Gloma Loan"><span class="input-valid-dot" id="nameValid" hidden>${icon('check', 'sm')}</span></div></label>
                  <div class="field"><span>Category</span>
                    <select class="select" name="category_id" id="catSelect"></select>
                    <div class="row" id="newCatRow" hidden style="gap:6px;margin-top:6px"><input class="input" id="newCatName" placeholder="New category name" maxlength="40" style="flex:1;min-width:0"><button type="button" class="btn sm brand" id="newCatSave">Add</button><button type="button" class="btn sm ghost" id="newCatCancel" aria-label="Cancel">${icon('x', 'sm')}</button></div>
                  </div>
                </div>
                <label class="field"><span>Short summary</span><div class="input-with-count"><input class="input" name="tagline" value="${esc(p.tagline)}" maxlength="160" placeholder="One short line shown on the store card"><small class="char-count" id="taglineCount">${(p.tagline || '').length}/160</small></div></label>
                ${field('Description', `<textarea class="textarea" name="description" maxlength="5000" style="min-height:90px" placeholder="Explain what this product does and how it helps">${esc(p.description)}</textarea>`)}
                ${field('Key features', `<textarea class="textarea" name="features" maxlength="3000" placeholder="One per line&#10;Easy to use&#10;Free setup support">${esc(p.features.join('\n'))}</textarea>`, '(optional, one per line)')}
                <details class="adv-opt"><summary>More details (Brand, Product code, Specs)</summary><div class="product-form-fields" style="margin-top:10px">
                  <div class="grid-2">${field('Brand / maker', `<input class="input" name="brand" value="${esc(p.brand)}" maxlength="60" placeholder="e.g. Gloma">`)}
                    ${field('Product code', `<input class="input" name="code" value="${esc(p.code || '')}" maxlength="30" autocomplete="off" autocapitalize="characters" placeholder="e.g. GLOMA-LOAN">`)}</div>
                  <div class="field"><span>Details table <span class="hint">(e.g. Platform: Web, Mobile)</span></span><div id="specs" class="stack"></div>
                    <button type="button" class="btn sm ghost" id="addSpec" style="width:max-content">${icon('plus', 'sm')}Add detail</button></div>
                </div></details>
              </div>
            </section>
            <section class="product-form-card" id="product-media" data-product-section="1">
              <header class="product-form-card-head"><span class="product-form-icon">${icon('image')}</span><div><b>Photos</b><small>Upload product photos</small></div></header>
              <div class="product-form-fields">
                <div class="media-studio">
                  <label class="media-dropzone" id="imgDropzone">
                    <input type="file" accept="image/png,image/jpeg,image/webp" multiple id="imgFiles" hidden>
                    <span class="media-drop-icon">${icon('upload')}</span>
                    <b>Drop photos here or <span>browse</span></b>
                    <em>JPG, PNG, WebP (Max 5MB)</em>
                  </label>
                  <div class="img-list" id="imgList"></div>
                </div>
                <details class="adv-opt"><summary>Video or image link (optional)</summary><div class="product-form-fields" style="margin-top:10px">
                  <div class="row" style="gap:6px"><input class="input" id="imgUrl" placeholder="Paste https:// image link" style="height:38px;font-size:13px"><button type="button" class="btn sm ghost" id="imgUrlAdd">Add</button></div>
                  <div class="field"><span>Preview video <span class="hint">(YouTube link or MP4)</span></span>
                    <div class="row" style="gap:6px"><input class="input" name="video" value="${esc(p.video)}" placeholder="https://www.youtube.com/watch?v=..." style="flex:1">
                      <button type="button" class="btn sm ghost" id="vidPrevBtn">${icon('play', 'sm')}Preview</button>
                      <label class="btn sm ghost" style="flex:none">${icon('upload', 'sm')}Upload<input type="file" accept="video/mp4,video/webm" id="vidFile" hidden></label></div>
                    <div id="vidStatus" class="small muted"></div><div id="vidPrev"></div></div>
                </div></details>
              </div>
            </section>
            <section class="product-form-card" id="product-words" hidden>
              <header class="product-form-card-head"><span class="product-form-icon">${icon('globe')}</span><div><b>Sinhala and Tamil</b><small>Shown when a customer picks that language. Empty boxes show the English text.</small></div></header>
              <div class="product-form-fields">
                <div class="seg" id="wordSeg">${WORD_LANGS.map(([k, own, en], i) => `<label><input type="radio" name="word_lang" value="${k}" ${i ? '' : 'checked'} aria-label="${en}"><span lang="${k}">${own} <small data-word-count="${k}"></small></span></label>`).join('')}</div>
                ${WORD_LANGS.map(([k, , en], i) => {
                  const w = (p.words && p.words[k]) || {};
                  return `<div class="product-form-fields" lang="${k}" data-words="${k}" ${i ? 'hidden' : ''}>
                    ${field(`Short description in ${en}`, `<input class="input" data-w="tagline" value="${esc(w.tagline || '')}" maxlength="200">`)}
                    ${field(`Product description in ${en}`, `<textarea class="textarea" data-w="description" maxlength="6000" style="min-height:110px">${esc(w.description || '')}</textarea>`)}
                    ${field(`What you get in ${en}`, `<textarea class="textarea" data-w="features" maxlength="4000">${esc((w.features || []).join('\n'))}</textarea>`, '(one per line)')}
                    <div data-word-ask>${field(`Questions at checkout in ${en}`, `<textarea class="textarea" data-w="requirements_prompt" maxlength="800" style="min-height:56px">${esc(w.requirements_prompt || '')}</textarea>`)}</div>
                  </div>`;
                }).join('')}
              </div>
            </section>
          </div>
          <div class="product-wizard-col">
            <section class="product-form-card" id="product-pricing" data-product-section="2">
              <header class="product-form-card-head"><span class="product-form-icon">${icon('wallet')}</span><div><b>Price &amp; Commission</b><small>Set selling price, cost and agent commission</small></div></header>
              <div class="product-form-fields">
                <div class="plan-tabs" id="planTabs"></div>
                <div id="plans" class="stack"></div>
                <div class="plan-profit-banner" id="planProfitBanner"></div>
                <button type="button" class="btn sm ghost" id="addPlan" style="width:max-content">${icon('plus', 'sm')}Add another plan</button>
                <details class="adv-opt"><summary>Quick plan lengths (1 Month, 1 Year...)</summary><div style="margin-top:10px">
                  <div class="plan-lengths" id="planLengths"></div>
                  <div class="plan-custom" style="margin-top:8px">
                    <input class="input" id="lenNum" type="number" min="1" max="999" value="2" inputmode="numeric" aria-label="How many">
                    <select class="select" id="lenUnit" aria-label="Days, weeks, months or years"><option>Day</option><option>Week</option><option selected>Month</option><option>Year</option></select>
                    <button type="button" class="btn sm ghost" id="addLen">${icon('plus', 'sm')}Add length</button>
                  </div>
                </div></details>
              </div>
            </section>
            <section class="product-form-card" id="product-delivery" data-product-section="4">
              <header class="product-form-card-head"><span class="product-form-icon">${icon('truck')}</span><div><b>Checkout &amp; Delivery</b><small>Questions to ask customers and how you deliver</small></div></header>
              <div class="product-form-fields">
                <div class="field"><span>Checkout questions <span class="hint">(optional — asked to the customer at checkout)</span></span>
                  <textarea name="requirements_prompt" hidden>${esc(p.requirements_prompt)}</textarea>
                  <div id="pqList" class="stack" style="gap:8px"></div>
                  <button type="button" class="btn sm ghost" id="pqAdd" style="width:max-content;margin-top:4px">${icon('plus', 'sm')}Add question</button></div>
                <div class="seg" id="modeSeg">
                  <label><input type="radio" name="delivery_mode" value="manual" ${p.delivery_mode === 'manual' ? 'checked' : ''}><span>${icon('code', 'sm')}I deliver it</span></label>
                  <label><input type="radio" name="delivery_mode" value="auto" ${p.delivery_mode === 'auto' ? 'checked' : ''}><span>${icon('key', 'sm')}Automatic keys</span></label></div>
                <p class="small muted" id="modeHelp" style="margin:0"></p>
                <div class="product-publish-options">
                  <label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Visible in the store</label>
                  <label class="check"><input type="checkbox" name="featured" ${p.featured ? 'checked' : ''}> Feature on the home page</label>
                </div>
                <details class="adv-opt"><summary>Delivery time (optional)</summary><div style="margin-top:8px">
                  ${field('Delivery time', `<input class="input" name="delivery_time" value="${esc(p.delivery_time)}" maxlength="80" placeholder="e.g. 5–7 working days">`)}
                </div></details>
                ${isNew ? '' : `<button type="button" class="btn sm ghost" id="openKeys" ${p.delivery_mode === 'auto' ? '' : 'hidden'}>${icon('key', 'sm')}Manage keys / download links</button>`}
              </div>
            </section>
            <section class="product-form-card product-publish-card" id="product-publish" data-product-section="5" hidden>
              <div class="product-preview-summary"><b id="previewProductName"></b><span id="previewProductType"></span><small id="previewPlanCount"></small></div>
            </section>
          </div>
        </div>
        <div id="perr" class="form-error" hidden></div>
      </form>`,
      foot: `${isNew ? '' : '<button class="btn danger" id="delP">Delete</button>'}<button type="button" class="btn ghost" id="draftP">${icon('check', 'sm')}Save as Draft</button><span class="spacer"></span><button class="btn ghost" data-close>Cancel</button><button type="button" class="btn ghost" id="stepBack" hidden>Back</button><button type="button" class="btn ghost" id="stepNext" hidden>Next</button><button type="button" class="btn brand" id="saveP">${isNew ? 'Add Product' : 'Save changes'} ${icon('arrowRight', 'sm')}</button>`,
    });
    const f = $('#pform', m.el);
    m.el.classList.add('product-modal-back');
    $('.modal', m.el).classList.add('product-modal');

    // --- unified Category dropdown (built-in Software/Website/Download + custom categories + inline creator)
    const catSelect = $('#catSelect', m.el);
    const newCatRow = $('#newCatRow', m.el);
    const newCatName = $('#newCatName', m.el);
    let lastCatVal = p.category_id ? String(p.category_id) : `type:${p.type || 'software'}`;
    const renderCatOptions = (selectedVal) => {
      const customOpts = cats.length
        ? `<optgroup label="Custom categories">${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</optgroup>`
        : '';
      catSelect.innerHTML = `<option value="type:software">Software</option><option value="type:website">Website</option><option value="type:digital">Download / file</option>${customOpts}<option value="__new__">+ Add new category...</option>`;
      catSelect.value = selectedVal || `type:${f.type.value || 'software'}`;
      lastCatVal = catSelect.value;
    };
    renderCatOptions(lastCatVal);
    const applyTypeDefaults = () => {
      const d = TYPE_DEFAULTS[f.type.value] || TYPE_DEFAULTS.software;
      f.delivery_mode.value = d.delivery_mode;
      $$('#modeSeg input', m.el).forEach((i) => { i.checked = i.value === d.delivery_mode; });
      f.delivery_time.value = d.delivery_time;
      if (d.requirements_prompt && !f.requirements_prompt.value) f.requirements_prompt.value = d.requirements_prompt;
      if (f.type.value !== 'website' && f.requirements_prompt.value === TYPE_DEFAULTS.website.requirements_prompt) f.requirements_prompt.value = '';
      const rows = $$('.plan-row', $('#plans', m.el));
      if (isNew && rows.every((r) => !r.querySelector('[data-f=price]').value)) {
        $('#plans', m.el).innerHTML = '';
        d.plans.forEach(([name]) => addPlan({ name, commission_type: 'percent', commission_value: 10 }));
      }
      if (typeof modeHelp === 'function') modeHelp();
      updateWords();
    };
    catSelect.addEventListener('change', () => {
      if (catSelect.value === '__new__') {
        newCatRow.hidden = false;
        newCatName.value = '';
        newCatName.focus();
      } else {
        lastCatVal = catSelect.value;
        if (catSelect.value.startsWith('type:')) {
          f.type.value = catSelect.value.slice(5);
          applyTypeDefaults();
        }
        updateProductPreview();
      }
    });
    $('#newCatCancel', m.el).onclick = () => {
      newCatRow.hidden = true;
      catSelect.value = lastCatVal === '__new__' ? `type:${f.type.value || 'software'}` : lastCatVal;
    };
    const saveInlineCat = async () => {
      const name = newCatName.value.trim();
      if (!name) { toast('Enter a category name', 'error'); return; }
      const btn = $('#newCatSave', m.el);
      TN.setBusy(btn, true, '...');
      try {
        const created = await api('/api/admin/categories', { method: 'POST', body: { name, icon: 'tag', sort_order: cats.length } });
        cats = await getCats(true);
        const match = cats.find((c) => (created && created.id ? c.id === created.id : c.name.toLowerCase() === name.toLowerCase()));
        renderCatOptions(match ? String(match.id) : `type:${f.type.value || 'software'}`);
        newCatRow.hidden = true;
        toast('Category added');
      } catch (ex) {
        toast(ex.message || 'Could not add category', 'error');
      } finally { TN.setBusy(btn, false); }
    };
    $('#newCatSave', m.el).onclick = saveInlineCat;
    newCatName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveInlineCat(); } });
    const stepLabels = ['Basic Info', 'Media', 'Pricing', 'Description', 'Delivery', 'Publish'];
    const stepButtons = $$('[data-product-step]', m.el);
    let activeStep = 0;
    function setProductStep(index, scroll) {
      activeStep = Math.max(0, Math.min(stepLabels.length - 1, index));
      stepButtons.forEach((button, i) => {
        button.classList.toggle('active', i === activeStep);
        button.classList.toggle('complete', i < activeStep);
        button.setAttribute('aria-current', i === activeStep ? 'step' : 'false');
      });
      $('#stepBack', m.el).hidden = true;
      $('#stepNext', m.el).hidden = true;
      if (scroll) $(`[data-product-section="${activeStep}"]`, m.el).scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    stepButtons.forEach((button) => button.addEventListener('click', () => setProductStep(Number(button.dataset.productStep), true)));
    $('#stepBack', m.el).onclick = () => setProductStep(activeStep - 1, true);
    $('#stepNext', m.el).onclick = () => setProductStep(activeStep + 1, true);
    setProductStep(0, false);
    function updateProductPreview() {
      const nameVal = f.name.value.trim();
      $('#previewProductName', m.el).textContent = nameVal || 'Your product name';
      $('#nameValid', m.el).hidden = !nameVal;
      $('#taglineCount', m.el).textContent = `${f.tagline.value.length}/160`;
      $('#previewProductType', m.el).textContent = TN.TYPE_LABEL[f.type.value] || 'Download';
      const count = $$('.plan-row', m.el).length;
      $('#previewPlanCount', m.el).textContent = `${count} plan${count === 1 ? '' : 's'} configured`;
    }
    f.addEventListener('input', updateProductPreview);
    f.addEventListener('change', updateProductPreview);
    updateProductPreview();

    const pqList = $('#pqList', m.el);
    const syncPq = () => {
      f.requirements_prompt.value = $$('[data-pq]', pqList).map((i) => i.value.trim()).filter(Boolean).join('\n');
    };
    const addPqRow = (val = '', focus = false) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.style.gap = '6px';
      row.innerHTML = `<input class="input" data-pq value="${esc(val)}" maxlength="200" placeholder="e.g. Business name?"><button type="button" class="btn icon-btn sm ghost" data-pq-del aria-label="Remove question">${icon('trash', 'sm')}</button>`;
      pqList.appendChild(row);
      const inp = $('[data-pq]', row);
      inp.addEventListener('input', syncPq);
      $('[data-pq-del]', row).onclick = () => { row.remove(); syncPq(); };
      if (focus) inp.focus();
    };
    String(p.requirements_prompt || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).forEach((q) => addPqRow(q));
    $('#pqAdd', m.el).onclick = () => addPqRow('', true);

    // --- Sinhala and Tamil: the English text shows faintly in each empty box, so it is clear what to translate
    const wordBox = (k, name) => $(`[data-words=${k}] [data-w=${name}]`, m.el);
    function updateWords() {
      const ask = !!f.requirements_prompt.value.trim();
      const names = ['tagline', 'description', 'features', ...(ask ? ['requirements_prompt'] : [])].filter((n) => f[n].value.trim());
      for (const [k] of WORD_LANGS) {
        $(`[data-words=${k}]`, m.el).hidden = f.word_lang.value !== k;
        $(`[data-words=${k}] [data-word-ask]`, m.el).hidden = !ask;
        for (const n of ['tagline', 'description', 'features', 'requirements_prompt']) wordBox(k, n).placeholder = f[n].value.trim();
        $(`[data-word-count=${k}]`, m.el).textContent = `${names.filter((n) => wordBox(k, n).value.trim()).length}/${names.length}`;
      }
    }
    f.addEventListener('input', updateWords);
    f.addEventListener('change', updateWords);
    updateWords();

    // --- photos (drag & drop + browse + URL)
    async function uploadImageFiles(fileList) {
      for (const file of Array.from(fileList || []).slice(0, 10 - images.length)) {
        if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) { toast('Only JPG, PNG, or WebP images are supported', 'error'); continue; }
        try {
          toast('Uploading photo...');
          const data = await TN.resizeImage(file, 1400);
          const r = await api('/api/admin/upload', { method: 'POST', body: { data } });
          images.push(r.url);
        } catch (ex) { toast(ex.message || 'Upload failed', 'error'); }
      }
      renderImages();
    }
    function renderImages() {
      $('#imgList', m.el).innerHTML = images.map((u, i) => `<div class="img-item"><img src="${esc(u)}" alt="">${i === 0 ? '<span class="main-tag">Main</span>' : ''}
        <button type="button" data-rm="${i}" aria-label="Remove photo">${icon('trash', 'sm')}</button></div>`).join('')
        + (images.length < 10 ? `<label class="img-add" title="Add photos">${icon('plus')}<input type="file" accept="image/png,image/jpeg,image/webp" multiple class="img-add-input" hidden></label>` : '');
      const addInp = $('.img-add-input', m.el);
      if (addInp) addInp.addEventListener('change', () => uploadImageFiles(addInp.files));
    }
    const dropzone = $('#imgDropzone', m.el);
    const mainFileInp = $('#imgFiles', m.el);
    mainFileInp.addEventListener('change', () => uploadImageFiles(mainFileInp.files));
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('drag'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag');
      if (e.dataTransfer && e.dataTransfer.files.length) uploadImageFiles(e.dataTransfer.files);
    });
    $('#imgList', m.el).addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { images.splice(Number(b.dataset.rm), 1); renderImages(); } });
    $('#imgUrlAdd', m.el).onclick = () => {
      const u = $('#imgUrl', m.el).value.trim();
      if (!/^https:\/\//.test(u)) { toast('Paste a link that starts with https://', 'error'); return; }
      if (images.length >= 10) return;
      images.push(u); $('#imgUrl', m.el).value = ''; renderImages();
    };
    renderImages();

    // --- video
    const showVid = () => { const v = f.video.value.trim(); $('#vidPrev', m.el).innerHTML = v ? `<div class="vid-prev" style="margin-top:8px">${TN.videoEmbed(v, 'Preview')}</div>` : ''; };
    f.video.addEventListener('change', showVid);
    $('#vidPrevBtn', m.el).onclick = showVid;
    showVid();
    $('#vidFile', m.el).addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 50 * 1024 * 1024) { toast('Video is larger than 50 MB. Put it on YouTube (unlisted) and paste the link instead.', 'error'); return; }
      const st = $('#vidStatus', m.el);
      try {
        const r = await uploadVideo(file, (pct) => { st.textContent = `Uploading video... ${pct}%`; });
        f.video.value = r.url; st.textContent = 'Video uploaded.'; showVid();
      } catch (ex) { st.textContent = ''; toast(ex.message, 'error'); }
    });

    // --- specs
    const specBox = $('#specs', m.el);
    const addSpec = (k = '', v = '') => {
      const row = document.createElement('div');
      row.className = 'spec-row';
      row.innerHTML = `<input class="input" placeholder="Name (e.g. Platform)" value="${esc(k)}" data-k maxlength="40"><input class="input" placeholder="Value (e.g. Windows, Mac)" value="${esc(v)}" data-v maxlength="160">
        <button type="button" class="btn icon-btn sm ghost" aria-label="Remove">${icon('x', 'sm')}</button>`;
      row.querySelector('button').onclick = () => row.remove();
      specBox.appendChild(row);
    };
    (p.specs || []).forEach((s) => addSpec(s.k, s.v));
    if (!(p.specs || []).length) addSpec();
    $('#addSpec', m.el).onclick = () => addSpec();

    // --- plans (tabbed selector + live profit banner)
    const planBox = $('#plans', m.el);
    const planTabs = $('#planTabs', m.el);
    const profitBanner = $('#planProfitBanner', m.el);
    let activePlanIdx = 0;

    function syncPlanTabs() {
      const rows = $$('.plan-row', planBox);
      if (activePlanIdx >= rows.length) activePlanIdx = Math.max(0, rows.length - 1);
      rows.forEach((r, i) => { r.hidden = i !== activePlanIdx; });
      planTabs.innerHTML = rows.map((r, i) => {
        const nm = r.querySelector('[data-f=name]').value.trim() || `Plan ${i + 1}`;
        const pr = Number(r.querySelector('[data-f=price]').value) || 0;
        return `<button type="button" class="plan-tab ${i === activePlanIdx ? 'active' : ''}" data-plan-idx="${i}">
          <span class="plan-tab-check">${icon('check', 'sm')}</span>
          <b>${esc(nm)}</b>
          <small>${r.querySelector('[data-f=billing]').value === 'ask' ? TN.ASK_PRICE : pr ? money(pr) : 'Set price'}</small>
        </button>`;
      }).join('');
      const names = rows.map((r) => r.querySelector('[data-f=name]').value.trim().toLowerCase());
      $('#planLengths', m.el).innerHTML = `<span>Add a length</span>${LENGTHS.map((n) =>
        `<button type="button" class="len" data-len="${n}" ${names.includes(n.toLowerCase()) ? 'disabled' : ''}>${n}</button>`).join('')}`;
      const activeRow = rows[activePlanIdx];
      if (activeRow) calcPlan(activeRow);
    }
    planTabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-plan-idx]');
      if (!b) return;
      activePlanIdx = Number(b.dataset.planIdx);
      syncPlanTabs();
    });

    // Adds "3 Months" and so on. The price and cost start from the shortest priced month plan times the number of months; the admin can change them.
    function addLength(name) {
      const rows = $$('.plan-row', planBox);
      const val = (r, k) => r.querySelector(`[data-f=${k}]`).value;
      if (rows.some((r) => val(r, 'name').trim().toLowerCase() === name.toLowerCase())) { toast(`${name} is already in the list`, 'error'); return; }
      if (rows.length >= 12) { toast('A product can have up to 12 plans', 'error'); return; }
      const months = TN.planMonths(name);
      const base = rows.filter((r) => TN.planMonths(val(r, 'name')) && Number(val(r, 'price')))
        .sort((x, y) => TN.planMonths(val(x, 'name')) - TN.planMonths(val(y, 'name')))[0];
      const times = (k) => (base && months && Number(val(base, k)) ? Math.round(Number(val(base, k)) / TN.planMonths(val(base, 'name')) * months) : '');
      const like = base || rows[0];
      const fixed = like && val(like, 'commission_type') === 'fixed';
      addPlan({ name, price: times('price'), cost_price: times('cost_price'),
        commission_type: fixed ? 'fixed' : 'percent', commission_value: like ? (fixed ? times('commission_value') || 0 : val(like, 'commission_value')) : 10 });
      const price = planBox.lastElementChild.querySelector('[data-f=price]');
      price.focus({ preventScroll: true }); price.select();
    }
    const addPlan = (pl = {}) => {
      const row = document.createElement('div');
      row.className = 'plan-row';
      if (pl.id) { row.dataset.id = pl.id; row.dataset.renewSet = 1; }
      if (pl.setup_fee) row.dataset.setupSet = 1;
      row.innerHTML = `${field('Plan name', `<input class="input" data-f="name" value="${esc(pl.name || '')}" placeholder="Any name: 1 Month, Family pack..." maxlength="60">`)}
        ${field('Price *', `<input class="input" data-f="price" type="number" min="1" inputmode="numeric" value="${esc(pl.price ?? '')}">`)}
        ${field('Old price', `<input class="input" data-f="compare_price" type="number" min="0" inputmode="numeric" value="${esc(pl.compare_price || '')}" placeholder="optional">`)}
        ${field('Your cost', `<input class="input" data-f="cost_price" type="number" min="0" inputmode="numeric" value="${esc(pl.cost_price || '')}" ${pl.cost_free ? 'disabled' : ''}>`)}
        <label class="plan-on"><input type="checkbox" data-f="cost_free" ${pl.cost_free ? 'checked' : ''}><span>It costs me nothing</span></label>
        <div class="field"><span>Agent commission</span><div class="row" style="gap:4px">
          <input class="input" data-f="commission_value" type="number" min="0" step="0.5" value="${esc(pl.commission_value ?? 10)}" style="min-width:0">
          <select class="select" data-f="commission_type" style="width:64px;padding:0 6px;background-image:none"><option value="percent" ${pl.commission_type !== 'fixed' ? 'selected' : ''}>%</option><option value="fixed" ${pl.commission_type === 'fixed' ? 'selected' : ''}>${esc(settings.currency)}</option></select></div></div>
        ${field('How it is paid', `<select class="select" data-f="billing">${[['once', 'One time'], ['month', 'Every month'], ['year', 'Every year'], ['ask', TN.ASK_PRICE]].map(([k, l]) => `<option value="${k}" ${(pl.billing || 'once') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        <div class="field" data-renew hidden><span>Commission of a renewal</span><div class="row" style="gap:4px">
          <input class="input" data-f="renew_value" type="number" min="0" step="0.5" value="${esc(pl.renew_value ?? 10)}" style="min-width:0">
          <select class="select" data-f="renew_type" aria-label="Kind of renewal commission" style="width:64px;padding:0 6px;background-image:none"><option value="percent" ${pl.renew_type !== 'fixed' ? 'selected' : ''}>%</option><option value="fixed" ${pl.renew_type === 'fixed' ? 'selected' : ''}>${esc(settings.currency)}</option></select></div></div>
        <div class="plan-setup" data-setup hidden>
          ${field('Setup fee, paid once', `<input class="input" data-f="setup_fee" type="number" min="0" inputmode="numeric" value="${esc(pl.setup_fee || '')}" placeholder="optional">`)}
          <div class="field" data-setup-more hidden><span>Setup commission</span><div class="row" style="gap:4px">
            <input class="input" data-f="setup_value" type="number" min="0" step="0.5" value="${esc(pl.setup_value ?? 10)}" style="min-width:0">
            <select class="select" data-f="setup_type" aria-label="Kind of setup commission" style="width:64px;padding:0 6px;background-image:none"><option value="percent" ${pl.setup_type !== 'fixed' ? 'selected' : ''}>%</option><option value="fixed" ${pl.setup_type === 'fixed' ? 'selected' : ''}>${esc(settings.currency)}</option></select></div></div>
          <div class="field" data-setup-more hidden><span>Your cost of the setup</span><input class="input" data-f="setup_cost" type="number" min="0" inputmode="numeric" aria-label="Your cost of the setup" value="${esc(pl.setup_cost || '')}"></div>
          <label class="plan-on" data-setup-more hidden><input type="checkbox" data-f="setup_cost_free" ${pl.setup_cost_free ? 'checked' : ''}><span>Setup costs me nothing</span></label></div>
        ${field('Plan code', `<input class="input" data-f="code" value="${esc(pl.code || '')}" maxlength="30" autocomplete="off" autocapitalize="characters" placeholder="optional">`)}
        <label class="plan-on"><input type="checkbox" data-f="active" ${pl.active === false ? '' : 'checked'}><span>On the site</span></label>
        <button type="button" class="btn icon-btn sm ghost" data-rm-plan aria-label="Remove plan" style="align-self:end">${icon('trash', 'sm')}</button>
        <div class="plan-move"><button type="button" class="btn sm ghost" data-move="-1">Move earlier</button><button type="button" class="btn sm ghost" data-move="1">Move later</button></div>
        <div class="out" data-out hidden></div>`;
      row.querySelectorAll('[data-move]').forEach((b) => {
        b.onclick = () => {
          if (b.dataset.move === '-1') { if (row.previousElementSibling) row.previousElementSibling.before(row); } else if (row.nextElementSibling) row.nextElementSibling.after(row);
          activePlanIdx = $$('.plan-row', planBox).indexOf(row);
          syncPlanTabs();
        };
      });
      row.querySelector('[data-rm-plan]').onclick = () => {
        if ($$('.plan-row', planBox).length <= 1) { toast('A product needs at least one plan', 'error'); return; }
        row.remove();
        syncPlanTabs();
        updateProductPreview();
      };
      planBox.appendChild(row);
      activePlanIdx = $$('.plan-row', planBox).length - 1;
      syncPlanTabs();
      updateProductPreview();
    };
    function calcPlan(row) {
      const g = (k) => row.querySelector(`[data-f=${k}]`).value;
      const price = Number(g('price')) || 0;
      const free = row.querySelector('[data-f=cost_free]').checked;
      row.querySelector('[data-f=cost_price]').disabled = free;
      const cost = free ? 0 : Number(g('cost_price')) || 0;
      const known = free || cost > 0;
      const full = commOf(price, g('commission_type'), g('commission_value'));
      const comm = limited(full, price, cost, known, caps.first);
      const ask = g('billing') === 'ask';
      const again = g('billing') === 'month' || g('billing') === 'year';
      row.querySelector('[data-renew]').hidden = !again;
      row.querySelector('[data-setup]').hidden = !again;
      const fee = again ? Number(g('setup_fee')) || 0 : 0;
      row.querySelectorAll('[data-setup-more]').forEach((x) => { x.hidden = !fee; });
      // Until it is typed in, the setup fee pays the same % as the plan.
      if (!row.dataset.setupSet) row.querySelector('[data-f=setup_value]').value = g('commission_type') === 'percent' ? g('commission_value') || 0 : 10;
      const sFree = row.querySelector('[data-f=setup_cost_free]').checked;
      row.querySelector('[data-f=setup_cost]').disabled = sFree;
      const sCost = sFree ? 0 : Number(g('setup_cost')) || 0;
      const sFull = commOf(fee, g('setup_type'), g('setup_value'));
      const sComm = limited(sFull, fee, sCost, sFree || sCost > 0, caps.first);
      const setupInfo = fee ? `<div>Setup fee: agent <b>${money(sComm)}</b>${sComm < sFull ? ` <small>(limited, was ${money(sFull)})</small>` : ''}, you keep <b style="color:${fee - sCost - sComm >= 0 ? 'var(--ok)' : 'var(--bad)'}">${money(fee - sCost - sComm)}</b></div>${sFree || sCost > 0 ? '' : '<div><small>Add your cost of the setup. Until then the commission of the first order is not paid.</small></div>'}` : '';
      // Until it is typed in, a new plan's renewal pays half of the first commission, at most 10% (halfOf() in backend/src/subs.js).
      if (!row.dataset.renewSet) {
        const half = Number(g('commission_value')) / 2 || 0;
        row.querySelector('[data-f=renew_type]').value = g('commission_type');
        row.querySelector('[data-f=renew_value]').value = g('commission_type') === 'fixed' ? Math.round(half) : Math.min(10, half);
      }
      for (const k of ['price', 'compare_price']) row.querySelector(`[data-f=${k}]`).disabled = ask;
      if (ask) { profitBanner.innerHTML = `<span class="ppb-icon">${icon('wallet')}</span><div class="ppb-copy"><div>Customers see <b>${TN.ASK_PRICE}</b> and message you on WhatsApp.</div></div>`; return; }
      const keep = price - cost - comm;
      const direct = price - cost;
      profitBanner.innerHTML = price
        ? `<span class="ppb-icon">${icon('wallet')}</span><div class="ppb-copy"><div>Agent Earnings: <b>${money(comm)}</b>${again ? ` <small>(renewal ${money(limited(commOf(price, g('renew_type'), g('renew_value')), price, cost, known, caps.renew))})</small>` : ''}${comm < full ? ` <small>(limited, was ${money(full)})</small>` : ''}</div><div>Your Profit: <b style="color:${keep >= 0 ? 'var(--ok)' : 'var(--bad)'}">${money(keep)}</b> <small>(${money(direct)} direct)</small></div>${known ? '' : '<div><small>Add your cost. Until then the commission of this plan is not paid.</small></div>'}${setupInfo}</div><span class="ppb-chart">${icon('chart')}</span>`
        : `<span class="ppb-icon">${icon('wallet')}</span><div class="ppb-copy"><div>Enter a price to preview <b>Agent Earnings</b> &amp; <b>Your Profit</b></div></div>`;
    }
    planBox.addEventListener('input', (e) => { const r = e.target.closest('.plan-row'); if (r) { if (/^renew_/.test(e.target.dataset.f || '')) r.dataset.renewSet = 1; if (/^setup_(value|type)$/.test(e.target.dataset.f || '')) r.dataset.setupSet = 1; calcPlan(r); syncPlanTabs(); } });
    planBox.addEventListener('change', (e) => { const r = e.target.closest('.plan-row'); if (r) { calcPlan(r); syncPlanTabs(); } });
    (p.plans || []).forEach(addPlan);
    activePlanIdx = 0;
    syncPlanTabs();
    $('#planLengths', m.el).addEventListener('click', (e) => { const b = e.target.closest('[data-len]'); if (b) addLength(b.dataset.len); });
    $('#addLen', m.el).onclick = () => {
      const n = Math.floor(Number($('#lenNum', m.el).value));
      if (!(n >= 1 && n <= 999)) { toast('Enter a number from 1 to 999', 'error'); return; }
      addLength(`${n} ${$('#lenUnit', m.el).value}${n === 1 ? '' : 's'}`);
    };
    $('#addPlan', m.el).onclick = () => {
      if ($$('.plan-row', planBox).length >= 12) { toast('A product can have up to 12 plans', 'error'); return; }
      addPlan({ commission_type: 'percent', commission_value: 10 });
      planBox.lastElementChild.querySelector('[data-f=name]').focus();
    };

    // --- type + delivery mode helpers
    const modeHelp = () => {
      const auto = f.delivery_mode.value === 'auto';
      $('#modeHelp', m.el).textContent = auto
        ? 'You add keys, account details or download links to a list. When you confirm a payment, the customer gets the next one on their order page. A new plan shows "Sold out" until you add keys for it.'
        : 'When you confirm a payment, the order moves to "To deliver". You then send the website link, logins or files from the order screen.';
      const k = $('#openKeys', m.el); if (k) k.hidden = !auto;
    };
    modeHelp();
    $('#modeSeg', m.el).addEventListener('change', modeHelp);
    const ok = $('#openKeys', m.el);
    if (ok) ok.onclick = () => keysModal(p.id, onSaved);

    async function saveProduct(isDraft) {
      const err = $('#perr', m.el);
      err.hidden = true;
      const body = {
        name: f.name.value, code: f.code.value, brand: f.brand.value, type: f.type.value, category_id: (f.category_id.value && !f.category_id.value.startsWith('type:') && f.category_id.value !== '__new__') ? f.category_id.value : null, tagline: f.tagline.value,
        description: f.description.value, images, video: f.video.value.trim(),
        features: f.features.value.split('\n').map((s) => s.trim()).filter(Boolean),
        specs: $$('.spec-row', specBox).map((r) => ({ k: r.querySelector('[data-k]').value.trim(), v: r.querySelector('[data-v]').value.trim() })).filter((s) => s.k && s.v),
        delivery_mode: f.delivery_mode.value, delivery_time: f.delivery_time.value, requirements_prompt: f.requirements_prompt.value,
        words: Object.fromEntries(WORD_LANGS.map(([k]) => [k, {
          tagline: wordBox(k, 'tagline').value, description: wordBox(k, 'description').value,
          features: wordBox(k, 'features').value.split('\n').map((s) => s.trim()).filter(Boolean), requirements_prompt: wordBox(k, 'requirements_prompt').value,
        }])),
        featured: f.featured.checked, active: !isDraft && f.active.checked,
        plans: $$('.plan-row', planBox).map((r) => {
          const g = (k) => r.querySelector(`[data-f=${k}]`).value;
          return { id: r.dataset.id ? Number(r.dataset.id) : null, name: g('name'), price: g('price'), compare_price: g('compare_price') || null,
            cost_price: r.querySelector('[data-f=cost_free]').checked ? 0 : g('cost_price') || 0, cost_free: r.querySelector('[data-f=cost_free]').checked, commission_type: g('commission_type'), commission_value: g('commission_value') || 0,
            billing: g('billing'), ...(['month', 'year'].includes(g('billing')) ? { renew_type: g('renew_type'), renew_value: g('renew_value') || 0, setup_fee: g('setup_fee') || 0, setup_type: g('setup_type'), setup_value: g('setup_value') || 0,
              setup_cost: g('setup_cost') || 0, setup_cost_free: r.querySelector('[data-f=setup_cost_free]').checked } : {}), code: g('code'), active: r.querySelector('[data-f=active]').checked };
        }),
      };
      const btn = $(isDraft ? '#draftP' : '#saveP', m.el);
      TN.setBusy(btn, true, 'Saving...');
      try {
        const r = await api(isNew ? '/api/admin/products' : `/api/admin/products/${p.id}`, { method: isNew ? 'POST' : 'PUT', body });
        toast(isDraft ? 'Draft saved as a hidden product' : isNew ? 'Product added' : 'Product saved');
        m.close();
        if (onSaved) await onSaved();
        if (!isDraft && isNew && body.delivery_mode === 'auto' && r.id) {
          if (await TN.confirmBox('Add the keys, account details or download links for this product now? Customers get one each when you confirm their payment.', { title: 'Add keys?', okText: 'Add keys' })) keysModal(r.id, onSaved);
        }
      } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
    }
    $('#saveP', m.el).onclick = () => saveProduct(false);
    $('#draftP', m.el).onclick = () => saveProduct(true);
    const del = $('#delP', m.el);
    if (del) del.onclick = async () => {
      if (!(await TN.confirmBox(`Delete "${p.name}"? If it has past orders it will be hidden instead, so your sales history stays correct.`, { okText: 'Delete', danger: true }))) return;
      try {
        const r = await api(`/api/admin/products/${p.id}`, { method: 'DELETE' });
        toast(r.hidden ? 'Product hidden (it has past orders)' : 'Product deleted');
        m.close(); if (onSaved) onSaved();
      } catch (ex) { toast(ex.message, 'error'); }
    };
  }

  // Keys, account details or download links that are handed out automatically.
  async function keysModal(productId, onChange) {
    let d = await api(`/api/admin/products/${productId}/keys`);
    const m = TN.modal({ title: `Keys for ${d.product.name}`, wide: true, body: '<div id="kb"></div>', onClose: () => { if (onChange) onChange(); } });
    const planName = (id) => (id == null ? 'Any plan' : (d.plans.find((p) => p.id === id) || {}).name || 'Removed plan');
    function render() {
      $('#kb', m.el).innerHTML = `<div class="stats">${d.plans.map((pl) => TN.statCard({ label: pl.name, value: `${pl.free} left`, sub: `${pl.used} given out`, ic: 'key', hl: pl.free <= 2 }))
          .join('')}${d.any_plan_free ? TN.statCard({ label: 'Any plan', value: `${d.any_plan_free} left`, ic: 'key' }) : ''}</div>
        <div class="dash-grid">
          <form class="card" id="kf" style="padding:18px"><h3>Add keys or links</h3><div class="form-grid">
            ${field('For which plan?', `<select class="select" name="plan_id">${d.plans.map((pl) => `<option value="${pl.id}">${esc(pl.name)}</option>`).join('')}<option value="">Any plan</option></select>`)}
            ${field('Paste one per line', '<textarea class="textarea" name="text" style="min-height:160px;font-family:ui-monospace,Consolas,monospace;font-size:13px" placeholder="XXXX-XXXX-XXXX-XXXX&#10;email: user@example.com / password: ...&#10;https://drive.google.com/..."></textarea>', '(each line goes to one customer)')}
            <div><button class="btn primary">Add to list</button></div></div></form>
          <div class="card" style="padding:18px"><h3>How it works</h3><div class="list-rows small">
            <div>${icon('key', 'sm')}<span>Each line is one key, one account login or one download link.</span></div>
            <div>${icon('check', 'sm')}<span>When you confirm a payment, the customer gets the next free line on their order page.</span></div>
            <div>${icon('alert', 'sm')}<span>When a plan runs out, it shows "Sold out" in the store until you add more.</span></div></div></div>
        </div>
        <div class="table-wrap" style="margin-top:14px"><table class="t" style="min-width:560px"><thead><tr><th>Key / link</th><th>Plan</th><th>Status</th><th></th></tr></thead><tbody>
          ${d.keys.length ? d.keys.map((k) => `<tr><td style="max-width:360px"><code style="word-break:break-all;font-size:12.5px">${esc(k.content)}</code></td><td class="small">${esc(planName(k.plan_id))}</td>
            <td>${k.assigned_at ? `<span class="badge ok">Given &middot; ${esc(k.order_no || '')}</span>` : '<span class="badge">Free</span>'}</td>
            <td class="num">${k.assigned_at ? '' : `<button class="btn icon-btn sm ghost" data-delkey="${k.id}" aria-label="Delete">${icon('trash', 'sm')}</button>`}</td></tr>`).join('')
            : '<tr><td colspan="4" class="muted">No keys yet.</td></tr>'}</tbody></table></div>`;
      $('#kf', m.el).addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          const r = await api(`/api/admin/products/${productId}/keys`, { method: 'POST', body: { plan_id: f.plan_id.value || null, text: f.text.value } });
          toast(`${r.added} added`);
          d = await api(`/api/admin/products/${productId}/keys`); render();
        } catch (ex) { toast(ex.message, 'error'); }
      });
    }
    $('#kb', m.el).addEventListener('click', async (e) => {
      const b = e.target.closest('[data-delkey]');
      if (!b) return;
      try { await api(`/api/admin/keys/${b.dataset.delkey}`, { method: 'DELETE' }); d = await api(`/api/admin/products/${productId}/keys`); render(); }
      catch (ex) { toast(ex.message, 'error'); }
    });
    render();
  }

  // ============================================================ CATEGORIES
  // The seven categories of the store, from backend/src/gloma.js: shows what will change before anything is saved.
  function mainCatsModal(todo) {
    const m = TN.modal({
      title: 'The 7 categories',
      body: `<div class="form-grid">${todo.add.length ? `<div><b>These are added</b><p style="margin:4px 0 0">${todo.add.map(esc).join('<br>')}</p></div>` : ''}
        ${todo.move.length ? `<div><b>These products move</b><p style="margin:4px 0 0">${todo.move.map((x) => `${esc(x.name)}: ${esc(x.to)}`).join('<br>')}</p></div>` : ''}
        ${todo.drop.length ? `<div><b>These are deleted, because they are then empty</b><p style="margin:4px 0 0">${todo.drop.map(esc).join('<br>')}</p></div>` : ''}
        <p class="small muted" style="margin:0">Prices and orders stay as they are. You can change the category of a product in Edit product.</p><div class="form-error" id="mcErr" hidden></div></div>`,
      foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="mcOk">Save categories</button>',
    });
    $('#mcOk', m.el).onclick = async (ev) => {
      const btn = ev.currentTarget; TN.setBusy(btn, true, 'Saving');
      try { await api('/api/admin/categories/main', { method: 'POST', body: {} }); toast('Categories saved'); m.close(); shell.refresh(); }
      catch (ex) { const e = $('#mcErr', m.el); e.textContent = ex.message; e.hidden = false; TN.setBusy(btn, false); }
    };
  }

  const ICONS = ['palette', 'sparkle', 'film', 'briefcase', 'globe', 'grid', 'code', 'key', 'book', 'music', 'camera', 'laptop', 'phone', 'gamepad', 'box', 'robot', 'cart', 'chart', 'megaphone'];
  async function categories(view) {
    shell.actions(`<button class="btn sm ghost" id="mainCats" hidden>${icon('grid', 'sm')}<span>The 7 categories</span></button>
      <button class="btn sm brand" id="addCat">${icon('plus', 'sm')}<span class="desktop-only">Add category</span></button>`);
    const list = await getCats(true);
    api('/api/admin/categories/main').then((todo) => {
      const b = $('#mainCats');
      if (b && (todo.add.length || todo.move.length)) { b.hidden = false; b.onclick = () => mainCatsModal(todo); }
    }).catch(() => {});
    view.innerHTML = `<div id="catWrap"><div class="cat-grid">${list.map((c) => `<button class="cat-card" data-cat="${c.id}" style="text-align:left;cursor:pointer;font:inherit;color:inherit">
      <div class="ci media gen hue-${esc(c.icon)}" style="aspect-ratio:auto">${icon(c.icon, 'gi')}</div><div><b>${esc(c.name)}</b><br><small>${c.count} product${c.count === 1 ? '' : 's'}</small></div></button>`).join('')}</div>
      ${list.length ? '' : `<div class="empty card">${icon('grid', 'lg')}<b>No categories yet</b></div>`}</div>`;
    const open = (c) => {
      const isNew = !c;
      c = c || { name: '', icon: 'box', count: 0 };
      const m = TN.modal({
        title: isNew ? 'Add category' : 'Edit category',
        body: `<div class="form-grid">${field('Name', `<input class="input" id="cn" value="${esc(c.name)}" maxlength="40">`)}
          <div class="field"><span>Icon</span><div class="row wrap-row" id="icons">${ICONS.map((i) => `<label class="choice" style="padding:10px"><input type="radio" name="ic" value="${i}" ${i === c.icon ? 'checked' : ''}>${icon(i)}</label>`).join('')}</div></div></div>`,
        foot: `${isNew ? '' : '<button class="btn danger" id="cdel">Delete</button>'}<span class="spacer"></span><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="csave">Save</button>`,
      });
      $('#csave', m.el).onclick = async () => {
        const body = { name: $('#cn', m.el).value, icon: ($('input[name=ic]:checked', m.el) || {}).value };
        try { await api(isNew ? '/api/admin/categories' : `/api/admin/categories/${c.id}`, { method: isNew ? 'POST' : 'PUT', body }); toast('Category saved'); m.close(); shell.refresh(); }
        catch (ex) { toast(ex.message, 'error'); }
      };
      const d = $('#cdel', m.el);
      if (d) d.onclick = async () => {
        if (!(await TN.confirmBox(`Delete "${c.name}"? Its ${c.count} product(s) will stay, but without a category.`, { okText: 'Delete', danger: true }))) return;
        await api(`/api/admin/categories/${c.id}`, { method: 'DELETE' }); toast('Category deleted'); m.close(); shell.refresh();
      };
    };
    $('#addCat').onclick = () => open(null);
    $('#catWrap').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) open(list.find((c) => c.id === Number(b.dataset.cat))); });
  }

  // ============================================================ AGENTS
  // ---------- team tree helpers (all agents come from /api/admin/agents with parent_id + level)
  const { LEVEL_NAME } = TN;
  // The agent's district, shown under their name (a pin and the district, or "No district").
  const distTag = (a, cls = '') => `<span class="dist-tag ${cls}">${icon('pin', 'sm')}${a.district ? esc(a.district) : '<i>No district</i>'}</span>`;
  const districtOptions = (cur) => `<option value="">Choose district</option>${TN.DISTRICTS.map((d) => `<option ${cur === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}`;
  function childrenMap(all) {
    const m = new Map();
    for (const a of all) if (a.parent_id) { if (!m.has(a.parent_id)) m.set(a.parent_id, []); m.get(a.parent_id).push(a); }
    for (const kids of m.values()) kids.sort((x, y) => x.id - y.id);
    return m;
  }
  // Everyone below an agent, in tree order, with their depth (1 = directly under them).
  function descendants(id, kids) {
    const out = [];
    const walk = (pid, d) => { for (const c of kids.get(pid) || []) { out.push({ a: c, depth: d }); if (d < 5) walk(c.id, d + 1); } };
    walk(id, 1);
    return out;
  }
  function uplineOf(a, byId) {
    const chain = [];
    let p = byId.get(a.parent_id);
    while (p && chain.length < 5) { chain.unshift(p); p = byId.get(p.parent_id); }
    return chain;
  }
  function teamTotals(id, kids) {
    const ds = descendants(id, kids).map((x) => x.a);
    return { people: ds.length, orders: ds.reduce((s, x) => s + x.orders, 0), sales: ds.reduce((s, x) => s + x.sales, 0) };
  }

  // What a person asked for on the sign-up form, with the leader whose code they typed.
  const wishOf = (r, all) => {
    const lead = r.want_code && all.find((a) => a.agent_code === r.want_code);
    return { lead, text: r.want_level ? `Wants to be a <b>${LEVEL_NAME[r.want_level]}</b>${lead ? ` under <b>${esc(lead.name)}</b> (${esc(lead.agent_code)}${lead.district !== r.district ? `, ${esc(lead.district || 'no district')}` : ''})` : r.want_level > 1 ? ', gave no leader' : ''}` : 'Public application' };
  };
  // Approve someone. A person who applied by themselves becomes a manager with their own team, or goes under the leader chosen here.
  // Somebody whose leader was suspended meanwhile also needs a new one.
  async function approveAgent(r, all, onDone) {
    const [mi, si] = await Promise.all([getMail(), getSms()]);
    const asked = all.find((a) => a.id === r.parent_id);
    const alone = r.level === 1 || !asked || asked.status !== 'active';
    const leaders = alone ? all.filter((a) => a.id !== r.id && a.status === 'active' && a.team_limit > a.team_size)
      .sort((x, y) => (y.district === r.district) - (x.district === r.district) || x.level - y.level || x.name.localeCompare(y.name)) : [];
    // The place they asked for is chosen already. Nobody becomes a manager by accident, and no leader is guessed from the district: the admin picks one.
    const wish = wishOf(r, all);
    const pick = r.want_level > 1 ? (wish.lead || null) : null;
    const picked = pick && leaders.includes(pick) ? pick.id : 0;
    const choose = !picked && r.want_level !== 1;
    const opt = (a) => `<option value="${a.id}"${a.id === picked ? ' selected' : ''}>${LEVEL_NAME[a.level + 1]} under ${esc(a.name)} (${esc(a.district || 'no district')}, ${a.team_size}/${a.team_limit})</option>`;
    const m = TN.modal({
      title: `Approve ${r.name}?`,
      body: `<div class="form-grid">${r.stage !== 'recommended' ? `<div class="notice" style="padding:10px 12px">${icon('alert', 'sm')}<div class="small">The step of ${esc(r.name)} is <b>${applicants.STAGE[r.stage] || 'New'}</b>, not Recommended.</div></div>` : ''}<p style="margin:0">${esc(r.name)} (${esc(r.email)}) becomes an active agent${r.district ? ` in ${esc(r.district)}` : ''} and can start selling.</p>
        ${alone && r.want_level ? `<p style="margin:0">${wish.text}.${pick && !picked ? ` ${esc(pick.name)} has no free place or is not active.` : ''}</p>` : ''}
        ${alone ? field('Place', `<select class="select" id="aplace">${choose ? '<option value="x" selected>Choose a place</option>' : ''}${r.level === 1 ? '<option value="">Business Development Manager, own team</option>' : ''}${leaders.map(opt).join('')}</select>`) : ''}
        ${asked && alone ? `<p class="small muted" style="margin:0">Their leader, ${esc(asked.name)}, is not active. Choose another one.</p>` : ''}
        ${inviteFields(mi, 'them')}${smsCheck(si)}<div class="form-error" id="aperr" hidden></div></div>`,
      foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="apok">Approve</button>',
    });
    const pw = $('#apw', m.el);
    if (!mi.configured) { const rnd = new Uint8Array(8); crypto.getRandomValues(rnd); pw.value = Array.from(rnd, (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join(''); }
    $('#apok', m.el).onclick = async (ev) => {
      const btn = ev.currentTarget; const err = $('#aperr', m.el); err.hidden = true;
      const place = $('#aplace', m.el);
      if (place && place.value === 'x') { err.textContent = 'Choose a place first.'; err.hidden = false; place.focus(); return; }
      TN.setBusy(btn, true, 'Approving');
      try {
        const body = { password: pw.value, parent_id: place && place.value ? Number(place.value) : null, send_invite: $('#inv', m.el) ? $('#inv', m.el).checked : false, send_sms: $('#bysms', m.el) ? $('#bysms', m.el).checked : false };
        const res = await api(`/api/admin/agents/${r.id}/approve`, { method: 'POST', body });
        sentToast(`${r.name} approved`, res, r.email);
        m.close(); onDone();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
    };
  }

  // The request goes away for good. Used by the Applicants page.
  async function rejectAgent(r, onDone) {
    const mi = await getMail();
    const m = TN.modal({
      title: `Reject ${r.name}?`,
      body: `<div class="form-grid"><p style="margin:0">The application and its notes are deleted, and no account is made.${mi.configured && r.parent_id ? ' The agent who asked gets an email.' : ''}</p>
        ${field('Reason', '<input class="input" id="rjr" maxlength="300" placeholder="Optional, e.g. already works with another agent">', mi.configured && r.parent_id ? '(sent to the agent)' : '(optional)')}
        <div class="form-error" id="rjerr" hidden></div></div>`,
      foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn danger" id="rjok">Reject request</button>',
    });
    $('#rjok', m.el).onclick = async (ev) => {
      const btn = ev.currentTarget; TN.setBusy(btn, true, 'Rejecting');
      try { await api(`/api/admin/agents/${r.id}/reject`, { method: 'POST', body: { reason: $('#rjr', m.el).value } }); toast(`Request for ${r.name} rejected`); m.close(); onDone(); }
      catch (ex) { const err = $('#rjerr', m.el); err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
    };
  }

  async function agents(view) {
    shell.actions(`<button class="btn sm ghost" id="acsv" aria-label="Export CSV">${icon('download', 'sm')}<span class="desktop-only">Export CSV</span></button><button class="btn sm ghost" id="sendAll" aria-label="Send to all">${icon('send', 'sm')}<span class="desktop-only">Send to all</span></button><button class="btn sm brand" id="addAgent">${icon('plus', 'sm')}<span class="desktop-only">Add agent</span></button>`);
    let list;
    [list] = await Promise.all([api('/api/admin/agents'), teamRules()]);
    const st = { q: '', level: '', status: '', dist: '', sel: null, tab: '' };
    const af = { sales: '', balance: '', joined: '', joined_from: '', joined_to: '', sort: '' };
    let shown = [];
    view.innerHTML = `<div id="reqs"></div><div id="ag"><div class="toolbar">
        <div class="input-group">${icon('search', 'sm')}<input class="input" id="q" type="search" placeholder="Search agents" title="Name, code, phone, email or town" aria-label="Search agents by name, code, phone, email or town"></div>
        <select class="select" id="lv" aria-label="Level"></select><select class="select" id="stat" aria-label="Status"></select><select class="select" id="dist" aria-label="District"></select>
        <div id="afbox"></div></div><div id="list"></div></div>`;
    filterBar($('#afbox'), [
      { key: 'sales', label: 'Sales', all: 'Any', options: [['yes', 'Has sales'], ['no', 'No sales yet']] },
      { key: 'balance', label: 'Balance', all: 'Any', options: [['owed', 'Has a balance to pay'], ['zero', 'Nothing to pay']] },
      { key: 'joined', label: 'Joined', type: 'date' },
      { key: 'sort', label: 'Sort by', all: 'By team', options: [['sales', 'Most sales'], ['earned', 'Most earned'], ['balance', 'Highest balance'], ['team', 'Biggest team'], ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['name', 'Name A-Z']] },
    ], af, () => render());
    const extraOk = (a) => (af.sales !== 'yes' || a.sales) && (af.sales !== 'no' || !a.sales) && (af.balance !== 'owed' || a.stats.balance > 0) && (af.balance !== 'zero' || !(a.stats.balance > 0))
      && inSpan(a.created_at, dateSpan(af.joined, af.joined_from, af.joined_to));
    const SORT = { sales: (x, y) => y.sales - x.sales, earned: (x, y) => y.stats.earned - x.stats.earned, balance: (x, y) => y.stats.balance - x.stats.balance,
      team: (x, y) => (y.team_size || 0) - (x.team_size || 0), newest: (x, y) => y.id - x.id, oldest: (x, y) => x.id - y.id, name: (x, y) => x.name.localeCompare(y.name) };
    // Each manager, then their leaders, each with their own partners.
    const byTeam = () => {
      const kids = childrenMap(list);
      const ids = new Set(list.map((a) => a.id));
      return list.filter((a) => !ids.has(a.parent_id)).sort((x, y) => x.id - y.id).flatMap((r) => [r, ...descendants(r.id, kids).map((x) => x.a)]);
    };
    const options = (all, rows, cur) => `<option value="">${all} (${list.length})</option>${rows.map(([k, l, n]) => `<option value="${esc(k)}" ${cur === k ? 'selected' : ''}>${esc(l)} (${n})</option>`).join('')}`;
    const count = (f) => list.filter(f).length;
    const end = (a) => (a.status !== 'active' ? TN.statusPill(a.status) : a.stats.balance > 0 ? `<b>${money(a.stats.balance)}</b><small>to pay</small>` : a.stats.balance < 0 ? `<b class="bad">${money(-a.stats.balance)}</b><small>owes</small>` : '');
    const row = (a) => `<button type="button" class="pl-row ag-row" data-sel="${a.id}"><span class="avatar lv-${a.level}">${esc(TN.initials(a.name))}</span>
        <span class="pl-row-t"><b>${esc(a.name)}</b><small><span class="lv-text-${a.level}">${esc(LEVEL_NAME[a.level])}</span>, ${esc(a.district || 'no district')}</small></span><span class="ag-end">${end(a)}</span></button>`;
    const phone = matchMedia('(max-width: 899px)');
    let listY = 0; // phones: the list and the profile take turns, so remember where the list was

    // keep = the profile on the right is right already (only the list changed), so what is typed in it stays.
    const showProfile = () => {
      $$('#list [data-sel]').forEach((b) => { const on = Number(b.dataset.sel) === st.sel; b.classList.toggle('on', on); b.setAttribute('aria-current', String(on)); });
      const box = $('#agPf');
      if (!box || box.dataset.id === String(st.sel)) return;
      box.dataset.id = st.sel;
      manageAgent(list.find((a) => a.id === st.sel), reload, list, { box, tab: st.tab, open, onTab: (k) => { st.tab = k; } });
    };
    // Another agent, from the list or from a link in the profile.
    function open(id, fromList) {
      if (!shown.some((a) => a.id === id)) { // the filters hide them
        Object.assign(st, { q: '', level: '', status: '', dist: '' });
        $('#q').value = '';
        for (const k of Object.keys(af)) if (k !== 'sort') af[k] = '';
        $('#afbox').dispatchEvent(new Event('redraw'));
        st.sel = id;
        render();
      }
      st.sel = id;
      showProfile();
      if (phone.matches) {
        if (!$('#ag').classList.contains('pl-open')) listY = scrollY;
        $('#ag').classList.add('pl-open'); scrollTo(0, 0); $('#agPf').focus({ preventScroll: true });
      } else if (!fromList) { const b = $(`#list [data-sel="${id}"]`); if (b) b.scrollIntoView({ block: 'nearest' }); scrollTo(0, 0); }
    }
    const reload = async () => {
      const had = new Set(list.map((a) => a.id));
      list = await api('/api/admin/agents');
      refreshBadges();
      if (location.hash !== '#agents' || !$('#ag')) return;
      const added = list.find((a) => !had.has(a.id));
      if ($('#agPf')) $('#agPf').dataset.id = '';
      if (added) open(added.id); else render();
    };

    function render() {
      // Applications are handled on their own page. Here only the number.
      const n = count((a) => a.status === 'pending');
      $('#reqs').innerHTML = n ? `<a class="card req-card req-link" href="#applicants">${icon('clock', 'sm')}<span><b>${n} application${n === 1 ? '' : 's'}</b> waiting for approval</span>${icon('arrowRight', 'sm')}</a>` : '';
      $('#lv').innerHTML = options('All levels', [1, 2, 3].map((k) => [String(k), KIND[k].many, count((a) => a.level === k)]), st.level);
      $('#stat').innerHTML = options('Any status', [['active', 'Active'], ['pending', 'Waiting approval'], ['suspended', 'Suspended']].map(([k, l]) => [k, l, count((a) => a.status === k)]), st.status);
      const noDist = count((a) => !a.district);
      $('#dist').innerHTML = options('All districts', [...TN.DISTRICTS.map((d) => [d, d, count((a) => a.district === d)]).filter((x) => x[2]), ...(noDist ? [['-', 'No district set', noDist]] : [])], st.dist);
      const s = st.q.trim().toLowerCase();
      shown = byTeam().filter((a) => (!st.level || String(a.level) === st.level) && (!st.status || a.status === st.status) && (!st.dist || (st.dist === '-' ? !a.district : a.district === st.dist))
        && (!s || `${a.name} ${a.email} ${a.phone} ${a.agent_code} ${a.city} ${a.district}`.toLowerCase().includes(s)) && extraOk(a));
      if (SORT[af.sort]) shown.sort(SORT[af.sort]);
      shown.sort((x, y) => (y.status === 'pending') - (x.status === 'pending'));
      if (!shown.length) {
        $('#ag').classList.remove('pl-open');
        $('#list').innerHTML = `<div class="empty card"><div class="ei">${icon('users', 'lg')}</div>${list.length ? '<b>No agents match</b>Try removing a filter.' : '<b>No agents yet</b>Add one with the "Add agent" button.'}</div>`;
        return;
      }
      if (!shown.some((a) => a.id === st.sel)) { st.sel = shown[0].id; $('#ag').classList.remove('pl-open'); }
      if (!$('#agPf')) $('#list').innerHTML = '<div class="ag-split"><div class="ag-list"><p class="ag-sum" id="agSum"></p><div id="agRows" role="group" aria-label="Agents"></div></div><section class="ag-pf" id="agPf" tabindex="-1" aria-label="Agent profile"></section></div>';
      const sum = (f) => shown.reduce((t, a) => t + f(a), 0);
      $('#agSum').innerHTML = `<b>${shown.length}</b> agent${shown.length === 1 ? '' : 's'}, <b>${money(sum((a) => Math.max(0, a.stats.balance)))}</b> to pay`;
      $('#agRows').innerHTML = shown.map(row).join('');
      showProfile();
    }
    $('#q').addEventListener('input', TN.debounce((e) => { st.q = e.target.value; render(); }, 150));
    for (const [id, k] of [['#lv', 'level'], ['#stat', 'status'], ['#dist', 'dist']]) $(id).addEventListener('change', (e) => { st[k] = e.target.value; render(); });
    $('#list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-sel]');
      if (b) open(Number(b.dataset.sel), true);
      else if (e.target.closest('[data-back]')) {
        $('#ag').classList.remove('pl-open');
        scrollTo(0, listY);
        const cur = $(`#list [data-sel="${st.sel}"]`); if (cur) cur.focus({ preventScroll: true });
      }
    });
    $('#addAgent').onclick = () => addAgent(reload, list);
    $('#sendAll').onclick = () => sendAllForm(list);
    $('#acsv').onclick = () => downloadCsv(`agents-${ymd(new Date())}.csv`, ['Name', 'Code', 'Level', 'Leader', 'District', 'City', 'Phone', 'Email', 'Status', 'Joined', 'Orders', 'Sales', 'Earned', 'Paid', 'Balance', 'Team'],
      shown.map((a) => [a.name, a.agent_code, LEVEL_NAME[a.level], a.parent_name || '', a.district, a.city, a.phone, a.email, TN.STATUS_LABEL[a.status] || a.status, a.created_at, a.orders, a.sales, a.stats.earned, a.stats.paid, a.stats.balance, a.team_size || 0]));
    // From the top search, the map or the dashboard: open that agent. Other words go into the search box.
    const asked = takeQuery();
    const hit = asked && list.find((a) => a.agent_code === asked);
    if (asked && !hit) { st.q = asked; $('#q').value = asked; }
    if (hit) st.sel = hit.id;
    render();
    if (hit) open(hit.id);
  }

  // Is sending emails set up (Gmail)? Asked once.
  let mailInfo = null;
  const getMail = async () => { if (!mailInfo) { try { mailInfo = await api('/api/admin/mail'); } catch { mailInfo = { configured: false }; } } return mailInfo; };
  // Is sending SMS set up (Dialog)? Asked once.
  let smsInfo = null;
  const getSms = async () => { if (!smsInfo) { try { smsInfo = await api('/api/admin/sms'); } catch { return { configured: false }; } } return smsInfo; };
  const smsCheck = (si) => (si.configured ? `<label class="check-row"><input type="checkbox" id="bysms" checked><span><b>Send an SMS too</b><br><span class="small muted">The sign-in address, temporary password and agent code go to their phone.</span></span></label>` : '');
  // After approving or adding an agent: what was sent, and what was not.
  const sentToast = (start, r, email) => {
    const sent = [r.invited && `email to ${email}`, r.sms_sent && 'SMS to their phone'].filter(Boolean);
    const failed = [r.email_error && `The email failed: ${r.email_error}.`, r.sms_error && `The SMS failed: ${r.sms_error}.`].filter(Boolean);
    toast(`${start}. ${sent.length ? `Sent: ${sent.join(' and ')}.` : failed.length ? '' : 'Share the password with them. They change it when they first sign in.'} ${failed.join(' ')}`.trim(), failed.length ? 'error' : undefined);
  };
  // How many SMS a message costs: the same sum as parts() in backend/src/sms.js and smsLetter() in backend/server.js.
  const smsParts = (si, t) => Math.min(...[...(si.signs || []).map((sign) => `${si.store || ''}${t}${sign && `\n${sign}`}`), t].map((x) => {
    const plain = !/[^\n\r\x20-\x5f\x61-\x7e]/.test(x);
    const n = x.length + (plain ? (x.match(/[[\]\\^{}|~]/g) || []).length : 0);
    return n <= (plain ? 160 : 70) ? 1 : Math.ceil(n / (plain ? 153 : 67));
  }));
  // Send one agent their sign-in details or a message, by email, SMS or both.
  async function sendForm(a) {
    const [mi, si] = await Promise.all([getMail(), getSms()]);
    if (!mi.configured && !si.configured) { toast('Email and SMS are both off. Connect them in Settings.', 'error'); return; }
    const active = a.status === 'active';
    const way = (id, on, title, to, off) => `<label class="check-row"><input type="checkbox" id="${id}" ${on ? 'checked' : 'disabled'}><span style="min-width:0"><b>${title}</b><br><span class="small muted" style="overflow-wrap:anywhere">${on ? esc(to) : off}</span></span></label>`;
    const m = TN.modal({
      title: `Send to ${a.name}`,
      body: `<form id="snf" class="form-grid">
        ${field('What to send', `<select class="select" id="snk">${active ? '<option value="signin">Sign-in details</option>' : ''}<option value="own">My own message</option></select>`)}
        <div class="grid-2">${way('sne', mi.configured, 'Email', a.email, 'Off. Connect Gmail in Settings.')}${way('sns', si.configured && !!a.phone, 'SMS', a.phone, si.configured ? 'No phone number' : 'Off. Connect Dialog in Settings.')}</div>
        <div id="snown">${field('Message', '<textarea class="textarea" id="snt" rows="4"></textarea>')}<p class="small muted" id="snn" style="margin:6px 0 0"></p></div>
        <div id="snsign" class="notice"><div class="small">They get the sign-in address, a new temporary password and their agent code. Their old password stops working and they are signed out everywhere.</div></div>
        <div class="form-error" id="snerr" hidden></div></form>`,
      foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="snf" class="btn primary" id="snok">Send</button>',
    });
    const kind = $('#snk', m.el); const text = $('#snt', m.el); const em = $('#sne', m.el); const sm = $('#sns', m.el);
    // Dialog charges for each part: 160 characters in plain English letters, only 70 with Sinhala, Tamil or emoji.
    const draw = () => {
      const own = kind.value === 'own';
      $('#snown', m.el).hidden = !own; $('#snsign', m.el).hidden = own;
      const n = text.value.trim().length; const plain = !/[^\n\r\x20-\x5f\x61-\x7e]/.test(text.value); const max = sm.checked ? 480 : 2000;
      const parts = smsParts(si, text.value.trim());
      $('#snn', m.el).textContent = `${n} of ${max} characters.${sm.checked ? ` Costs ${parts} SMS${(si.signs || [])[0] ? ', with your company name and number if they fit' : ''}.${plain ? '' : ' Sinhala, Tamil and special letters use more.'}` : ''}`;
      $('#snok', m.el).disabled = !em.checked && !sm.checked;
    };
    $('#snf', m.el).addEventListener('input', draw); draw();
    $('#snf', m.el).onsubmit = async (ev) => {
      ev.preventDefault();
      const err = $('#snerr', m.el); const btn = $('#snok', m.el);
      err.hidden = true;
      TN.setBusy(btn, true, 'Sending');
      try {
        const r = await api(`/api/admin/agents/${a.id}/send`, { method: 'POST', body: { kind: kind.value, text: text.value, email: em.checked, sms: sm.checked } });
        const failed = [r.email_error && `The email failed: ${r.email_error}.`, r.sms_error && `The SMS failed: ${r.sms_error}.`].filter(Boolean).join(' ');
        toast(`Sent to ${a.name} by ${r.ways}. ${failed}`.trim(), failed ? 'error' : undefined);
        m.close();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
    };
  }
  // Send the same thing to every active agent, or to one level. One request for each agent, so a big team
  // never runs into the server's time limit and every failure can be shown by name.
  async function sendAllForm(list) {
    const [mi, si] = await Promise.all([getMail(), getSms()]);
    if (!mi.configured && !si.configured) { toast('Email and SMS are both off. Connect them in Settings.', 'error'); return; }
    const everyone = list.filter((a) => a.status === 'active');
    if (!everyone.length) { toast('There are no active agents yet', 'error'); return; }
    const hasMobile = (a) => /^(?:0094|94|0)?7\d{8}$/.test(String(a.phone || '').replace(/\D/g, ''));
    const people = (n) => `${n} agent${n === 1 ? '' : 's'}`;
    const way = (id, on, title, off) => `<label class="check-row"><input type="checkbox" id="${id}" ${on ? 'checked' : 'disabled'}><span style="min-width:0"><b>${title}</b><br><span class="small muted" id="${id}n">${off}</span></span></label>`;
    let run = false;
    const m = TN.modal({
      title: 'Send to all agents',
      body: `<form id="alf" class="form-grid">
        ${field('Who gets it', `<select class="select" id="alw"><option value="">All active agents (${everyone.length})</option>${[1, 2, 3].map((l) => [l, everyone.filter((a) => a.level === l).length]).filter(([, n]) => n).map(([l, n]) => `<option value="${l}">${LEVEL_NAME[l]}s (${n})</option>`).join('')}</select>`)}
        ${field('What to send', '<select class="select" id="alk"><option value="own">My own message</option><option value="signin">Sign-in details</option></select>')}
        <div class="grid-2">${way('ale', mi.configured, 'Email', 'Off. Connect Gmail in Settings.')}${way('als', si.configured, 'SMS', 'Off. Connect Dialog in Settings.')}</div>
        <div id="alown">${field('Message', '<textarea class="textarea" id="alt" rows="4"></textarea>')}<p class="small muted" id="aln" style="margin:6px 0 0"></p></div>
        <div id="alsign" class="notice" hidden><div class="small">Each agent gets the sign-in address, their own new temporary password and their agent code. <b>All their old passwords stop working</b> and they are signed out everywhere.</div></div>
        <div class="form-error" id="alerr" hidden></div></form>
        <div id="alrun" role="status" hidden></div>`,
      foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="alf" class="btn primary" id="alok">Send</button>',
      onClose: () => { run = false; },
    });
    const g = (s) => $(s, m.el);
    const plain = () => !/[^\n\r\x20-\x5f\x61-\x7e]/.test(g('#alt').value);
    const picked = () => everyone.filter((a) => !g('#alw').value || a.level === Number(g('#alw').value));
    const smsCount = () => {
      const parts = g('#alk').value === 'signin' ? 1 : smsParts(si, g('#alt').value.trim());
      return parts * picked().filter(hasMobile).length;
    };
    const draw = () => {
      const own = g('#alk').value === 'own'; const who = picked(); const no = who.filter((a) => !hasMobile(a)).length;
      g('#alown').hidden = !own; g('#alsign').hidden = own;
      if (mi.configured) g('#alen').textContent = people(who.length);
      if (si.configured) g('#alsn').textContent = `${people(who.length - no)}, costs ${g('#alk').value === 'signin' ? 'about ' : ''}${smsCount()} SMS${no ? `. ${no} without a mobile number` : ''}`;
      g('#aln').textContent = `${g('#alt').value.trim().length} of ${g('#als').checked ? 480 : 2000} characters.${g('#als').checked && !plain() ? ' Sinhala, Tamil and special letters use more SMS.' : ''}`;
      g('#alok').disabled = !g('#ale').checked && !g('#als').checked;
      g('#alok').textContent = `Send to ${people(who.length)}`;
    };
    g('#alf').addEventListener('input', draw); draw();

    async function go(who, body) {
      run = true;
      g('#alf').hidden = true; g('#alrun').hidden = false; g('#alok').hidden = true; g('#alretry')?.remove();
      const close = m.el.querySelector('.modal-foot [data-close]'); close.textContent = 'Stop';
      const left = [...who]; const bad = []; const part = []; let ok = 0; let done = 0;
      const show = () => { g('#alrun').innerHTML = `<p style="margin:0 0 10px"><b>Sending ${done} of ${who.length}</b></p><progress max="${who.length}" value="${done}" style="width:100%;height:12px;accent-color:var(--brand)"></progress><p class="small muted" style="margin:10px 0 0">Keep this window open until it finishes.</p>`; };
      show();
      const worker = async () => {
        while (run && left.length) {
          const a = left.shift(); const sm = body.sms && hasMobile(a);
          if (!body.email && !sm) bad.push({ a, why: 'No Sri Lankan mobile number', final: true });
          else {
            try {
              const x = await api(`/api/admin/agents/${a.id}/send`, { method: 'POST', body: { ...body, sms: sm } });
              ok++;
              if (x.email_error || x.sms_error) part.push({ a, why: `Sent by ${x.ways} only. ${x.email_error || x.sms_error}` });
            } catch (ex) { bad.push({ a, why: ex.message }); }
          }
          done++;
          if (run) show();
        }
      };
      // Two at a time: quick enough, and gentle on Gmail and Dialog.
      await Promise.all([worker(), worker()]);
      if (!run) { if (left.length) toast(`Stopped. Sent to ${ok} of ${people(who.length)}.`, 'error'); return; }
      run = false;
      const rows = [...bad, ...part];
      g('#alrun').innerHTML = `<p style="margin:0 0 10px"><b>Sent to ${ok} of ${people(who.length)}</b></p>${rows.length ? `<div class="list-rows">${rows.map((x) => `<div><div style="flex:1;min-width:0"><b>${esc(x.a.name)}</b><div class="small muted" style="overflow-wrap:anywhere">${esc(x.why)}</div></div></div>`).join('')}</div>` : '<p class="small muted" style="margin:0">Everyone got it.</p>'}`;
      close.textContent = 'Close';
      const again = bad.filter((x) => !x.final).map((x) => x.a);
      if (again.length) {
        close.insertAdjacentHTML('afterend', `<button type="button" class="btn primary" id="alretry">Try ${people(again.length)} again</button>`);
        g('#alretry').onclick = () => go(again, body);
      }
    }
    g('#alf').onsubmit = async (ev) => {
      ev.preventDefault();
      const who = picked(); const err = g('#alerr');
      const body = { kind: g('#alk').value, text: g('#alt').value.trim(), email: g('#ale').checked, sms: g('#als').checked };
      const max = body.sms ? 480 : 2000;
      err.hidden = true;
      if (body.kind === 'own' && (!body.text || body.text.length > max)) { err.textContent = body.text ? `The message is too long. Keep it under ${max} characters.` : 'Write a message first.'; err.hidden = false; return; }
      const ways = [body.email && 'email', body.sms && `SMS (${body.kind === 'signin' ? 'about ' : ''}${smsCount()} SMS from your Dialog balance)`].filter(Boolean).join(' and ');
      const ask = body.kind === 'signin' ? `${people(who.length)} will get a new temporary password by ${ways}. Their old passwords stop working.` : `Your message goes to ${people(who.length)} by ${ways}. It cannot be taken back.`;
      if (!(await TN.confirmBox(ask, { title: `Send to ${people(who.length)}?`, okText: 'Yes, send', danger: body.kind === 'signin' }))) return;
      go(who, body);
    };
  }
  // The "email them a link" checkbox + password box for a new agent or admin.
  // With email set up, the password can stay empty: they choose their own from the email.
  const inviteFields = (mi, who) => `${mi.configured
    ? `<label class="check-row"><input type="checkbox" id="inv" checked><span><b>Email ${who} a sign-in link &amp; temporary password</b><br><span class="small muted">They receive their sign-in link and temporary password by email, and change it on first login.</span></span></label>`
    : `<div class="notice" style="padding:10px 12px">${icon('mail', 'sm')}<div class="small">Welcome emails are off until Gmail is connected (Settings &rarr; Email). Type a temporary password and share it yourself.</div></div>`}
    ${field('Temporary password', `<input class="input" id="apw" type="text" minlength="8" autocomplete="new-password" placeholder="${mi.configured ? 'Optional: leave empty to auto-generate' : '8+ characters'}">`, mi.configured ? '(optional)' : '(share it with them)')}`;
  const createdToast = (what, r, email) => {
    if (r.invited) toast(`${what} created. Welcome email sent to ${email}`);
    else if (r.email_error) toast(`${what} created, but the email failed: ${r.email_error}`, 'error');
    else toast(`${what} created`);
  };

  async function addAgent(onDone, all) {
    // Only active agents with free places can take a new person.
    const uplines = (all || []).filter((a) => a.status === 'active' && a.team_limit > a.team_size);
    const [mi, si] = await Promise.all([getMail(), getSms()]);
    const m = TN.modal({
      title: 'Add agent',
      body: `<div class="form-grid">
        ${field('Team / Role', `<select class="select" id="apar"><option value="">Business Development Manager, own team</option>${uplines.map((a) => `<option value="${a.id}">${LEVEL_NAME[a.level + 1]} under ${esc(a.name)} (${a.team_size}/${a.team_limit})</option>`).join('')}</select>`)}
        <div class="grid-2">${field('Full name', '<input class="input" id="an">')}${field('Mobile number', '<input class="input" id="ap" type="tel">')}</div>
        ${field('Email', '<input class="input" id="ae" type="email" autocomplete="off">', '(they sign in with it)')}
        <div class="grid-2">${field('District', `<select class="select" id="ad">${districtOptions('')}</select>`)}${field('City / town', '<input class="input" id="ac">')}</div>
        ${field('Commission on all items', '<input class="input" id="ar" type="number" min="0" max="100" step="0.5" placeholder="Use plan defaults">', '(%)')}
        ${inviteFields(mi, 'them')}${smsCheck(si)}
        <div id="aerr" class="form-error" hidden></div></div>`,
      foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="asave">Create agent</button>',
    });
    const pw = $('#apw', m.el);
    if (!mi.configured) {
      const rnd = new Uint8Array(8); crypto.getRandomValues(rnd);
      pw.value = Array.from(rnd, (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
    }
    $('#asave', m.el).onclick = async () => {
      const err = $('#aerr', m.el); err.hidden = true;
      const btn = $('#asave', m.el);
      TN.setBusy(btn, true, 'Creating');
      try {
        const email = $('#ae', m.el).value.trim();
        const r = await api('/api/admin/agents', { method: 'POST', body: { name: $('#an', m.el).value, phone: $('#ap', m.el).value, email,
          city: $('#ac', m.el).value, district: $('#ad', m.el).value, password: pw.value, commission_rate: $('#ar', m.el).value, parent_id: $('#apar', m.el).value || null,
          send_invite: $('#inv', m.el) ? $('#inv', m.el).checked : false, send_sms: $('#bysms', m.el) ? $('#bysms', m.el).checked : false } });
        sentToast('Agent created', r, email); m.close(); onDone();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
    };
  }
  // "Email a set-password link" for an existing agent or admin.
  const sendLink = async (id, btn) => {
    TN.setBusy(btn, true, 'Sending');
    try { const r = await api(`/api/admin/users/${id}/invite`, { method: 'POST', body: {} }); toast(`Set-password link sent to ${r.to}`); }
    catch (ex) { toast(ex.message, 'error'); }
    TN.setBusy(btn, false);
  };

  // The three kinds of agent. Level decides where they sit in a team.
  const KIND = {
    1: { name: LEVEL_NAME[1], hint: 'Level 1', ic: 'crown', many: 'Business Development Managers' },
    2: { name: LEVEL_NAME[2], hint: 'Level 2', ic: 'users', many: 'Team Leaders' },
    3: { name: LEVEL_NAME[3], hint: 'Level 3', ic: 'user', many: 'Sales Partners' },
  };
  const kindName = (lvl) => (KIND[lvl] || KIND[1]).name;
  const kindBadge = (lvl, small) => {
    const k = KIND[lvl] || KIND[1];
    return `<span class="kind kind-${lvl || 1}${small ? ' sm' : ''}">${icon(k.ic, 'sm')}${k.name}<i>${k.hint}</i></span>`;
  };

  // Team shares and limits are admin-only settings, so they are loaded once.
  async function teamRules() {
    if (settings.team_parent_pct != null) return;
    try {
      const s = await api('/api/admin/settings');
      for (const k of ['team_parent_pct', 'team_grand_pct', 'team_limit_l1', 'team_limit_l2', 'empty_share']) settings[k] = s[k];
    } catch { /* show the profile without share lines */ }
  }

  // The profile of one agent. On the Agents page it is beside the list: opts.box = where to draw it, opts.open(id) = go to another agent.
  // Without a box (Messages) it opens as a window. onDone = something changed, or the window was closed.
  async function manageAgent(a, onDone, all = [], opts = {}) {
    await teamRules();
    const kids = childrenMap(all);
    const byId = new Map(all.map((x) => [x.id, x]));
    const chain = uplineOf(a, byId);
    const totals = teamTotals(a.id, kids);
    const lvl = a.level || 1;
    const first = esc(a.name.split(' ')[0]);
    const hasTeam = !!a.team_limit || totals.people > 0;
    const p1 = Number(settings.team_parent_pct) || 0;
    const p2 = Number(settings.team_grand_pct) || 0;
    const parent = byId.get(a.parent_id);
    const grand = parent ? byId.get(parent.parent_id) : null;
    // The share each post gets. In the old way it goes by who is directly above, not by the post.
    const byPost = settings.empty_share !== 'seller';
    const upPct = (x, near) => (byPost ? ((x.level || 1) === 1 ? p2 : p1) : near ? p1 : p2);
    const downPct = byPost && lvl === 1 ? p2 : p1;
    const below = descendants(a.id, kids);
    const nTeam = (kids.get(a.id) || []).length;
    const w = a.stats;

    const head = `<div class="ag-top">${a.photo ? `<img class="ag-photo" src="${esc(a.photo)}" alt="">` : `<span class="avatar lv-${lvl}">${esc(TN.initials(a.name))}</span>`}
        <div><h2>${esc(a.name)}</h2><p><span class="lv-text-${lvl}">${kindName(lvl)}</span> <span class="muted">${a.district ? `in ${esc(a.district)}` : 'without a district'}</span></p>${TN.statusPill(a.status)}</div></div>
      <div class="ag-facts"><span class="code-pill">${esc(a.agent_code)}</span>${a.phone ? `<span>${icon('phone', 'sm')}${esc(a.phone)}</span>` : ''}<span>${icon('mail', 'sm')}${esc(a.email)}</span>
        ${a.city ? `<span>${icon('pin', 'sm')}${esc(a.city)}</span>` : ''}<span>${icon('calendar', 'sm')}Joined ${TN.fmtDate(a.created_at)}</span></div>
      ${chain.length ? `<p class="ag-up">Reports to ${chain.slice().reverse().map((p) => `<button type="button" class="linkish" data-manage="${p.id}">${esc(p.name)}</button>`).join(', then ')}</p>` : ''}
      <div class="ag-acts">${a.status === 'pending' ? `<button type="button" class="btn brand" id="okA">${icon('check', 'sm')}Approve</button>` : ''}
        <button type="button" class="btn ${a.status === 'pending' ? 'ghost' : 'brand'}" id="editA">${icon('edit', 'sm')}Edit</button>
        <button type="button" class="btn ghost" id="moveA">${icon('users', 'sm')}Change leader</button>
        <button type="button" class="btn ghost" id="payBtn">${icon('wallet', 'sm')}Record payout</button>
        ${a.status !== 'pending' ? `<button type="button" class="btn ghost" id="msgA">${icon('chat', 'sm')}Message</button>` : ''}
        ${a.photo ? `<button type="button" class="btn ghost" id="picA">${icon('trash', 'sm')}Remove photo</button>` : ''}
        <button type="button" class="btn ghost" id="sendA">${icon('send', 'sm')}Send email or SMS</button></div>
      <dl class="ag-money">${[['Own sales', money(a.sales), `${a.orders} order${a.orders === 1 ? '' : 's'}`], ['Earned', money(w.earned), `${money(w.pending)} pending`],
        [w.balance < 0 ? 'Owes' : 'To pay', money(Math.abs(w.balance)), `${money(w.paid)} paid so far`, w.balance < 0], ...(hasTeam ? [['Team sales', money(totals.sales), `${first} got ${money(w.team_earned)}`]] : [])]
        .map(([k, v, sub, bad]) => `<div><dt>${k}</dt><dd><b${bad ? ' class="bad"' : ''}>${v}</b><small>${sub}</small></dd></div>`).join('')}</dl>`;

    const tabs = [...(hasTeam ? [['team', `Team${totals.people ? ` ${totals.people}` : ''}`]] : []), ['orders', 'Orders'], ['details', 'Details'], ['pricing', `Own prices${a.overrides ? ` ${a.overrides}` : ''}`]];
    let tab = tabs.some((t) => t[0] === opts.tab) ? opts.tab : tabs[0][0];

    // The whole team, each person under their leader.
    const got = (x) => (a.from_team && a.from_team[x.id]) || 0;
    const branch = (id) => ((kids.get(id) || []).length ? `<ul class="ag-tree">${kids.get(id).map((x) => `<li data-who="${esc(`${x.name} ${x.agent_code} ${x.phone || ''} ${x.email || ''} ${x.city || ''} ${x.district || ''}`.toLowerCase())}">
        <button type="button" data-manage="${x.id}"><span class="avatar lv-${x.level}">${esc(TN.initials(x.name))}</span><span class="ag-who"><b>${esc(x.name)}</b><small>${esc(LEVEL_NAME[x.level])}, ${esc(x.district || 'no district')}</small></span>
          ${x.status !== 'active' ? TN.statusPill(x.status) : ''}<span class="ag-n">${x.sales ? money(x.sales) : '<span class="muted">No sales yet</span>'}${got(x) ? `<small>${first} got ${money(got(x))}</small>` : ''}</span></button>${branch(x.id)}</li>`).join('')}</ul>` : '');
    const teamHtml = () => `<div class="ag-cap">${a.team_limit ? `<span class="ag-seats lv-${lvl + 1}" aria-hidden="true">${Array.from({ length: a.team_limit }, (_, i) => `<i${i < nTeam ? ' class="on"' : ''}></i>`).join('')}</span><span>${nTeam} of ${a.team_limit} ${LEVEL_NAME[lvl + 1]}s</span>` : ''}
        ${below.length > 8 ? `<input class="input" id="tq" type="search" placeholder="Find in this team" aria-label="Find in this team">` : ''}</div>
      ${below.length ? branch(a.id) : `<p class="ag-none">${first} has no ${LEVEL_NAME[lvl + 1]}s yet.</p>`}<p class="ag-none" id="tnone" hidden>Nobody found in this team.</p>`;

    // Team share lines change with the level: leaders receive, level 3 only gives.
    const shareLines = [
      lvl < 3 && downPct ? `<li>${icon('arrowDown', 'sm')}<span>Gets <b>${downPct}%</b> of the commission of each ${LEVEL_NAME[lvl + 1]} under them.</span></li>` : '',
      lvl === 1 && p2 ? `<li>${icon('arrowDown', 'sm')}<span>Gets <b>${p2}%</b> of the commission of each Sales Partner below.</span></li>` : '',
      parent && upPct(parent, true) ? `<li>${icon('arrowUp', 'sm')}<span><b>${upPct(parent, true)}%</b> of ${first}'s commission goes to ${esc(parent.name)}.</span></li>` : '',
      grand && upPct(grand) ? `<li>${icon('arrowUp', 'sm')}<span><b>${upPct(grand)}%</b> goes to ${esc(grand.name)}.</span></li>` : '',
    ].join('');
    const dl = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;

    const body = `${head}
        <div class="ag-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}">${l}</button>`).join('')}</div>
        ${hasTeam ? `<section data-panel="team" role="tabpanel">${teamHtml()}</section>` : ''}
        <section data-panel="orders" role="tabpanel"><div id="agOrders"><div class="skel" style="height:120px;border-radius:12px"></div></div></section>
        <section data-panel="details" role="tabpanel">
          <dl class="ap-dl">${dl('District', esc(a.district) || '<span class="muted">Not set</span>')}${dl('City / town', esc(a.city) || '<span class="muted">Not set</span>')}
            ${a.work_districts.length ? dl('Also works in', esc(a.work_districts.join(', '))) : ''}${dl('Leader', parent ? esc(parent.name) : '<span class="muted">None (top of team)</span>')}
            ${dl('Bank details', a.bank_details ? `<span style="white-space:pre-line">${esc(a.bank_details)}</span>` : '<span class="muted">Not set</span>')}</dl>
          <h3>How ${first} earns</h3>
          <ul class="ap-rules">
            <li>${icon('percent', 'sm')}<span>${a.commission_rate != null ? `<b>${a.commission_rate}%</b> on all items (replaces plan defaults).` : 'Uses each plan\'s <b>default</b> commission.'}</span></li>
            <li>${icon('sparkle', 'sm')}<span>${a.overrides ? `<b>${a.overrides}</b> own price rule${a.overrides === 1 ? '' : 's'} (these win).` : 'No own price rules.'}</span></li>
            ${shareLines}</ul>
          <div id="apCard"></div><h3>Notes and moves</h3><div id="apLog"><div class="skel" style="height:44px;border-radius:12px"></div></div>
        </section>
        <section data-panel="pricing" role="tabpanel">
          <div class="ag-cap"><span>Special price or commission for ${first}'s customers, for each plan.</span><input class="input" id="oq" type="search" placeholder="Find a product" aria-label="Find a product"></div>
          <div id="ovs"><div class="skel" style="height:200px"></div></div>
        </section>`;
    let m;
    if (opts.box) {
      // A new element each time, so nothing of the agent before is left behind.
      const el = document.createElement('div');
      el.innerHTML = `<button type="button" class="btn sm ghost pl-back" data-back>${icon('arrowLeft', 'sm')}All agents</button>${body}`;
      opts.box.replaceChildren(el);
      m = { el, close: () => {} };
    } else {
      m = TN.modal({ title: 'Agent profile', wide: true, onClose: onDone, body });
      m.el.querySelector('.modal').classList.add('ag-pf');
    }

    const loaded = new Set();
    const showTab = (k) => {
      tab = k;
      $$('[data-tab]', m.el).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === k)));
      $$('[data-panel]', m.el).forEach((p) => { p.hidden = p.dataset.panel !== k; });
      if (loaded.has(k)) return;
      loaded.add(k);
      if (k === 'pricing') loadOverrides();
      if (k === 'orders') loadOrders();
    };
    $('.ag-tabs', m.el).addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { showTab(b.dataset.tab); if (opts.onTab) opts.onTab(tab); } });
    async function loadOrders() {
      const MAX = 20;
      try {
        const { orders: rows } = await api(`/api/admin/orders?agent=${a.id}`);
        $('#agOrders', m.el).innerHTML = rows.length ? `<div class="ag-orders">${rows.slice(0, MAX).map((o) => `<button type="button" data-order="${esc(o.order_no)}"><span class="ag-who"><b>${esc(o.items.map((i) => i.product_name).filter((x, i, l) => l.indexOf(x) === i).join(', '))}</b>
            <small>${esc(o.order_no)}, ${TN.fmtDate(o.created_at)}, ${esc(o.customer_name)}</small></span>${TN.statusPill(o.status)}<span class="ag-n">${money(o.total)}</span></button>`).join('')}</div>
          ${rows.length > MAX ? `<p class="small muted">The newest ${MAX} of ${rows.length} are shown.</p>` : ''}` : `<p class="ag-none">${first} has no orders yet.</p>`;
      } catch (ex) { $('#agOrders', m.el).textContent = ex.message; }
    }

    // Another agent's profile, from the team or from "Reports to".
    m.el.addEventListener('click', (e) => {
      const o = e.target.closest('[data-order]');
      if (o) { m.close(); goSearch('orders', o.dataset.order); return; }
      const next = e.target.closest('[data-manage]') && byId.get(Number(e.target.closest('[data-manage]').dataset.manage));
      if (!next || next.id === a.id) return;
      if (opts.open) { opts.open(next.id); return; }
      m.close();
      setTimeout(() => manageAgent(next, onDone, all), 220);
    });
    // Find in a big team: a person who matches stays, with the leaders above them.
    if ($('#tq', m.el)) {
      $('#tq', m.el).addEventListener('input', (e) => {
        const q = e.target.value.trim().toLowerCase();
        const items = $$('.ag-tree li', m.el);
        for (const li of items) li.hidden = !!q && ![li, ...li.querySelectorAll('li')].some((x) => x.dataset.who.includes(q));
        $('#tnone', m.el).hidden = !items.length || items.some((li) => !li.hidden);
      });
    }

    // Account changes happen only in this separate Edit window. After saving, the profile reloads with fresh data.
    const reopen = async () => {
      if (opts.box) { await onDone(); return; }
      const fresh = await api('/api/admin/agents');
      const me = fresh.find((x) => x.id === a.id);
      m.close();
      if (me) setTimeout(() => manageAgent(me, onDone, fresh, { tab }), 220);
    };
    const openEdit = async () => {
      const mi = await getMail();
      const e = TN.modal({
        title: `Edit ${a.name}`,
        body: `<form id="af" class="form-grid">
          <div class="ap-editing">${kindBadge(lvl, true)}<span class="small muted">${esc(a.email)} &middot; ${esc(a.agent_code)}</span></div>
          <div class="grid-2">${field('Name', `<input class="input" name="name" value="${esc(a.name)}" required>`)}${field('Phone', `<input class="input" name="phone" type="tel" value="${esc(a.phone)}">`)}</div>
          ${field('Email', `<input class="input" name="email" type="email" value="${esc(a.email)}" required>`, '(the agent signs in with this)')}
          <div class="grid-2">${field('District', `<select class="select" name="district">${districtOptions(a.district)}</select>`)}${field('City / town', `<input class="input" name="city" value="${esc(a.city)}">`)}</div>
          ${applicants.workBoxes(a.work_districts)}
          <div class="grid-2">${field('Status', `<select class="select" name="status">${['pending', 'active', 'suspended'].map((s) => `<option value="${s}" ${a.status === s ? 'selected' : ''}>${s === 'pending' ? 'Waiting approval' : TN.STATUS_LABEL[s]}</option>`).join('')}</select>`)}</div>
          ${field('Commission on all items', `<input class="input" name="commission_rate" type="number" min="0" max="100" step="0.5" value="${a.commission_rate == null ? '' : a.commission_rate}" placeholder="Empty = use each plan's default">`, '(%) replaces plan defaults')}
          ${field('Bank details for payouts', `<textarea class="textarea" name="bank_details" maxlength="400" placeholder="Account name&#10;Bank and branch&#10;Account number">${esc(a.bank_details || '')}</textarea>`, '(only you can change these)')}
          ${field('Set new password', '<input class="input" name="password" type="text" minlength="8" placeholder="Leave empty to keep current" autocomplete="off">')}
          ${mi.configured ? `<div class="row wrap-row" style="gap:8px;align-items:center"><button type="button" class="btn sm ghost" id="linkA">${icon('mail', 'sm')}Email a set-password link</button>
            <span class="small muted">They choose a new password themselves.</span></div>` : ''}
          <div id="aerr" class="form-error" hidden></div>
          <button hidden></button></form>`,
        foot: `<button type="button" class="btn danger ghost" id="delA" style="margin-right:auto">${icon('trash', 'sm')}Delete agent</button>
          <button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="saveA">Save changes</button>`,
      });
      const f = $('#af', e.el);
      const save = async () => {
        const err = $('#aerr', e.el); err.hidden = true;
        if (!f.name.value.trim()) { err.textContent = 'Name is required.'; err.hidden = false; return; }
        const body = { name: f.name.value.trim(), email: f.email.value.trim(), phone: f.phone.value, city: f.city.value, district: f.district.value, work_districts: applicants.readBoxes(f), status: f.status.value,
          commission_rate: f.commission_rate.value === '' ? null : f.commission_rate.value, bank_details: f.bank_details.value };
        if (f.password.value) body.password = f.password.value;
        const btn = $('#saveA', e.el);
        TN.setBusy(btn, true, 'Saving');
        try {
          const r = await api(`/api/admin/agents/${a.id}`, { method: 'PUT', body });
          if (a.status === 'pending' && body.status === 'active') sentToast(`${body.name} approved`, r, body.email); else toast('Agent saved');
          e.close(); await reopen();
        }
        catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
      };
      f.addEventListener('submit', (ev) => { ev.preventDefault(); save(); });
      $('#saveA', e.el).onclick = save;
      if ($('#linkA', e.el)) $('#linkA', e.el).onclick = (ev) => sendLink(a.id, ev.currentTarget);
      $('#delA', e.el).onclick = async () => {
        if (!(await TN.confirmBox(`Delete ${a.name}? This only works if they have no orders and no team. Otherwise, set the status to Suspended.`, { okText: 'Delete agent', danger: true }))) return;
        try { await api(`/api/admin/agents/${a.id}`, { method: 'DELETE' }); toast('Agent deleted'); e.close(); m.close(); if (opts.box) onDone(); }
        catch (ex) { toast(ex.message, 'error'); }
      };
    };
    $('#editA', m.el).onclick = openEdit;
    $('#moveA', m.el).onclick = () => {
      const myIds = new Set([a.id, ...below.map((x) => x.a.id)]);
      const hasGrand = below.some((x) => x.depth >= 2);
      const maxParentLevel = hasGrand ? 0 : below.length ? 1 : 2;
      const leaders = all.filter((x) => x.status === 'active' && !myIds.has(x.id) && x.level <= maxParentLevel && x.id !== a.parent_id && (!x.team_limit || (x.team_size || 0) < x.team_limit))
        .sort((x, y) => x.level - y.level || x.name.localeCompare(y.name));
      const opts = [
        ...(a.parent_id ? [`<option value="">None — make ${esc(LEVEL_NAME[1])} (own team)</option>`] : []),
        ...leaders.map((x) => `<option value="${x.id}">${esc(LEVEL_NAME[x.level + 1])} under ${esc(x.name)} (${esc(x.agent_code)}${x.district ? `, ${esc(x.district)}` : ''})</option>`),
      ];
      askForm({
        title: `Change leader for ${a.name}`,
        ok: 'Move agent',
        body: `<p class="small muted" style="margin:0">Currently: <b>${parent ? `${esc(LEVEL_NAME[lvl])} under ${esc(parent.name)} (${esc(parent.agent_code)})` : `${esc(LEVEL_NAME[1])} (own team)`}</b>. Past orders keep their old commission; new orders use the new team.</p>
          ${field('New team / leader', `<select class="select" id="mvPar"><option value="__pick__">Choose new leader...</option>${opts.join('')}</select>`)}
          ${field('Reason', '<input class="input" id="mvWhy" maxlength="300" placeholder="e.g. Entered wrong leader code at sign-up">', '(saved in history)')}`,
        save: async (el) => {
          const v = $('#mvPar', el).value;
          if (v === '__pick__') throw new Error('Choose a new leader');
          const reason = $('#mvWhy', el).value.trim();
          if (reason.length < 3) throw new Error('Enter a short reason');
          await api(`/api/admin/agents/${a.id}/move`, { method: 'POST', body: { parent_id: v ? Number(v) : null, reason } });
          toast(`${a.name} moved`);
          await reopen();
        },
      });
    };
    applicants.agentCard($('#apCard', m.el), a);
    api(`/api/admin/agents/${a.id}/history`).then((h) => { $('#apLog', m.el).innerHTML = applicants.historyHtml(h); }, (ex) => { $('#apLog', m.el).textContent = ex.message; });
    if ($('#okA', m.el)) $('#okA', m.el).onclick = () => approveAgent(a, all, reopen);
    $('#payBtn', m.el).onclick = () => payoutForm(a.id, () => { m.close(); if (opts.box) onDone(); });
    $('#sendA', m.el).onclick = () => sendForm(a);
    if ($('#picA', m.el)) $('#picA', m.el).onclick = async () => {
      if (!(await TN.confirmBox(`Customers of ${a.name} do not see it any more. ${a.name} can add a new one.`, { title: 'Remove this photo?', okText: 'Remove', danger: true }))) return;
      try { await api(`/api/admin/agents/${a.id}/photo`, { method: 'DELETE' }); a.photo = ''; toast('Photo removed'); $('.ag-photo', m.el).remove(); $('#picA', m.el).remove(); } catch (ex) { toast(ex.message, 'error'); }
    };
    if ($('#msgA', m.el)) $('#msgA', m.el).onclick = () => { m.close(); openStoreChat(a.id); };

    let rows = [];
    async function loadOverrides() { rows = await api(`/api/admin/agents/${a.id}/plans`); renderOv(); }
    function renderOv() {
      const s = ($('#oq', m.el).value || '').toLowerCase();
      const list = rows.filter((r) => !s || `${r.product_name} ${r.name}`.toLowerCase().includes(s));
      $('#ovs', m.el).innerHTML = list.length ? `<div class="op-list">${list.map((r) => {
        const o = r.override || {};
        return `<div class="op" data-pid="${r.id}" style="${r.active ? '' : 'opacity:.6'}">
          <div class="op-top"><span class="ag-who"><b>${esc(r.product_name)}</b><small>${esc(r.name)}</small></span>${r.override ? '<span class="badge brand">Own rule</span>' : ''}
            <span class="ag-n"><small>Normal price</small>${money(r.base_price)}</span><span class="ag-n"><small>Your cost</small>${r.cost_known ? money(r.cost_price) : '<span class="muted">Not added</span>'}</span></div>
          <div class="op-in"><label><small>Special price</small><input class="input" data-f="price" type="number" min="1" placeholder="${r.base_price}" value="${o.price == null ? '' : o.price}"></label>
            <label><small>Commission</small><select class="select" data-f="ctype"><option value="" ${!o.commission_type ? 'selected' : ''}>Default</option><option value="percent" ${o.commission_type === 'percent' ? 'selected' : ''}>Percent %</option><option value="fixed" ${o.commission_type === 'fixed' ? 'selected' : ''}>Fixed</option></select></label>
            <label><small>Amount</small><input class="input" data-f="cval" type="number" min="0" step="0.5" value="${o.commission_value == null ? '' : o.commission_value}" ${o.commission_type ? '' : 'disabled'}></label>
            <span><small>Agent gets</small><span data-out="comm"><b style="color:var(--ok)">${money(r.commission)}</b></span></span><span><small>You keep</small><span data-out="profit"><b>${money(r.profit)}</b></span></span>
            <span class="op-act"><button type="button" class="btn sm primary" data-save>Save</button>${r.override ? `<button type="button" class="btn icon-btn sm ghost" data-reset title="Remove this rule" aria-label="Remove this rule">${icon('refresh', 'sm')}</button>` : ''}</span></div></div>`;
      }).join('')}</div>` : '<p class="ag-none">No product found.</p>';
    }
    const ovBox = $('#ovs', m.el);
    ovBox.addEventListener('input', (e) => {
      const tr = e.target.closest('[data-pid]');
      if (!tr) return;
      const r = rows.find((x) => x.id === Number(tr.dataset.pid));
      const ctype = tr.querySelector('[data-f=ctype]').value;
      const cvalIn = tr.querySelector('[data-f=cval]');
      cvalIn.disabled = !ctype;
      const price = Number(tr.querySelector('[data-f=price]').value) || r.base_price;
      const comm = limited(ctype ? commOf(price, ctype, cvalIn.value) : commOf(price, r.base_type, r.base_value), price, r.cost_price, r.cost_known, caps.first);
      const profit = price - r.cost_price - comm;
      tr.querySelector('[data-out=comm]').innerHTML = `<b style="color:var(--ok)">${money(comm)}</b>`;
      tr.querySelector('[data-out=profit]').innerHTML = `<b style="color:${profit >= 0 ? 'inherit' : 'var(--bad)'}">${money(profit)}</b>`;
    });
    ovBox.addEventListener('change', (e) => { if (e.target.matches('[data-f=ctype]')) e.target.dispatchEvent(new Event('input', { bubbles: true })); });
    ovBox.addEventListener('click', async (e) => {
      const tr = e.target.closest('[data-pid]');
      if (!tr) return;
      const pid = tr.dataset.pid;
      if (e.target.closest('[data-save]')) {
        const ctype = tr.querySelector('[data-f=ctype]').value;
        const body = { price: tr.querySelector('[data-f=price]').value || null, commission_type: ctype || null, commission_value: ctype ? tr.querySelector('[data-f=cval]').value || 0 : null };
        const url = `/api/admin/agents/${a.id}/plans/${pid}`;
        try {
          let r;
          try { r = await api(url, { method: 'PUT', body }); }
          catch (ex) {
            // 409 = this rule sells at a loss. Save only if the admin confirms.
            if (ex.status !== 409) throw ex;
            if (!(await TN.confirmBox(`${ex.message} Save it anyway?`, { title: 'Sell at a loss?', okText: 'Yes, sell at a loss', danger: true }))) return;
            r = await api(url, { method: 'PUT', body: { ...body, allow_loss: true } });
          }
          toast(r.removed ? 'Custom rule removed' : 'Custom rule saved'); loadOverrides();
        } catch (ex) { toast(ex.message, 'error'); }
      }
      if (e.target.closest('[data-reset]')) {
        try { await api(`/api/admin/agents/${a.id}/plans/${pid}`, { method: 'DELETE' }); toast('Custom rule removed'); loadOverrides(); }
        catch (ex) { toast(ex.message, 'error'); }
      }
    });
    $('#oq', m.el).addEventListener('input', TN.debounce(renderOv, 120));
    showTab(tab);
  }

  // ============================================================ PAYOUTS
  const niceDay = (d) => (d ? TN.fmtDate(`${d} 00:00:00`) : '');
  async function payoutForm(agentId, onDone) {
    const [agentsList, rules] = await Promise.all([api('/api/admin/payouts/agents'), api('/api/admin/commissions')]);
    const opts = agentsList.filter((a) => a.status !== 'pending');
    if (!opts.length) { toast('No agents yet', 'error'); return; }
    const sel = agentId || (opts.find((a) => a.ask) || opts.find((a) => a.stats.available > 0) || opts[0]).id;
    const m = TN.modal({
      title: 'Record payout',
      body: `<div class="form-grid">
        ${field('Agent or dealer shop', `<select class="select" id="pa">${opts.map((a) => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.name)} (${esc(a.agent_code)}${a.shop ? `, ${esc(a.shop)}` : ''}) - ${money(a.stats.available)}</option>`).join('')}</select>`)}
        <div id="pbank"></div>
        <div class="grid-2">${field('Amount', '<input class="input" id="pamt" type="number" min="1" inputmode="numeric">', '<span id="pmax"></span>')}
          ${field('Method', '<select class="select" id="pm"><option>Bank transfer</option><option>Cash</option><option>Other</option></select>')}</div>
        <div id="pref">${field('Reference number', '<input class="input" id="pr" maxlength="60" autocomplete="off" placeholder="From the bank transfer">')}
          ${field('Transfer receipt (photo or PDF)', '<input class="input" type="file" id="prcp" accept="image/*,application/pdf">', '(optional, they can view it in their wallet)')}</div>
        ${field('Note', '<input class="input" id="pn" maxlength="200">', '(optional, they see it)')}
        <div id="perr2" class="form-error" hidden></div></div>`,
      foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="psave">Save payout</button>',
    });
    const bank = () => /^bank/i.test($('#pm', m.el).value);
    const agent = () => opts.find((x) => x.id === Number($('#pa', m.el).value));
    const fill = () => {
      const a = agent();
      const w = a.stats; const shop = a.role === 'dealer';
      const max = Math.max(0, rules.max ? Math.min(w.balance, rules.max) : w.balance);
      const say = (tone, ic, html) => `<div class="notice ${tone}" style="margin-bottom:10px">${icon(ic)}<div>${html}</div></div>`;
      $('#psave', m.el).disabled = !max;
      $('#pref', m.el).hidden = !bank();
      $('#pbank', m.el).innerHTML = (a.ask ? say('', 'wallet', `They asked for <b>${money(a.ask.amount)}</b> on ${TN.fmtDate(a.ask.created_at)}. Pay that amount, or decline the request first.`) : '') + (w.balance < 0 ? say('warn', 'alert', `${shop ? 'This shop' : 'This agent'} owes ${money(-w.balance)} from refunded orders.`) : max ? '' : say('warn', 'alert', 'Nothing to pay yet. Commission can be paid when it is approved, after the order is delivered.'))
        + (w.soon ? say('', 'calendar', `${money(w.soon)} is approved for the payout day ${esc(niceDay(w.soon_at))}. You can pay it earlier.`) : '')
        + (!bank() ? '' : a.bank_details ? `<div class="notice" style="white-space:pre-line">${icon('bank')}<div>${esc(a.bank_details)}</div></div>
          ${a.bank_checked ? `<p class="small muted" style="margin:6px 0 0">Bank details checked on ${TN.fmtDate(a.bank_checked)}.</p>` : `<label class="check" style="margin-top:10px"><input type="checkbox" id="pok"><span>I checked these bank details with the ${shop ? 'owner of the shop' : 'agent'}</span></label>`}`
          : shop ? say('warn', 'alert', 'The owner has not added bank details yet. They do it in their Wallet.') : say('warn', 'alert', `This agent has no bank details. ${finance ? 'Ask an admin to add them' : 'Add them in the agent\'s profile'} first.`));
      $('#pmax', m.el).textContent = max ? `(at most ${money(max)})` : '';
      $('#pamt', m.el).readOnly = !!a.ask;
      return a.ask ? a.ask.amount : Math.min(max, w.available > 0 ? w.available : max);
    };
    const start = () => { $('#pamt', m.el).value = fill() || ''; };
    $('#pa', m.el).addEventListener('change', start);
    $('#pm', m.el).addEventListener('change', fill);
    start();
    $('#psave', m.el).onclick = async (e) => {
      const b = e.currentTarget; const err = $('#perr2', m.el); err.hidden = true;
      const ok = $('#pok', m.el);
      TN.setBusy(b, true);
      try {
        const rfile = $('#prcp', m.el) && $('#prcp', m.el).files[0];
        const receipt = rfile ? await TN.readUpload(rfile) : '';
        await api('/api/admin/payouts', { method: 'POST', body: { agent_id: $('#pa', m.el).value, amount: $('#pamt', m.el).value, method: $('#pm', m.el).value, ref: bank() ? $('#pr', m.el).value : '', note: $('#pn', m.el).value, bank_ok: !!(ok && ok.checked), receipt } });
        toast('Payout recorded'); m.close(); if (onDone) onDone();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(b, false); }
    };
  }
  // The commission rules of one order, or every version of them.
  async function policyWindow(id) {
    let r;
    try { r = await api('/api/admin/policies'); } catch (ex) { toast(ex.message, 'error'); return; }
    const cap = (n) => (n ? `At most ${n}% of the price less your cost` : 'No limit');
    const card = (p) => `<section class="policy"><div class="policy-top"><b>Rules no. ${p.id}</b>${p.id === r.now ? '<span class="badge ok">In use now</span>' : ''}</div>
        <small class="muted">Since ${TN.fmtDate(p.created_at, true)}${p.who ? `, saved by ${esc(p.who)}` : ''}. ${p.orders ? `${p.orders} agent order${p.orders === 1 ? '' : 's'}.` : 'No agent orders yet.'}</small>
        <dl><dt>Seller</dt><dd>${+(100 - p.leader - p.manager).toFixed(2)}%</dd><dt>Team Leader</dt><dd>${p.leader}%</dd><dt>Manager</dt><dd>${p.manager}%</dd>
          <dt>Dealer shop that helped</dt><dd>${p.shop ? `${p.shop}% of the seller's part` : 'Not approved'}</dd>
          <dt>Share of an empty post</dt><dd>${p.empty === 'seller' ? 'The seller keeps it' : 'The company keeps it'}</dd>
          <dt>Commission of a sale</dt><dd>${cap(p.cap_first)}</dd><dt>Commission of a renewal</dt><dd>${cap(p.cap_renew)}</dd>
          <dt>Renewals pay commission</dt><dd>${p.months ? `For ${p.months} month${p.months === 1 ? '' : 's'}` : 'Always'}</dd></dl></section>`;
    const list = id ? r.versions.filter((p) => p.id === id) : r.versions;
    TN.modal({ title: id ? 'Rules of this order' : 'Commission rules',
      body: `<div class="policies">${list.map(card).join('')}${!id && r.before ? `<p class="small muted" style="margin:0">${r.before} older agent order${r.before === 1 ? ' was' : 's were'} made before the rules were saved.</p>` : ''}</div>`,
      foot: `${id && r.versions.length > 1 ? '<button type="button" class="btn ghost" data-all>See all rules</button>' : ''}<button type="button" class="btn primary" data-close>Close</button>` });
    const all = $('[data-all]');
    if (all) all.onclick = () => { all.closest('.modal').querySelector('[data-close]').click(); policyWindow(); };
  }
  // A small form with one question (undo a payout, settle what an agent owes).
  function askForm({ title, body, ok, danger, save }) {
    const m = TN.modal({ title, body: `<div class="form-grid">${body}<div class="form-error" data-err hidden></div></div>`,
      foot: `<button class="btn ghost" data-close>Close</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${ok}</button>` });
    $('[data-ok]', m.el).onclick = async (e) => {
      const b = e.currentTarget; const err = $('[data-err]', m.el); err.hidden = true;
      TN.setBusy(b, true);
      try { await save(m.el); m.close(); shell.refresh(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(b, false); }
    };
  }

  // What a ledger line says: [text, icon, tone].
  const LINE = {
    earn: ['Commission, customer paid', 'clock', 'warn'], approve: ['Commission approved', 'check', 'ok'], reverse: ['Commission taken back', 'refresh', 'bad'],
    payout: ['Commission paid out', 'wallet', 'accent'], payout_back: ['Payout undone', 'refresh', 'bad'], settle: ['Owed money settled', 'check', 'ok'],
  };
  let payTab = 'pay';
  async function payouts(view) {
    shell.actions(`<button class="btn sm brand" id="newPay">${icon('plus', 'sm')}<span class="desktop-only">Record payout</span></button>`);
    const [list, agentsList, wait, book, bal, costs, reviews, shops] = await Promise.all([api('/api/admin/payouts'), api('/api/admin/payouts/agents'), api('/api/admin/commissions'), api('/api/admin/ledger'), api('/api/admin/payouts/check'),
      finance ? [] : api('/api/admin/costs'), finance ? { open: [], done: [] } : api('/api/admin/commissions/checks'), finance ? { open: [], done: [] } : api('/api/admin/shop-sales')]);
    const byIdP = new Map(agentsList.map((a) => [a.id, a]));
    const total = (f, l = agentsList) => l.reduce((t, a) => t + f(a.stats), 0);
    const bankRank = (a) => (a.bank_details ? (a.bank_checked ? 2 : 1) : 0);
    const toPay = agentsList.filter((a) => a.stats.balance > 0).sort((a, b) => !!b.ask - !!a.ask || bankRank(b) - bankRank(a) || b.stats.available - a.stats.available || b.stats.balance - a.stats.balance);
    const owing = agentsList.filter((a) => a.stats.balance < 0).sort((a, b) => a.stats.balance - b.stats.balance);
    const ripe = (o) => o.status === 'delivered' && !o.held && !o.checking && o.due <= wait.today;
    const held = wait.orders.filter((o) => o.held);
    const real = list.filter((p) => !p.undone_at);
    // Filters: agent (or a leader's whole team), date, method, the agent's district.
    const pf = { agent: '', date: '', date_from: '', date_to: '', method: '', dist: '' };
    const kidsP = childrenMap(agentsList);
    const leadersP = agentsList.filter((a) => (kidsP.get(a.id) || []).length).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    const methods = [...new Set(list.map((p) => p.method).filter(Boolean))].sort();
    const distsP = [...new Set(agentsList.map((a) => a.district).filter(Boolean))];
    const back = -total((w) => Math.min(0, w.balance));
    const asks = agentsList.filter((a) => a.ask);
    const TABS = [['pay', 'To pay', toPay.length + owing.length], ['wait', 'Waiting', wait.orders.length], ['check', 'To review', reviews.open.length], ['shop', 'Shop sales', shops.open.length], ['cost', 'Missing costs', costs.length], ['hist', 'Payments', list.length], ['book', 'Ledger', book.rows.length], ['bal', 'Balance check', bal.problems.length || bal.agents.filter((a) => a.diff).length]].filter(([k]) => !finance || !['check', 'cost', 'shop'].includes(k));
    view.innerHTML = `<div id="payWrap"><div class="stats">
        ${TN.statCard({ label: 'Ready to pay', value: money(total((w) => Math.max(0, w.available))), sub: back ? `${money(back)} to get back` : 'Approved and available', ic: 'wallet', hl: true })}
        ${TN.statCard({ label: 'Approved for later', value: money(total((w) => w.soon)), sub: wait.payday ? `Next payout day ${niceDay(wait.payday)}` : 'No fixed payout days', ic: 'calendar', tone: 'info' })}
        ${TN.statCard({ label: 'Pending', value: money(total((w) => w.pending)), sub: `${wait.orders.length} paid order${wait.orders.length === 1 ? '' : 's'}`, ic: 'clock', tone: 'warn' })}
        ${TN.statCard({ label: 'Paid so far', value: money(real.reduce((t, p) => t + p.amount, 0)), sub: `${real.length} payment${real.length === 1 ? '' : 's'}`, ic: 'check', tone: 'ok' })}
      </div>
      ${asks.length ? `<div class="notice warn cost-note">${icon('wallet')}<div><b>${asks.length === 1 ? '1 dealer shop asks' : `${asks.length} dealer shops ask`} for a payout.</b> ${money(asks.reduce((t, a) => t + a.ask.amount, 0))} is reserved until you pay it or decline.</div><button type="button" class="btn sm primary" data-tab="pay">Look</button></div>` : ''}
      ${held.length && !finance ? `<div class="notice warn cost-note">${icon('alert')}<div><b>Commission of ${held.length} order${held.length === 1 ? '' : 's'} waits for your cost.</b> ${money(held.reduce((t, o) => t + o.amount, 0))} is not paid to agents until you add what the product costs you.</div><button type="button" class="btn sm primary" data-tab="cost">Add costs</button></div>` : ''}
      ${reviews.open.length ? `<div class="notice warn cost-note">${icon('briefcase')}<div><b>${reviews.open.length === 1 ? '1 order waits' : `${reviews.open.length} orders wait`} for your decision.</b> The customer is the lead of another agent, or the agent ordered with their own code. The commission waits until you decide.</div><button type="button" class="btn sm primary" data-tab="check">Review</button></div>` : ''}
      ${bal.ok ? '' : `<div class="notice warn cost-note">${icon('alert')}<div><b>Some balances are not right.</b> The ledger does not say the same as the orders and payouts. Look before you pay anyone.</div><button type="button" class="btn sm primary" data-tab="bal">Look</button></div>`}
      <div class="chips" id="payTabs" role="tablist" style="margin:16px 0 14px"></div>
      <div id="pfbox"></div><div id="pfsum"></div><div id="payList"></div></div>`;
    const agentOk = (id) => {
      if (pf.agent) { const n = Number(pf.agent.slice(1)); if (pf.agent[0] === 'a' ? id !== n : !new Set([n, ...descendants(n, kidsP).map((x) => x.a.id)]).has(id)) return false; }
      if (pf.dist && (byIdP.get(id) || {}).district !== pf.dist) return false;
      return true;
    };
    const empty = (ic, title, text) => `<div class="empty card"><div class="ei">${icon(ic, 'lg')}</div><b>${title}</b>${text}</div>`;
    const roleBadge = (a) => {
      if (a.role === 'dealer') return '<span class="badge" style="margin-left:6px;font-size:11px;padding:2px 7px">Dealer shop</span>';
      const lv = Number(a.level) || 1;
      const cls = lv === 1 ? 'brand' : lv === 2 ? 'info' : '';
      const label = LEVEL_NAME[lv] || 'Agent';
      return `<span class="badge ${cls}" style="margin-left:6px;font-size:11px;padding:2px 7px">${esc(label)}</span>`;
    };
    const who = (a) => `<div style="display:flex;align-items:center;flex-wrap:wrap;gap:2px"><b>${esc(a.name)}</b>${roleBadge(a)}</div><div class="small muted">${esc(a.agent_code)}${a.shop ? ` &middot; ${esc(a.shop)}` : ''}${a.district ? ` &middot; ${esc(a.district)}` : ''}</div>`;
    const lvOf = (a) => (a.role === 'dealer' ? 4 : Number(a.level) || 1);
    const ROLE = { shop: 'dealer shop', seller: 'seller', parent: 'direct leader', grandparent: 'top leader', helper: 'helped' };
    let payRole = 0;
    let shown = [];
    const draw = {
      pay() {
        const allPay = [...owing, ...toPay].filter((a) => agentOk(a.id));
        const rows = payRole ? allPay.filter((a) => lvOf(a) === payRole) : allPay;
        shown = rows;
        const roleChips = `<div class="chips" style="margin:0 0 12px">${[
          [0, 'All', allPay.length],
          [1, 'Business Development Managers', allPay.filter((a) => lvOf(a) === 1).length],
          [2, 'Team Leaders', allPay.filter((a) => lvOf(a) === 2).length],
          [3, 'Sales Partners', allPay.filter((a) => lvOf(a) === 3).length],
          [4, 'Dealer shops', allPay.filter((a) => lvOf(a) === 4).length],
        ].map(([lv, label, n]) => `<button type="button" class="chip ${payRole === lv ? 'active' : ''}" data-prole="${lv}">${label} <span class="count">${n}</span></button>`).join('')}</div>`;
        const asked = (a) => (a.ask ? `<div style="margin-top:4px"><span class="badge warn">Asked for ${money(a.ask.amount)}</span></div>` : '');
        const act = (a) => (a.ask ? `<div class="pay-two">${pay(a)}<button class="btn sm ghost" data-decline="${a.id}">Decline</button></div>` : pay(a));
        const pay = (a) => (a.stats.balance < 0 ? `<button class="btn sm ghost" data-settle="${a.id}">Settle</button>` : `<button class="btn sm ${a.stats.available ? 'primary' : 'ghost'}" data-pay="${a.id}">${a.stats.available ? 'Pay' : 'Pay early'}</button>`);
        const bankTag = (a) => (!a.bank_details ? '<span class="badge bad">No bank details</span>' : a.bank_checked ? '<span class="badge ok">Checked</span>' : '<span class="badge warn">To check</span>');
        const soon = (a) => (a.stats.soon ? `${money(a.stats.soon)}<div class="small muted">${niceDay(a.stats.soon_at)}</div>` : '<span class="muted">-</span>');
        return `${allPay.length ? roleChips : ''}${rows.length ? `<div class="table-wrap d-only"><table class="t"><thead><tr><th>Agent</th><th class="num">Ready to pay</th><th class="num">For later</th><th class="num">Pending</th><th class="num">Paid</th><th>Bank details</th><th></th></tr></thead><tbody>
            ${rows.map((a) => `<tr><td>${who(a)}</td><td class="num"><b style="${a.stats.available < 0 ? 'color:var(--bad)' : ''}">${a.stats.available < 0 ? `Owes ${money(-a.stats.available)}` : money(a.stats.available)}</b>${asked(a)}</td><td class="num">${soon(a)}</td>
              <td class="num">${money(a.stats.pending)}</td><td class="num">${money(a.stats.paid)}</td><td>${bankTag(a)}</td><td class="num">${act(a)}</td></tr>`).join('')}</tbody></table></div>
          <div class="m-list m-only">${rows.map((a) => `<div class="m-item"><div class="grow"><div style="display:flex;align-items:center;flex-wrap:wrap;gap:2px"><b>${esc(a.name)}</b>${roleBadge(a)}</div><small>${esc(a.agent_code)}${a.shop ? ` &middot; ${esc(a.shop)}` : ''}${a.stats.soon ? ` &middot; ${money(a.stats.soon)} on ${niceDay(a.stats.soon_at)}` : ''}</small><div style="margin-top:6px">${bankTag(a)}</div>${asked(a)}</div>
            <div class="end"><b class="tnum" style="${a.stats.available < 0 ? 'color:var(--bad)' : ''}">${a.stats.available < 0 ? `Owes ${money(-a.stats.available)}` : money(a.stats.available)}</b><div style="margin-top:8px">${act(a)}</div></div></div>`).join('')}</div>
          ${owing.length ? '<p class="small muted" style="margin:12px 2px 0">An agent owes money when an order was refunded after their commission was paid. Their next commission fills it up by itself.</p>' : ''}`
          : empty('wallet', 'Nobody to pay', (toPay.length || payRole) ? 'Try removing a filter.' : 'Approved commission shows here.')}`;
      },
      wait() {
        const rows = wait.orders.filter((o) => o.split.some((x) => agentOk(x.agent_id)));
        shown = rows;
        const ready = finance ? [] : rows.filter(ripe);
        const state = (o) => (o.status !== 'delivered' ? '<span class="badge info">Not delivered yet</span>' : o.shop_hold ? '<span class="badge bad">Shop sale on hold</span>' : o.checking ? '<span class="badge bad">To review</span>' : o.held ? `<span class="badge bad">${finance ? 'Waits for the admin' : 'Your cost is missing'}</span>` : ripe(o) ? '<span class="badge ok">Ready to approve</span>'
          : `<span class="badge warn">${wait.auto ? 'By itself on' : 'Refunds until'} ${niceDay(o.due)}</span>`);
        const act = (o) => (finance ? '' : o.checking ? `<button class="btn sm primary" data-tab="${o.shop_hold ? 'shop' : 'check'}">Review</button>` : o.held ? '<button class="btn sm ghost" data-tab="cost">Add cost</button>' : o.status === 'delivered' ? `<button class="btn sm ${ripe(o) ? 'primary' : 'ghost'}" data-approve="${o.id}">${ripe(o) ? 'Approve' : 'Approve now'}</button>` : '');
        const split = (o) => o.split.map((x) => `${esc(x.name)} <span class="muted">${ROLE[x.role]}</span> <b class="tnum">${money(x.amount)}</b>`).join('<br>');
        return rows.length ? `${ready.length > 1 ? `<div class="notice" style="margin-bottom:14px;align-items:center">${icon('check')}<div style="flex:1">${ready.length} orders are past the ${wait.days} days for refunds.</div><button class="btn sm primary" data-approve="${ready.map((o) => o.id).join()}">Approve all ${ready.length}</button></div>` : ''}
          <div class="table-wrap d-only"><table class="t"><thead><tr><th>Order</th>${finance ? '' : '<th>Customer</th>'}<th>Who gets it</th><th class="num">Commission</th><th>Approval</th><th></th></tr></thead><tbody>
            ${rows.map((o) => `<tr><td><b>${esc(o.order_no)}</b><div class="small muted">${o.delivered_at ? `Delivered ${TN.fmtDate(o.delivered_at)}` : `Paid ${TN.fmtDate(o.paid_at)}`}</div></td>${finance ? '' : `<td>${esc(o.customer_name)}<div class="small muted">${money(o.total - o.refunded)}</div></td>`}
              <td class="small">${split(o)}</td><td class="num"><b>${money(o.amount)}</b></td><td>${state(o)}</td><td class="num">${act(o)}</td></tr>`).join('')}</tbody></table></div>
          <div class="m-list m-only">${rows.map((o) => `<div class="m-item"><div class="grow"><b>${esc(o.order_no)}</b>${finance ? '' : `<small>${esc(o.customer_name)}</small>`}<div class="small" style="margin:6px 0">${split(o)}</div>${state(o)}</div>
            <div class="end"><b class="tnum">${money(o.amount)}</b><div style="margin-top:8px">${act(o)}</div></div></div>`).join('')}</div>`
          : empty('clock', 'Nothing is waiting', 'Commission of paid orders shows here until it is approved.');
      },
      check() {
        const rows = reviews.open.filter((x) => agentOk(x.seller_id) || agentOk(x.owner_id));
        shown = rows;
        const side = (tone, label, name, code, text) => `<div class="cr-side ${tone}"><small>${label}</small><b>${esc(name)}</b><span class="muted small">${esc(code)}</span><p>${text}</p></div>`;
        const lead = (x) => `Wrote the lead on ${TN.fmtDate(x.lead_at)}. ${x.follows ? `${x.follows} follow-up${x.follows === 1 ? '' : 's'}, the last on ${TN.fmtDate(x.last_follow)}.` : 'No follow-ups yet.'}`;
        const flag = (x) => (x.lead_status === 'review' ? '<span class="badge warn">Lead not accepted yet</span>' : x.late ? '<span class="badge warn">The days of the lead were over</span>' : x.lead_status === 'lost' ? '<span class="badge">Lead closed since</span>' : '');
        const same = { phone: 'Same phone number as the agent.', email: 'Same email as the agent.', both: 'Same phone number and email as the agent.' };
        return `${rows.length ? `<div class="cr-list">${rows.map((x) => `<article class="card cr"><div class="cr-top"><div class="grow"><b>${esc(x.order_no)}, ${esc(x.product_name)}</b>
              <span class="muted small">${esc(x.customer_name)}, ${esc(x.phone)}${x.lead_id ? `. Lead: ${esc(x.business)}${x.person ? ` (${esc(x.person)})` : ''}` : ''}</span></div>${x.own ? '<span class="badge bad">Own order</span>' : ''}${flag(x)}</div>
            <div class="cr-two">${side('', 'Sold the order', x.seller, x.seller_code, `Order on ${TN.fmtDate(x.ordered_at)}.`)}${x.own ? side('own', 'Ordered for', x.customer_name, x.own === 'email' ? x.email : x.phone, same[x.own]) : ''}${x.lead_id ? side(x.own ? '' : 'own', 'Has the lead', x.owner, x.owner_code, lead(x)) : ''}</div>
            <div class="cr-foot"><span>Commission <b>${money(x.seller_split.reduce((t, y) => t + y.amount, 0))}</b>${x.renewals ? `, with ${x.renewals} later payment${x.renewals === 1 ? '' : 's'}` : ''}</span><button class="btn sm primary" data-review="${x.order_id}">Decide</button></div></article>`).join('')}</div>`
          : empty('check', 'Nothing to review', reviews.open.length ? 'Try removing a filter.' : 'An order shows here when its customer is the lead of another agent, or when an agent orders with their own code.')}
          ${reviews.done.length ? `<div class="card" style="margin-top:16px"><div class="card-title"><h3>Decided</h3></div><div class="list-rows">${reviews.done.map((x) => `<div><div style="flex:1;min-width:0"><b>${esc(x.order_no)}: ${x.decision === 'none' ? `no commission, own order of ${esc(x.seller)}` : `${esc(x.decision === 'owner' ? x.owner : x.seller)} got the sale`}</b>
            <div class="small muted" style="overflow-wrap:anywhere">${TN.fmtDate(x.closed_at)}, ${esc(x.who)}: ${esc(x.reason)}</div></div></div>`).join('')}</div></div>` : ''}`;
      },
      shop() {
        const rows = shops.open; shown = rows;
        const r = shops.rule;
        const same = { phone: 'The customer has the same phone number as the shop.', email: 'The customer has the same email as the shop.' };
        const how = (x) => (x.kind === 'direct' ? 'The customer came with the link of the shop. No agent has this customer.' : x.via === 'demo' ? `Demo ${x.demo_state === 'done' ? 'done' : 'booked'}${x.demo_at ? ` for ${TN.fmtDate(x.demo_at)}` : ''}.${x.demo_result ? ` ${esc(x.demo_result)}` : ''}` : `The customer came with the link of the shop.${x.lead_id ? ' The customer is a lead of this agent.' : ''}`);
        return `<div class="card shop-rule"><div class="grow"><b>Share of a shop that helped: ${r.pct}% of the seller's part</b><p class="small muted">${r.on ? 'Approved by the management. It counts for new orders. The leaders get the same as before.' : 'Not approved yet. Until the management approves it, no shop gets commission and every shop order waits here.'}</p></div><span class="badge ${r.on ? 'ok' : 'warn'}">${r.on ? 'Approved' : 'Not approved'}</span><button type="button" class="btn sm ${r.on ? 'ghost' : 'primary'}" data-rule>${r.on ? 'Change' : 'Approve the share'}</button></div>
          ${rows.length ? `<div class="cr-list">${rows.map((x) => `<article class="card cr"><div class="cr-top"><div class="grow"><b>${esc(x.order_no)}, ${esc(x.products)}</b><span class="muted small">${esc(x.customer_name)}, ${esc(x.phone)}. Order on ${TN.fmtDate(x.ordered_at)}, ${money(x.total - x.refunded)}</span></div><span class="badge ${x.kind === 'direct' ? 'brand' : 'info'}">${x.kind === 'direct' ? 'Direct' : 'Assisted'}</span>${x.own ? `<span class="badge bad" title="${same[x.own]}">Own order?</span>` : ''}</div>
            <div class="cr-two">${x.agent ? `<div class="cr-side"><small>Sold the order</small><b>${esc(x.agent)}</b><span class="muted small">${esc(x.agent_code)}</span></div>` : ''}<div class="cr-side own"><small>${x.agent ? 'Shop that helped' : 'Sold the order'}</small><b>${esc(x.shop)}, ${esc(x.city)}</b><span class="muted small">${x.dealer}, ${x.branch}</span><p>${how(x)}</p></div></div>
            ${[x.own && same[x.own], x.no_login && 'This shop has no active sign-in, so it cannot get commission yet.', x.twice && 'The owner of the shop already has a part of this commission.', x.off_list && 'This shop is not approved to sell every product of this order.', x.branch_state !== 'active' && 'This shop is not active now.'].filter(Boolean).map((t) => `<p class="small shop-warn">${icon('alert', 'sm')}<span>${t}</span></p>`).join('')}
            <div class="cr-foot"><span>Commission on hold <b>${money(x.now)}</b></span><button class="btn sm primary" data-decide="${x.order_id}">Decide</button></div></article>`).join('')}</div>` : empty('check', 'Nothing to decide', 'Paid orders that came through a dealer shop show here.')}
          ${shops.done.length ? `<div class="card" style="margin-top:16px"><div class="card-title"><h3>Decided</h3></div><div class="list-rows">${shops.done.map((x) => `<div><div style="flex:1;min-width:0"><b>${esc(x.order_no)}: ${x.kind === 'direct' ? (x.state === 'shared' ? `${esc(x.shop)} got the sale` : 'nobody gets commission') : x.state === 'shared' ? `${esc(x.agent)} ${100 - x.pct}%, ${esc(x.shop)} ${x.pct}%` : `${esc(x.agent)} keeps the full part`}</b>
            <div class="small muted" style="overflow-wrap:anywhere">${TN.fmtDate(x.closed_at)}, ${esc(x.who)}: ${esc(x.reason)}</div></div></div>`).join('')}</div></div>` : ''}`;
      },
      cost() {
        shown = costs;
        const info = (c) => [c.price && `${money(c.price)}${c.billing === 'month' || c.billing === 'year' ? ` every ${c.billing}` : ''}`, c.waiting ? `${c.waiting} order${c.waiting === 1 ? '' : 's'} waiting` : c.orders ? `${c.orders} sold` : 'Not sold yet'].filter(Boolean).join(', ');
        return costs.length ? `<form id="costForm" class="card cost-list"><p class="muted">Type what you pay for one piece${costs.some((c) => c.billing === 'month' || c.billing === 'year') ? ' (one month or one year for a plan)' : ''}. It also goes into the orders that were sold without a cost.</p>
            ${costs.map((c, i) => `<div class="cost-row" data-cost="${i}"><div class="grow"><b>${esc(c.product_name)}</b>${c.plan_name ? `<span>${esc(c.plan_name)}</span>` : ''}<small class="${c.waiting ? 'wait' : ''}">${info(c)}</small></div>
              <input class="input" type="number" min="1" inputmode="numeric" placeholder="Your cost" aria-label="Your cost of ${esc(c.product_name)}, ${esc(c.plan_name)}"><label class="check"><input type="checkbox"><span>Costs nothing</span></label></div>`).join('')}
            <div class="cost-foot"><button class="btn primary" id="costSave" disabled>Save costs</button><span class="small muted" id="costN"></span></div></form>`
          : empty('check', 'Every product has a cost', 'Nothing is held back.');
      },
      hist(span) {
        const rows = list.filter((p) => agentOk(p.agent_id) && inSpan(p.created_at, span) && (!pf.method || p.method === pf.method));
        shown = rows;
        const info = (p) => [p.method, p.ref && `ref ${p.ref}`, p.note].filter(Boolean).map(esc).join(' &middot; ')
          + (p.receipt ? `${p.method || p.ref || p.note ? ' &middot; ' : ''}<a class="linkish" href="${esc(p.receipt)}" target="_blank" rel="noopener">View receipt</a>` : '');
        const undone = (p) => (p.undone_at ? `<div class="small" style="color:var(--bad)">Undone ${TN.fmtDate(p.undone_at)}: ${esc(p.undone_note)}</div>` : '');
        const amount = (p) => `<b class="tnum" style="${p.undone_at ? 'text-decoration:line-through;color:var(--ink-3)' : ''}">${money(p.amount)}</b>`;
        const act = (p) => (p.undone_at ? '' : `<button class="btn sm ghost" data-undo="${p.id}">Undo</button>`);
        return rows.length ? `<div class="table-wrap d-only"><table class="t"><thead><tr><th>Date</th><th>Agent</th><th>Payment</th><th>Recorded by</th><th class="num">Amount</th><th></th></tr></thead><tbody>
            ${rows.map((p) => `<tr><td>${TN.fmtDate(p.created_at, true)}</td><td><b>${esc(p.agent_name)}</b><div class="small muted">${esc(p.agent_code)}</div></td><td class="small">${info(p) || '<span class="muted">-</span>'}${undone(p)}</td><td class="small">${esc(p.who) || '<span class="muted">-</span>'}</td><td class="num">${amount(p)}</td><td class="num">${act(p)}</td></tr>`).join('')}</tbody></table></div>
          <div class="m-list m-only">${rows.map((p) => `<div class="m-item"><div class="grow"><b>${esc(p.agent_name)}</b><small>${TN.fmtDate(p.created_at)}</small><div class="small">${info(p)}</div>${undone(p)}</div><div class="end">${amount(p)}<div style="margin-top:8px">${act(p)}</div></div></div>`).join('')}</div>`
          : empty('receipt', 'No payments here', list.length ? 'Try removing a filter.' : 'Payouts you record show here.');
      },
      book(span) {
        const rows = book.rows.filter((x) => agentOk(x.agent_id) && inSpan(x.at, span));
        shown = rows;
        const text = (x) => LINE[x.kind][0];
        const more = (x) => [x.order_no, x.role && ROLE[x.role], x.kind === 'approve' && x.ready_at && `payout day ${niceDay(x.ready_at)}`, x.method, x.ref && `ref ${x.ref}`, x.note].filter(Boolean).map(esc).join(' &middot; ');
        const amount = (x) => (x.kind === 'approve' ? `<span class="muted tnum">${money(x.base)}</span>` : `<b class="tnum" style="color:var(--${x.amount < 0 ? 'bad' : 'ok'})">${x.amount < 0 ? '&minus;' : '+'} ${money(Math.abs(x.amount))}</b>`);
        const LIMIT = 300;
        return rows.length ? `<div class="table-wrap d-only"><table class="t"><thead><tr><th>Date</th><th>Agent</th><th>What happened</th><th>By</th><th class="num">Amount</th></tr></thead><tbody>
            ${rows.slice(0, LIMIT).map((x) => `<tr><td>${TN.fmtDate(x.at, true)}</td><td><b>${esc(x.agent_name)}</b><div class="small muted">${esc(x.agent_code)}</div></td><td><span class="badge ${LINE[x.kind][2] === 'accent' ? 'brand' : LINE[x.kind][2]}">${text(x)}</span><div class="small muted" style="margin-top:4px">${more(x)}</div></td><td class="small">${esc(x.who) || '<span class="muted">By itself</span>'}</td><td class="num">${amount(x)}</td></tr>`).join('')}</tbody></table></div>
          <div class="m-list m-only">${rows.slice(0, LIMIT).map((x) => `<div class="m-item"><div class="grow"><b>${text(x)}</b><small>${esc(x.agent_name)} &middot; ${TN.fmtDate(x.at)}</small><div class="small muted">${more(x)}</div></div><div class="end">${amount(x)}</div></div>`).join('')}</div>
          <p class="small muted" style="margin:12px 2px 0">${rows.length > LIMIT ? `The newest ${LIMIT} of ${rows.length} are shown. Export CSV has them all. ` : ''}${book.limited ? 'Only the newest 2,000 lines are loaded. ' : ''}A line is never changed or deleted. A mistake is put right with a new line.</p>`
          : empty('receipt', 'No lines here', book.rows.length ? 'Try removing a filter.' : 'Every change of commission shows here.');
      },
      bal() {
        const rows = bal.agents.filter((a) => agentOk(a.id)).sort((a, b) => !!b.diff - !!a.diff || b.has - a.has);
        shown = rows;
        const m = (n) => (n < 0 ? `&minus; ${money(-n)}` : money(n));
        const tag = (a) => (a.diff ? `<span class="badge bad">${m(Math.abs(a.diff))} too ${a.diff > 0 ? 'much' : 'little'}</span>` : '<span class="badge ok">Right</span>');
        const what = (p) => ({ order: `Order ${esc(p.order_no)}: commission`, agent: `Order ${esc(p.order_no)}: the ledger line is on another agent`, total: `Order ${esc(p.order_no)}: commission of the whole order`,
          payout: `Payout of ${TN.fmtDate(p.at)}`, payout_agent: `Payout of ${TN.fmtDate(p.at)}: the ledger line is on another agent`,
          stray: `Ledger line of ${TN.fmtDate(p.at)}: it belongs to no order or payout` })[p.kind];
        const wrong = bal.problems.filter((p) => agentOk(p.agent_id));
        const s = bal.store;
        return `<div class="card bal-top ${bal.ok ? 'ok' : 'bad'}"><span class="bal-ic">${icon(bal.ok ? 'check' : 'alert')}</span><div class="grow"><h3>${bal.ok ? 'Every balance is right' : 'Some balances are not right'}</h3>
            <p class="muted">${bal.ok ? 'The ledger says the same as the orders, refunds and payouts.' : 'Do not pay these agents yet. Export the list and send it to your developer. Nothing is changed by itself.'}
              Checked ${TN.fmtDate(bal.at, true)}: ${bal.lines} commission line${bal.lines === 1 ? '' : 's'}, ${bal.payouts} payout${bal.payouts === 1 ? '' : 's'}.</p></div>
            <button type="button" class="btn sm ghost" id="balAgain">${icon('refresh', 'sm')}Check again</button></div>
          ${wrong.length ? `<div class="card" style="margin-bottom:12px"><div class="card-title"><h3>What does not match</h3></div><div class="list-rows">${wrong.slice(0, 100).map((p) => `<div><div style="flex:1;min-width:0"><b>${what(p)}</b>
            <div class="small muted">${esc((byIdP.get(p.agent_id) || {}).name || '')}</div></div><div class="small" style="text-align:right">Should be <b class="tnum">${m(p.should)}</b><br>The ledger has <b class="tnum">${m(p.has)}</b></div></div>`).join('')}</div>${wrong.length > 100 ? `<p class="small muted">The first 100 of ${wrong.length} are shown.</p>` : ''}</div>` : ''}
          ${rows.length ? `<div class="table-wrap d-only"><table class="t"><thead><tr><th>Agent</th><th class="num">Commission of orders</th><th class="num">Paid out</th><th class="num">Settled</th><th class="num">Should be</th><th class="num">Wallet has</th><th></th></tr></thead><tbody>
              ${rows.map((a) => `<tr><td>${who(a)}</td><td class="num">${m(a.commission)}</td><td class="num">${a.paid ? m(-a.paid) : '<span class="muted">-</span>'}</td><td class="num">${a.settled ? m(a.settled) : '<span class="muted">-</span>'}</td><td class="num"><b>${m(a.should)}</b></td><td class="num"><b>${m(a.has)}</b></td><td class="num">${tag(a)}</td></tr>`).join('')}</tbody></table></div>
            <div class="m-list m-only">${rows.map((a) => `<div class="m-item"><div class="grow"><b>${esc(a.name)}</b><small>Orders ${m(a.commission)}${a.paid ? `, paid ${money(a.paid)}` : ''}${a.settled ? `, settled ${money(a.settled)}` : ''}<br>Should be ${m(a.should)}</small></div><div class="end"><b class="tnum">${m(a.has)}</b><div style="margin-top:6px">${tag(a)}</div></div></div>`).join('')}</div>`
            : empty('wallet', 'No agent here', bal.agents.length ? 'Try removing a filter.' : 'Agents with commission show here.')}
          <p class="small muted" style="margin:12px 2px 0">The wallet has pending and approved commission together, less what was paid. ${finance ? '' : 'This is also checked every night. A difference then shows in Errors.'}</p>
          <div class="card bal-store"><div><b>In the shop now</b><p class="muted small">Write these down before a big change of the data, and compare them after it.</p></div>
            <dl>${[['Agents', s.agents], ['With a leader', s.links], ['Orders', s.orders], ['Running plans', s.plans], ['All wallets', m(s.balance)]].map(([k, v]) => `<div><dt>${k}</dt><dd class="tnum">${v}</dd></div>`).join('')}</dl></div>`;
      },
    };
    const csv = {
      pay: ['to-pay', ['Name', 'Code', 'Dealer shop', 'District', 'Asked for', 'Ready to pay', 'Approved for later', 'Payout day', 'Pending', 'Paid so far', 'Bank details'], (a) => [a.name, a.agent_code, a.shop || '', a.district, a.ask ? a.ask.amount : '', a.stats.available, a.stats.soon, a.stats.soon_at, a.stats.pending, a.stats.paid, a.bank_details]],
      wait: ['commission-waiting', ['Order', 'Customer', 'Paid', 'Delivered', 'Approved on', 'Commission', 'Who gets it'], (o) => [o.order_no, o.customer_name || '', o.paid_at, o.delivered_at, o.due, o.amount, o.split.map((x) => `${x.name} ${x.amount}`).join('; ')]],
      shop: ['shop-sales', ['Order', 'Products', 'Customer', 'Phone', 'Type', 'Agent', 'Agent code', 'Shop', 'Dealer', 'Branch', 'Commission', 'Shop part if shared'], (x) => [x.order_no, x.products, x.customer_name, x.phone, x.kind === 'direct' ? 'Direct' : 'Assisted', x.agent || '', x.agent_code || '', `${x.shop}, ${x.city}`, x.dealer, x.branch, x.now, (x.shared.find((y) => y.role === 'shop') || { amount: 0 }).amount]],
      check: ['commission-to-review', ['Order', 'Product', 'Customer', 'Phone', 'Sold by', 'Business', 'Lead of', 'Lead since', 'Follow-ups', 'Commission', 'Own order'], (x) => [x.order_no, x.product_name, x.customer_name, x.phone, x.seller, x.business || '', x.owner || '', x.lead_at || '', x.lead_id ? x.follows : '', x.seller_split.reduce((t, y) => t + y.amount, 0), x.own && `Same ${x.own === 'both' ? 'phone and email' : x.own}`]],
      cost: ['missing-costs', ['Product', 'Plan', 'Price', 'Orders without cost', 'Orders waiting'], (c) => [c.product_name, c.plan_name, c.price, c.orders, c.waiting]],
      hist: ['payouts', ['Date', 'Agent', 'Code', 'Amount', 'Method', 'Reference', 'Note', 'Recorded by', 'Undone', 'Why undone'], (p) => [p.created_at, p.agent_name, p.agent_code, p.amount, p.method, p.ref, p.note, p.who, p.undone_at, p.undone_note]],
      book: ['commission-ledger', ['Line', 'Date', 'Agent', 'Code', 'What happened', 'Amount', 'Approved amount', 'Order', 'Part', 'Payout day', 'Reference', 'Note', 'By'], (x) => [x.id, x.at, x.agent_name, x.agent_code, LINE[x.kind][0], x.amount, x.kind === 'approve' ? x.base : '', x.order_no, x.role ? ROLE[x.role] : '', x.ready_at, x.ref, x.note, x.who]],
      bal: ['balance-check', ['Checked', 'Agent', 'Code', 'Commission of orders', 'Paid out', 'Settled', 'Should be', 'Wallet has', 'Difference', 'What does not match'], (a) => [bal.at, a.name, a.agent_code, a.commission, a.paid, a.settled, a.should, a.has, a.diff,
        bal.problems.filter((p) => p.agent_id === a.id).map((p) => `${p.order_no ? `Order ${p.order_no}` : `${p.kind === 'stray' ? 'Ledger line' : 'Payout'} ${p.at}`}: should be ${p.should}, ledger has ${p.has}`).join('; ')]],
    };
    const renderPay = () => {
      $('#payTabs').innerHTML = TABS.map(([k, l, n]) => `<button type="button" role="tab" aria-selected="${payTab === k}" class="chip ${payTab === k ? 'active' : ''}" data-tab="${k}">${l} <span class="count">${n}</span></button>`).join('');
      $('#payList').innerHTML = draw[payTab](dateSpan(pf.date, pf.date_from, pf.date_to));
      const sum = payTab === 'hist' ? `<span>Total <b>${money(shown.reduce((t, p) => t + (p.undone_at ? 0 : p.amount), 0))}</b></span>` : payTab === 'wait' ? `<span>Commission <b>${money(shown.reduce((t, o) => t + o.amount, 0))}</b></span>`
        : payTab === 'pay' ? `<span>Ready to pay <b>${money(total((w) => Math.max(0, w.available), shown))}</b></span>` : '';
      $('#pfsum').innerHTML = shown.length ? `<div class="fsum"><span><b>${shown.length}</b> ${{ pay: 'agent', wait: 'order', check: 'order', shop: 'order', cost: 'product', hist: 'payment', book: 'line', bal: 'agent' }[payTab]}${shown.length === 1 ? '' : 's'}</span>${sum}<span class="spacer"></span><button type="button" class="btn sm ghost" id="pcsv">${icon('download', 'sm')}Export CSV</button></div>` : '';
    };
    const filters = () => {
      const dated = payTab === 'hist' || payTab === 'book';
      if (!dated) { pf.date = ''; pf.date_from = ''; pf.date_to = ''; }
      if (payTab !== 'hist') pf.method = '';
      $('#pfbox').hidden = ['cost', 'shop'].includes(payTab);
      filterBar($('#pfbox'), [
        { key: 'agent', label: 'Agent', all: 'Any agent', options: [
          ...(leadersP.length ? [{ group: 'Whole team (leader + everyone under them)', items: leadersP.map((a) => [`t${a.id}`, `${a.name} + team`]) }] : []),
          { group: 'One agent only', items: agentsList.slice().sort((a, b) => a.name.localeCompare(b.name)).map((a) => [`a${a.id}`, `${a.name} (${a.agent_code})`]) }] },
        ...(dated ? [{ key: 'date', label: 'Date', type: 'date' }] : []),
        ...(payTab === 'hist' ? [{ key: 'method', label: 'Method', all: 'Any method', options: methods.map((x) => [x, x]) }] : []),
        { key: 'dist', label: "Agent's district", all: 'Any district', options: TN.DISTRICTS.filter((d) => distsP.includes(d)).map((d) => [d, d]) },
      ], pf, renderPay);
    };
    filters();
    renderPay();
    $('#newPay').onclick = () => payoutForm(null, shell.refresh);
    // Missing costs: only the lines that were filled in are saved.
    const filled = () => $$('.cost-row', $('#payList')).map((r) => ({ c: costs[r.dataset.cost], cost: r.querySelector('[type=number]').value, free: r.querySelector('[type=checkbox]').checked })).filter((x) => x.free || Number(x.cost) > 0);
    $('#payList').addEventListener('input', (e) => {
      const r = e.target.closest('.cost-row'); if (!r) return;
      r.querySelector('[type=number]').disabled = r.querySelector('[type=checkbox]').checked;
      const n = filled().length;
      $('#costSave').disabled = !n; $('#costN').textContent = n ? `${n} filled in` : '';
    });
    $('#payList').addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = $('#costSave'); const rows = filled();
      const loss = rows.filter((x) => !x.free && x.c.price && Number(x.cost) >= x.c.price);
      if (loss.length && !(await TN.confirmBox(`${loss.map((x) => `${x.c.product_name}, ${x.c.plan_name}`).join('; ')}: the cost is not less than the price. Save it anyway?`, { okText: 'Save' }))) return;
      TN.setBusy(b, true);
      try {
        const r = await api('/api/admin/costs', { method: 'POST', body: { rows: rows.map((x) => ({ plan_id: x.c.plan_id, setup: x.c.setup, item_id: x.c.plan_id ? null : x.c.item_id, cost: x.free ? null : x.cost, free: x.free })) } });
        toast(`${r.count} cost${r.count === 1 ? '' : 's'} saved${r.orders ? `, ${r.orders} order${r.orders === 1 ? '' : 's'} updated` : ''}`); shell.refresh(); refreshBadges();
      } catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); }
    });
    $('#payWrap').addEventListener('click', async (e) => {
      const hit = (k) => e.target.closest(`[data-${k}]`);
      if (hit('prole')) { payRole = Number(hit('prole').dataset.prole); renderPay(); return; }
      if (hit('tab')) { payTab = hit('tab').dataset.tab; filters(); renderPay(); return; }
      if (e.target.closest('#balAgain')) { TN.setBusy($('#balAgain'), true); shell.refresh(); return; }
      if (e.target.closest('#pcsv')) { const [name, head, row] = csv[payTab]; downloadCsv(`${name}-${ymd(new Date())}.csv`, head, shown.map(row)); return; }
      if (hit('decline')) {
        const a = byIdP.get(Number(hit('decline').dataset.decline));
        askForm({ title: `Decline the request of ${a.name}?`, ok: 'Decline', danger: true,
          body: `<p style="margin:0">${money(a.ask.amount)} goes back to the wallet of the shop. The owner can ask again.</p>${field('Reason', '<input class="input" id="dcr" maxlength="300" placeholder="e.g. The bank details are not right">', '(the owner sees it)')}`,
          save: async (el) => { await api(`/api/admin/payouts/asks/${a.ask.id}/decline`, { method: 'POST', body: { reason: $('#dcr', el).value } }); toast('Declined'); refreshBadges(); } });
        return;
      }
      if (hit('rule')) {
        const r = shops.rule;
        askForm({ title: 'Share of dealer shops', ok: 'Save',
          body: `<p style="margin:0">When an agent sells and a shop helps, the seller's part is shared between the two. The Team Leader and the manager get the same as before.</p>
            ${field('The shop gets, %', `<input class="input" id="srp" type="number" min="1" max="99" step="0.5" value="${r.pct}">`, "(of the seller's part)")}<p class="small muted" id="srx" style="margin:0"></p>
            <label class="check"><input type="checkbox" id="sro" ${r.on ? 'checked' : ''}><span>The management approved this share</span></label>
            ${field('Who approved it, and when', '<input class="input" id="srw" maxlength="300" placeholder="e.g. Board meeting, 5 January">', '(saved in the activity log)')}`,
          save: async (el) => { await api('/api/admin/shop-sales/rule', { method: 'PUT', body: { on: $('#sro', el).checked, pct: $('#srp', el).value, reason: $('#srw', el).value } }); toast('Saved'); } });
        const ex = () => { const p = Number($('#srp').value) || 0; const part = Math.round(420 * p / 100); $('#srx').textContent = `Example, ${money(600)} commission: agent ${money(420 - part)}, shop ${money(part)}, leaders ${money(180)}.`; };
        $('#srp').addEventListener('input', ex); ex();
        return;
      }
      if (hit('decide')) {
        const x = shops.open.find((y) => y.order_id === Number(hit('decide').dataset.decide));
        const parts = (l) => (l.length ? l.map((y) => `${esc(y.name)} ${ROLE[y.role]} <strong class="tnum">${money(y.amount)}</strong>`).join('<br>') : 'No commission for anybody, also not the leaders.');
        const stop = !shops.rule.on ? 'The management has not approved the share yet' : x.no_login ? 'This shop has no active sign-in' : x.twice ? 'The owner of the shop already has a part' : '';
        askForm({ title: `Who gets the commission of ${x.order_no}?`, ok: 'Save decision',
          body: `<label class="pick" ${stop ? 'style="opacity:.6"' : ''}><input type="radio" name="ssd" value="shared" ${stop ? 'disabled' : ''}><span><b>${x.kind === 'direct' ? `${esc(x.shop)} gets the sale` : `The shop helped: share ${100 - x.pct}% and ${x.pct}%`}</b><small>${stop || parts(x.shared)}</small></span></label>
            <label class="pick"><input type="radio" name="ssd" value="alone"><span><b>${x.kind === 'direct' ? 'No commission' : `The shop did not help: ${esc(x.agent)} keeps the full part`}</b><small>${parts(x.alone)}</small></span></label>
            <p class="small muted" style="margin:0">This is for this payment only. If the customer pays every month or year, the later payments ${x.kind === 'direct' ? 'pay no commission' : 'go to the agent and the leaders'}. This cannot be changed afterwards.</p>
            ${field('Reason', '<input class="input" id="ssr" maxlength="300" placeholder="e.g. Called the customer, the shop showed the product">', '(the shop sees it when it gets nothing)')}`,
          save: async (el) => {
            const c = el.querySelector('[name=ssd]:checked');
            if (!c) throw new Error('Choose who gets the commission');
            const r = await api(`/api/admin/shop-sales/${x.order_id}`, { method: 'POST', body: { decision: c.value, reason: $('#ssr', el).value } }); toast(`${r.order_no}: the commission goes to ${r.to}`); refreshBadges();
          } });
      } else if (hit('review')) {
        const x = reviews.open.find((y) => y.order_id === Number(hit('review').dataset.review));
        const parts = (l) => (l.length ? l.map((y) => `${esc(y.name)} ${ROLE[y.role]} <strong class="tnum">${money(y.amount)}</strong>`).join('<br>') : 'No commission');
        const off = x.owner_status !== 'active', give = x.lead_id && x.owner_id !== x.seller_id;
        askForm({ title: `Who gets the commission of ${x.order_no}?`, ok: 'Save decision',
          body: `<label class="pick"><input type="radio" name="crw" value="seller"><span><b>${esc(x.seller)} keeps the sale</b><small>${parts(x.seller_split)}</small></span></label>
            ${x.own ? '<label class="pick"><input type="radio" name="crw" value="none"><span><b>No commission</b><small>The agent bought it for themselves. Nobody gets commission, also not their leaders.</small></span></label>' : ''}
            ${give ? `<label class="pick" ${off ? 'style="opacity:.6"' : ''}><input type="radio" name="crw" value="owner" ${off ? 'disabled' : ''}><span><b>Give the sale to ${esc(x.owner)}</b><small>${off ? 'This agent is not active' : parts(x.owner_split)}</small></span></label>` : ''}
            <p class="small muted" style="margin:0">${x.products > 1 ? 'This order has other products too. The decision is for the whole order. ' : ''}If the customer pays every month or year, it is the same for the later payments. This cannot be changed afterwards.</p>
            ${field('Reason', `<input class="input" id="crr" maxlength="300" placeholder="${x.own ? 'e.g. Bought it for their own shop' : 'e.g. First talked to the customer in May'}">`, '(only the office sees it)')}`,
          save: async (el) => {
            const c = el.querySelector('[name=crw]:checked');
            if (!c) throw new Error('Choose who gets the commission');
            const r = await api(`/api/admin/commissions/checks/${x.order_id}`, { method: 'POST', body: { decision: c.value, reason: $('#crr', el).value, owner_id: x.owner_id || undefined } }); toast(`${r.order_no}: the commission goes to ${r.to}`); refreshBadges();
          } });
      } else if (hit('pay')) payoutForm(Number(hit('pay').dataset.pay), shell.refresh);
      else if (hit('approve')) {
        const b = hit('approve'); const ids = b.dataset.approve.split(',').map(Number);
        const early = ids.length === 1 && !ripe(wait.orders.find((o) => o.id === ids[0]));
        if (early && !(await TN.confirmBox(`Approve now? The ${wait.days} days for refunds are not over.`, { okText: 'Approve now' }))) return;
        TN.setBusy(b, true);
        try { const r = await api('/api/admin/commissions/approve', { method: 'POST', body: { orders: ids } }); toast(`Commission of ${r.count} order${r.count === 1 ? '' : 's'} approved`); shell.refresh(); }
        catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); }
      } else if (hit('undo')) {
        const p = list.find((x) => x.id === Number(hit('undo').dataset.undo));
        askForm({ title: 'Undo payout', ok: 'Undo payout', danger: true,
          body: `<p style="margin:0">${money(p.amount)} goes back to the balance of ${esc(p.agent_name)}. The payment stays in the list, marked as undone.</p>${field('Reason', '<input class="input" id="uw" maxlength="200" placeholder="e.g. Wrong amount">', '(the agent sees this)')}`,
          save: async (el) => { await api(`/api/admin/payouts/${p.id}/undo`, { method: 'POST', body: { note: $('#uw', el).value } }); toast('Payout undone'); } });
      } else if (hit('settle')) {
        const a = byIdP.get(Number(hit('settle').dataset.settle));
        askForm({ title: `${a.name} owes ${money(-a.stats.balance)}`, ok: 'Save',
          body: `<p style="margin:0">An order was refunded after its commission was paid. You can also leave it: the next commission fills it up by itself.</p>
            ${field('What happened', `<select class="select" id="sw"><option value="returned">The agent gave the money back</option>${finance ? '' : '<option value="forgiven">We let it go</option>'}</select>`)}
            ${field('Amount', `<input class="input" id="sa" type="number" min="1" max="${-a.stats.balance}" value="${-a.stats.balance}">`)}${field('Note', '<input class="input" id="sn" maxlength="200">', '(optional, the agent sees it)')}`,
          save: async (el) => { await api(`/api/admin/agents/${a.id}/settle`, { method: 'POST', body: { way: $('#sw', el).value, amount: $('#sa', el).value, note: $('#sn', el).value } }); toast('Saved'); } });
      }
    });
  }

  // ============================================================ MY ACCOUNT (a finance account: its own password and sign-in code)
  const passwordForm = `<form class="card" id="pw"><h3>Your password</h3><div style="display:grid;gap:12px">
        ${field('Current password', '<input class="input" type="password" name="current" autocomplete="current-password">')}
        ${field('New password', '<input class="input" type="password" name="password" autocomplete="new-password" minlength="8">', '(8+ characters)')}
        <div><button class="btn ghost">Update password</button></div></div></form>`;
  const wirePassword = () => $('#pw').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try { const r = await api('/api/account/password', { method: 'PUT', body: { current: f.current.value, password: f.password.value } }); toast(r.signed_out ? `Password updated. ${r.signed_out} other device${r.signed_out === 1 ? '' : 's'} signed out` : 'Password updated'); f.reset(); security.badge(); }
    catch (ex) { toast(ex.message, 'error'); }
  });
  async function account(view) {
    view.innerHTML = `<div class="my-account"><div id="mySign"></div>${passwordForm}</div>`;
    wirePassword();
    await security.mine($('#mySign'));
  }

  // ============================================================ MESSAGES
  // Every chat in one place: agents with the store (you answer these) and agents with each other (you can read these).
  let pendingConv = null; // { id, a }: open this store chat when the Messages page loads
  async function openStoreChat(agentId) {
    try { const r = await api('/api/admin/messages/start', { method: 'POST', body: { agent_id: agentId } }); pendingConv = r; }
    catch (ex) { toast(ex.message, 'error'); return; }
    if (location.hash === '#messages') shell.refresh(); else location.hash = 'messages';
  }
  async function messagesView(view) {
    shell.actions(`<button class="btn sm brand" id="newMsg">${icon('plus', 'sm')}<span class="desktop-only">New message</span></button>`);
    let convs = await api('/api/admin/messages');
    const pend = pendingConv; pendingConv = null;
    let cur = pend ? pend.id : null;
    let tab = '';
    let q = '';
    let lastId = 0;
    view.innerHTML = `<div class="chips" id="mchips" style="margin-bottom:12px"></div>
      <div class="msg-wrap" id="mw"><aside class="msg-side"><div class="input-group" style="margin-bottom:10px">${icon('search', 'sm')}<input class="input" id="mq" type="search" placeholder="Find an agent or a shop" aria-label="Find an agent or a shop"></div>
        <div id="mlist"></div></aside><section class="msg-main" id="mmain"></section></div>`;
    const who = (c) => (c.kind === 'store' ? `${esc(c.a.name)}${c.a.shop ? ` (${esc(c.a.shop)})` : ''}` : `${esc(c.a.name)} &harr; ${esc(c.b.name)}`);
    const avatar = (c) => (c.kind === 'store' ? `<span class="avatar msg-av lv-${c.a.level}">${esc(TN.initials(c.a.name))}</span>`
      : `<span class="msg-av2"><span class="avatar lv-${c.a.level}">${esc(TN.initials(c.a.name))}</span><span class="avatar lv-${c.b.level}">${esc(TN.initials(c.b.name))}</span></span>`);
    const renderList = () => {
      const s = q.trim().toLowerCase();
      const counts = { '': convs.length, store: convs.filter((c) => c.kind === 'store').length, team: convs.filter((c) => c.kind === 'team').length, unread: convs.filter((c) => c.unread).length };
      $('#mchips').innerHTML = [['', 'All'], ['unread', 'Waiting for you'], ['store', 'With the store'], ['team', 'Between agents']]
        .map(([k, l]) => `<button class="chip ${tab === k ? 'active' : ''}" data-tab="${k}">${l} <span class="count">${counts[k]}</span></button>`).join('');
      const rows = convs.filter((c) => (!tab || (tab === 'unread' ? c.unread : c.kind === tab))
        && (!s || `${c.a.name} ${c.a.code} ${c.a.shop || ''} ${c.b ? `${c.b.name} ${c.b.code}` : ''}`.toLowerCase().includes(s)));
      $('#mlist').innerHTML = rows.length ? rows.map((c) => `<button type="button" class="msg-row ${c.id === cur ? 'on' : ''}" data-conv="${c.id}">${avatar(c)}
          <span class="msg-row-t"><b>${who(c)}</b><small>${c.last ? `${c.last.from_admin ? 'You: ' : ''}${esc(c.last.body)}` : ''}</small></span>
          <span class="msg-row-e">${c.last ? `<small>${TN.timeAgo(c.last.at)}</small>` : ''}${c.unread ? `<span class="badge brand">${c.unread}</span>` : c.kind === 'team' ? '<span class="badge">read only</span>' : ''}</span></button>`).join('')
        : `<p class="small muted" style="padding:10px">${convs.length ? 'No chats match.' : 'No messages yet. Agents can write to the store from their Messages page, or start one with "New message".'}</p>`;
    };
    const renderEmpty = () => { $('#mmain').innerHTML = `<div class="msg-empty">${icon('chat', 'lg')}<b>Pick a chat</b><span class="small muted">You answer chats with the store. Chats between agents are shown so you can see everything, but only they can write in them.</span></div>`; };
    const open = async (id, quiet) => {
      cur = id;
      $('#mw').classList.add('open');
      renderList();
      const c = convs.find((x) => x.id === id);
      if (!quiet) $('#mmain').innerHTML = '<div class="skel" style="height:100%;min-height:300px;border-radius:16px"></div>';
      const t = await api(`/api/admin/messages/${id}`);
      if (cur !== id) return;
      const newest = t.messages.length ? t.messages[t.messages.length - 1].id : 0;
      if (quiet && newest === lastId) return;
      lastId = newest;
      const draft = $('#mtext') ? $('#mtext').value : '';
      const head = c ? (c.kind === 'store'
        ? `${avatar(c)}<div style="flex:1;min-width:0"><b>${esc(c.a.name)}</b><div class="small muted">${c.a.shop ? `Dealer shop &middot; ${esc(c.a.shop)}` : `${LEVEL_NAME[c.a.level] || 'Agent'} &middot; ${esc(c.a.code)}`}${c.a.district ? ` &middot; ${esc(c.a.district)}` : ''}</div></div>
           ${c.a.shop ? '' : `<button type="button" class="btn sm ghost" data-profile="${c.a.id}">${icon('user', 'sm')}<span class="desktop-only">Profile</span></button>`}`
        : `${avatar(c)}<div style="flex:1;min-width:0"><b>${esc(c.a.name)} &harr; ${esc(c.b.name)}</b><div class="small muted">${LEVEL_NAME[c.a.level]} and ${LEVEL_NAME[c.b.level]} &middot; chat between agents</div></div>`) : '';
      // Store chats: the store's messages (any admin) on the right. Agent-to-agent chats: the leader on the right,
      // with both names shown.
      const leaderId = c && c.kind === 'team' ? (c.a.level <= c.b.level ? c.a.id : c.b.id) : null;
      const msgs = t.messages.map((m) => (leaderId
        ? { ...m, mine: m.sender_id === leaderId, showFrom: true }
        : { ...m, mine: m.admin, showFrom: m.admin, from: m.admin ? `${m.mine ? 'You' : m.from} (store)` : m.from }));
      $('#mmain').innerHTML = `<div class="msg-head"><button type="button" class="btn icon-btn sm ghost msg-back" data-back aria-label="Back to list">${icon('arrowLeft', 'sm')}</button>${head}</div>
        <div class="msg-body" id="mbody">${msgs.length ? TN.chatHtml(msgs)
          : `<div class="msg-empty small">${icon('chat')}<span>No messages yet. Write the first one.</span></div>`}</div>
        ${t.can_reply ? `<form class="msg-send" id="msend"><textarea class="input" id="mtext" rows="1" maxlength="2000" placeholder="Reply as the store" aria-label="Message"></textarea>
          <button class="btn primary icon-btn" id="mgo" aria-label="Send">${icon('send', 'sm')}</button></form>
          <p class="msg-note">They see this as from the store. Other admins see it too.</p>`
          : `<p class="msg-note readonly">${icon('eye', 'sm')}You can read this chat between two agents. To talk to one of them, open their store chat ("New message").</p>`}`;
      if ($('#mtext')) $('#mtext').value = draft;
      const b = $('#mbody'); b.scrollTop = b.scrollHeight;
      if (c && c.unread) { c.unread = 0; renderList(); refreshBadges(); }
    };
    const send = async () => {
      const ta = $('#mtext'); const text = ta.value.trim();
      if (!text || !cur) return;
      const btn = $('#mgo'); TN.setBusy(btn, true);
      try { await api(`/api/admin/messages/${cur}`, { method: 'POST', body: { body: text } }); ta.value = ''; convs = await api('/api/admin/messages'); await open(cur, true); ta.focus(); }
      catch (ex) { toast(ex.message, 'error'); }
      TN.setBusy(btn, false);
    };
    $('#mchips').addEventListener('click', (e) => { const c = e.target.closest('[data-tab]'); if (c) { tab = c.dataset.tab; renderList(); } });
    $('#mlist').addEventListener('click', (e) => { const r = e.target.closest('[data-conv]'); if (r) open(Number(r.dataset.conv)); });
    $('#mq').addEventListener('input', TN.debounce((e) => { q = e.target.value; renderList(); }, 120));
    $('#mmain').addEventListener('click', async (e) => {
      if (e.target.closest('[data-back]')) { cur = null; $('#mw').classList.remove('open'); renderList(); renderEmpty(); return; }
      const p = e.target.closest('[data-profile]');
      if (p) { const all = await api('/api/admin/agents'); const ag = all.find((x) => x.id === Number(p.dataset.profile)); if (ag) manageAgent(ag, () => {}, all); }
    });
    $('#mmain').addEventListener('submit', (e) => { e.preventDefault(); send(); });
    $('#mmain').addEventListener('keydown', (e) => { if (e.target.id === 'mtext' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    $('#mmain').addEventListener('input', (e) => { if (e.target.id === 'mtext') { e.target.style.height = 'auto'; e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`; } });
    // New message: pick any approved agent.
    $('#newMsg').onclick = async () => {
      const all = (await api('/api/admin/agents')).filter((a) => a.status !== 'pending').sort((a, b) => a.name.localeCompare(b.name));
      const m = TN.modal({ title: 'New message', body: `<div class="form-grid">${field('To', `<select class="select" id="nmTo"><option value="">Choose an agent</option>${all.map((a) => `<option value="${a.id}">${esc(a.name)} (${esc(LEVEL_NAME[a.level])}, ${esc(a.agent_code)})</option>`).join('')}</select>`)}</div>`,
        foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="nmGo">Open chat</button>' });
      $('#nmGo', m.el).onclick = () => { const v = Number($('#nmTo', m.el).value); if (!v) return; m.close(); openStoreChat(v); };
    };
    // A chat just started from "New message" or an agent's profile has no messages yet, so it isn't in the list: add it.
    if (pend && !convs.some((c) => c.id === pend.id)) {
      convs.unshift({ id: pend.id, kind: 'store', a: pend.a, b: null, last: null, unread: 0, count: 0 });
    }
    renderList();
    if (cur && convs.some((c) => c.id === cur)) open(cur); else renderEmpty();
    const timer = setInterval(async () => {
      if (location.hash !== '#messages') { clearInterval(timer); return; }
      if (document.visibilityState !== 'visible') return;
      try { const fresh = await api('/api/admin/messages'); const keep = convs.filter((c) => !c.count && !fresh.some((f) => f.id === c.id)); convs = keep.concat(fresh); if (!$('#mq')) return; renderList(); if (cur) await open(cur, true); refreshBadges(); } catch { /* later */ }
    }, 12000);
  }

  // ============================================================ SETTINGS
  // [key, name, main, second, accent] for the colour theme picker (same colours as style.css).
  const PALETTE_LIST = [
    ['forest', 'SmartTime navy & gold', '#0a1f3a', '#1f4a80', '#dca94f'],
    ['indigo', 'Indigo & lime', '#4f46e5', '#7c3aed', '#d7ff3d'],
    ['ocean', 'Ocean', '#0369a1', '#0891b2', '#fde047'],
    ['sunset', 'Sunset', '#ea580c', '#e11d48', '#d9f99d'],
    ['berry', 'Berry', '#db2777', '#9333ea', '#a5f3fc'],
    ['royal', 'Royal', '#6d28d9', '#a21caf', '#fcd34d'],
  ];
  let savedPalette = null;
  // Leaving Settings without saving puts the saved colour theme back.
  window.addEventListener('hashchange', () => { if (savedPalette && location.hash !== '#settings') TN.applyPalette(savedPalette); });

  async function settingsView(view) {
    const s = await api('/api/admin/settings');
    savedPalette = s.palette || 'forest';
    const curPal = PALETTE_LIST.find(([k]) => k === (s.palette || 'forest')) || PALETTE_LIST[0];
    const sel = (name, list) => `<select class="select" name="${name}">${list.map(([v, l]) => `<option value="${v}" ${v === s[name] ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const palSummary = ([k, label, a, b, c]) => `<span class="pal-sw"><i style="background:${a}"></i><i style="background:${b}"></i><i style="background:${c}"></i></span><span><b>${esc(label)}</b><small class="muted" style="display:block">Applied across your store &amp; dashboards</small></span>`;
    view.innerHTML = `<div class="dash-grid" style="margin-top:0">
      <form class="card" id="sf"><h3>Store</h3><div class="form-grid">
        <div class="field"><span>Colour theme <span class="hint">(customise your store's accent &amp; brand colours)</span></span>
          <input type="hidden" name="palette" id="palInput" value="${esc(curPal[0])}">
          <div class="theme-bar"><div class="theme-bar-info" id="palPreview">${palSummary(curPal)}</div>
            <button type="button" class="btn sm ghost" id="pickTheme">${icon('palette', 'sm')}Change theme</button></div></div>
        <div class="grid-2">${field('Store name', `<input class="input" name="store_name" value="${esc(s.store_name)}" maxlength="40">`)}
          ${field('Currency symbol', `<input class="input" name="currency" value="${esc(s.currency)}" maxlength="6">`)}</div>
        ${field('Tagline', `<input class="input" name="tagline" value="${esc(s.tagline)}" maxlength="100">`)}
        <div class="grid-2">${field('WhatsApp number', `<input class="input" name="whatsapp" value="${esc(s.whatsapp)}" placeholder="94771234567">`, '(with country code)')}
          ${field('Hotline', `<input class="input" name="hotline" value="${esc(s.hotline)}" placeholder="011 234 5678">`)}</div>
        <div class="card" style="padding:16px"><h3 style="margin-bottom:6px">Name under emails and SMS</h3>
          <p class="small muted" style="margin:0 0 12px">These lines go at the end of every email. An SMS has only the company name and the number, so it costs one SMS. Leave one empty to leave it out. Write them in English: a line in Sinhala or Tamil is left out of the SMS.</p>
          <div class="grid-2">${field('Company name', `<input class="input" name="company" value="${esc(s.company)}" maxlength="60">`)}
            ${field('Contact number', `<input class="input" name="contact_phone" value="${esc(s.contact_phone)}" maxlength="30">`)}</div>
          <div style="margin-top:12px">${field('Address', `<textarea class="textarea" name="address" rows="2" maxlength="120" style="min-height:0" placeholder="No. 1, Main Street,&#10;Colombo">${esc(s.address)}</textarea>`)}</div></div>
        ${field('Bank details for customers', `<textarea class="textarea" name="bank_details" placeholder="Account name&#10;Bank and branch&#10;Account number">${esc(s.bank_details)}</textarea>`, '(shown at checkout and on the order page)')}
        <div class="card" style="padding:16px"><h3 style="margin-bottom:6px">Agent teams</h3>
          <p class="small muted" style="margin:0 0 12px">When somebody in a team sells, part of their commission goes up to the agents above them. The customer price and your cost do not change.</p>
          <div class="grid-2">${field('Team Leader gets', `<input class="input" name="team_parent_pct" type="number" min="0" max="90" step="0.5" value="${esc(s.team_parent_pct)}">`, '(% of the seller\'s commission)')}
            ${field('Business Development Manager gets', `<input class="input" name="team_grand_pct" type="number" min="0" max="90" step="0.5" value="${esc(s.team_grand_pct)}">`, '(% of the seller\'s commission)')}</div>
          <div class="grid-2" style="margin-top:12px">${field('Team Leaders per Business Development Manager', `<input class="input" name="team_limit_l1" type="number" min="0" value="${esc(s.team_limit_l1)}">`)}
            ${field('Sales Partners per Team Leader', `<input class="input" name="team_limit_l2" type="number" min="0" value="${esc(s.team_limit_l2)}">`)}</div>
          <p class="small muted" style="margin:10px 0 0" id="teamEx"></p></div>
        <div class="card" style="padding:16px"><h3 style="margin-bottom:6px">Commission and payouts</h3>
          <p class="small muted" style="margin:0 0 12px">Commission is pending when the customer pays. It is approved after the delivery, when the time for refunds is over.</p>
          <div class="grid-2">${field('Days for refunds', `<input class="input" name="refund_days" type="number" min="0" max="90" value="${esc(s.refund_days)}">`, '(after the delivery)')}
            ${field('Approved', sel('commission_approval', [['auto', 'By itself after those days'], ['admin', 'When an admin approves it']]))}</div>
          <div class="grid-2" style="margin-top:12px">${field('Payout days', sel('payout_days', [['15,last', '15th and last day of the month'], ['1,15', '1st and 15th of the month'], ['last', 'Last day of the month'], ['', 'Any day']]))}
            ${field('Share of an empty post', sel('empty_share', [['company', 'The company keeps it'], ['seller', 'The seller keeps it']]))}</div>
          <div class="grid-2" style="margin-top:12px">${field('Smallest payout', `<input class="input" name="payout_min" type="number" min="0" value="${esc(s.payout_min)}">`, '(0 = any amount)')}
            ${field('Largest payout', `<input class="input" name="payout_max" type="number" min="0" value="${esc(s.payout_max)}">`, '(0 = no limit)')}</div>
          <div class="grid-2" style="margin-top:12px">${field('Months renewals pay commission', `<input class="input" name="renewal_months" type="number" min="0" max="120" value="${esc(s.renewal_months)}">`, '(from the first payment, 0 = always)')}</div>
          <div class="grid-2" style="margin-top:12px">${field('Most commission of a sale, %', `<input class="input" name="comm_cap_first" type="number" min="0" max="100" step="0.5" value="${esc(s.comm_cap_first)}">`, '(of the price less your cost, 0 = no limit)')}
            ${field('Most commission of a renewal, %', `<input class="input" name="comm_cap_renew" type="number" min="0" max="100" step="0.5" value="${esc(s.comm_cap_renew)}">`, '(of the price less your cost, 0 = no limit)')}</div>
          <p class="small muted" style="margin:10px 0 0" id="capEx"></p>
          <p class="small muted" style="margin:10px 0 0">When the shares, limits or months change, the rules get a new number. Each order keeps the number it was made with.</p>
          <button type="button" class="btn sm ghost" id="polBtn" style="margin-top:10px">${icon('clock', 'sm')}See all commission rules</button></div>
        <div class="card" style="padding:16px"><h3 style="margin-bottom:10px">Paying an order</h3>
          <div class="grid-2">${field('Days to pay', `<input class="input" name="pay_days" type="number" min="2" max="30" required value="${esc(s.pay_days)}">`, '(after the customer orders)')}</div>
          <p class="small muted" style="margin:10px 0 0">Customers and agents see this on their pages. For new orders. A late order is not cancelled by itself: you decide.</p></div>
        <div class="card" id="remindSet" style="padding:16px"><h3 style="margin-bottom:10px">Payment reminders</h3>
          <div class="grid-2">${field('Remind customers', `<select class="select" name="remind_days">${[['', 'Off'], ['1', '1 day before'], ['3', '3 days before'], ['5', '5 days before'], ['7', '7 days before'], ['7,1', '7 days and 1 day before']].map(([k, t]) => `<option value="${k}" ${s.remind_days === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}
            ${field('Send by', `<select class="select" name="remind_by"><option value="both">Email and SMS</option><option value="email" ${s.remind_by === 'email' ? 'selected' : ''}>Email only</option></select>`)}</div>
          <p class="small muted" style="margin:10px 0 0">For plans paid every month or year. Each SMS uses your Dialog credit.</p><div id="remindAuto"></div></div>
        <div class="card" style="padding:16px"><h3 style="margin-bottom:10px">Chat auto-reply</h3>
          <div class="grid-2">${field('Send after (minutes)', `<input class="input" name="chat_auto_reply_mins" type="number" min="0" max="1440" value="${esc(s.chat_auto_reply_mins ?? '5')}">`, '(0 = off)')}</div>
          <div style="margin-top:12px">${field('Auto-reply message (EN / SI / TA)', `<textarea class="textarea" name="chat_auto_reply" maxlength="1000" style="min-height:110px">${esc(s.chat_auto_reply || '')}</textarea>`, '(sent once if no admin replies in time)')}</div></div>
        <div><button class="btn primary">Save settings</button></div></div></form>
      <div style="display:grid;gap:14px;align-self:start">
      <div class="card" id="mailCard"><div class="card-title"><h3>Email</h3><span id="mailBadge"></span></div><div id="mailBody"><div class="skel" style="height:60px"></div></div></div>
      <div class="card" id="smsCard"><div class="card-title"><h3>SMS</h3><span id="smsBadge"></span></div><div id="smsBody"><div class="skel" style="height:60px"></div></div></div>
      <div class="card"><div class="card-title"><h3>Robot check</h3>${settings.robot_key ? `<span class="badge ok">${icon('check', 'sm')}On</span>` : '<span class="badge">Off</span>'}</div>
        <p class="small muted" style="margin:0">${settings.robot_key ? 'People confirm that they are not a robot when they sign in, apply as an agent, forget their password or order.' : 'Stops robots from trying passwords, using up your SMS money and sending false orders.'}</p>
        ${settings.robot_key ? '' : `<details class="small" style="margin-top:8px"><summary style="cursor:pointer;font-weight:700">How to turn it on (free)</summary>
          <ol style="margin:8px 0 0;padding-left:18px;line-height:1.7">
            <li>Make a free account at <b>dash.cloudflare.com</b> and open <b>Turnstile</b>.</li>
            <li>Add a widget: any name, hostname <b>${esc(location.hostname)}</b>, mode <b>Managed</b>. Copy the Site Key and the Secret Key.</li>
            <li>Vercel &rarr; this project &rarr; Settings &rarr; Environment Variables: add <code>TURNSTILE_SITE_KEY</code> and <code>TURNSTILE_SECRET_KEY</code>.</li>
            <li>Redeploy (Deployments &rarr; &hellip; &rarr; Redeploy). This card then shows <b>On</b>. To turn it off, delete the two keys and redeploy.</li>
          </ol></details>`}</div>
      <div class="card" id="admins"><div class="card-title"><h3>Office accounts</h3><button type="button" class="btn sm brand" id="addAdmin">${icon('plus', 'sm')}Add account</button></div>
        <p class="small muted" style="margin:0 0 10px">People who can sign in to this admin panel, each with their own email and password. An admin can do everything. A finance account only pays the agents and checks the payments for dealer packages.</p>
        <div id="adminList"><div class="skel" style="height:60px"></div></div></div>
      <form class="card" id="wkf"><div class="card-title"><h3>Websites we made</h3><button type="button" class="btn sm ghost" id="wkAdd">${icon('plus', 'sm')}Add website</button></div>
        <p class="small muted" style="margin:0 0 14px">Customers see these with a link on the page they open from an agent. Ask the owner first. Without a photo, a small picture is shown.</p>
        <div id="wkList" class="stack"></div><div class="form-error" id="wkErr" hidden></div><button class="btn primary" id="wkSave" style="margin-top:14px">Save websites</button></form>
      <form class="card" id="qf" hidden><div class="card-title"><h3>Checkout questions</h3><button type="button" class="btn sm ghost" id="qAdd">${icon('plus', 'sm')}Add question</button></div>
        <p class="small muted" style="margin:0 0 14px">Customers tap an answer or type their own. You see the answers in the order.</p>
        <div id="qList"></div><button class="btn primary" style="margin-top:14px">Save questions</button></form>
      ${passwordForm}</div></div>`;
    // Email: is Gmail connected? If not, the steps to connect it.
    mailInfo = null;
    getMail().then((mi) => {
      $('#mailBadge').innerHTML = mi.configured ? `<span class="badge ok">${icon('check', 'sm')}On</span>` : '<span class="badge">Off</span>';
      const sends = '<ul class="small muted" style="margin:8px 0 12px;padding-left:18px;line-height:1.7"><li>New agents and admins: a welcome email with a link to set their password</li><li>"Forgot password?" on the sign-in page</li><li>Customers: order received, payment confirmed, delivered, cancelled, and a reminder before the next payment of a plan</li></ul>';
      $('#mailBody').innerHTML = mi.configured
        ? `<p class="small" style="margin:0">Sending from <b>${esc(mi.from)}</b>. Links in emails open <b>${esc(mi.site_url)}</b>.</p>${sends}<p class="small muted" style="margin:0">To email one agent, press <b>Send</b> next to their name in Agents.</p>`
        : `<p class="small" style="margin:0 0 6px">Emails are off. Connect a Gmail account to send:</p>${sends}
          <details class="small"><summary style="cursor:pointer;font-weight:700">How to connect Gmail</summary>
          <ol style="margin:8px 0 0;padding-left:18px;line-height:1.7">
            <li>In your Google account, turn on <b>2-Step Verification</b>.</li>
            <li>Open <b>myaccount.google.com/apppasswords</b>, make an App password (name it "Shop"), copy the 16 letters.</li>
            <li>Vercel &rarr; this project &rarr; Settings &rarr; Environment Variables: add <code>GMAIL_USER</code> (your Gmail address) and <code>GMAIL_APP_PASSWORD</code> (the 16 letters).</li>
            <li>Redeploy (Deployments &rarr; &hellip; &rarr; Redeploy). This card then shows <b>On</b>.</li>
          </ol></details>`;
    });

    // Reminders go out by themselves only when CRON_SECRET is set.
    api('/api/admin/subs').then(({ remind: r }) => {
      if (!$('#remindAuto')) return;
      $('#remindAuto').innerHTML = r.auto ? `<p class="small muted" style="margin:6px 0 0">They go out by themselves every morning, about 9.</p>`
        : `<div class="notice warn" style="margin-top:10px">${icon('alert')}<div>They do not go out by themselves yet. Until then, press <b>Send now</b> in <a href="#renewals">Renewals</a>.
          <details class="small" style="margin-top:4px"><summary style="cursor:pointer;font-weight:700">How to turn it on</summary><ol style="margin:8px 0 0;padding-left:18px;line-height:1.7">
            <li>Vercel &rarr; this project &rarr; Settings &rarr; Environment Variables: add <code>CRON_SECRET</code>. Type 16 or more random letters and numbers. You never need it again.</li>
            <li>Redeploy (Deployments &rarr; &hellip; &rarr; Redeploy). This message then goes away.</li></ol></details></div></div>`;
    }).catch(() => {});

    // SMS: is Dialog connected? If not, the steps to connect it.
    api('/api/admin/sms').then((st) => {
      if (!$('#smsBody')) return;
      $('#smsBadge').innerHTML = st.configured ? `<span class="badge ok">${icon('check', 'sm')}On</span>` : '<span class="badge">Off</span>';
      $('#smsBody').innerHTML = st.configured
        ? `<p class="small" style="margin:0 0 12px">Sent by Dialog as <b>${esc(st.from)}</b>.</p>
          <ul class="small muted" style="margin:0 0 12px;padding-left:18px;line-height:1.7"><li>New agents: a code to confirm their mobile number, and their sign-in details when approved</li><li>Customers: order confirmed, when you confirm the payment, with the link to their order, and a reminder before the next payment of a plan</li></ul>
          <p class="small muted" style="margin:0">To text one agent, press <b>Send</b> next to their name in Agents.</p>`
        : `<p class="small" style="margin:0 0 6px">SMS is off, so new agents are not asked for a phone code and customers get no order SMS.</p>
          <details class="small"><summary style="cursor:pointer;font-weight:700">How to connect Dialog eSMS</summary>
          <ol style="margin:8px 0 0;padding-left:18px;line-height:1.7">
            <li>Sign in at <b>e-sms.dialog.lk</b>. Copy your URL message key and your registered sender name (mask).</li>
            <li>Vercel &rarr; this project &rarr; Settings &rarr; Environment Variables: add <code>DIALOG_ESMS_KEY</code> (the key) and <code>DIALOG_ESMS_MASK</code> (the sender name, with the same capital letters).</li>
            <li>Redeploy (Deployments &rarr; &hellip; &rarr; Redeploy). This card then shows <b>On</b>.</li>
          </ol></details>`;
    }).catch(() => { if ($('#smsBody')) $('#smsBody').innerHTML = '<p class="small muted" style="margin:0">Could not load. Refresh the page.</p>'; });

    // Websites we made: the name, the link and a photo of each.
    let works = JSON.parse(s.works || '[]');
    const readWorks = () => { works = $$('.wk', view).map((r, i) => ({ name: $('[data-wn]', r).value.trim(), url: $('[data-wu]', r).value.trim(), photo: works[i].photo })); };
    const drawWorks = () => {
      $('#wkList').innerHTML = works.map((w, i) => `<div class="wk"><label class="wk-pic">${w.photo ? `<img src="${esc(w.photo)}" alt="">` : `${icon('image')}<small>Photo</small>`}<input type="file" accept="image/*" data-wp="${i}" aria-label="Photo of the website" hidden></label>
        <div><input class="input" data-wn maxlength="60" placeholder="Name, e.g. Silva Tours" aria-label="Name of the website" value="${esc(w.name)}"><input class="input" data-wu maxlength="300" inputmode="url" placeholder="Link, e.g. www.silvatours.lk" aria-label="Link" value="${esc(w.url)}"></div>
        <button type="button" class="btn sm ghost" data-wx="${i}" aria-label="Remove">${icon('trash', 'sm')}</button></div>`).join('') || '<p class="muted small" style="margin:0">Nothing yet. Customers do not see this part until you add a website.</p>';
    };
    drawWorks();
    $('#wkAdd').onclick = () => { if (works.length >= 12) return void toast('You can show at most 12 websites', 'error'); readWorks(); works.push({ name: '', url: '', photo: '' }); drawWorks(); $$('[data-wn]', view).pop().focus(); };
    $('#wkList').addEventListener('click', (e) => { const b = e.target.closest('[data-wx]'); if (b) { readWorks(); works.splice(Number(b.dataset.wx), 1); drawWorks(); } });
    $('#wkList').addEventListener('change', async (e) => {
      if (e.target.dataset.wp === undefined || !e.target.files[0]) return;
      const w = (readWorks(), works[Number(e.target.dataset.wp)]);
      try { w.photo = (await api('/api/admin/upload', { method: 'POST', body: { data: await TN.resizeImage(e.target.files[0], 1200) } })).url; readWorks(); drawWorks(); } catch (ex) { toast(ex.message, 'error'); }
    });
    $('#wkf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#wkErr'); err.hidden = true; readWorks(); TN.setBusy($('#wkSave'), true, 'Saving');
      try { works = (await api('/api/admin/works', { method: 'PUT', body: { works } })).works; drawWorks(); toast('Saved'); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      TN.setBusy($('#wkSave'), false);
    });
    // Checkout questions. Answers are typed with a comma between them.
    const qRow = (x) => `<div class="qe">${field('Question', `<input class="input" data-q maxlength="120" value="${esc(x.q)}">`)}
      ${field('Answers to tap', `<input class="input" data-a maxlength="500" value="${esc(x.answers.join(', '))}" placeholder="Yes, No">`, '(comma between them, or empty)')}
      <div class="qe-foot"><label class="check"><input type="checkbox" data-must ${x.must ? 'checked' : ''}> Must be answered</label>
        <button type="button" class="btn sm ghost icon-btn" data-qrm aria-label="Remove question" title="Remove">${icon('trash', 'sm')}</button></div></div>`;
    const drawQuestions = (list) => { $('#qList').innerHTML = list.map(qRow).join(''); };
    drawQuestions(JSON.parse(s.questions || '[]'));
    $('#qAdd').onclick = () => {
      if ($$('.qe', view).length >= 6) { toast('You can ask at most 6 questions', 'error'); return; }
      $('#qList').insertAdjacentHTML('beforeend', qRow({ q: '', answers: [], must: false }));
      $('.qe:last-child [data-q]', view).focus();
    };
    $('#qList').addEventListener('click', (e) => { const b = e.target.closest('[data-qrm]'); if (b) b.closest('.qe').remove(); });
    $('#qf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#qf > .btn.primary');
      TN.setBusy(btn, true, 'Saving');
      try {
        const list = $$('.qe', view).map((el) => ({ q: $('[data-q]', el).value.trim(), answers: $('[data-a]', el).value.split(',').map((a) => a.trim()).filter(Boolean), must: $('[data-must]', el).checked }));
        drawQuestions((await api('/api/admin/questions', { method: 'PUT', body: { questions: list } })).questions);
        toast('Questions saved');
      } catch (ex) { toast(ex.message, 'error'); }
      TN.setBusy(btn, false);
    });

    // Admin accounts: list, add, edit (name, email, and a new password for someone else), remove.
    const loadAdmins = async () => {
      const list = await api('/api/admin/admins');
      $('#adminList').innerHTML = `<div class="list-rows">${list.map((x) => `<div><span class="avatar">${esc(TN.initials(x.name))}</span>
          <div style="flex:1;min-width:0"><b>${esc(x.name)}</b>${x.me ? ' <span class="badge brand">You</span>' : ''}${x.role === 'finance' ? ' <span class="badge info">Finance</span>' : ''}<div class="small muted" style="overflow-wrap:anywhere">${esc(x.email)}</div></div>
          <button type="button" class="btn sm ghost" data-ed="${x.id}">${icon('edit', 'sm')}Edit</button>
          ${x.me ? '' : `<button type="button" class="btn sm ghost icon-btn" data-rm="${x.id}" aria-label="Remove ${esc(x.name)}" title="Remove">${icon('trash', 'sm')}</button>`}</div>`).join('')}</div>`;
      return list;
    };
    let admins = await loadAdmins().catch(() => []);
    const adminForm = async (x) => {
      const me = x && x.me;
      const mi = await getMail();
      const m = TN.modal({
        title: x ? `Edit ${x.name}` : 'Add account',
        body: `<form class="form-grid" id="adf">
          ${field('Full name', `<input class="input" name="name" value="${esc(x ? x.name : '')}" required>`)}
          ${field('Email', `<input class="input" name="email" type="email" value="${esc(x ? x.email : '')}" autocomplete="off" required>`, '(used to sign in)')}
          ${me ? '' : `<div class="field"><span>What this person can do</span>
            <label class="pick"><input type="radio" name="role" value="finance" ${x && x.role === 'finance' ? 'checked' : ''}><span><b>Finance</b><small>Only the money: payouts, bank details, the ledger and payments for dealer packages. Cannot approve commission, or see customers, orders or settings.</small></span></label>
            <label class="pick"><input type="radio" name="role" value="admin" ${x && x.role === 'admin' ? 'checked' : ''}><span><b>Admin</b><small>Everything in this panel</small></span></label></div>`}
          ${me ? '<p class="small muted" style="margin:0">Change your own password in "Your password" on the Settings page.</p>'
            : x ? `${field('Set new password', '<input class="input" id="apw" type="text" minlength="8" autocomplete="new-password" placeholder="Leave empty to keep current">')}
              ${mi.configured ? `<div><button type="button" class="btn sm ghost" id="adlink">${icon('mail', 'sm')}Email a set-password link</button></div>` : ''}`
              : inviteFields(mi, 'them')}
          <div class="form-error" id="aderr" hidden></div><button hidden></button></form>`,
        foot: `<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="adsave">${x ? 'Save' : 'Create account'}</button>`,
      });
      const f = $('#adf', m.el);
      if (!x && !mi.configured) {
        const rnd = new Uint8Array(9); crypto.getRandomValues(rnd);
        $('#apw', m.el).value = Array.from(rnd, (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
      }
      const save = async () => {
        const err = $('#aderr', m.el); err.hidden = true;
        const body = { name: f.name.value.trim(), email: f.email.value.trim() };
        if (!me) body.role = f.role.value;
        if (!me && !body.role) { err.textContent = 'Choose what this person can do'; err.hidden = false; return; }
        const pw = $('#apw', m.el);
        if (pw && pw.value) body.password = pw.value;
        if (!x) body.send_invite = $('#inv', m.el) ? $('#inv', m.el).checked : false;
        const btn = $('#adsave', m.el);
        TN.setBusy(btn, true, 'Saving');
        try {
          const r = await api(x ? `/api/admin/admins/${x.id}` : '/api/admin/admins', { method: x ? 'PUT' : 'POST', body });
          if (x) toast('Saved'); else createdToast('Account', r, body.email);
          m.close(); admins = await loadAdmins();
          if (me && user) { user.name = body.name; user.email = body.email; }
        } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
      };
      f.addEventListener('submit', (e) => { e.preventDefault(); save(); });
      $('#adsave', m.el).onclick = save;
      if ($('#adlink', m.el)) $('#adlink', m.el).onclick = (ev) => sendLink(x.id, ev.currentTarget);
    };
    $('#polBtn').onclick = () => policyWindow();
    $('#addAdmin').onclick = () => adminForm(null);
    $('#adminList').addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-ed]');
      if (ed) { adminForm(admins.find((x) => x.id === Number(ed.dataset.ed))); return; }
      const rm = e.target.closest('[data-rm]');
      if (!rm) return;
      const x = admins.find((y) => y.id === Number(rm.dataset.rm));
      if (!(await TN.confirmBox(`Remove ${x.name} (${x.email})? They will no longer be able to sign in to the admin panel.`, { okText: 'Remove account', danger: true }))) return;
      try { await api(`/api/admin/admins/${x.id}`, { method: 'DELETE' }); toast('Account removed'); admins = await loadAdmins(); }
      catch (ex) { toast(ex.message, 'error'); }
    });
    $('#pickTheme').onclick = () => {
      const before = $('#palInput').value;
      let picked = before;
      const m = TN.modal({
        title: 'Choose colour theme',
        body: `<p class="small muted" style="margin:0 0 14px">Pick a colour palette to preview it across the site. Click <b>Save settings</b> afterwards to keep it.</p>
          <div class="palette-grid" id="palModalGrid">${PALETTE_LIST.map(([k, label, a, b, c]) => `<label class="pal-opt">
            <input type="radio" name="mpal" value="${k}" ${before === k ? 'checked' : ''}>
            <span class="pal-sw"><i style="background:${a}"></i><i style="background:${b}"></i><i style="background:${c}"></i></span><b>${esc(label)}</b></label>`).join('')}</div>`,
        foot: '<button type="button" class="btn ghost" id="palCancel">Cancel</button><button type="button" class="btn primary" id="palApply">Apply theme</button>',
      });
      $('#palModalGrid', m.el).addEventListener('change', (e) => {
        if (e.target.name === 'mpal') { picked = e.target.value; TN.applyPalette(picked); }
      });
      $('#palCancel', m.el).onclick = () => { TN.applyPalette(before); m.close(); };
      $('#palApply', m.el).onclick = () => {
        const pal = PALETTE_LIST.find(([k]) => k === picked) || PALETTE_LIST[0];
        $('#palInput').value = pal[0];
        $('#palPreview').innerHTML = palSummary(pal);
        TN.applyPalette(pal[0]);
        m.close();
      };
    };
    const teamExample = () => {
      const f = $('#sf');
      const p1 = Math.max(0, Number(f.team_parent_pct.value) || 0);
      const p2 = Math.max(0, Number(f.team_grand_pct.value) || 0);
      const c = 1000;
      const r = (pct) => money(Math.round((c * pct) / 100));
      $('#teamEx').innerHTML = p1 + p2 > 90 ? '<span style="color:var(--bad)">The two shares together can be at most 90%.</span>'
        : f.empty_share.value !== 'seller' ? `Example, a sale with ${money(c)} commission:<br>&bull; Sales Partner sells: seller ${r(100 - p1 - p2)}, Team Leader ${r(p1)}, manager ${r(p2)}.<br>&bull; Team Leader sells: seller ${r(100 - p1 - p2)}, manager ${r(p2)}, company ${r(p1)}.<br>&bull; Manager sells: seller ${r(100 - p1 - p2)}, company ${r(p1 + p2)}.<br>An agent who really helped can get the company's part: open the order and press Give it to a helper.`
        : `Example, a sale with ${money(c)} commission:<br>&bull; Team Leader sells: seller ${r(100 - p1)}, their leader ${r(p1)}.<br>&bull; Sales Partner sells: seller ${r(100 - p1 - p2)}, their leader ${r(p1)}, top leader ${r(p2)}.`;
    };
    $('#sf').addEventListener('input', teamExample);
    teamExample();
    const capExample = () => {
      const [a, b] = ['comm_cap_first', 'comm_cap_renew'].map((k) => Number($('#sf')[k].value) || 0);
      const line = (pct, what) => (pct ? `${what} pays at most ${money(Math.floor(6000 * pct / 100))}` : `${what} has no limit`);
      $('#capEx').textContent = `Price ${money(10000)}, your cost ${money(4000)}: a sale ${line(a, '').trim()}, a renewal ${line(b, '').trim()}. Orders that are already made keep their commission.`;
    };
    $('#sf').addEventListener('input', capExample);
    capExample();
    $('#sf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const body = Object.fromEntries(['store_name', 'currency', 'tagline', 'whatsapp', 'hotline', 'company', 'address', 'contact_phone', 'bank_details',
        'team_parent_pct', 'team_grand_pct', 'team_limit_l1', 'team_limit_l2',
        'refund_days', 'commission_approval', 'payout_days', 'empty_share', 'payout_min', 'payout_max', 'renewal_months', 'comm_cap_first', 'comm_cap_renew', 'remind_days', 'remind_by', 'pay_days', 'chat_auto_reply_mins', 'chat_auto_reply'].map((k) => [k, f[k].value]));
      body.palette = f.palette.value;
      try { await api('/api/admin/settings', { method: 'PUT', body }); smsInfo = null; loadCaps().catch(() => {}); toast('Settings saved'); TN.setCurrency(body.currency); TN.applyPalette(body.palette); savedPalette = body.palette; settings = { ...settings, ...body }; }
      catch (ex) { toast(ex.message, 'error'); }
    });
    wirePassword();
  }
})();
