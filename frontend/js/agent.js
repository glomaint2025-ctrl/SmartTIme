/* Agent dashboard: earnings, products (price + commission), orders, payouts, profile. */
(async function () {
  'use strict';
  const { icon, esc, $, $$, money, api, toast } = TN;
  const auth = await TN.requireRole('agent');
  if (!auth) return;
  const { settings } = auth;
  let user = auth.user;

  if (user.status !== 'active') {
    document.body.innerHTML = `<div class="wrap" style="max-width:560px;padding-top:12vh"><div class="success" style="text-align:left">
      <div class="tick" style="margin:0 0 18px;background:var(--warn-soft);color:var(--warn)">${icon('clock')}</div>
      <h1 style="font-size:2rem">Your account is waiting for approval</h1>
      <p class="muted">Hi ${esc(user.name)}, thanks for registering. Our team will review your account soon. Once approved, you'll see your prices, commission and personal link here.</p>
      <div class="row wrap-row"><button class="btn primary" onclick="location.reload()">${icon('refresh', 'sm')}Check again</button>
      <button class="btn ghost" id="lo">Sign out</button></div></div></div>`;
    $('#lo').onclick = async () => { await api('/api/auth/logout', { method: 'POST', body: {} }); location.href = '/login'; };
    return;
  }

  const refLink = (pid) => `${location.origin}${pid ? `/product?id=${pid}&` : '/?'}ref=${encodeURIComponent(user.agent_code)}`;
  const waLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
  const cost = (p) => (p.billing === 'ask' ? TN.ASK_PRICE : `${money(p.price)}${p.billing === 'month' || p.billing === 'year' ? ` every ${p.billing}` : ''}`);
  const setupLine = (p) => (p.setup_fee ? `<small class="setup-line">${TN.setupNote(p)}</small>` : '');
  const rateLabel = (p) => (p.setup_fee ? 'With the setup fee' : p.commission_type === 'percent' ? `${+Number(p.commission_value).toFixed(2)}% of price` : 'Fixed per sale');
  const commissionState = (o) => (o.status === 'cancelled' ? '<span class="badge bad">None</span>' : o.status === 'refunded' ? '<span class="badge bad">Taken back</span>'
    : o.approved ? '<span class="badge ok">Earned</span>' : o.checking && o.status !== 'awaiting_payment' ? '<span class="badge info">Office is checking</span>' : o.status === 'awaiting_payment' ? '<span class="badge">Not paid yet</span>' : '<span class="badge warn">Pending</span>');
  const canHaveTeam = (user.level || 1) < 3;
  const { LEVEL_NAME } = TN;
  const UNDER = LEVEL_NAME[(user.level || 1) + 1]; // who is directly in this agent's team
  // Who an order came from, for team sales.
  const fromLabel = (o) => (o.role === 'seller' ? '' : o.helper ? `<span class="badge brand">${icon('users', 'sm')}You helped</span>` : `<span class="badge brand">${icon('users', 'sm')}Team sale</span>`);
  // The customer of an own sale. For a team sale only the seller is known here.
  const orderWho = (o) => (o.role === 'seller' ? esc(o.customer_name) : `Sold by ${esc(o.seller_name || 'your team')}`);
  // Who got what from one order's commission: the seller, their leader, the top leader ("You" for this agent).
  const SPLIT_ROLE = { seller: 'sold it', parent: 'leader', grandparent: 'top leader', helper: 'helped' };
  // Plans paid every month or year: what the agent gets for each next payment.
  const renewLine = (p) => (p.renew_share ? `<small class="renew-line">${p.billing === 'year' ? `Then ${money(p.renew_share)} every year` : `Then ${money(p.renew_share)} every month`}</small>` : '');
  const splitLine = (o) => (o.split && o.split.length > 1 ? `<div class="split-line" title="How this order's commission was shared">
      ${o.split.map((s) => `<span class="${s.me ? 'me' : ''}">${s.me ? 'You' : esc(s.name.split(' ')[0])} <i>${SPLIT_ROLE[s.role] || s.role}</i> <b>${money(s.amount)}</b></span>`).join('')}</div>` : '');

  const nav = [
    { key: 'overview', label: 'Overview', icon: 'home', title: `Hi, ${user.name.split(' ')[0]}` },
    { key: 'products', label: 'Products', icon: 'tag', title: 'Products & commission' },
    { key: 'share', label: 'Share', icon: 'share', title: 'Share & invite' },
    { key: 'orders', label: 'My orders', short: 'Orders', icon: 'receipt' },
    { key: 'leads', label: 'Customers', icon: 'briefcase', title: 'My customers' },
    { key: 'messages', label: 'Messages', icon: 'chat' },
  ];
  if (canHaveTeam) nav.push({ key: 'team', label: 'My team', short: 'Team', icon: 'users' });
  nav.push({ key: 'training', label: 'Training', icon: 'book', title: 'Training and marketing' }, { key: 'payouts', label: 'Wallet', icon: 'wallet' }, { key: 'profile', label: 'Profile', icon: 'user' });

  // The bell. Each part of a line is a text of its own, so it can be translated.
  let matTab = 'training'; // the open tab of the training page
  let showOrder = ''; // the order to show when the orders page opens
  let openAddMember = false; // set by quick "Add member" button on Overview
  const BELL = {
    order: ['receipt', 'brand', 'orders', (x) => `New order ${x.order}`], slip: ['bank', 'warn', 'orders', (x) => `Payment slip sent for ${x.order}`],
    paid: ['wallet', 'ok', 'orders', (x) => `Payment confirmed for ${x.order}`], renewal: ['refresh', 'ok', 'orders', () => 'A customer paid for their plan again'], delivered: ['check', 'ok', 'orders', (x) => `Order ${x.order} is delivered`],
    cancelled: ['x', 'bad', 'orders', (x) => `Order ${x.order} is cancelled`], message: ['chat', 'info', 'messages', (x) => `Message from ${x.who}`],
    payout: ['wallet', 'accent', 'payouts', () => 'We paid your commission'], approve: ['check', 'ok', 'payouts', (x) => `Commission approved for ${x.order}`],
    reverse: ['refresh', 'bad', 'payouts', (x) => `Commission taken back for ${x.order}`], team: ['users', 'info', canHaveTeam ? 'team' : 'overview', () => 'New person in your team'],
    training: ['book', 'brand', 'training', () => 'New training lesson'], marketing: ['image', 'brand', 'training', () => 'New marketing file'],
    lead_accept: ['briefcase', 'ok', 'leads', () => 'The office accepted your customer'], lead_extend: ['briefcase', 'ok', 'leads', () => 'You got more days for a customer'],
    lead_transfer: ['briefcase', 'brand', 'leads', () => 'The office gave you a customer'], lead_lost: ['briefcase', 'warn', 'leads', () => 'The office closed a customer'], lead_answer: ['briefcase', 'info', 'leads', () => 'The office answered your request'],
    check_kept: ['check', 'ok', 'orders', (x) => `The office checked ${x.order}. The sale is yours.`], check_moved: ['refresh', 'warn', 'payouts', (x) => `The office gave the sale ${x.order} to another agent`], check_got: ['wallet', 'ok', 'orders', (x) => `The office gave you the sale ${x.order}`],
    helped: ['wallet', 'ok', 'payouts', (x) => `You get a share for helping with ${x.order}`],
    device: ['shield', 'warn', 'profile', () => 'Your account was opened on a new device'], wrong: ['shield', 'bad', 'profile', () => 'Many wrong passwords for your account'],
  };
  async function bellItems() {
    const { wait: w, feed } = await api('/api/agent/notifications');
    shell.setBadge('messages', w.unread);
    const todo = [];
    if (w.unread) todo.push({ icon: 'chat', tone: 'info', label: w.unread === 1 ? '1 unread message' : `${w.unread} unread messages`, href: '#messages' });
    shell.setBadge('leads', w.lead_follow);
    if (w.lead_ending) todo.push({ icon: 'clock', tone: 'warn', label: w.lead_ending === 1 ? '1 customer: the days end soon' : `${w.lead_ending} customers: the days end soon`, sub: 'Follow up now', href: '#leads' });
    if (w.lead_meet) todo.push({ icon: 'calendar', tone: 'brand', label: w.lead_meet === 1 ? '1 meeting today' : `${w.lead_meet} meetings today`, href: '#leads' });
    if (w.lead_follow) todo.push({ icon: 'phone', tone: 'info', label: w.lead_follow === 1 ? '1 customer to follow up' : `${w.lead_follow} customers to follow up`, href: '#leads' });
    if (w.unpaid) todo.push({ icon: 'clock', tone: 'warn', label: w.unpaid === 1 ? '1 order without a payment slip' : `${w.unpaid} orders without a payment slip`, sub: 'Remind your customer to pay', href: '#orders' });
    return { todo, feed: feed.map((x) => {
      const [ic, tone, page, text] = BELL[x.kind];
      return { icon: ic, tone, t: x.t, href: `#${page}`, label: text(x),
        sub: [x.kind !== 'message' && x.who, x.what, x.share && `Your share ${money(x.share)}`, x.seller && `Sold by ${x.seller}`, x.amount && money(x.amount), x.method,
          x.parent && `under ${x.parent}`, x.pending && 'Waiting for approval', x.kind === 'wrong' && `${x.n} tries`, x.place].filter(Boolean),
        go: x.order && page === 'orders' ? () => { showOrder = x.order; if (location.hash === '#orders') shell.refresh(); else location.hash = 'orders'; }
          : page === 'training' ? () => { matTab = x.kind; if (location.hash === '#training') shell.refresh(); else location.hash = 'training'; } : null };
    }) };
  }

  const shell = TN.shell({
    user, settings, roleLabel: `${LEVEL_NAME[user.level || 1]} · ${user.agent_code}`, subtitle: 'Agent dashboard',
    promo: canHaveTeam
      ? `<div class="pi">${icon('users')}</div><b>Your team</b><p>Earn a share of every sale your team makes.</p><a href="#team" class="btn sm brand block">My team</a>`
      : `<div class="pi">${icon('link')}</div><b>Share and earn</b><p>Send product links with videos to your customers.</p><a href="#products" class="btn sm brand block">Products</a>`,
    nav, bell: bellItems,
    onRoute: (key, view) => ({ overview, products, share: shareView, orders, leads: (el) => leads.view(el), messages, team, training, payouts, profile }[key](view)),
  });

  // Customers somebody is talking to, before the order, and the meetings (leads.js).
  const leads = TN.leads.agent({ shell, team: canHaveTeam });

  // ------------------------------------------------------------ overview
  async function overview(view) {
    shell.actions(`<a href="/products" class="btn sm brand desktop-only">${icon('bag', 'sm')}Place an order</a>`);
    const [d, contactList] = await Promise.all([api('/api/agent/dashboard'), api('/api/messages/contacts').catch(() => [])]);
    const s = d.stats;
    const ups = contactList.filter((c) => ['store', 'leader', 'main'].includes(c.role));
    const series = TN.lastNDays(14, d.series, (r) => ({ a: r.c || 0 }));
    const maxTop = Math.max(1, ...d.top.map((t) => t.sales));
    const performanceChart = (rows) => {
      const data = rows.length ? rows : [{ label: 'Today', short: 'Today', a: 0 }];
      const values = data.map((r) => Math.max(0, Number(r.a) || 0));
      const max = Math.max(1, ...values);
      const magnitude = 10 ** Math.floor(Math.log10(max));
      const ceiling = [1, 2, 2.5, 5, 10].find((n) => n * magnitude >= max) * magnitude;
      const W = 640, H = 250, L = 50, R = 12, T = 18, B = 34;
      const x = (i) => L + (i * (W - L - R)) / Math.max(1, values.length - 1);
      const y = (v) => H - B - (v / ceiling) * (H - T - B);
      const points = values.map((v, i) => [x(i), y(v)]);
      let line = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
      for (let i = 0; i < points.length - 1; i++) {
        const p0 = points[i - 1] || points[i], p1 = points[i], p2 = points[i + 1], p3 = points[i + 2] || p2;
        const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
        const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
        line += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
      }
      const short = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(Math.round(n)));
      const grid = Array.from({ length: 5 }, (_, i) => {
        const value = ceiling * (1 - i / 4);
        const yy = T + (H - T - B) * (i / 4);
        return `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 8}" y="${yy + 4}" text-anchor="end">${short(value)}</text>`;
      }).join('');
      const labelIndexes = [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];
      const labels = labelIndexes.map((i) => `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(data[i].short || data[i].label)}</text>`).join('');
      const id = 'agent-performance-fill';
      return `<svg class="agent-performance-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Commission performance over the last 14 days">
        <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--brand)" stop-opacity=".3"/><stop offset="1" stop-color="var(--brand)" stop-opacity="0"/></linearGradient></defs>
        ${grid}${labels}<path d="${line} L${points[points.length - 1][0]},${H - B} L${points[0][0]},${H - B} Z" fill="url(#${id})"/>
        <path d="${line}" fill="none" stroke="var(--brand)" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
        ${points.map(([px, py], i) => `<circle cx="${px}" cy="${py}" r="4" fill="var(--surface)" stroke="var(--brand)" stroke-width="2.5"><title>${esc(data[i].label)}: ${esc(money(values[i]))}</title></circle>`).join('')}</svg>`;
    };

    const recentOrdersHtml = d.recent.length ? `<div class="list-rows">${d.recent.slice(0, 4).map((o) => `<div>
      <div style="flex:1;min-width:0"><b>${orderWho(o)}</b> ${fromLabel(o)}<div class="small muted">${esc(o.order_no)} &middot; ${TN.timeAgo(o.created_at)}${o.role !== 'seller' ? ` &middot; ${o.helper ? 'you helped with this sale' : o.role === 'parent' ? 'you are their leader' : 'you are their top leader'}` : ''}</div></div>
      <div style="text-align:right"><div class="comm"><b>+${money(o.my_share)}</b></div>${TN.statusPill(o.status)}</div></div>`).join('')}</div>`
      : `<div class="empty" style="padding:24px">${icon('receipt', 'lg')}<b style="margin-top:10px">No orders yet</b>Share your link below to get your first sale.</div>`;

    view.innerHTML = `
      <header class="agent-overview-head">
        <div><h2>Agent Dashboard</h2><p>Track your sales and earnings</p></div>
        <div class="agent-balance"><small>Available balance</small><b>${money(s.available)}</b></div>
      </header>
      <div class="row wrap-row agent-quick-actions" style="gap:8px;margin-bottom:14px">
        ${canHaveTeam ? `<button type="button" class="btn sm ghost" id="ovAddMem">${icon('plus', 'sm')}Add ${esc(UNDER)}</button>` : ''}
        <button type="button" class="btn sm ghost" id="ovShare">${icon('share', 'sm')}Share link</button>
      </div>
      <div class="stats agent-metrics">
        ${TN.statCard({ label: 'Total sales', value: money(s.delivered_sales), sub: `${s.delivered_orders} delivered order${s.delivered_orders === 1 ? '' : 's'}`, ic: 'bag', tone: 'info' })}
        ${TN.statCard({ label: 'Your commission', value: money(s.earned), sub: `${money(s.pending)} pending`, ic: 'wallet', tone: 'ok' })}
        ${canHaveTeam
          ? TN.statCard({ label: 'Team sales', value: money(d.team_sales), sub: `${d.team_size} in your team &middot; <a href="#team">View team</a>`, ic: 'users', tone: 'accent' })
          : TN.statCard({ label: 'Sales delivered', value: money(s.delivered_sales), sub: 'Value of your delivered orders', ic: 'chart', tone: 'brand' })}
        ${canHaveTeam
          ? TN.statCard({ label: `${UNDER}s`, value: String(d.team_size), sub: `${d.team_size} of ${d.team_limit} team spots`, ic: 'users', tone: 'warn' })
          : TN.statCard({ label: 'Pending commission', value: money(s.pending), sub: `${s.pending_orders} order${s.pending_orders === 1 ? '' : 's'} in progress`, ic: 'clock', tone: 'warn' })}
      </div>
      <div class="agent-overview-grid">
        <section class="card agent-performance"><div class="card-title"><h3>Your performance</h3><div class="legend"><span><i style="background:var(--brand)"></i>Commission</span></div></div>
          ${performanceChart(series)}</section>
        <section class="card agent-recent"><div class="card-title"><h3>Recent orders</h3><a href="#orders" class="link-arrow small">View all ${icon('arrowRight', 'sm')}</a></div>
          ${recentOrdersHtml}</section>
      </div>
      <div class="agent-secondary-grid">
        <div class="stack" style="min-width:0">
          ${ups.length ? `<div class="card"><div class="card-title"><h3>${ups.length > 1 ? 'Your leaders' : 'Need help?'}</h3><a href="#messages" class="link-arrow small">Messages ${icon('arrowRight', 'sm')}</a></div>
            <div class="list-rows">${ups.map((c) => `<div>${c.kind === 'store' ? `<span class="avatar msg-av store">${icon('store', 'sm')}</span>` : `<span class="avatar msg-av lv-${c.level}">${esc(TN.initials(c.name))}</span>`}
              <div style="flex:1;min-width:0"><b>${esc(c.name)}</b><div class="small muted">${c.role === 'store' ? 'The store (admin)' : c.role === 'leader' ? 'Your leader' : 'Your Business Development Manager'}${c.district ? ` &middot; ${esc(c.district)}` : ''}</div></div>
              ${c.phone ? `<a class="btn icon-btn sm ghost" href="tel:${esc(c.phone)}" aria-label="Call ${esc(c.name)}" title="Call">${icon('phoneCall', 'sm')}</a>` : ''}
              <button type="button" class="btn sm ${c.unread ? 'brand' : 'ghost'}" data-chat="${esc(c.key)}">${icon('chat', 'sm')}Message${c.unread ? ` (${c.unread})` : ''}</button></div>`).join('')}</div></div>` : ''}
          ${d.to_leaders && d.to_leaders.length ? `<div class="card"><div class="card-title"><h3>From your sales to your leaders</h3><a href="#orders" class="link-arrow small">Each order ${icon('arrowRight', 'sm')}</a></div>
            <p class="small muted" style="margin:0 0 10px">Part of the commission on every sale you make goes to the agents above you. It comes out of the commission, not the customer's price.</p>
            <div class="list-rows">${d.to_leaders.map((l) => `<div><span class="avatar" style="width:34px;height:34px;font-size:12px">${esc(TN.initials(l.name))}</span>
              <div style="flex:1;min-width:0"><b>${esc(l.name)}</b><div class="small muted">${l.role === 'parent' ? 'Your leader' : 'Your top leader'} &middot; from ${l.n} of your order${l.n === 1 ? '' : 's'}</div></div>
              <div style="text-align:right"><b class="tnum">${money(l.earned)}</b><div class="small muted">${l.pending ? `+ ${money(l.pending)} pending` : 'earned'}</div></div></div>`).join('')}</div>
            <div class="small" style="margin-top:10px">You kept <b>${money(s.earned - s.team_earned)}</b> from your sales.</div></div>` : ''}
          <div class="card ref-card">
            <h3 style="margin:0">Your personal link</h3>
            <p class="muted small" style="margin:0">Anyone who orders through this link is credited to you automatically for ${30} days.</p>
            <div class="ref-box"><code>${esc(refLink())}</code><button class="btn sm primary" data-copy="${esc(refLink())}">${icon('copy', 'sm')}Copy</button></div>
            <div class="row wrap-row">
              <a class="btn sm ghost" target="_blank" rel="noopener" href="${esc(waLink(`Software, websites and digital tools at ${settings.store_name}: ${refLink()}`))}">${icon('whatsapp', 'sm')}Share on WhatsApp</a>
              <a class="btn sm ghost" href="/products">${icon('bag', 'sm')}Order for a customer</a>
            </div>
          </div>
        </div>
        <div class="stack" style="min-width:0">
          <div class="card"><h3>Your best sellers</h3>
            ${d.top.length ? `<div class="list-rows">${d.top.map((t, i) => `<div><span class="rank">${i + 1}</span>
              <div style="flex:1;min-width:0"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.name)} <span class="muted small">&times;${t.qty}</span></div>
              <div class="progress" style="margin-top:6px"><i style="width:${Math.round(t.sales / maxTop * 100)}%"></i></div></div>
              <b class="tnum small">${money(t.sales)}</b></div>`).join('')}</div>` : '<p class="muted small">Your best-selling items will show here.</p>'}
          </div>
          <div class="card"><h3>How you earn</h3>
            <div class="list-rows small">
              <div>${icon('tag', 'sm')}<span>Each product shows your commission in <a href="#products" style="color:var(--brand);font-weight:600">Products</a>.</span></div>
              ${canHaveTeam ? `<div>${icon('users', 'sm')}<span>You also earn a share when people in <a href="#team" style="color:var(--brand);font-weight:600">your team</a> sell.</span></div>` : ''}
              <div>${icon('clock', 'sm')}<span>When your customer pays, the commission is <b>pending</b>.</span></div>
              <div>${icon('check', 'sm')}<span>${d.refund_days ? `${d.refund_days} days after the delivery it moves to your <b>balance</b>.` : 'After the delivery it moves to your <b>balance</b>.'}</span></div>
              <div>${icon('wallet', 'sm')}<span>We pay your balance to the bank account in your profile.</span></div>
            </div>
          </div>
        </div>
      </div>`;
    bindCopy(view);
    if ($('#ovAddMem')) $('#ovAddMem').onclick = () => { openAddMember = true; location.hash = 'team'; };
    if ($('#ovShare')) $('#ovShare').onclick = () => { location.hash = 'share'; };
    view.querySelectorAll("[data-chat]").forEach((b) => { b.onclick = () => goChat(b.dataset.chat); });
  }

  function bindCopy(root) {
    $$('[data-copy]', root).forEach((b) => { b.onclick = () => TN.copyText(b.dataset.copy); });
  }

  // ------------------------------------------------------------ share & invite hub
  async function shareView(view) {
    const prods = await api('/api/agent/products').catch(() => []);
    const storeUrl = refLink();
    const inviteRole = (user.level || 1) + 1;
    const inviteUrl = `${location.origin}/register?role=${inviteRole}&code=${encodeURIComponent(user.agent_code)}`;
    const nativeShare = async (title, text, url) => {
      if (navigator.share) {
        try { await navigator.share({ title, text, url }); return; } catch (ex) { if (ex && ex.name === 'AbortError') return; }
      }
      TN.copyText(url);
    };
    const tplFor = (p) => {
      const u = p ? refLink(p.id) : storeUrl;
      const name = p ? p.name : settings.store_name;
      return [
        { lang: 'English', text: p
          ? `Looking for ${name}? Check out the full details and pricing at ${settings.store_name}: ${u}`
          : `Explore Gloma software, business websites, and digital tools at ${settings.store_name}: ${u}` },
        { lang: 'සිංහල', text: p
          ? `${name} ගැන සම්පූර්ණ විස්තර සහ මිල ගණන් මෙතනින් බලන්න (${settings.store_name}): ${u}`
          : `ඔබේ ව්‍යාපාරයට අවශ්‍ය Gloma මෘදුකාංග, වෙබ් අඩවි සහ AI සේවා ${settings.store_name} වෙතින් ලබාගන්න: ${u}` },
      ];
    };

    view.innerHTML = `
      <section class="share-hero">
        <div class="share-hero-who">
          <span class="avatar lv-${user.level || 1} share-av">${esc(TN.initials(user.name))}</span>
          <div>
            <span class="share-pill">${esc(LEVEL_NAME[user.level || 1])}</span>
            <h2>${esc(user.name)}</h2>
            <p>${user.district ? `${esc(user.district)} &middot; ` : ''}${esc(settings.store_name)} Official Partner</p>
          </div>
        </div>
        <div class="share-code-box">
          <small>Your Agent Code</small>
          <div class="share-code-row">
            <strong>${esc(user.agent_code)}</strong>
            <button type="button" class="btn sm brand" data-copy="${esc(user.agent_code)}">${icon('copy', 'sm')}Copy code</button>
          </div>
        </div>
      </section>

      <div class="share-grid">
        <section class="card share-card">
          <div class="card-title"><h3>${icon('link', 'sm')}Customer Referral Link</h3><span class="badge ok">30-day tracking</span></div>
          <p class="small muted" style="margin:0 0 12px">Share your store link or pick a specific product. Any customer who orders through this link is automatically credited to you.</p>
          ${prods.length ? `<label class="field" style="margin-bottom:12px"><span>Link destination</span>
            <select class="select" id="shProd"><option value="">All products (Home page)</option>
              ${prods.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>` : ''}
          <div class="share-link-box"><code id="shUrl">${esc(storeUrl)}</code></div>
          <div class="share-acts">
            <button type="button" class="btn primary" id="shCopy">${icon('copy', 'sm')}Copy link</button>
            <a class="btn share-wa" id="shWa" target="_blank" rel="noopener" href="${esc(waLink(tplFor(null)[0].text))}">${icon('whatsapp', 'sm')}WhatsApp</a>
            <button type="button" class="btn ghost" id="shNative">${icon('share', 'sm')}More apps</button>
          </div>
        </section>

        ${canHaveTeam ? `<section class="card share-card">
          <div class="card-title"><h3>${icon('users', 'sm')}Invite a ${esc(UNDER)}</h3><span class="badge brand">Team link</span></div>
          <p class="small muted" style="margin:0 0 12px">Send this direct registration link to someone joining your team. Your code (<b>${esc(user.agent_code)}</b>) is pre-filled automatically.</p>
          <div class="share-link-box"><code>${esc(inviteUrl)}</code></div>
          <div class="share-acts">
            <button type="button" class="btn primary" data-copy="${esc(inviteUrl)}">${icon('copy', 'sm')}Copy invite</button>
            <a class="btn share-wa" target="_blank" rel="noopener" href="${esc(waLink(`Join my team as a ${UNDER} at ${settings.store_name}! Register here: ${inviteUrl}`))}">${icon('whatsapp', 'sm')}WhatsApp</a>
            <button type="button" class="btn ghost" id="shTeamNative">${icon('share', 'sm')}More apps</button>
          </div>
        </section>` : ''}
      </div>

      <section class="card share-card" style="margin-top:14px">
        <div class="card-title"><h3>${icon('image', 'sm')}Shareable Promo Designs</h3><span class="badge brand">Auto-personalized PNG</span></div>
        <p class="small muted" style="margin:0 0 14px">Pick a ready-made design with your name, phone number and agent code already on it. Download or share straight to WhatsApp Status &amp; Facebook.</p>
        <div class="poster-studio">
          <div class="poster-preview-wrap"><canvas id="shCanvas" width="1080" height="1080" aria-label="Promo design preview"></canvas></div>
          <div class="poster-controls">
            <div class="poster-thumbs" id="shDesigns">
              <button type="button" class="poster-opt active" data-tpl="partner"><i style="background:linear-gradient(135deg,#0a1d37,#e0b05a)"></i><span><b>Official Partner</b><small>All Gloma products</small></span></button>
              <button type="button" class="poster-opt" data-tpl="loan"><i style="background:linear-gradient(135deg,#063029,#34d399)"></i><span><b>Gloma Loan</b><small>Rs. 55,000 one-time</small></span></button>
              <button type="button" class="poster-opt" data-tpl="web"><i style="background:linear-gradient(135deg,#1b1748,#38bdf8)"></i><span><b>Business &amp; 3D Web</b><small>From Rs. 30,000</small></span></button>
              <button type="button" class="poster-opt" data-tpl="team"><i style="background:linear-gradient(135deg,#2a163d,#f59e0b)"></i><span><b>Join My Team</b><small>Recruit partners</small></span></button>
            </div>
            <div class="share-acts" style="margin-top:14px">
              <button type="button" class="btn primary" id="shDlPoster">${icon('download', 'sm')}Download PNG</button>
              <button type="button" class="btn share-wa" id="shSharePoster">${icon('share', 'sm')}Share Poster</button>
            </div>
          </div>
        </div>
      </section>

      <section class="card share-card" style="margin-top:14px">
        <div class="card-title"><h3>${icon('chat', 'sm')}Ready-to-send messages</h3><span class="small muted">1-tap copy or send</span></div>
        <div class="share-tpls" id="shTpls"></div>
      </section>`;

    const renderTpls = (p) => {
      const list = tplFor(p);
      $('#shTpls').innerHTML = list.map((t) => `<div class="share-tpl">
        <div class="share-tpl-head"><span class="badge">${esc(t.lang)}</span>
          <div class="row" style="gap:6px"><button type="button" class="btn sm ghost" data-copy="${esc(t.text)}">${icon('copy', 'sm')}Copy</button>
            <a class="btn sm share-wa" target="_blank" rel="noopener" href="${esc(waLink(t.text))}">${icon('whatsapp', 'sm')}Send</a></div></div>
        <p>${esc(t.text)}</p></div>`).join('');
      bindCopy($('#shTpls'));
    };

    let currentProd = null;
    const syncLink = () => {
      const url = currentProd ? refLink(currentProd.id) : storeUrl;
      $('#shUrl').textContent = url;
      $('#shWa').href = waLink(tplFor(currentProd)[0].text);
      renderTpls(currentProd);
    };
    if ($('#shProd')) $('#shProd').addEventListener('change', (e) => {
      currentProd = prods.find((x) => String(x.id) === e.target.value) || null;
      syncLink();
    });
    $('#shCopy').onclick = () => TN.copyText($('#shUrl').textContent);
    $('#shNative').onclick = () => nativeShare(currentProd ? currentProd.name : settings.store_name, tplFor(currentProd)[0].text, $('#shUrl').textContent);
    if ($('#shTeamNative')) $('#shTeamNative').onclick = () => nativeShare(`Join ${settings.store_name}`, `Join my team as a ${UNDER} at ${settings.store_name}!`, inviteUrl);
    bindCopy(view);
    renderTpls(null);

    // ---- Promo Poster Canvas Renderer (1080x1080 HD)
    const DESIGNS = {
      partner: { bg: ['#071323', '#0e2849', '#173d6b'], glow: 'rgba(224,176,90,0.22)', accent: '#e8b964', badge: 'OFFICIAL PARTNER',
        title: ['Smart Digital Solutions', 'For Your Business'], sub: 'Software, Websites & AI Tools by Gloma International',
        chips: ['Gloma Loan · Rs. 55,000', 'Websites · From Rs. 30,000', 'OnlineXco · Rs. 2,999/mo', 'GlomaMind AI'] },
      loan: { bg: ['#041f1c', '#093832', '#0f4f45'], glow: 'rgba(52,211,153,0.22)', accent: '#34d399', badge: 'GLOMA LOAN SYSTEM',
        title: ['Manage Your Daily', 'Loan Business Easily'], sub: 'Customers, loans & daily collections in one system',
        chips: ['Rs. 55,000 One-Time', 'No Monthly Fees', 'Fast Setup & Support', '100% Reliable'] },
      web: { bg: ['#0d102b', '#1b1d52', '#26296e'], glow: 'rgba(56,189,248,0.22)', accent: '#38bdf8', badge: 'BUSINESS WEBSITES',
        title: ['Modern Websites &', '3D Web Experiences'], sub: 'Mobile-friendly, fast & designed to grow your brand',
        chips: ['Normal Website · Rs. 30,000', '3D Website · Rs. 59,900', 'Mobile & PC Ready', '5–7 Days Delivery'] },
      team: { bg: ['#190d29', '#2b1647', '#3b1e5e'], glow: 'rgba(245,158,11,0.24)', accent: '#fbbf24', badge: 'EARN WITH SMARTTIME',
        title: ['Join My Sales Team', '& Earn Commission'], sub: 'Sell genuine Gloma software across Sri Lanka',
        chips: ['No Stock Needed', 'High Commissions', 'Free Training', 'Register at smarttime.lk'] },
    };
    const rrect = (ctx, x, y, w, h, r) => {
      ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    };
    let activeTpl = 'partner';
    const drawPoster = (key) => {
      const c = $('#shCanvas'); if (!c) return;
      const ctx = c.getContext('2d'), W = 1080, H = 1080, d = DESIGNS[key] || DESIGNS.partner;
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, d.bg[0]); g.addColorStop(0.55, d.bg[1]); g.addColorStop(1, d.bg[2]);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // Soft radial glow
      const rg = ctx.createRadialGradient(840, 220, 40, 840, 220, 460);
      rg.addColorStop(0, d.glow); rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
      // Subtle border frame
      ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 3;
      rrect(ctx, 36, 36, W - 72, H - 72, 36); ctx.stroke();
      // Top brand header
      ctx.fillStyle = d.accent; ctx.beginPath(); ctx.arc(104, 118, 26, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#071323'; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(92, 118); ctx.lineTo(101, 128); ctx.lineTo(118, 108); ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.font = '800 38px Figtree, system-ui, sans-serif';
      ctx.fillText(settings.store_name || 'SmartTime', 146, 131);
      // Badge pill
      ctx.font = '700 22px Figtree, system-ui, sans-serif';
      const bw = ctx.measureText(d.badge).width + 44;
      ctx.fillStyle = 'rgba(255,255,255,0.10)'; rrect(ctx, W - 80 - bw, 92, bw, 50, 25); ctx.fill();
      ctx.fillStyle = d.accent; ctx.fillText(d.badge, W - 80 - bw + 22, 125);
      // Headline
      ctx.fillStyle = '#ffffff'; ctx.font = '800 68px Figtree, system-ui, sans-serif';
      ctx.fillText(d.title[0], 80, 285); ctx.fillText(d.title[1], 80, 368);
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = '500 30px Figtree, system-ui, sans-serif';
      ctx.fillText(d.sub, 80, 434);
      // 2x2 Feature chips
      d.chips.forEach((txt, i) => {
        const col = i % 2, row = Math.floor(i / 2);
        const cx = 80 + col * 470, cy = 498 + row * 102;
        ctx.fillStyle = 'rgba(255,255,255,0.08)'; rrect(ctx, cx, cy, 446, 80, 20); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = d.accent; ctx.beginPath(); ctx.arc(cx + 34, cy + 40, 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.font = '700 26px Figtree, system-ui, sans-serif';
        ctx.fillText(txt, cx + 58, cy + 49);
      });
      // Bottom personalized agent card
      ctx.fillStyle = 'rgba(7,19,35,0.78)'; rrect(ctx, 76, 760, W - 152, 236, 28); ctx.fill();
      ctx.strokeStyle = d.accent; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = '600 22px Figtree, system-ui, sans-serif';
      ctx.fillText((LEVEL_NAME[user.level || 1] || 'Official Agent').toUpperCase(), 116, 816);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 42px Figtree, system-ui, sans-serif';
      ctx.fillText(user.name, 116, 870);
      ctx.fillStyle = 'rgba(255,255,255,0.82)'; ctx.font = '600 28px Figtree, system-ui, sans-serif';
      ctx.fillText(`${user.phone || ''}${user.district ? `  ·  ${user.district}` : ''}`, 116, 918);
      ctx.fillStyle = d.accent; ctx.font = '700 26px Figtree, system-ui, sans-serif';
      ctx.fillText(location.host || 'smarttime.lk', 116, 964);
      // Agent Code pill on right side of bottom card
      ctx.fillStyle = d.accent; rrect(ctx, W - 370, 825, 254, 106, 20); ctx.fill();
      ctx.fillStyle = '#0a1628'; ctx.font = '700 20px Figtree, system-ui, sans-serif';
      ctx.fillText('AGENT CODE', W - 344, 864);
      ctx.font = '800 34px ui-monospace, Menlo, monospace';
      ctx.fillText(user.agent_code, W - 344, 908);
    };
    drawPoster(activeTpl);
    $('#shDesigns').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tpl]'); if (!b) return;
      activeTpl = b.dataset.tpl;
      $$('.poster-opt', $('#shDesigns')).forEach((x) => x.classList.toggle('active', x === b));
      drawPoster(activeTpl);
    });
    const downloadPoster = () => {
      const a = document.createElement('a');
      a.download = `smarttime-${activeTpl}-${user.agent_code}.png`;
      a.href = $('#shCanvas').toDataURL('image/png');
      a.click();
      toast('Poster downloaded');
    };
    $('#shDlPoster').onclick = downloadPoster;
    $('#shSharePoster').onclick = async () => {
      const c = $('#shCanvas');
      if (navigator.share && c.toBlob) {
        c.toBlob(async (blob) => {
          if (!blob) return downloadPoster();
          const file = new File([blob], `smarttime-${activeTpl}-${user.agent_code}.png`, { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try { await navigator.share({ title: settings.store_name, text: `${settings.store_name} — ${refLink()}`, files: [file] }); return; } catch (ex) { if (ex && ex.name === 'AbortError') return; }
          }
          downloadPoster();
        }, 'image/png');
      } else downloadPoster();
    };
  }

  // ------------------------------------------------------------ training lessons and marketing files
  async function training(page) {
    shell.actions('');
    const list = await api('/api/agent/materials');
    page.innerHTML = '<div></div>'; // a box of its own, so its clicks do not stay behind on the next page
    const view = page.firstChild;
    const LANG = { en: 'English', si: 'සිංහල', ta: 'தமிழ்' };
    let langNow = '';
    // The text an agent sends: the caption, then their own link (to the product, if there is one).
    const shareText = (m) => [m.body, refLink(m.product_id)].filter(Boolean).join('\n\n');
    const fileName = (m, url) => `${m.name.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'file'}.${url.split('.').pop()}`;
    // Files on another address are only saved, not opened, when that address is asked for a download.
    const saveUrl = (m, url) => (url.startsWith('http') ? `${url}?download=${encodeURIComponent(fileName(m, url))}` : url);
    const links = (m) => `${m.image && m.section === 'marketing' ? `<a class="btn sm ghost" href="${esc(saveUrl(m, m.image))}" download="${esc(fileName(m, m.image))}">${icon('download', 'sm')}Photo</a>` : ''}
      ${m.file ? `<a class="btn sm ghost" href="${esc(m.file)}" target="_blank" rel="noopener">${icon('receipt', 'sm')}PDF</a>` : ''}
      ${m.link ? `<a class="btn sm ghost" href="${esc(m.link)}" target="_blank" rel="noopener">${icon(TN.isVideo(m.link) ? 'play' : 'link', 'sm')}${TN.isVideo(m.link) ? 'Video' : 'Open link'}</a>` : ''}`;
    const chip = (m) => (m.lang ? `<span class="badge">${LANG[m.lang]}</span>` : '');

    const lessonCard = (m, i) => `<button type="button" class="card mt-card" data-lesson="${m.id}">${TN.materialPic(m)}
      <span class="mt-in"><small><span>Lesson ${m.sort || i + 1}</span> ${chip(m)}</small><b>${esc(m.name)}</b>
      ${m.done ? `<span class="badge ok">${icon('check', 'sm')}Finished</span>` : '<span class="badge">Not finished</span>'}</span></button>`;
    const shareCard = (m) => `<article class="card mt-card">${m.image || m.link ? TN.materialPic(m) : ''}
      <div class="mt-in"><small>${m.product ? `<span>${esc(m.product)}</span>` : ''} ${chip(m)}</small><b>${esc(m.name)}</b>
        <pre class="mt-text">${esc(shareText(m))}</pre>
        <div class="row wrap-row"><button type="button" class="btn sm primary" data-share="${m.id}">${icon('share', 'sm')}Share</button>
          <button type="button" class="btn sm ghost" data-copy="${esc(shareText(m))}">${icon('copy', 'sm')}Copy text</button>${links(m)}</div></div></article>`;

    function openLesson(m) {
      const box = TN.modal({ title: m.name, wide: true,
        body: `<div class="mt-lesson">${TN.isVideo(m.link) ? `<div class="vid-prev">${TN.videoEmbed(m.link, m.name)}</div>` : ''}
          ${m.image ? `<img src="${esc(m.image)}" alt="">` : ''}${m.body ? `<pre class="mt-text full">${esc(m.body)}</pre>` : ''}
          <div class="row wrap-row">${links(m)}</div></div>`,
        foot: `<button class="btn ghost" data-close>Close</button><button class="btn ${m.done ? 'ghost' : 'primary'}" data-done>${icon('check', 'sm')}${m.done ? 'Mark as not finished' : 'I finished this lesson'}</button>` });
      $('[data-done]', box.el).onclick = async (e) => {
        const b = e.currentTarget;
        TN.setBusy(b, true);
        try { await api(`/api/agent/materials/${m.id}/done`, { method: 'POST', body: { done: !m.done } }); m.done = !m.done; box.close(); draw(); }
        catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); }
      };
    }
    // On phones the photo and the text go together to any app. Elsewhere the text goes to WhatsApp.
    async function share(m, b) {
      const text = shareText(m);
      if (!navigator.share || !matchMedia('(pointer: coarse)').matches) { window.open(waLink(text), '_blank', 'noopener'); return; }
      TN.setBusy(b, true);
      try {
        const what = { text };
        if (m.image) {
          const blob = await (await fetch(m.image)).blob();
          const files = [new File([blob], fileName(m, m.image), { type: blob.type })];
          if (navigator.canShare && navigator.canShare({ files })) { what.files = files; await TN.copyText(text); } // some apps drop the text beside a photo: it can be pasted
        }
        await navigator.share(what);
      } catch (ex) { if (ex.name !== 'AbortError') toast('Could not share it. Save the photo and copy the text instead.', 'error'); }
      TN.setBusy(b, false);
    }

    function draw() {
      const all = list.filter((m) => m.section === matTab);
      const langs = [...new Set(all.map((m) => m.lang).filter(Boolean))];
      if (!langs.includes(langNow)) langNow = '';
      const rows = all.filter((m) => !langNow || !m.lang || m.lang === langNow);
      const lesson = matTab === 'training';
      const done = all.filter((m) => m.done).length;
      const n = (s) => list.filter((m) => m.section === s).length;
      view.innerHTML = `<div class="mt-top"><div class="chips" role="tablist">
          ${[['training', 'Training lessons'], ['marketing', 'Marketing files']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${matTab === k}" class="chip ${matTab === k ? 'active' : ''}" data-mt="${k}"><span>${l}</span> <span class="count">${n(k)}</span></button>`).join('')}</div>
          ${langs.length ? `<select class="select" id="mtLang" aria-label="Language"><option value="">All languages</option>${langs.map((k) => `<option value="${k}" ${k === langNow ? 'selected' : ''}>${LANG[k]}</option>`).join('')}</select>` : ''}</div>
        ${all.length ? (lesson ? `<div class="mt-prog"><b>${done} of ${all.length} lessons finished</b><div class="progress"><i style="width:${Math.round(done / all.length * 100)}%"></i></div></div>`
            : '<p class="muted mt-note">Your own link is already in every text, so the orders come to you.</p>')
          + `<div class="mt-grid">${rows.map((m) => (lesson ? lessonCard(m, all.indexOf(m)) : shareCard(m))).join('')}</div>`
          : `<div class="empty card">${icon(lesson ? 'book' : 'image', 'lg')}<b>${lesson ? 'No lessons yet' : 'No marketing files yet'}</b><span>We will tell you here when there is something new.</span></div>`}`;
      bindCopy(view);
      if ($('#mtLang')) $('#mtLang').onchange = (e) => { langNow = e.target.value; draw(); };
    }
    draw();
    view.onclick = (e) => {
      const t = e.target.closest('[data-mt]'); const l = e.target.closest('[data-lesson]'); const s = e.target.closest('[data-share]');
      const by = (id) => list.find((m) => m.id === Number(id));
      if (t) { matTab = t.dataset.mt; draw(); }
      if (l) openLesson(by(l.dataset.lesson));
      if (s) share(by(s.dataset.share), s);
    };
  }

  // ------------------------------------------------------------ products
  // One card for each product. A product with more plans has them on the card: the price, the share and the links follow the chosen one.
  async function products(view) {
    const byId = new Map();
    for (const x of await api('/api/agent/products')) { if (!byId.has(x.product_id)) byId.set(x.product_id, []); byId.get(x.product_id).push(x); }
    const list = [...byId.values()]; // [[plan, plan], ...]
    const state = { q: '', type: '', sort: 'comm' };
    const picked = new Map(); // product id -> plan id, once the agent chose one
    const ask = (x) => x.billing === 'ask';
    const soldOut = (x) => !ask(x) && x.available !== null && x.available <= 0;
    const best = (plans) => plans.reduce((m, x) => (x.my_share > m.my_share ? x : m));
    const cheapest = (plans) => plans.reduce((m, x) => (ask(m) || (!ask(x) && x.price < m.price) ? x : m));
    const chosen = (plans) => {
      const open = plans.filter((x) => !soldOut(x));
      return plans.find((x) => x.plan_id === picked.get(x.product_id)) || (state.sort === 'price' ? cheapest : best)(open.length ? open : plans);
    };
    view.innerHTML = `<p class="pc-lead">Your commission is added to your balance after the delivery, when the time for refunds is over.</p>
      <div class="toolbar">
        <div class="input-group">${icon('search', 'sm')}<input class="input" id="q" type="search" placeholder="Search products" aria-label="Search products"></div>
        <select class="select" id="type" aria-label="Type"><option value="">All types</option><option value="software">Software</option><option value="website">Websites</option><option value="digital">Downloads</option></select>
        <select class="select" id="sort" aria-label="Sort"><option value="comm">Highest commission</option><option value="price">Lowest price</option><option value="name">Name</option></select>
      </div>
      <div id="list"></div>`;
    const stock = (x) => (ask(x) ? '' : x.available === null ? '<span>Made to order</span>' : soldOut(x) ? '<span class="badge bad">Sold out</span>'
      : x.available <= 3 ? `<span class="badge warn">${x.available} left</span>` : '<span>In stock</span>');
    const cardHtml = (plans) => {
      const x = chosen(plans);
      const link = x.signup || `${refLink(x.product_id)}&plan=${x.plan_id}`;
      const per = ['month', 'year'].includes(x.billing) ? `<small>every ${x.billing}</small>` : '';
      return `<article class="pc" data-card="${x.product_id}">${TN.media(x)}<div class="pc-in">
          <div><h2>${esc(x.name)}</h2><p class="pc-meta"><span>${esc(TN.TYPE_LABEL[x.type])}</span>${stock(x)}${x.video ? `<span>${icon('play', 'sm')}<span>Video</span></span>` : ''}</p></div>
          ${plans.length > 1 ? `<div class="pc-plans" role="group" aria-label="Choose a plan">${plans.map((y) => `<button type="button" data-plan="${y.plan_id}" aria-pressed="${y === x}">${esc(y.plan_name)}</button>`).join('')}</div>` : ''}
          <div class="pc-pay">${ask(x) ? `<div><b>${TN.ASK_PRICE}</b></div>` : `<div><small>Customer pays</small><b>${money(x.price)}</b>${per}${setupLine(x)}${x.compare_price ? `<span class="price-old">${money(x.compare_price)}</span>` : ''}</div>
            <div><small>You earn</small><b class="ok">${money(x.my_share)}</b><small>${x.upline_share ? `${money(x.upline_share)} to your leaders` : rateLabel(x)}</small>${renewLine(x)}${x.custom ? '<span class="badge brand">Special rate for you</span>' : ''}</div>`}</div>
          <div class="pc-acts"><a class="btn primary" href="/product?id=${x.product_id}&plan=${x.plan_id}">${ask(x) ? 'Ask us' : 'Sell'}</a>
            <button type="button" class="btn icon-btn ghost" data-copy="${esc(link)}" title="Copy product link" aria-label="Copy product link">${icon('link', 'sm')}</button>
            <a class="btn icon-btn ghost" target="_blank" rel="noopener" title="Share on WhatsApp" aria-label="Share on WhatsApp" href="${esc(waLink(`${x.name} (${x.plan_name}) - ${cost(x)}${x.setup_fee ? ` ${TN.setupNote(x)}` : ''}${x.video ? '\nWatch the video and order here:' : ''}\n${link}`))}">${icon('whatsapp', 'sm')}</a></div>
        </div></article>`;
    };
    const render = () => {
      const q = state.q.trim().toLowerCase();
      const price = (plans) => { const x = cheapest(plans); return ask(x) ? Infinity : x.price; };
      const rows = list.filter((plans) => (!state.type || plans[0].type === state.type) && (!q || plans.some((x) => `${x.name} ${x.plan_name} ${x.brand} ${x.category_name || ''}`.toLowerCase().includes(q))));
      rows.sort((m, n) => (state.sort === 'comm' ? best(n).my_share - best(m).my_share : state.sort === 'price' && price(m) !== price(n) ? price(m) - price(n) : 0) || m[0].name.localeCompare(n[0].name));
      $('#list').innerHTML = rows.length ? `<div class="pc-grid">${rows.map(cardHtml).join('')}</div>` : `<div class="empty card">${icon('search', 'lg')}<b>No products match</b></div>`;
      bindCopy($('#list'));
    };
    $('#list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-plan]');
      if (!b) return;
      const card = b.closest('[data-card]');
      const id = Number(card.dataset.card);
      picked.set(id, Number(b.dataset.plan));
      card.outerHTML = cardHtml(byId.get(id));
      const now = $(`#list [data-card="${id}"]`);
      bindCopy(now);
      $('.pc-plans [aria-pressed="true"]', now).focus({ preventScroll: true });
    });
    $('#q').addEventListener('input', TN.debounce((e) => { state.q = e.target.value; render(); }, 150));
    $('#type').addEventListener('change', (e) => { state.type = e.target.value; render(); });
    $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
    render();
  }

  // ------------------------------------------------------------ orders
  async function orders(view) {
    shell.actions(`<a href="/products" class="btn sm brand">${icon('plus', 'sm')}<span class="desktop-only">New order</span></a>`);
    const [list, plans] = await Promise.all([api('/api/agent/orders'), api('/api/agent/subs')]);
    let filter = '';
    const PLAN_STATE = { overdue: ['Payment is late', 'bad'], soon: ['Payment is due soon', 'warn'], active: ['Running', 'ok'], stopped: ['Stopped', ''] };
    // Plans customers pay again. For a team sale only the seller is shown.
    const drawPlans = () => {
      const state = (x) => `<span class="badge ${PLAN_STATE[x.state][1]}">${PLAN_STATE[x.state][0]}</span>`;
      const who = (x) => (x.mine ? `<b>${esc(x.customer_name)}</b><div class="small muted">${esc(x.phone)}</div>` : `<b>${esc(x.seller || 'Team')}</b><div class="small muted">Team sale</div>`);
      const next = (x) => (x.state === 'stopped' ? `<span class="muted">Stopped on ${day(x.ended_at)}</span>` : day(x.next_at));
      const price = (x) => `<b>${x.billing === 'year' ? `${money(x.price)} every year` : `${money(x.price)} every month`}</b>`;
      const share = (x) => (x.state === 'stopped' ? '<span class="muted">-</span>' : `<b class="tnum" style="color:var(--ok)">${money(x.my_share)}</b>`);
      const plan = (x) => `${esc(x.product_name)} <span class="muted">${esc(x.plan_name.replace(/, 1 (month|year)$/, ''))}</span>`;
      $('#list').innerHTML = `<div class="notice" style="margin-bottom:14px">${icon('info')}<div><span>You earn again each time the customer pays.</span>${plans.months ? ` <span>This goes on for ${plans.months} months after the first payment.</span>` : ''}</div></div>
        <div class="table-wrap d-only"><table class="t"><thead><tr><th>Customer</th><th>Plan</th><th class="num">Customer pays</th><th>Next payment</th><th class="num">Your next share</th><th>Status</th></tr></thead><tbody>
        ${plans.subs.map((x) => `<tr><td>${who(x)}</td><td class="small">${plan(x)}</td><td class="num">${price(x)}</td><td>${next(x)}</td><td class="num">${share(x)}</td><td>${state(x)}</td></tr>`).join('')}</tbody></table></div>
        <div class="m-list m-only">${plans.subs.map((x) => `<div class="m-item"><div class="grow">${who(x)}<div class="small" style="margin-top:4px">${plan(x)}</div><div class="small">${price(x)}</div>
          <div class="row wrap-row" style="margin-top:6px;gap:6px">${state(x)}</div></div><div class="end"><small class="muted">Next payment</small><div class="small">${next(x)}</div><div style="margin-top:6px">${share(x)}</div></div></div>`).join('')}</div>`;
    };
    const counts = list.reduce((m, o) => { m[o.status] = (m[o.status] || 0) + 1; return m; }, {});
    view.innerHTML = `<div class="chips" id="chips" style="margin-bottom:16px"></div><div id="list"></div>`;
    const render = () => {
      $('#chips').innerHTML = [['', 'All', list.length], ...['awaiting_payment', 'in_progress', 'delivered', ...(counts.refunded ? ['refunded'] : []), 'cancelled'].map((s) => [s, TN.STATUS_LABEL[s], (counts[s] || 0) + (s === 'in_progress' ? counts.paid || 0 : 0)])]
        .map(([k, l, n]) => `<button class="chip ${filter === k ? 'active' : ''}" data-f="${k}">${l} <span class="count">${n}</span></button>`).join('')
        + (plans.subs.length ? `<button class="chip ${filter === 'plans' ? 'active' : ''}" data-f="plans">${icon('refresh', 'sm')}<span>Plans paid again</span> <span class="count">${plans.subs.length}</span></button>` : '');
      if (filter === 'plans') { drawPlans(); return; }
      const rows = list.filter((o) => !filter || o.status === filter || (filter === 'in_progress' && o.status === 'paid'));
      if (!rows.length) {
        $('#list').innerHTML = `<div class="empty card"><div class="ei">${icon('receipt', 'lg')}</div><b>No orders here yet</b>Orders from your link, your code, or placed by you will show here.</div>`;
        return;
      }
      $('#list').innerHTML = `<div class="table-wrap d-only"><table class="t"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th class="num">Order value</th><th>Commission shared</th><th class="num">Your share</th><th>Status</th></tr></thead><tbody>
        ${rows.map((o) => `<tr data-no="${esc(o.order_no)}"><td><b style="white-space:nowrap">${esc(o.order_no)}</b><div class="small muted">${TN.fmtDate(o.created_at)}</div></td>
          <td>${orderWho(o)}<div class="small muted">${o.role === 'seller' ? esc(o.phone) : o.helper ? 'You helped' : 'Team sale'}</div></td>
          <td class="small">${o.items.map((i) => `${esc(i.product_name)} <span class="muted">${esc(i.plan_name)}${i.qty > 1 ? ` &times;${i.qty}` : ''}</span>`).join('<br>')}</td>
          <td class="num">${money(o.subtotal)}<div class="small muted">commission ${money(o.total_commission)}</div></td>
          <td>${splitLine(o) || '<span class="small muted">All yours</span>'}</td>
          <td class="num"><span class="comm"><b style="${o.status === 'cancelled' ? 'color:var(--ink-3);text-decoration:line-through' : ''}">${money(o.my_share)}</b>${commissionState(o)}</span></td>
          <td><div class="stack" style="gap:4px">${TN.statusPill(o.status)}${o.renewal ? `<span class="badge info">${o.plan_change ? 'Plan change' : 'Renewal'}</span>` : ''}</div></td></tr>`).join('')}</tbody></table></div>
        <div class="m-list m-only">${rows.map((o) => `<div class="m-item" data-no="${esc(o.order_no)}"><div class="grow"><b>${orderWho(o)}</b>
          <small>${esc(o.order_no)} &middot; ${TN.fmtDate(o.created_at)}</small><div class="row wrap-row" style="margin-top:6px;gap:6px">${TN.statusPill(o.status)}${o.renewal ? `<span class="badge info">${o.plan_change ? 'Plan change' : 'Renewal'}</span>` : ''}${fromLabel(o)}</div>${splitLine(o)}</div>
          <div class="end"><div class="small muted">${money(o.subtotal)}</div><div class="tnum" style="font-weight:800;color:${o.status === 'cancelled' ? 'var(--ink-3)' : 'var(--ok)'}">+${money(o.my_share)}</div>${commissionState(o)}</div></div>`).join('')}</div>`;
    };
    $('#chips').addEventListener('click', (e) => { const c = e.target.closest('[data-f]'); if (c) { filter = c.dataset.f; render(); } });
    render();
    // Opened from the bell: go to that order and mark it. The table and the phone list both have it; one is on screen.
    const row = showOrder && $$('#list [data-no]').find((x) => x.dataset.no === showOrder && x.offsetParent);
    showOrder = '';
    if (row) { row.classList.add('found'); row.scrollIntoView({ block: 'center' }); }
  }

  // ------------------------------------------------------------ team
  // Everyone under this agent. A leader opens to show their Sales Partners; a person opens with their details, call and WhatsApp.
  async function team(view) {
    const t = await api('/api/agent/team');
    const direct = t.members.filter((m) => m.depth === 1);
    const kidsOf = (id) => t.members.filter((m) => m.depth === 2 && m.parent_id === id);
    const byId = new Map(t.members.map((m) => [m.id, m]));
    const sum = (k) => t.members.reduce((n, m) => n + m[k], 0);
    const firstName = (x) => esc(x.name.split(' ')[0]);
    const opened = new Set(direct.filter((x) => kidsOf(x.id).length).slice(0, 1).map((x) => x.id));
    let q = '';
    const state = (x) => (x.status === 'pending' ? '<small class="tm-wait">Waiting approval</small>' : x.status !== 'active' ? `<small class="tm-off">${esc(TN.STATUS_LABEL[x.status] || x.status)}</small>` : '');
    const row = (x, inTree) => {
      const kids = inTree && x.depth === 1 ? kidsOf(x.id).length : 0;
      const on = opened.has(x.id);
      return `<button type="button" class="tm-row ${x.status !== 'active' ? 'off' : ''}" ${kids ? `data-toggle="${x.id}" aria-expanded="${on}"` : `data-who="${x.id}" aria-haspopup="dialog"`}>
        <span class="avatar lv-${x.level}">${esc(TN.initials(x.name))}</span>
        <span class="ag-who"><b>${esc(x.name)}</b>${state(x) || `<small><span>${esc(x.district || 'No district')}</span>${kids ? `, <span>${kids === 1 ? '1 partner' : `${kids} partners`}</span>` : !inTree && x.parent_name ? `, <span>${esc(x.parent_name)}</span>` : ''}</small>`}</span>
        ${x.sales ? `<span class="ag-n">${money(x.sales)}<small>sales</small></span>` : ''}${kids ? icon('chevronDown', 'sm') : ''}</button>`;
    };
    const leader = (x) => (opened.has(x.id) ? `${row(x, true)}<div class="tm-kids">${kidsOf(x.id).map((k) => row(k, true)).join('')}</div>
        <button type="button" class="btn sm ghost tm-more" data-who="${x.id}" aria-haspopup="dialog">Details of ${firstName(x)}</button>` : row(x, true));
    const draw = () => {
      const found = q && t.members.filter((x) => `${x.name} ${x.agent_code} ${x.phone || ''} ${x.city || ''} ${x.district || ''}`.toLowerCase().includes(q));
      $('#tmList').innerHTML = !t.members.length ? `<p class="ag-none">${t.limit ? 'Nobody in your team yet. Use "Add team member" to register someone.' : 'Sales Partners cannot have a team.'}</p>`
        : found && !found.length ? '<p class="ag-none">Nobody found.</p>'
          : `<div class="tm-box">${(found || direct).map((x) => `<div class="tm-g">${found ? row(x) : leader(x)}</div>`).join('')}</div>`;
    };

    const full = t.used >= t.limit;
    view.innerHTML = `<div class="tm">
      <div class="tm-head"><dl class="tm-sum"><div><dt>${UNDER ? `${UNDER}s` : 'Team size'}</dt><dd>${t.used} / ${t.limit}</dd></div>
          <div><dt>You earned</dt><dd class="ok">${money(sum('my_earned'))}</dd></div><div><dt>Pending</dt><dd>${money(sum('my_pending'))}</dd></div></dl>
        ${t.limit && !full ? `<div class="tm-add"><button type="button" class="btn brand" id="addMember">${icon('plus', 'sm')}Add team member</button></div>` : ''}</div>
      ${t.upline ? `<p class="tm-note">Your leader: ${esc(t.upline.name)}</p>` : ''}${t.limit && full ? `<p class="tm-note">Your team is full (${t.used} of ${t.limit}).</p>` : ''}
      ${t.members.length > 5 ? `<div class="input-group tm-find">${icon('search', 'sm')}<input class="input" id="tmQ" type="search" placeholder="Name, code, phone or district" aria-label="Find someone in your team"></div>` : ''}
      <div id="tmList"></div>
      ${t.limit ? `<details class="tm-how"><summary>How team commission works${icon('chevronDown', 'sm')}</summary><div class="list-rows small">
        <div>${icon('users', 'sm')}<span>When <b>a ${UNDER} in your team</b> sells, you get <b>${t.parent_pct}%</b> of their commission.</span></div>
        ${t.level === 1 && t.grand_pct ? `<div>${icon('users', 'sm')}<span>When <b>their Sales Partners</b> sell, you get <b>${t.grand_pct}%</b> of that commission.</span></div>` : ''}
        <div>${icon('info', 'sm')}<span>Example: a sale with ${money(1000)} commission by one of them gives you ${money(Math.round(1000 * t.parent_pct / 100))}. It comes out of the same commission, so the customer pays the same price.</span></div>
        <div>${icon('target', 'sm')}<span>Your team can have up to <b>${t.limit}</b> ${UNDER}s.${t.level === 1 ? ' Each of them can have their own Sales Partners too.' : ' They cannot have a team.'}</span></div></div></details>` : ''}</div>`;
    draw();

    const person = (x) => {
      const pending = x.status === 'pending';
      const fact = (k, v, cls = '') => `<div><dt>${k}</dt><dd class="${cls}">${v}</dd></div>`;
      const m = TN.modal({ title: x.name, body: `<div class="ag-top"><span class="avatar lv-${x.level}">${esc(TN.initials(x.name))}</span>
          <div><h2>${esc(x.name)}</h2><p><span class="lv-text-${x.level}">${LEVEL_NAME[x.level]}</span></p>${state(x)}</div></div>
        ${pending ? `<div class="notice">${icon('clock')}<div>The store will check this request. When it's approved, ${firstName(x)} gets an email to set a password and sign in${x.depth === 1 ? ', and you get an email too' : ''}.</div></div>`
          : `<div class="tm-acts">${x.phone ? `<a class="btn brand" href="tel:${esc(x.phone)}">${icon('phone', 'sm')}Call</a>
            <a class="btn ghost" href="https://wa.me/${esc(String(x.phone).replace(/\D/g, '').replace(/^0/, '94'))}" target="_blank" rel="noopener">${icon('whatsapp', 'sm')}WhatsApp</a>` : ''}
            <button type="button" class="btn ghost" data-chat="${x.id}">${icon('chat', 'sm')}Message</button></div>`}
        <dl class="tm-facts">${pending ? '' : fact('Their sales', money(x.sales)) + fact('Orders', x.orders) + fact('You earned', money(x.my_earned), 'ok') + fact('Pending for you', money(x.my_pending))
          + fact('Your share', `${x.depth === 1 ? t.parent_pct : t.grand_pct}%`) + (x.team_limit ? fact('Their team', `${x.team_size} / ${x.team_limit}`) : '')}
          ${x.depth === 2 ? fact('Team Leader', `<button type="button" class="linkish" data-who="${x.parent_id}">${esc(x.parent_name || '')}</button>`) : ''}
          ${fact('District', `<span>${esc(x.district || 'Not set')}</span>${x.city && x.city !== x.district ? `, <span>${esc(x.city)}</span>` : ''}`)}
          ${x.phone ? fact('Phone', esc(x.phone)) : ''}${pending && x.email ? fact('Email', esc(x.email)) : ''}${pending ? '' : fact('Agent code', `<span class="code-pill">${esc(x.agent_code)}</span>`)}${fact(pending ? 'Asked on' : 'Joined on', TN.fmtDate(x.created_at))}</dl>
        ${pending && x.depth === 1 ? '<button type="button" class="btn ghost" data-cancel-req>Cancel this request</button>' : ''}` });
      m.el.classList.add('tm-sheet');
      $('.modal', m.el).classList.add('dashboard-dark');
      $('.modal-head [data-close]', m.el).focus({ preventScroll: true });
      m.el.addEventListener('click', async (e) => {
        const next = e.target.closest('[data-who]');
        const chat = e.target.closest('[data-chat]');
        if (next) { m.close(); person(byId.get(Number(next.dataset.who))); } else if (chat) { m.close(); goChat(chat.dataset.chat); } else if (e.target.closest('[data-cancel-req]')) {
          if (!(await TN.confirmBox(`Cancel the request for ${x.name}? You can register them again later.`, { okText: 'Cancel request', danger: true }))) return;
          try { await api(`/api/agent/team/${x.id}`, { method: 'DELETE' }); toast('Request cancelled'); m.close(); team(view); } catch (ex) { toast(ex.message, 'error'); }
        }
      });
    };
    $('#tmList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-toggle], [data-who]');
      if (!b) return;
      if (b.dataset.who) { person(byId.get(Number(b.dataset.who))); return; }
      const id = Number(b.dataset.toggle);
      if (!opened.delete(id)) opened.add(id);
      const g = b.closest('.tm-g');
      g.innerHTML = leader(byId.get(id));
      $('[data-toggle]', g).focus({ preventScroll: true });
    });
    if ($('#tmQ')) $('#tmQ').addEventListener('input', TN.debounce((e) => { q = e.target.value.trim().toLowerCase(); draw(); }, 150));
    // Register a new team member: the store approves it before the account works.
    const addMember = () => {
      const m = TN.modal({
        title: 'Add team member',
        body: `<form class="form-grid" id="amf">
          <div class="notice" style="padding:10px 12px">${icon('info', 'sm')}<div class="small">The store checks every new member. Once approved, they get an email to set their password, and you get an email too.</div></div>
          <label class="field"><span>Full name</span><input class="input" name="name" required maxlength="80"></label>
          <div class="grid-2"><label class="field"><span>Mobile number</span><input class="input" name="phone" type="tel" required maxlength="20" placeholder="07X XXX XXXX"></label>
            <label class="field"><span>Email <span class="hint">(they sign in with it)</span></span><input class="input" name="email" type="email" required maxlength="120"></label></div>
          <div class="grid-2"><label class="field"><span>District</span><select class="select" name="district" required><option value="">Choose district</option>${TN.DISTRICTS.map((d) => `<option>${esc(d)}</option>`).join('')}</select></label>
            <label class="field"><span>City / town <span class="hint">(optional)</span></span><input class="input" name="city" maxlength="60"></label></div>
          <div class="form-error" id="amerr" hidden></div><button hidden></button></form>`,
        foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="amok">Send for approval</button>',
      });
      const f = $('#amf', m.el);
      const send = async () => {
        const err = $('#amerr', m.el); err.hidden = true;
        const body = Object.fromEntries(['name', 'phone', 'email', 'district', 'city'].map((k) => [k, f[k].value.trim()]));
        if (body.name.length < 2) { err.textContent = 'Please type their full name'; err.hidden = false; return; }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) { err.textContent = 'Please type a valid email'; err.hidden = false; return; }
        if (!body.district) { err.textContent = 'Please choose their district'; err.hidden = false; return; }
        const btn = $('#amok', m.el); TN.setBusy(btn, true, 'Sending');
        try {
          await api('/api/agent/team', { method: 'POST', body });
          toast(`Sent. ${body.name} is waiting for the store's approval.`);
          m.close(); team(view);
        } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
      };
      f.addEventListener('submit', (e) => { e.preventDefault(); send(); });
      $('#amok', m.el).onclick = send;
    };
    if ($('#addMember')) $('#addMember').onclick = addMember;
    if (openAddMember) { openAddMember = false; if ($('#addMember')) addMember(); }
  }

  // ------------------------------------------------------------ messages
  // Chat with the store, your leader, your Business Development Manager, and your own team. The store (admin) can read every chat.
  const ROLE_LABEL = { store: 'The store (admin)', leader: 'Your leader', main: 'Your Business Development Manager', sub: 'In your team', subsub: 'In your team' };
  let openChatWith = null; // set by "Message" buttons elsewhere, opened when the Messages page loads
  let chatDraft = ''; // text to put in the message box (e.g. "Please change my phone number to ...")
  const goChat = (key, draft = '') => { openChatWith = String(key); chatDraft = draft; if (location.hash === '#messages') shell.refresh(); else location.hash = 'messages'; };
  // "Ask the store" buttons anywhere: open the store chat with the request already typed.
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-chat-ask]'); if (b) { e.preventDefault(); goChat('store', b.dataset.chatAsk || ''); } });
  const updateMsgBadge = async () => { try { const r = await api('/api/messages/unread'); shell.setBadge('messages', r.unread); } catch { /* ignore */ } };

  async function messages(view) {
    let contacts = await api('/api/messages/contacts');
    let cur = openChatWith && contacts.some((c) => c.key === openChatWith) ? openChatWith : null;
    openChatWith = null;
    let q = '';
    let lastId = 0;
    view.innerHTML = `<div class="msg-wrap" id="mw">
      <aside class="msg-side"><div class="input-group" style="margin-bottom:10px">${icon('search', 'sm')}<input class="input" id="mq" type="search" placeholder="Find a person" aria-label="Find a person"></div>
        <div id="mlist"></div></aside>
      <section class="msg-main" id="mmain"></section></div>`;
    const avatar = (c) => (c.kind === 'store' ? `<span class="avatar msg-av store">${icon('store', 'sm')}</span>` : `<span class="avatar msg-av lv-${c.level}">${esc(TN.initials(c.name))}</span>`);
    const roleText = (c) => (c.role === 'subsub' ? `In your team${c.via ? `, under ${esc(c.via.split(' ')[0])}` : ''}` : ROLE_LABEL[c.role] || '');
    const renderList = () => {
      const s = q.trim().toLowerCase();
      const show = contacts.filter((c) => !s || `${c.name} ${c.district}`.toLowerCase().includes(s));
      const top = show.filter((c) => ['store', 'leader', 'main'].includes(c.role));
      // Team: people you've talked to first (newest), then everyone else by name.
      const team = show.filter((c) => !['store', 'leader', 'main'].includes(c.role))
        .sort((a, b) => (b.last ? b.last.at : '').localeCompare(a.last ? a.last.at : '') || a.name.localeCompare(b.name));
      const row = (c) => `<button type="button" class="msg-row ${c.key === cur ? 'on' : ''}" data-key="${esc(c.key)}">${avatar(c)}
          <span class="msg-row-t"><b>${esc(c.name)}</b><small>${c.last ? `${c.last.mine ? 'You: ' : ''}${esc(c.last.body)}` : roleText(c)}</small></span>
          <span class="msg-row-e">${c.last ? `<small>${TN.timeAgo(c.last.at)}</small>` : ''}${c.unread ? `<span class="badge brand">${c.unread}</span>` : ''}</span></button>`;
      $('#mlist').innerHTML = `${top.length ? `<div class="msg-group">Store &amp; leaders</div>${top.map(row).join('')}` : ''}
        ${team.length ? `<div class="msg-group">Your team (${team.length})</div>${team.map(row).join('')}` : ''}
        ${!show.length ? '<p class="small muted" style="padding:10px">Nobody found.</p>' : ''}`;
    };
    const renderEmpty = () => {
      $('#mmain').innerHTML = `<div class="msg-empty">${icon('chat', 'lg')}<b>Choose who to message</b>
        <span class="small muted">The store, your leader${user.level === 3 ? ' and your Business Development Manager' : user.level === 2 ? ' (your Business Development Manager)' : ''}${canHaveTeam ? ', and your own team' : ''}. The store can see all chats.</span></div>`;
    };
    const open = async (key, quiet) => {
      cur = key;
      $('#mw').classList.add('open');
      renderList();
      const c = contacts.find((x) => x.key === key);
      if (!quiet) $('#mmain').innerHTML = '<div class="skel" style="height:100%;min-height:300px;border-radius:16px"></div>';
      const t = await api(`/api/messages/with/${encodeURIComponent(key)}`);
      if (cur !== key) return;
      const newest = t.messages.length ? t.messages[t.messages.length - 1].id : 0;
      if (quiet && newest === lastId) return;
      lastId = newest;
      const draft = chatDraft || ($('#mtext') ? $('#mtext').value : '');
      chatDraft = '';
      const wa = c.phone ? `https://wa.me/${String(c.phone).replace(/\D/g, '').replace(/^0/, '94')}` : '';
      $('#mmain').innerHTML = `<div class="msg-head"><button type="button" class="btn icon-btn sm ghost msg-back" data-back aria-label="Back to list">${icon('arrowLeft', 'sm')}</button>
          ${avatar(c)}<div style="flex:1;min-width:0"><b>${esc(c.name)}</b><div class="small muted">${roleText(c)}${c.district ? ` &middot; ${esc(c.district)}` : ''}</div></div>
          ${wa ? `<a class="btn sm ghost" href="${wa}" target="_blank" rel="noopener" title="WhatsApp">${icon('whatsapp', 'sm')}<span class="desktop-only">WhatsApp</span></a>` : ''}</div>
        <div class="msg-body" id="mbody">${t.messages.length ? TN.chatHtml(t.messages.map((m) => ({ ...m, admin: c.kind === 'store' && !m.mine })))
          : `<div class="msg-empty small">${icon('chat')}<span>No messages yet. Say hello to ${esc(c.name.split(' ')[0])}.</span></div>`}</div>
        <form class="msg-send" id="msend"><textarea class="input" id="mtext" rows="1" maxlength="2000" placeholder="Write a message" aria-label="Message"></textarea>
          <button class="btn primary icon-btn" id="mgo" aria-label="Send">${icon('send', 'sm')}</button></form>
        <p class="msg-note">${c.kind === 'store' ? 'Goes to the store admins.' : 'The store admin can also read this chat.'}</p>`;
      $('#mtext').value = draft;
      if (draft) $('#mtext').dispatchEvent(new Event('input', { bubbles: true }));
      const b = $('#mbody'); b.scrollTop = b.scrollHeight;
      if (!quiet) $('#mtext').focus();
      // Read now: clear its unread count here and in the menu.
      if (c.unread) { c.unread = 0; renderList(); updateMsgBadge(); }
    };
    const send = async () => {
      const ta = $('#mtext');
      const text = ta.value.trim();
      if (!text || !cur) return;
      const btn = $('#mgo'); TN.setBusy(btn, true);
      try {
        await api(`/api/messages/with/${encodeURIComponent(cur)}`, { method: 'POST', body: { body: text } });
        ta.value = '';
        contacts = await api('/api/messages/contacts');
        await open(cur, true);
        ta.focus();
      } catch (ex) { toast(ex.message, 'error'); }
      TN.setBusy(btn, false);
    };
    $('#mlist').addEventListener('click', (e) => { const r = e.target.closest('[data-key]'); if (r) open(r.dataset.key); });
    $('#mq').addEventListener('input', TN.debounce((e) => { q = e.target.value; renderList(); }, 120));
    $('#mmain').addEventListener('click', (e) => { if (e.target.closest('[data-back]')) { cur = null; $('#mw').classList.remove('open'); renderList(); renderEmpty(); } });
    $('#mmain').addEventListener('submit', (e) => { e.preventDefault(); send(); });
    $('#mmain').addEventListener('keydown', (e) => {
      if (e.target.id === 'mtext' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    });
    $('#mmain').addEventListener('input', (e) => { if (e.target.id === 'mtext') { e.target.style.height = 'auto'; e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`; } });
    renderList();
    if (cur) open(cur); else renderEmpty();
    // New messages show up by themselves while this page is open.
    const timer = setInterval(async () => {
      if (location.hash !== '#messages') { clearInterval(timer); return; }
      if (document.visibilityState !== 'visible') return;
      try { contacts = await api('/api/messages/contacts'); if (!$('#mq')) return; renderList(); if (cur) await open(cur, true); updateMsgBadge(); } catch { /* try again later */ }
    }, 12000);
  }

  // ------------------------------------------------------------ wallet
  // Every line of the ledger that is about this agent. The rules are in backend/src/ledger.js.
  const day = (d) => TN.fmtDate(`${d} 00:00:00`);
  const LINE = {
    earn: ['Your customer paid', 'clock', 'warn'], approve: ['Commission approved', 'check', 'ok'], reverse: ['Commission taken back', 'refresh', 'bad'],
    payout: ['Paid to you', 'wallet', 'brand'], payout_back: ['Payment undone', 'refresh', 'bad'], settle: ['Owed money settled', 'check', 'ok'],
  };
  async function payouts(view) {
    const w = await api('/api/agent/wallet');
    const s = w.stats;
    const owes = s.balance < 0 ? -s.balance : 0;
    const step = (ic, tone, label, value, sub) => `<div class="w-step tone-${tone}"><span class="si">${icon(ic, 'sm')}</span><small>${label}</small><b class="tnum">${money(value)}</b><p>${sub}</p></div>`;
    view.innerHTML = `<div class="wallet">
      <section class="w-main"><small>${owes ? 'You owe the store' : 'Ready to be paid'}</small><b class="tnum">${money(owes || s.available)}</b>
        <p>${owes ? 'An order was refunded after we paid you. Your next commission fills it up.' : w.payday ? `${icon('calendar', 'sm')}<span>Next payout day: ${day(w.payday)}</span>` : 'We pay it to your bank account.'}</p></section>
      <section class="w-steps">
        ${step('clock', 'warn', 'Pending', s.pending, 'Your customer paid')}
        ${step('check', 'info', 'Approved', s.soon, s.soon_at ? `Ready on ${day(s.soon_at)}` : 'Waits for the payout day')}
        ${step('wallet', 'ok', 'Paid to you', s.paid, 'Up to now')}
        ${step('refresh', 'bad', 'Taken back', s.reversed, 'Refunded orders')}
      </section></div>
      ${w.bank ? '' : `<div class="notice warn" style="margin-top:14px">${icon('alert')}<div><b>The store doesn't have your bank details yet.</b> Send them so they can pay you.
        <button type="button" class="linkish" data-chat-ask="Please add my bank details for payouts:&#10;Account name: &#10;Bank and branch: &#10;Account number: ">Message the store</button></div></div>`}
      <div class="notice" style="margin-top:14px">${icon('info')}<div><span>${w.auto && w.refund_days ? `Commission is approved ${w.refund_days} days after the delivery.` : w.auto ? 'Commission is approved when the order is delivered.' : 'The store approves commission after the delivery.'}</span>
        <span>If the money goes back to the customer, the commission goes back too.</span>${w.payout_min ? ` <span>The smallest payout is ${money(w.payout_min)}.</span>` : ''}</div></div>
      <div class="card" style="margin-top:14px"><div class="card-title"><h3>Wallet history</h3></div>
        <div class="chips" id="wTabs" style="margin-bottom:8px"></div><div id="wList"></div></div>`;
    let tab = '';
    const TABS = [['', 'All'], ['earn', 'Customer paid'], ['approve', 'Approved'], ['payout', 'Paid to you'], ['reverse', 'Taken back']];
    const kinds = { payout: ['payout', 'payout_back', 'settle'] };
    const inTab = (x, k) => !k || (kinds[k] || [k]).includes(x.kind);
    const sub = (x) => [TN.fmtDate(x.at), x.order_no, x.seller && `Sold by ${x.seller}`, x.kind === 'approve' && x.ready_at && `Ready on ${day(x.ready_at)}`, x.method, x.ref, x.kind !== 'approve' && x.note].filter(Boolean)
      .map((t) => `<span>${esc(t)}</span>`).join(' &middot; ');
    const render = () => {
      $('#wTabs').innerHTML = TABS.map(([k, l]) => `<button type="button" class="chip ${tab === k ? 'active' : ''}" data-w="${k}">${l} <span class="count">${w.lines.filter((x) => inTab(x, k)).length}</span></button>`).join('');
      const rows = w.lines.filter((x) => inTab(x, tab));
      $('#wList').innerHTML = rows.length ? `<div class="list-rows">${rows.map((x) => {
        const [text, ic, tone] = LINE[x.kind];
        const v = x.kind === 'approve' ? x.base : x.amount;
        return `<div><span class="w-ic tone-${tone}">${icon(ic, 'sm')}</span><div style="flex:1;min-width:0"><b>${x.kind === 'earn' && x.role === 'helper' ? 'You helped with a sale' : x.kind === 'earn' && x.renewal ? 'A customer paid for their plan again' : x.kind === 'earn' && x.seller ? 'Your team made a sale' : text}</b><div class="small muted" style="overflow-wrap:anywhere">${sub(x)}</div></div>
          <b class="tnum ${x.kind === 'approve' ? 'muted' : ''}" style="white-space:nowrap${x.kind === 'approve' ? '' : `;color:var(--${v < 0 ? (x.kind === 'payout' ? 'ink' : 'bad') : 'ok'})`}">${x.kind === 'approve' ? '' : v < 0 ? '&minus; ' : '+ '}${money(Math.abs(v))}</b></div>`;
      }).join('')}</div>` : '<p class="muted small">Nothing here yet.</p>';
    };
    $('#wTabs').addEventListener('click', (e) => { const c = e.target.closest('[data-w]'); if (c) { tab = c.dataset.w; render(); } });
    render();
  }

  // ------------------------------------------------------------ profile
  async function profile(view) {
    const me = await TN.api('/api/auth/me');
    user = me.user;
    // Details are kept by the store: shown here, changed only by the admin. "Ask the store" opens a message.
    const not = '<span class="muted">Not set</span>';
    const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    const ask = `Please change my details:\n\n(write what to change, e.g. my new mobile number)`;
    view.innerHTML = `<div class="dash-grid" style="margin-top:0">
      <div class="card"><div class="card-title"><h3>Your details</h3><span class="badge">${icon('shield', 'sm')}Kept by the store</span></div>
        <dl class="ap-dl">
          ${row('Full name', esc(user.name))}${row('Level', esc(LEVEL_NAME[user.level || 1]))}
          ${row('Mobile number', esc(user.phone) || not)}${row('Email (sign-in)', esc(user.email))}
          ${row('District', esc(user.district) || not)}${row('City / town', esc(user.city) || not)}
        </dl>
        <div style="margin-top:14px"><dt class="small muted" style="font-weight:600;margin-bottom:4px">Bank details for payouts</dt>
          ${user.bank_details ? `<div class="notice" style="padding:10px 12px;white-space:pre-line">${icon('bank', 'sm')}<div>${esc(user.bank_details)}</div></div>`
            : `<div class="notice warn" style="padding:10px 12px">${icon('alert', 'sm')}<div>The store doesn't have your bank details yet, so they can't pay you.</div></div>`}</div>
        <div class="notice" style="margin-top:14px">${icon('info', 'sm')}<div class="small">Only the store can change these details. Something wrong or changed? Ask the store and they'll update it.</div></div>
        <div style="margin-top:12px"><button type="button" class="btn primary" data-chat-ask="${esc(ask)}">${icon('chat', 'sm')}Ask the store to change something</button>
          ${user.bank_details ? '' : `<button type="button" class="btn ghost" data-chat-ask="Please add my bank details for payouts:&#10;Account name: &#10;Bank and branch: &#10;Account number: ">${icon('bank', 'sm')}Send bank details</button>`}</div></div>
      <div class="stack">
        <div class="card"><h3>Agent code</h3><span class="code-pill">${esc(user.agent_code)}</span>
          <p class="muted small" style="margin-top:10px">Member since ${TN.fmtDate(user.created_at)}</p></div>
        <form class="card" id="pw"><h3>Change password</h3><div style="display:grid;gap:12px">
          <label class="field"><span>Current password</span><input class="input" type="password" name="current" autocomplete="current-password" required></label>
          <label class="field"><span>New password</span><input class="input" type="password" name="password" autocomplete="new-password" minlength="8" required></label>
          <div><button class="btn ghost">Update password</button></div></div></form>
      </div></div>`;
    $('#pw').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target; const b = f.querySelector('button');
      TN.setBusy(b, true, 'Updating...');
      try { await api('/api/account/password', { method: 'PUT', body: { current: f.current.value, password: f.password.value } }); toast('Password updated'); f.reset(); }
      catch (ex) { toast(ex.message, 'error'); }
      TN.setBusy(b, false);
    });
  }
})();
