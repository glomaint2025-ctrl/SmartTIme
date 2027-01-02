/* Admin -> Reports: sales, monthly income, plans, commission, dealer shops, refunds and payouts, with a CSV file of each table.
   A district is where the customer was, a team is the manager's team that made the sale. Both are saved with the order.
   admin.js calls TN.reports({ shell, dateSpan, datePresets, downloadCsv }) once and gets { view }.
   The numbers come from backend/src/reports.js. */
(function () {
  'use strict';
  const { icon, esc, $, money, api } = TN;
  const plural = (n, one, more) => `${n} ${n === 1 ? one : more}`;
  const day = (d) => (d ? TN.fmtDate(`${d} 00:00:00`) : '');
  const monthName = (m, o) => new Date(`${m}-15T00:00:00`).toLocaleDateString('en-GB', o);

  // One table: its columns, and what to say when it is empty. kind: 'm' money, 'n' number, 't' text. The first column is the name.
  const M = (key, label, x) => ({ key, label, kind: 'm', ...x });
  const N = (key, label, x) => ({ key, label, kind: 'n', ...x });
  const T = (key, label, x) => ({ key, label, kind: 't', ...x });
  const SALES = [N('orders', 'Orders'), M('sales', 'Sales'), M('refunds', 'Refunds'), M('commission', 'Commission'), M('cost', 'Your cost'), M('profit', 'Profit', { strong: true })];
  const TABLES = {
    months: { tab: 'Months', cols: [T('month', 'Month', { show: (x) => monthName(x.month, { month: 'long', year: 'numeric' }) }), N('orders', 'Orders'), M('sales', 'Sales'), M('renewal_sales', 'From renewals'), M('refunds', 'Refunds'), M('commission', 'Commission'), M('cost', 'Your cost'), M('profit', 'Profit', { strong: true })],
      note: 'The last 12 months, without the empty ones. The dates above do not change this table.' },
    products: { tab: 'Products', cols: [T('name', 'Product'), N('units', 'Sold'), ...SALES.slice(1)], none: 'No sales in these dates.' },
    agents: { tab: 'Agents', cols: [T('name', 'Agent', { sub: (x) => [x.code, x.district].filter(Boolean).join(', ') }), ...SALES], extra: [T('code', 'Agent code'), T('district', 'District')], none: 'No sales in these dates.',
      note: 'What each agent sold. The commission is for the whole sale, with the part of their leaders.' },
    districts: { tab: 'Districts', cols: [T('name', 'District'), ...SALES], none: 'No sales in these dates.', note: 'A sale counts where the customer was on that day, whoever sold it. Unknown: the order has no district. You can choose it in the order.' },
    plans: { tab: 'Plans', cols: [T('name', 'Plan', { show: (x) => `${x.name}, ${x.plan}`, sub: (x) => (x.billing === 'year' ? 'Paid every year' : 'Paid every month') }), N('active', 'Active'), N('overdue', 'Overdue'), N('started', 'New'), N('stopped', 'Stopped'), M('monthly', 'Income a month', { strong: true })],
      none: 'No monthly or yearly plans yet.', note: 'Active, overdue and income are as of today. New and stopped are in the dates above. A yearly plan counts as one twelfth a month.' },
    teams: { tab: 'Teams', cols: [T('name', 'Manager', { sub: (x) => x.code }), T('leaders', 'Team Leaders', { show: (x) => (x.id ? `${x.leaders} / ${cap.leaders}` : '') }), T('partners', 'Sales Partners', { show: (x) => (x.id ? `${x.partners} / ${cap.partners}` : '') }),
      N('follow', 'Follow-ups'), N('demos', 'Demos'), N('orders', 'Orders'), M('sales', 'Sales'), M('renewals', 'From renewals'), M('refunds', 'Refunds'), M('commission', 'Commission'), M('profit', 'Profit', { strong: true })],
      extra: [T('code', 'Manager code')], none: 'No teams yet.', note: 'A sale stays with the team that made it, also when somebody moves later. People, follow-ups and demos are of the team as it is now.' },
    shops: { tab: 'Dealer shops', cols: [T('name', 'Shop', { sub: (x) => `${x.city}, ${x.branch}` }), M('direct', 'Direct sales', { sub: (x) => (x.direct_n ? plural(x.direct_n, 'order', 'orders') : '') }), M('assisted', 'Assisted sales', { sub: (x) => (x.assisted_n ? plural(x.assisted_n, 'order', 'orders') : '') }), M('refund', 'Refunds'), M('net', 'Net sales', { strong: true }), M('hold', 'On hold'), M('commission', 'Shop commission')],
      extra: [N('direct_n', 'Direct orders'), N('assisted_n', 'Assisted orders'), T('city', 'City'), T('dealer', 'Dealer'), T('branch', 'Branch')], none: 'No orders through a dealer shop in these dates.', note: 'Orders the customer paid for in the dates above. Refunds are what was given back for these orders up to now. Direct and assisted together are all orders of the shop. On hold waits for your decision in Payouts, Shop sales.' },
    shop_orders: { tab: 'Shop orders', cols: [T('order_no', 'Order', { sub: (x) => day(x.day) }), T('shop', 'Shop', { sub: (x) => `${x.city}, ${x.branch}` }), T('kind', 'Type', { show: (x) => (x.kind === 'direct' ? 'Direct' : 'Assisted') }), T('seller', 'Sold by', { sub: (x) => x.agent_code }), T('district', 'Sale district'), M('gross', 'Sales'), M('refund', 'Refunds'), M('net', 'Net sales', { strong: true }), M('amount', 'Shop commission', { sub: (x) => (x.money ? PART[x.money] : '') })],
      extra: [T('day', 'Date'), T('product', 'Products'), T('city', 'City'), T('dealer', 'Dealer'), T('branch', 'Branch'), T('agent_code', 'Agent code'), T('money', 'Commission status', { show: (x) => PART[x.money] })], none: 'No orders through a dealer shop in these dates.',
      pick: [['branch_id', 'Shop', (x) => `${x.shop}, ${x.city}`], ['kind', 'Type', (x) => (x.kind === 'direct' ? 'Direct' : 'Assisted')], ['money', 'Commission status', (x) => PART[x.money]]], note: 'The CSV has the rows you see. It has no phone numbers and no bank details.' },
    kits: { tab: 'Packages', cols: [T('no', 'Order', { sub: (x) => day(x.day) }), T('shop', 'Shop', { sub: (x) => `${x.city}, ${x.branch}` }), M('got', 'Came in'), M('back', 'Given back'), M('net', 'Net', { strong: true }), M('due', 'Still to pay'), T('pay', 'Payment', { show: (x) => KIT[x.pay] }), T('delivery', 'Delivery', { show: (x) => ({ none: 'Closed', done: 'Finished', open: 'Not finished' })[x.delivery] })],
      extra: [T('day', 'Date'), T('invoice', 'Invoice'), M('price', 'Price'), T('city', 'City'), T('branch', 'Branch')], none: 'No dealer packages in these dates.', note: 'Money for dealer packages in the dates above. Still to pay and delivery are as of today. It is not in the sales, the profit or the commission.' },
    commission: { tab: 'Commission', cols: [T('name', 'Agent', { sub: (x) => x.code }), M('earned', 'Earned'), M('paid', 'Paid to them'), M('pending', 'Pending'), M('soon', 'For later'), M('available', 'Ready to pay', { strong: true }), M('back', 'To get back')], extra: [T('code', 'Agent code')],
      none: 'No commission in these dates.', note: 'Owners of dealer shops are here too. Earned and paid are in the dates above. The rest is what you owe as of today.' },
    refunds: { tab: 'Refunds', cols: [T('day', 'Date', { show: (x) => day(x.day) }), T('order_no', 'Order', { sub: (x) => x.customer }), T('agent', 'Agent'), M('amount', 'Given back', { strong: true }), M('commission', 'Commission back'), T('reason', 'Reason', { sub: (x) => x.ref })],
      extra: [T('customer', 'Customer'), T('ref', 'Bank reference'), T('who', 'Done by')], none: 'No refunds in these dates.' },
    payouts: { tab: 'Payouts', cols: [T('day', 'Date', { show: (x) => day(x.day) }), T('agent', 'Agent', { sub: (x) => x.code }), M('amount', 'Paid', { strong: true }), T('method', 'Method'), T('ref', 'Bank reference'), T('who', 'Done by')], extra: [T('code', 'Agent code')], none: 'No payouts in these dates.' },
  };
  const KIT = { unpaid: 'Not paid', refused: 'Slip not accepted', slip: 'Check the slip', part: 'A part is paid', over: 'Paid too much', paid: 'Paid', cancelled: 'Cancelled', refunded: 'Refunded' };
  const PART = { hold: 'On hold', pending: 'Pending', approved: 'Approved', alone: 'No commission', none: 'None', unpaid: 'Not paid' }; // the shop's part of an order
  let cap = { leaders: 0, partners: 0 }; // the places in one team
  const val = (c, x) => (c.kind === 'm' ? money(x[c.key]) : c.kind === 'n' ? String(x[c.key]) : esc(c.show ? c.show(x) : x[c.key] || '-'));
  const cell = (c, x) => `${c.strong ? `<b>${val(c, x)}</b>` : val(c, x)}${c.sub && c.sub(x) ? `<div class="small muted">${esc(c.sub(x))}</div>` : ''}`;
  const cls = (c, x) => `${c.kind === 't' ? '' : 'num'}${c.kind === 'm' && x[c.key] < 0 ? ' rp-minus' : c.kind !== 't' && !x[c.key] ? ' rp-zero' : ''}`;
  const sums = (cols, rows) => Object.fromEntries(cols.filter((c) => c.kind !== 't').map((c) => [c.key, rows.reduce((t, x) => t + x[c.key], 0)]));

  TN.reports = function ({ shell, dateSpan, datePresets, downloadCsv }) {
    const state = { tab: 'months', when: 'month', from: '', to: '', pick: {} }; // kept while the admin panel is open
    async function view(el) {
      shell.actions('');
      let data = null;
      let turn = 0;
      el.innerHTML = `<div class="rp-dates"><label><span class="sr-only">Dates</span><select class="select" id="rpWhen">${datePresets().map(([k, v]) => `<option value="${k}" ${state.when === k ? 'selected' : ''}>${k ? v : 'All time'}</option>`).join('')}</select></label>
          <span class="rp-pick" id="rpPick" ${state.when === 'custom' ? '' : 'hidden'}><input class="input" type="date" id="rpFrom" value="${state.from}" aria-label="From"><span class="small muted">to</span><input class="input" type="date" id="rpTo" value="${state.to}" aria-label="To"></span>
          <span class="small muted" id="rpSpan"></span></div>
        <div class="stats" id="rpStats"></div><div id="rpWarn"></div>
        <div class="chips" id="rpTabs" role="tablist" style="margin:16px 0 14px"></div><div id="rpBody"></div>`;

      const span = () => dateSpan(state.when, state.from, state.to) || { from: '', to: '' };
      function drawTop() {
        const t = data.total;
        $('#rpSpan').textContent = data.from || data.to ? `${data.from ? day(data.from) : 'The start'} to ${day(data.to || data.today)}` : 'Everything up to today';
        $('#rpStats').innerHTML = TN.statCard({ label: 'Sales', value: money(t.sales), sub: `${plural(t.orders, 'paid order', 'paid orders')}${t.renewals ? `, ${plural(t.renewals, 'renewal', 'renewals')}` : ''}`, ic: 'receipt', hl: true })
          + TN.statCard({ label: 'Refunds', value: money(t.refunds), sub: plural(data.refunds.length, 'refund', 'refunds'), ic: 'refresh', tone: t.refunds ? 'bad' : '' })
          + TN.statCard({ label: 'Commission', value: money(t.commission), sub: `${money(t.paid_out)} paid to agents`, ic: 'users', tone: 'info' })
          + TN.statCard({ label: 'Profit', value: money(t.profit), sub: `Your cost ${money(t.cost)}`, ic: 'chart', tone: 'ok' });
        $('#rpWarn').innerHTML = t.no_cost ? `<div class="notice" style="margin-top:14px">${icon('info')}<div>${money(t.no_cost)} of these sales have no cost, so the real profit can be lower. Add your costs in Payouts, Missing costs. They go into these orders too.</div></div>` : '';
      }
      function drawTab() {
        $('#rpTabs').innerHTML = Object.entries(TABLES).map(([k, t]) => `<button type="button" role="tab" aria-selected="${state.tab === k}" class="chip ${state.tab === k ? 'active' : ''}" data-tab="${k}">${t.tab}${k === 'months' ? '' : ` <span class="count">${data[k].length}</span>`}</button>`).join('');
        const t = TABLES[state.tab];
        const rows = state.tab === 'months' ? [...data.months].reverse().filter((x, i) => !i || x.orders || x.refunds || x.paid_out) : data[state.tab].filter((x) => (t.pick || []).every(([k]) => !state.pick[k] || String(x[k]) === state.pick[k]));
        // The choices above a table. What is not in these dates any more falls back to all.
        const picks = t.pick && data[state.tab].length ? `<div class="rp-picks">${t.pick.map(([k, l, f]) => { const all = new Map(data[state.tab].map((x) => [String(x[k]), f(x)])); return `<label><span class="sr-only">${l}</span><select class="select" data-pick="${k}"><option value="">${l}: all</option>${[...all].sort((a, b) => a[1].localeCompare(b[1])).map(([v, n]) => `<option value="${esc(v)}" ${state.pick[k] === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`; }).join('')}</div>` : '';
        const note = t.note ? `<p class="small muted rp-note">${t.note}</p>` : '';
        if (!rows.length) { $('#rpBody').innerHTML = `${picks}<div class="empty card"><div class="ei">${icon('chart', 'lg')}</div><b>${t.none}</b>Choose other dates to see more.</div>`; return; }
        const sum = sums(t.cols, rows);
        const [head, ...rest] = t.cols;
        const chart = state.tab === 'months' ? `<div class="card rp-chart"><div class="card-title"><h3>Income each month</h3><span class="rp-key"><i></i>Sales <i class="b"></i>Profit</span></div>
          ${TN.barChart(data.months.map((x) => ({ label: monthName(x.month, { month: 'long', year: 'numeric' }), short: monthName(x.month, { month: 'short' }), sales: x.sales, profit: x.profit })), { keys: ['sales', 'profit'], labels: ['Sales', 'Profit'], fmt: money })}</div>` : '';
        const extra = state.tab === 'plans' ? `<p class="rp-lead"><b>${money(data.plans_now.monthly)}</b> comes in every month from ${plural(data.plans_now.active + data.plans_now.overdue, 'running plan', 'running plans')}${data.plans_now.overdue ? `, and ${data.plans_now.overdue} of them ${data.plans_now.overdue === 1 ? 'is' : 'are'} overdue` : ''}.</p>` : '';
        $('#rpBody').innerHTML = `${chart}${extra}${picks}<div class="fsum"><span><b>${rows.length}</b> ${rows.length === 1 ? 'row' : 'rows'}</span><span class="spacer"></span><button type="button" class="btn sm ghost" id="rpCsv">${icon('download', 'sm')}Export CSV</button></div>
          <div class="table-wrap d-only"><table class="t rp-t"><thead><tr>${t.cols.map((c) => `<th class="${c.kind === 't' ? '' : 'num'}">${c.label}</th>`).join('')}</tr></thead>
            <tbody>${rows.map((x) => `<tr>${t.cols.map((c) => `<td class="${cls(c, x)}">${cell(c, x)}</td>`).join('')}</tr>`).join('')}</tbody>
            <tfoot><tr>${t.cols.map((c, i) => `<td class="${c.kind === 't' ? '' : 'num'}">${i ? (c.kind === 't' ? '' : val(c, sum)) : 'Total'}</td>`).join('')}</tr></tfoot></table></div>
          <div class="m-list m-only">${[{ total: true }, ...rows].map((x) => { const v = x.total === true ? sum : x; return `<div class="m-item rp-card ${x.total === true ? 'all' : ''}"><b>${x.total === true ? 'Total' : cell({ ...head, strong: false }, x)}</b>
            <dl>${rest.filter((c) => (x.total === true ? c.kind !== 't' : c.kind === 't' ? x[c.key] : x[c.key] || c.strong)).map((c) => `<div><dt>${c.label}</dt><dd class="${cls(c, v)}">${cell(c, v)}</dd></div>`).join('')}</dl></div>`; }).join('')}</div>${note}`;
        $('#rpCsv').onclick = () => {
          const cols = [...t.cols, ...(t.extra || [])];
          // A date or a month stays as it is saved (2026-12-31), so Excel can sort it.
          const raw = (c, x) => (c.kind !== 't' || c.key === 'day' || c.key === 'month' ? x[c.key] : c.show ? c.show(x) : x[c.key]);
          const s = state.tab === 'months' ? '' : `-${data.from || 'start'}-to-${data.to || data.today}`;
          downloadCsv(`report-${state.tab}${s}.csv`, cols.map((c) => c.label), rows.map((x) => cols.map((c) => raw(c, x))));
        };
      }
      async function load() {
        const me = ++turn;
        const s = span();
        $('#rpBody').setAttribute('aria-busy', 'true');
        const d = await api(`/api/admin/reports?from=${s.from || ''}&to=${s.to || ''}`);
        if (me !== turn || !$('#rpBody')) return; // other dates were chosen meanwhile, or the page was left
        data = d;
        cap = d.cap;
        for (const t of Object.entries(TABLES)) for (const [k] of t[1].pick || []) if (!d[t[0]].some((x) => String(x[k]) === state.pick[k])) delete state.pick[k];
        $('#rpBody').removeAttribute('aria-busy');
        drawTop(); drawTab();
      }
      const again = () => load().catch((ex) => TN.toast(ex.message, 'error'));
      $('#rpWhen').onchange = (e) => {
        state.when = e.target.value;
        $('#rpPick').hidden = state.when !== 'custom';
        if (state.when !== 'custom' || state.from || state.to) again();
      };
      for (const [id, k] of [['#rpFrom', 'from'], ['#rpTo', 'to']]) $(id).onchange = (e) => { state[k] = e.target.value; again(); };
      $('#rpTabs').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) { state.tab = b.dataset.tab; drawTab(); } };
      $('#rpBody').addEventListener('change', (e) => { const k = e.target.dataset.pick; if (k) { state.pick[k] = e.target.value; drawTab(); } });
      await load();
    }
    return { view };
  };
})();
