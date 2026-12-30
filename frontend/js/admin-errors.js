/* Admin -> Errors: what broke on the site, once each with a count. admin.js calls TN.errors({ shell }) once and gets { view }.
   The server side is backend/src/problems.js. Errors on visitors' screens come from watch.js. */
(function () {
  'use strict';
  const { icon, esc, $, api, toast } = TN;
  const KIND = { server: ['On the site', 'bad', 'alert'], job: ['By itself', 'bad', 'refresh'], browser: ["On a visitor's screen", 'warn', 'phone'], mail: ['Email', 'warn', 'chat'], sms: ['SMS', 'warn', 'phoneCall'] };
  const when = (s) => `${TN.fmtDate(s)}, ${s.slice(11, 16)}`;
  const times = (n) => (n === 1 ? 'Once' : `${n} times`);

  TN.errors = function ({ shell }) {
    let tab = 'open';
    function open(p) {
      const text = [`${KIND[p.kind][0]}: ${p.what}`, p.spot && `Where: ${p.spot}`, `${times(p.n)}, first ${p.first_at}, last ${p.last_at}`, p.device && `Device: ${p.device}`, p.detail].filter(Boolean).join('\n');
      const m = TN.modal({ title: 'Error', body: `<div class="row wrap-row" style="gap:8px"><span class="badge ${KIND[p.kind][1]}">${KIND[p.kind][0]}</span>${p.back ? '<span class="badge warn">Came back</span>' : ''}</div>
          <p style="margin:12px 0;overflow-wrap:anywhere"><b>${esc(p.what)}</b></p>
          <div class="cx-lines">${[['Where', p.spot], ['How often', `${times(p.n)}, first ${when(p.first_at)}`], ['Last time', when(p.last_at)], ['Device', p.device]].filter(([, v]) => v).map(([k, v]) => `<div><small>${k}</small><span>${esc(v)}</span></div>`).join('')}</div>
          ${p.detail ? `<pre class="cx-body" style="margin-top:14px">${esc(p.detail)}</pre>` : ''}`,
        foot: `<button type="button" class="btn ghost" data-copy-all>${icon('copy', 'sm')}Copy</button><span class="spacer"></span><button type="button" class="btn primary" data-fix>${p.fixed ? 'Open again' : 'Mark as fixed'}</button>` });
      $('[data-copy-all]', m.el).onclick = () => TN.copyText(text);
      $('[data-fix]', m.el).onclick = async (e) => {
        TN.setBusy(e.currentTarget, true);
        try { await api(`/api/admin/problems/${p.id}`, { method: 'PUT', body: { fixed: !p.fixed } }); m.close(); toast(p.fixed ? 'Opened again' : 'Marked as fixed'); shell.refresh(); shell.refreshBell(); } catch (ex) { m.close(); toast(ex.message, 'error'); }
      };
    }

    async function view(page) {
      const d = await api('/api/admin/problems');
      page.innerHTML = '<div class="cx"></div>'; // a box of its own, so its clicks do not stay behind on the next page
      const el = page.firstChild;
      const sets = { open: d.list.filter((p) => p.open), small: d.list.filter((p) => !p.open && !p.fixed), fixed: d.list.filter((p) => p.fixed) };
      const none = { open: ['check', 'Nothing is broken', 'When something breaks, it shows here and every admin gets an email.'], small: ['check', 'Nothing here', "Errors that came once or twice on somebody's screen. Mostly old phones and browser add-ons."], fixed: ['check', 'Nothing here', 'Errors you mark as fixed. One that comes back opens again by itself.'] };
      const mails = !d.mail_on ? ['warn', 'Emails can not be sent', 'Gmail is not connected. See Settings.'] : !d.alert_on ? ['warn', 'Error emails are off', 'Turn them on in Security, Protection.'] : ['ok', 'Error emails are on', 'The first time an error happens, then at most once a day.'];
      const draw = () => {
        const rows = sets[tab];
        el.innerHTML = `<section class="card"><div class="sec-row" style="border-top:0"><span class="sec-ic ${mails[0]}">${icon('bell')}</span><div><b>${mails[1]}</b><small>${mails[2]}</small></div>${d.mail_on ? '<button type="button" class="btn sm ghost" data-test>Send a test</button>' : ''}</div>
            <div class="sec-row"><span class="sec-ic">${icon('clock')}</span><div><b>When the whole site is down</b><small>The site can't tell you that by itself. A free watcher like UptimeRobot can: give it this address.</small><small><code>${esc(d.health)}</code></small></div><button type="button" class="btn sm ghost" data-health aria-label="Copy the address">${icon('copy', 'sm')}Copy</button></div></section>
          <div class="chips" role="tablist" style="margin:18px 0 14px">${[['open', 'Open'], ['small', 'Seen once or twice'], ['fixed', 'Fixed']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="chip ${tab === k ? 'active' : ''}" data-tab="${k}">${l} <span class="n">${sets[k].length}</span></button>`).join('')}</div>
          ${rows.length ? `<section class="card sec-out" style="display:block">${rows.map((p, i) => `<button type="button" class="sec-row cx-ev" ${i ? '' : 'style="border-top:0"'} data-id="${p.id}"><span class="sec-ic ${p.fixed ? 'ok' : KIND[p.kind][1]}">${icon(p.fixed ? 'check' : KIND[p.kind][2])}</span>
            <div><b>${esc(p.what)}</b><small>${esc([KIND[p.kind][0], p.spot].filter(Boolean).join(', '))}</small><small>${times(p.n)}, last ${when(p.last_at)}</small></div>${p.back && !p.fixed ? '<span class="badge warn">Came back</span>' : ''}</button>`).join('')}</section>`
            : `<div class="empty card">${icon(none[tab][0], 'lg')}<b>${none[tab][1]}</b>${none[tab][2]}</div>`}`;
      };
      draw();
      el.onclick = async (e) => {
        const t = e.target.closest('[data-tab]'); const p = e.target.closest('[data-id]'); const b = e.target.closest('[data-test]');
        if (t) { tab = t.dataset.tab; draw(); }
        if (p) open(d.list.find((x) => x.id === Number(p.dataset.id)));
        if (e.target.closest('[data-health]')) TN.copyText(d.health);
        if (b) {
          TN.setBusy(b, true, 'Sending...');
          try { toast(`Test email sent to ${(await api('/api/admin/problems/test', { method: 'POST', body: {} })).to}`); } catch (ex) { toast(ex.message, 'error'); }
          TN.setBusy(b, false);
        }
      };
    }
    return { view };
  };
})();
