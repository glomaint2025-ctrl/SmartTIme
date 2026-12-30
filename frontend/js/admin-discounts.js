/* Admin -> Discounts: codes customers type at the checkout. admin.js calls TN.discounts({ shell }) once and gets { view }.
   A discount for one order is given in the order's window (admin.js). The server side is in backend/server.js ("discount codes"). */
(function () {
  'use strict';
  const { icon, esc, $, api, toast, money } = TN;

  TN.discounts = function ({ shell }) {
    // Letters and numbers that are not mixed up when read out.
    const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map((x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');

    function form(d, products) {
      const x = d || { code: '', kind: 'percent', value: '', product_id: null, last_day: '', max_uses: 0, once: 1, active: 1, note: '' };
      const known = !x.product_id || products.some((p) => p.id === x.product_id);
      const m = TN.modal({
        title: d ? `Discount code ${esc(d.code)}` : 'New discount code',
        body: `<form class="form-grid" id="dcForm" novalidate>
          ${d ? '' : `<label class="field"><span>Code</span><div class="row" style="gap:8px"><input class="input" name="code" maxlength="20" autocomplete="off" style="text-transform:uppercase;flex:1;min-width:0" placeholder="e.g. NEWYEAR10">
            <button type="button" class="btn ghost" data-make>Make one</button></div></label>`}
          <div class="grid-2"><label class="field"><span>Type</span><select class="select" name="kind"><option value="percent">Percent (%)</option><option value="fixed" ${x.kind === 'fixed' ? 'selected' : ''}>Amount (Rs.)</option></select></label>
            <label class="field"><span id="dcVal"></span><input class="input" name="value" type="number" inputmode="numeric" min="1" value="${x.value}"></label></div>
          <label class="field"><span>For</span><select class="select" name="product"><option value="">All products</option>${known ? '' : `<option value="${x.product_id}" selected>${esc(x.product)}</option>`}${products.map((p) => `<option value="${p.id}" ${p.id === x.product_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
          <div class="grid-2"><label class="field"><span>Last day <span class="hint">(optional)</span></span><input class="input" name="last" type="date" value="${esc(x.last_day)}"></label>
            <label class="field"><span>How many orders <span class="hint">(empty = no limit)</span></span><input class="input" name="max" type="number" inputmode="numeric" min="1" value="${x.max_uses || ''}"></label></div>
          <label class="check"><input type="checkbox" name="once" ${x.once ? 'checked' : ''}> One time for each phone number</label>
          ${d ? `<label class="check"><input type="checkbox" name="active" ${x.active ? 'checked' : ''}> Customers can use it</label>` : ''}
          <label class="field"><span>Note for you <span class="hint">(optional)</span></span><input class="input" name="note" maxlength="200" value="${esc(x.note)}"></label>
          <p class="small muted" style="margin:0">Agents earn from the lower price. A monthly plan gets the discount on this payment only.</p>
          <div class="form-error" role="alert" hidden></div></form>`,
        foot: `${d && !d.ever ? '<button type="button" class="btn danger" data-del>Delete</button>' : ''}<span class="spacer"></span><button type="button" class="btn ghost" data-close>Close</button><button type="submit" form="dcForm" class="btn primary" id="dcSave">${icon('check', 'sm')}Save</button>`,
      });
      const f = $('#dcForm', m.el); const err = $('.form-error', f);
      const label = () => { $('#dcVal', f).textContent = f.kind.value === 'fixed' ? 'Rupees off' : 'Percent off'; };
      f.kind.onchange = label; label();
      if (!d) $('[data-make]', f).onclick = () => { f.code.value = newCode(); };
      const send = async (b, method, path, body, done) => {
        err.hidden = true; TN.setBusy(b, true);
        try { await api(path, { method, body }); m.close(); toast(done); shell.refresh(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(b, false); }
      };
      f.onsubmit = (e) => {
        e.preventDefault();
        send($('#dcSave', m.el), d ? 'PUT' : 'POST', `/api/admin/discounts${d ? `/${d.id}` : ''}`, { code: d ? undefined : f.code.value, kind: f.kind.value, value: f.value.value, product_id: f.product.value || null, last_day: f.last.value,
          max_uses: f.max.value || 0, once: f.once.checked, active: d ? f.active.checked : true, note: f.note.value }, 'Saved');
      };
      const del = $('[data-del]', m.el);
      if (del) del.onclick = async () => { if (await TN.confirmBox(`Delete the code ${esc(d.code)}? No order has used it.`, { okText: 'Delete', danger: true })) send(del, 'DELETE', `/api/admin/discounts/${d.id}`, undefined, 'Deleted'); };
    }

    async function view(page) {
      const { list, products, today } = await api('/api/admin/discounts');
      page.innerHTML = '<div></div>'; // a box of its own, so its clicks do not stay behind on the next page
      const el = page.firstChild;
      shell.actions(`<button class="btn sm primary" data-new>${icon('plus', 'sm')}New code</button>`);
      document.querySelectorAll('#topActions [data-new], #pageHead [data-new]').forEach((b) => { b.onclick = () => form(null, products); });
      const state = (d) => (!d.active ? ['Off', ''] : d.last_day && d.last_day < today ? ['Ended', ''] : d.max_uses && d.used >= d.max_uses ? ['Used up', 'warn'] : ['On', 'ok']);
      const rule = (d) => [d.product ? esc(d.product) : 'All products', d.last_day && `until ${TN.fmtDate(`${d.last_day} 00:00:00`)}`, d.once && 'one time each'].filter(Boolean).join(', ');
      const sum = (k) => list.reduce((t, d) => t + d[k], 0);
      el.innerHTML = list.length ? `<div class="stats">
          ${TN.statCard({ label: 'Codes in use', value: list.filter((d) => state(d)[0] === 'On').length, sub: `${list.length} in all`, ic: 'tag', hl: true })}
          ${TN.statCard({ label: 'Sales with a code', value: money(sum('sales')), sub: `${sum('used')} orders`, ic: 'chart', tone: 'ok' })}
          ${TN.statCard({ label: 'Discount given', value: money(sum('off')), sub: 'On paid orders', ic: 'wallet', tone: 'warn' })}</div>
        <section class="card" style="margin-top:16px"><div class="list-rows">${list.map((d) => { const s = state(d); return `<button type="button" class="dc-row" data-id="${d.id}">
          <div><b class="dc-code">${esc(d.code)}</b> <span class="badge ${s[1]}">${s[0]}</span><small>${rule(d)}</small>${d.note ? `<small>${esc(d.note)}</small>` : ''}</div>
          <div class="dc-end"><b>${d.kind === 'percent' ? `${d.value}%` : money(d.value)}</b><small>Used ${d.used}${d.max_uses ? ` of ${d.max_uses}` : ''}${d.off ? `, ${money(d.off)} off` : ''}</small></div></button>`; }).join('')}</div></section>`
        : `<div class="empty card">${icon('tag', 'lg')}<b>No discount codes yet</b>Make a code and send it to your customers. They type it at the checkout.<br><br><button type="button" class="btn primary" data-first>New code</button></div>`;
      el.onclick = (e) => {
        const r = e.target.closest('[data-id]');
        if (r) form(list.find((d) => d.id === Number(r.dataset.id)), products);
        if (e.target.closest('[data-first]')) form(null, products);
      };
    }
    return { view };
  };
})();
