/* The dealer shops of a manager or a leader, a page of agent.html. Only totals: no customers and no commission of the shop.
   Every text is in words.js, exactly as it is written here. */
(function () {
  'use strict';
  const { icon, esc, $, $$, money, api, toast } = TN;
  const STATE = { active: ['Active', 'ok'], approved: ['Not open yet', 'info'], suspended: ['On hold', 'warn'] };
  const WHEN = [['month', 'This month'], ['last', 'Last month'], ['year', 'This year'], ['', 'All time'], ['custom', 'Choose dates']];
  const pick = { when: 'month', from: '', to: '' };
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const span = () => {
    const n = new Date(); const y = n.getFullYear(); const m = n.getMonth();
    return { month: [ymd(new Date(y, m, 1)), ymd(n)], last: [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))], year: [`${y}-01-01`, ymd(n)], custom: [pick.from, pick.to] }[pick.when] || ['', ''];
  };
  const tel = (p) => esc(String(p || '').replace(/[^\d+]/g, ''));
  const waPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('0') ? `94${d.slice(1)}` : d; };

  TN.teamShops = async (view) => {
    view.innerHTML = `<div class="ds-filter" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr))"><label class="field"><span>Dates</span><select class="select" data-k="when">${WHEN.map(([k, l]) => `<option value="${k}"${pick.when === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field" data-own hidden><span>From</span><input class="input" type="date" data-k="from" value="${pick.from}"></label><label class="field" data-own hidden><span>To</span><input class="input" type="date" data-k="to" value="${pick.to}"></label></div><div id="tsOut"></div>`;
    const row = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
    const card = (x) => `<section class="card ds-order"><div class="ds-top"><div><h2>${esc(x.shop)}</h2><p class="muted"><span>${esc(x.city)}</span>${x.city === x.district ? '' : `, <span>${esc(x.district)}</span>`}</p></div><span class="badge ${STATE[x.state][1]}">${STATE[x.state][0]}</span></div>
      <dl>${row('Net sales', `<b>${money(x.net)}</b>`)}${row('Paid orders', x.orders)}${row('Customers added', x.customers)}${row('Demo requests', x.demos)}${row('Demos done', x.demos_done)}${row('Phones that opened the link', x.visits)}</dl>
      <div class="row wrap-row"><a class="btn sm ghost" href="tel:${tel(x.phone)}">${icon('phoneCall', 'sm')}<span>${esc(x.phone)}</span></a><a class="btn sm ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(waPhone(x.phone))}">${icon('whatsapp', 'sm')}<span>WhatsApp</span></a></div>
      <p class="small muted"><span>${esc(x.address)}</span>${x.branch ? ` · <span>${x.branch}</span>` : ''}${x.leader ? ` · <span>Team Leader</span>: <span>${esc(x.leader)}</span>` : ''}</p></section>`;
    let turn = 0;
    const draw = async () => {
      const me = ++turn; const [from, to] = span();
      $$('[data-own]', view).forEach((x) => { x.hidden = pick.when !== 'custom'; });
      const { shops } = await api(`/api/agent/shops?from=${from}&to=${to}`);
      const out = $('#tsOut', view);
      if (me !== turn || !out) return;
      const sum = (k) => shops.reduce((t, x) => t + x[k], 0); const stat = (label, value, ic, tone) => TN.statCard({ label, value, ic, tone });
      out.innerHTML = shops.length ? `<div class="stats ds-stats">${stat('Active shops', shops.filter((x) => x.state === 'active').length, 'store', 'blue')}${stat('Direct sales', money(sum('direct')), 'receipt', 'blue')}${stat('Assisted sales', money(sum('assisted')), 'users', 'amber')}${stat('Net sales', money(sum('net')), 'chart', 'green')}</div>
        <div class="ds-list">${shops.map(card).join('')}</div><p class="muted small" style="margin:0 2px">An order counts on the day the customer paid. Each order counts once.</p>`
        : `<div class="empty card"><div class="ei">${icon('store', 'lg')}</div><b>No shops yet</b><span>The shops our office gives to you show here.</span></div>`;
    };
    $('.ds-filter', view).onchange = (e) => { const k = e.target.dataset.k; if (k) { pick[k] = e.target.value; draw().catch((ex) => toast(ex.message, 'error')); } };
    await draw();
  };
})();
