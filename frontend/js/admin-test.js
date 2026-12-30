/* Admin -> Test data: only on the test site. Makes made-up people and orders, and compares the commission with the numbers of the specification.
   admin.js calls TN.testData({ shell }) once and gets { view }. The server side is backend/src/test-site.js. */
(function () {
  'use strict';
  const { icon, esc, $, api, toast, money } = TN;
  const LEVEL = { 1: 'Business Development Manager', 2: 'Team Leader', 3: 'Sales Partner' };
  const STATUS = { active: '', pending: 'waiting for approval', suspended: 'suspended' };
  const row = (tone, ic, title, lines, end = '') => `<div class="sec-row"><span class="sec-ic ${tone}">${icon(ic)}</span><div><b>${title}</b>${lines.map((l) => `<small>${l}</small>`).join('')}</div>${end}</div>`;

  TN.testData = function ({ shell }) {
    async function view(page) {
      const d = await api('/api/admin/test');
      page.innerHTML = '<div class="cx"></div>'; // a box of its own, so its clicks do not stay behind on the next page
      const el = page.firstChild;
      const bad = d.checks.filter((c) => !c.ok).length;
      el.innerHTML = `<section class="card">${row(d.filled_at ? 'ok' : 'warn', 'refresh', d.filled_at ? 'The test data is ready' : 'This test site is empty',
        [d.filled_at ? `Made on ${TN.fmtDate(d.filled_at)}, ${d.filled_at.slice(11, 16)}. "Start again" deletes everything here and makes it new.` : 'Make 64 people, the Gloma products and some orders with one press.'],
        `<button type="button" class="btn sm primary" data-fill>${d.filled_at ? 'Start again' : 'Make test data'}</button>`)}
        ${row('ok', 'chat', 'Emails and SMS', [`All of them go to ${esc(d.emails.join(', '))}, whoever they are for.`])}</section>
        ${d.checks.length ? `<section class="card"><div class="card-title"><h3>Commission</h3><span class="badge ${bad ? 'bad' : 'ok'}">${bad ? `${bad} wrong` : 'All correct'}</span></div>
          ${d.checks.map((c) => row(c.ok ? 'ok' : 'bad', c.ok ? 'check' : 'alert', esc(c.title), [c.got.map((x) => money(x)).join(' / ') || 'Nothing', ...(c.ok ? [] : [`It should be ${c.want.map((x) => money(x)).join(' / ')}`])])).join('')}</section>` : ''}
        ${d.people.length ? `<section class="card"><div class="card-title"><h3>Sign in as</h3></div><p class="small muted">Everybody has the same password: TEST_PASSWORD from Vercel. Use another browser or a private window, so you stay signed in here.</p>
          ${d.people.map((p) => row('', 'user', esc(p.email), [[LEVEL[p.level], p.district, STATUS[p.status]].filter(Boolean).join(', '), `Agent code ${esc(p.agent_code)}`],
          `<button type="button" class="btn sm ghost" data-copy="${esc(p.email)}" aria-label="Copy ${esc(p.email)}">${icon('copy', 'sm')}</button>`)).join('')}</section>` : ''}`;
      el.onclick = async (e) => {
        const c = e.target.closest('[data-copy]'); const b = e.target.closest('[data-fill]');
        if (c) TN.copyText(c.dataset.copy);
        if (!b || (d.filled_at && !confirm('Delete everything on this test site and start again?'))) return;
        TN.setBusy(b, true, 'Making it...');
        try { const r = await api('/api/admin/test/fill', { method: 'POST', body: {} }); toast(`${r.people} people and their orders are ready`); shell.refresh(); shell.refreshBell(); } catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); }
      };
    }
    return { view };
  };
})();
