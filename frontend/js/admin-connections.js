/* Admin -> Connections: other products (OnlineXco first) that send their payments to SmartTime by themselves.
   admin.js calls TN.connections({ shell }) once and gets { view, badge }. The server side is backend/src/events.js. */
(function () {
  'use strict';
  const { icon, esc, $, $$, api, toast } = TN;
  const MODE = { test: ['Test', 'warn'], live: ['Live', 'ok'], off: ['Off', 'bad'] };
  const STATUS = { done: ['Done', 'ok'], ignored: ['Not needed', ''], waiting: ['Waiting', 'warn'], failed: ['Problem', 'bad'] };
  const EVENT = { 'subscription.created': 'New customer', 'payment.success': 'Payment', 'payment.failed': 'Payment failed', 'subscription.renewed': 'Renewal', 'subscription.cancelled': 'Cancelled',
    'subscription.expired': 'Ended', 'subscription.reactivated': 'Started again', 'subscription.upgraded': 'Plan changed', 'payment.refunded': 'Refund' };
  const pill = ([l, t]) => `<span class="badge ${t}">${l}</span>`;
  const when = (s) => (s ? `${TN.fmtDate(s)}, ${s.slice(11, 16)}` : '');

  TN.connections = function ({ shell }) {
    let filter = 'open';
    async function badge() { try { shell.setBadge('connections', (await api('/api/admin/connections/open')).n); } catch { /* later */ } }

    // A window with a form; an error is shown inside it.
    function ask({ title, body, ok, danger, save }) {
      const m = TN.modal({ title, body: `<form class="sec-form" novalidate>${body}<div class="form-error" role="alert" hidden></div>
        <div class="row" style="justify-content:flex-end;gap:10px"><button type="button" class="btn ghost" data-cancel>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}">${ok}</button></div></form>` });
      const f = $('form', m.el); const b = $('button:not([type])', f); const err = $('.form-error', f);
      $('[data-cancel]', f).onclick = m.close;
      f.onsubmit = async (e) => {
        e.preventDefault(); err.hidden = true; TN.setBusy(b, true);
        try { await save(f, m); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
        TN.setBusy(b, false);
      };
    }
    const pw = '<label class="field"><span>Your current password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>';
    function showSecret({ secret, code }, url) {
      const m = TN.modal({ title: 'Secret key', body: `<p style="margin:0 0 14px">Give this key to the developer of the product. It is shown only now. Send it in a private way, and never put it in a public place: whoever has it can report sales.</p>
        <div class="cx-lines"><div><small>Secret key</small><code>${esc(secret)}</code></div><div><small>Product code</small><code>${esc(code)}</code></div><div><small>Address</small><code>${esc(url)}</code></div></div>`,
      foot: `<button type="button" class="btn ghost" data-copy>${icon('copy', 'sm')}Copy the key</button><button type="button" class="btn primary" data-close>I saved it</button>` });
      $('[data-copy]', m.el).onclick = async () => { await TN.copyText(secret); toast('Key copied'); };
    }
    async function openEvent(id) {
      const e = await api(`/api/admin/connections/events/${id}`);
      let body = e.body; try { body = JSON.stringify(JSON.parse(body), null, 2); } catch { /* as it came */ }
      const open = !e.test && (e.status === 'failed' || e.status === 'waiting');
      const m = TN.modal({ title: EVENT[e.event] || e.event || 'Event', body: `<div class="row wrap-row" style="gap:8px">${pill(STATUS[e.status])}<span class="muted">${esc(e.name)}, ${esc(when(e.created_at))}${e.tries > 1 ? `, ${e.tries} tries` : ''}</span></div>
          <p style="margin:12px 0"><b>${esc(e.result)}</b></p>
          ${e.status === 'waiting' ? '<p class="muted">It goes on by itself when the missing event comes.</p>' : open ? '<p class="muted">Put right what it says (for example a plan code in Products), then try again. If the data itself is wrong, their developer has to send it again.</p>' : ''}
          <pre class="cx-body">${esc(body)}</pre>`,
        foot: `<button type="button" class="btn ghost" data-close>Close</button>${open ? '<button type="button" class="btn primary" data-again>Try again</button>' : ''}` });
      const b = $('[data-again]', m.el);
      if (b) b.onclick = async () => {
        TN.setBusy(b, true);
        try {
          const r = await api(`/api/admin/connections/events/${id}/again`, { method: 'POST', body: {} });
          toast(r.result, r.status === 'failed' ? 'error' : undefined); m.close(); shell.refresh(); badge();
        } catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); }
      };
    }

    async function view(page) {
      const d = await api('/api/admin/connections');
      page.innerHTML = '<div class="cx"></div>'; // a box of its own, so its clicks do not stay behind on the next page
      const el = page.firstChild;
      shell.actions(`<a class="btn sm ghost" href="${esc(d.guide)}" target="_blank" rel="noopener">${icon('book', 'sm')}Developer guide</a>${d.ready && d.products.length ? `<button class="btn sm primary" data-new>${icon('plus', 'sm')}Connect a product</button>` : ''}`);
      const connect = () => ask({ title: 'Connect a product', ok: 'Connect',
        body: `<p class="muted" style="margin:0">It starts in test mode: events are checked, but no order or commission is made until you press Go live.</p>
          <label class="field"><span>Product</span><select class="select" name="product">${d.products.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.code)}: ${p.plans.map(esc).join(', ')})</option>`).join('')}</select></label>`,
        save: async (f, m) => { const r = await api('/api/admin/connections', { method: 'POST', body: { product_id: f.product.value } }); m.close(); showSecret(r, d.url); shell.refresh(); } });
      $$('#topActions [data-new], #pageHead [data-new]').forEach((b) => { b.onclick = connect; });

      const checkText = (l) => {
        const k = l.check;
        if (!k) return `<span class="sec-ic">${icon('calendar')}</span><div><b>No daily check yet</b><small>${esc(l.name)} sends a list of each day's payments, to find lost ones</small></div>`;
        const n = k.missing.length + k.different.length + k.extra.length;
        const ids = [...k.missing, ...k.different, ...k.extra].map((x) => x.payment_id || x.refund_id);
        return `<span class="sec-ic ${n ? 'warn' : 'ok'}">${icon(n ? 'alert' : 'check')}</span><div><b>${n ? `${n} difference${n === 1 ? '' : 's'} on ${esc(TN.fmtDate(`${k.day} 00:00:00`))}` : `Everything matched on ${esc(TN.fmtDate(`${k.day} 00:00:00`))}`}</b>
          <small>${n ? esc([k.missing.length && `${k.missing.length} not received`, k.different.length && `${k.different.length} with another amount`, k.extra.length && `${k.extra.length} only in SmartTime`].filter(Boolean).join(', ') + `: ${ids.slice(0, 6).join(', ')}${ids.length > 6 ? '...' : ''}`) : `${k.sent} payments and refunds compared`}</small></div>`;
      };
      const card = (l) => `<section class="card cx-card" data-id="${l.product_id}"><div class="card-title"><h3>${esc(l.name)}</h3>${pill(MODE[l.mode])}</div>
        <p class="muted" style="margin:0 0 6px">${{ test: 'Events are checked, but no order or commission is made.', live: 'Each payment becomes an order, with its commission.', off: 'Events are refused.' }[l.mode]}</p>
        <div class="sec-row"><span class="sec-ic ${l.failed ? 'bad' : l.waiting ? 'warn' : l.done ? 'ok' : ''}">${icon(l.failed ? 'alert' : 'refresh')}</span><div><b>${l.done} done${l.waiting ? `, ${l.waiting} waiting` : ''}${l.failed ? `, ${l.failed} with a problem` : ''}</b><small>${l.last_at ? `Last heard ${esc(when(l.last_at))}` : 'Nothing received yet'}</small></div></div>
        ${l.key_ok ? '' : `<div class="sec-row"><span class="sec-ic bad">${icon('alert')}</span><div><b>The secret key can't be read</b><small>${d.ready ? 'INTEGRATION_KEY was changed. Put the old one back, or make a new secret key.' : 'INTEGRATION_KEY is missing in Vercel.'} Until then events are not taken, and ${esc(l.name)} tries again later.</small></div></div>`}
        ${l.mode === 'test' ? '' : `<div class="sec-row">${checkText(l)}</div>`}
        <div class="cx-lines"><div><small>Product code</small><code>${esc(l.code)}</code></div><div><small>Plan codes</small><code>${l.plans.map(esc).join(', ') || '-'}</code></div><div><small>Sign-up page for agents' links</small>${l.signup_url ? `<code>${esc(l.signup_url)}</code>` : '<span class="muted">Not set</span>'}</div></div>
        <div class="sec-acts" style="display:flex;flex-wrap:wrap;gap:8px">${l.mode === 'live' ? '' : '<button class="btn sm primary" data-act="live">Go live</button>'}<button class="btn sm ghost" data-act="url">Sign-up page</button><button class="btn sm ghost" data-act="secret">New secret key</button>${l.mode === 'off' ? '' : '<button class="btn sm ghost" data-act="off">Turn off</button>'}</div></section>`;
      // The keys of the products are locked with INTEGRATION_KEY, which only the server knows.
      const setup = d.ready ? '' : `<section class="card"><div class="card-title"><h3>One step first</h3>${pill(['Not ready', 'warn'])}</div>
        <p class="muted" style="margin:0 0 10px">The secret keys of your products are kept locked. The server needs its own key to open them.</p>
        <ol class="cx-steps"><li>Press <b>Copy a new server key</b>. It is not shown or saved here.</li>
          <li>Vercel &rarr; this project &rarr; Settings &rarr; Environment Variables: add <code>INTEGRATION_KEY</code>, paste the key as its value, and save.</li>
          <li>Vercel &rarr; Deployments &rarr; the newest one &rarr; Redeploy. Then open this page again.</li></ol>
        <p class="muted" style="margin:10px 0 14px">Do not change or delete it later: the products then need new secret keys.</p>
        <button type="button" class="btn sm primary" data-server-key>${icon('copy', 'sm')}Copy a new server key</button></section>`;
      const list = () => {
        const rows = d.events.filter((e) => filter === 'all' || (!e.test && (e.status === 'failed' || e.status === 'waiting')));
        const n = d.events.filter((e) => !e.test && (e.status === 'failed' || e.status === 'waiting')).length;
        $('#cxEvents').innerHTML = `<div class="chips" role="tablist" style="margin-bottom:12px">${[['open', 'Needs a look', n], ['all', 'All events', d.events.length]].map(([k, l, c]) => `<button type="button" role="tab" aria-selected="${filter === k}" class="chip ${filter === k ? 'active' : ''}" data-tab="${k}">${l} <span class="count">${c}</span></button>`).join('')}</div>
          ${rows.map((e) => `<button type="button" class="sec-row cx-ev" data-ev="${e.id}"><div><b>${esc(EVENT[e.event] || e.event || 'Event')}${e.test ? ' (test)' : ''}</b><small>${esc(e.result)}</small><small>${esc([when(e.created_at), e.subscription_id, e.event_id].filter(Boolean).join(', '))}</small></div>${pill(STATUS[e.status])}</button>`).join('')
          || `<p class="sec-none">${filter === 'open' ? 'Nothing needs you.' : 'No events yet.'}</p>`}`;
      };
      el.innerHTML = setup + (d.links.length ? `<div class="cx-cards">${d.links.map(card).join('')}</div><section class="card sec-out" style="display:block"><div class="card-title"><h3>Events</h3></div><div id="cxEvents"></div></section>`
        : `<div class="empty card">${icon('link', 'lg')}<b>No product is connected yet</b>${d.products.length ? 'Connect OnlineXco, and its payments come here with the right commission by themselves.' : 'Give a product and its monthly plans a code in Products first.'}</div>`);
      if (d.links.length) list();
      el.onclick = (e) => {
        const t = e.target.closest('[data-tab]'); const ev = e.target.closest('[data-ev]'); const a = e.target.closest('[data-act]');
        if (t) { filter = t.dataset.tab; list(); }
        if (ev) openEvent(ev.dataset.ev).catch((ex) => toast(ex.message, 'error'));
        if (e.target.closest('[data-server-key]')) {
          const key = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
          TN.copyText(key).then(() => toast('Key copied. Paste it in Vercel now.'), () => toast('The key could not be copied', 'error'));
        }
        if (!a) return;
        const l = d.links.find((x) => x.product_id === Number(a.closest('[data-id]').dataset.id));
        const put = (body) => api(`/api/admin/connections/${l.product_id}`, { method: 'PUT', body });
        const then = (m, text) => { m.close(); toast(text); shell.refresh(); badge(); };
        ({
          live: () => ask({ title: `Go live with ${esc(l.name)}?`, ok: 'Go live', body: `<p class="muted" style="margin:0">From now on each payment makes a real order and real commission. ${l.mode === 'test' ? 'The test events are deleted.' : ''}</p>${pw}`,
            save: async (f, m) => { await put({ mode: 'live', password: f.password.value }); then(m, `${l.name} is live`); } }),
          off: () => ask({ title: `Turn off ${esc(l.name)}?`, ok: 'Turn off', danger: true, body: '<p class="muted" style="margin:0">New events are refused until you go live again. Orders and commission that are here stay.</p>',
            save: async (f, m) => { await put({ mode: 'off' }); then(m, `${l.name} is off`); } }),
          url: () => ask({ title: 'Sign-up page', ok: 'Save', body: `<p class="muted" style="margin:0">Agents share this page. Their code is added to the link as ?ref=CODE, and ${esc(l.name)} must save it with the new customer. The agents see it when the connection is live.</p>
              <label class="field"><span>Link</span><input class="input" name="url" type="url" maxlength="300" value="${esc(l.signup_url)}" placeholder="https://..."></label>`,
            save: async (f, m) => { await put({ signup_url: f.url.value }); then(m, 'Saved'); } }),
          secret: () => ask({ title: 'Make a new secret key?', ok: 'Make a new key', danger: true, body: `<p class="muted" style="margin:0">The old key stops working at once. ${esc(l.name)} can't send events until its developer puts in the new one.</p>${pw}`,
            save: async (f, m) => { const r = await api(`/api/admin/connections/${l.product_id}/secret`, { method: 'POST', body: { password: f.password.value } }); m.close(); showSecret(r, d.url); } }),
        })[a.dataset.act]();
      };
    }
    return { view, badge };
  };
})();
