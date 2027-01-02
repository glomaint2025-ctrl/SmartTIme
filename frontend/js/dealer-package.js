/* The Package page of a shop owner: the one-time branding and training package. Order it or skip it, pay, check the artwork, and follow each part.
   dealer.js calls TN.dealerPackage({ dialog, field, badge }) once and gets the page. The prints come from kit-prints.js. */
(function () {
  'use strict';
  const { icon, esc, $, money, api, toast } = TN;
  const PAY = { unpaid: ['Waiting for payment', 'warn'], refused: ['Send the slip again', 'bad'], slip: ['We are checking the slip', 'info'], part: ['A part is paid', 'warn'], over: ['We are checking the payment', 'info'], paid: ['Paid', 'ok'], cancelled: ['Cancelled', ''], refunded: ['Money given back', ''] };
  const PART = { board: 'Outdoor board', certificate: 'Certificate', stand: 'A5 stand', training: 'Training' };
  const STEP = { pending: ['Not started', ''], printing: ['Printing', 'info'], ready: ['Ready', 'info'], dispatched: ['Sent to you', 'brand'], collected: ['Collected', 'brand'], received: ['You have it', 'ok'], booked: ['Booked', 'brand'], done: ['Done', 'ok'] };
  const ART = { sent: ['Please check it', 'warn'], approved: ['You approved it', 'ok'], changes: ['We are changing it', 'info'] };
  const badge = ([t, c]) => `<span class="badge ${c}">${t}</span>`;
  const terms = (t) => `<dl class="kt-terms">${Object.entries(TN.KIT_TERMS).filter(([k]) => t[k]).map(([k, l]) => `<div><dt>${l}</dt><dd>${esc(t[k])}</dd></div>`).join('')}</dl>`;

  TN.dealerPackage = ({ dialog, field, badge: count }) => async function page(view) {
    const d = await api('/api/dealer/kits');
    const open = d.kits.filter((k) => k.state === 'open'); const past = d.kits.filter((k) => k.state !== 'open');
    const free = d.branches.filter((b) => !open.some((k) => k.branch_id === b.id));
    count(open.filter((k) => (k.proof && k.proof.state === 'sent') || ['unpaid', 'refused', 'part'].includes(k.pay)).length);
    const offer = d.plan && free.length ? `<section class="card kt-offer"><div class="kt-head"><div><h2>Branding and Training</h2><p class="muted">For your shop front and your counter.</p></div><div class="kt-price"><b>${money(d.plan.price)}</b><small>You pay it once</small></div></div>
        ${terms(d.plan.terms)}
        <div class="notice">${icon('info', 'sm')}<div>You do not need it to sell. Your QR, your commission and your place in the list stay the same without it.</div></div>
        <div class="row wrap-row"><button type="button" class="btn primary" data-order>Order the package</button><a class="btn ghost" href="#overview">Skip</a></div></section>` : '';
    const pay = (k) => (k.state !== 'open' || k.paid_at ? '' : `<div class="kt-box">
        ${k.slip_note ? `<p class="ds-warn">${icon('alert', 'sm')}<span><b>We could not accept your slip.</b> <span>${esc(k.slip_note)}</span></span></p>` : ''}
        ${k.pay === 'over' ? '<p>We got more than the price. We call you about it.</p>' : `<div class="kt-due"><span>Still to pay</span><b>${money(k.due)}</b></div>
          ${d.bank ? `<p class="small muted">Transfer it to this account:</p><div class="bank-box">${esc(d.bank)}</div><div class="row wrap-row"><button type="button" class="btn sm ghost" data-copy="${esc(d.bank)}">${icon('copy', 'sm')}<span>Copy bank details</span></button><button type="button" class="btn sm ghost" data-copy="${k.due}">${icon('copy', 'sm')}<span>Copy amount</span></button></div>` : '<p>We will send you the bank details on WhatsApp.</p>'}
          ${k.slip ? `<div class="notice ok">${icon('check', 'sm')}<div>Thanks! We got your slip and we are checking it.</div></div>` : ''}
          <label class="btn ${k.slip ? 'ghost' : 'primary'} kt-up">${icon('upload', 'sm')}<span>${k.slip ? 'Upload a different slip' : 'Upload payment slip'}</span><input type="file" accept="image/*,application/pdf" data-slip class="sr-only"></label>`}</div>`);
    const art = (k) => (!k.proof ? (k.paid_at && k.state === 'open' ? `<div class="kt-box"><h3>Your board and A5 stand</h3><p class="muted">We are making the artwork. You check it here before we print.</p></div>` : '') : `<div class="kt-box"><div class="ds-top"><h3><span>Your board and A5 stand</span> <small>v${k.proof.version}</small></h3>${badge(ART[k.proof.state])}</div>
        ${k.proof.note ? `<p>${esc(k.proof.note)}</p>` : ''}${k.proof.reply ? `<p class="muted"><span>You wrote:</span> <span>${esc(k.proof.reply)}</span></p>` : ''}
        <div class="kt-pics"><div class="kt-pic wide" data-pic="board"></div><div class="kt-pic" data-pic="stand"></div></div>
        ${k.proof.state === 'sent' && k.state === 'open' ? `<p><b>Check the shop name, the address and the QR.</b> <span>Scan the QR on this page with your phone. We print exactly this.</span></p><div class="row wrap-row"><button type="button" class="btn primary" data-yes>${icon('check', 'sm')}<span>Approve it</span></button><button type="button" class="btn ghost" data-no>Ask for changes</button></div>` : ''}
        <div class="row wrap-row"><button type="button" class="btn sm ghost" data-print="board">${icon('download', 'sm')}<span>Board PDF</span></button><button type="button" class="btn sm ghost" data-print="stand">${icon('download', 'sm')}<span>A5 PDF</span></button></div></div>`);
    const part = (k, p) => `<div><div class="kt-part"><b>${PART[p.item]}</b><div class="small muted">${p.item === 'training' && p.at && p.state === 'booked' ? `<span>${TN.fmtDate(`${p.at}:00`, true)}</span>` : p.track && p.state !== 'received' ? `<span>Delivery number</span> <span>${esc(p.track)}</span>` : p.updated_at ? `<span>${TN.fmtDate(p.updated_at)}</span>` : ''}</div>
        ${p.item === 'certificate' && k.cert ? `<div class="small"><a class="linkish" href="${esc(new URL(k.cert.link).pathname + new URL(k.cert.link).search)}" target="_blank" rel="noopener">${esc(k.cert.serial)}</a></div>` : ''}</div>
        <div class="kt-end">${badge(STEP[p.state])}${['dispatched', 'collected'].includes(p.state) ? `<button type="button" class="btn sm primary" data-got="${p.item}">I have it</button>` : ''}</div></div>`;
    const card = (k) => `<section class="card kt" data-id="${k.id}"><div class="kt-head"><div><h2>${esc(k.shop)}, ${esc(k.city)}</h2><p class="muted"><span>${k.no}</span> · <span>${k.branch}</span> · <span>${TN.fmtDate(k.created_at)}</span></p></div>${badge(k.done ? ['Everything is done', 'ok'] : PAY[k.pay])}</div>
        <p class="muted"><span>${money(k.price)}</span> · <span>One payment. It is never charged again by itself.</span></p>${k.reason ? `<p>${esc(k.reason)}</p>` : ''}
        ${pay(k)}
        <div class="row wrap-row"><button type="button" class="btn sm ghost" data-print="invoice">${icon('download', 'sm')}<span>Invoice</span></button>${k.receipt ? `<button type="button" class="btn sm ghost" data-print="receipt">${icon('download', 'sm')}<span>Receipt</span></button>` : ''}${k.pay === 'unpaid' && !k.got ? '<button type="button" class="btn sm ghost" data-stop>Cancel the order</button>' : ''}</div>
        ${art(k)}
        ${k.paid_at && k.state === 'open' ? `<div class="kt-box"><h3>What you get</h3><div class="list-rows kt-parts">${k.parts.map((p) => part(k, p)).join('')}</div></div>` : ''}
        <details class="kt-more"><summary>The terms you agreed to</summary>${terms(k.terms)}</details>
        ${k.state !== 'open' ? '' : k.issue_open ? `<div class="notice">${icon('chat', 'sm')}<div><b>We have your message.</b> <span>${esc(k.issue)}</span></div></div>` : `${k.issue_reply ? `<div class="notice">${icon('chat', 'sm')}<div><b>Our answer:</b> <span>${esc(k.issue_reply)}</span></div></div>` : ''}<button type="button" class="linkish kt-help" data-issue>Something is wrong, or you want to cancel?</button>`}</section>`;
    view.innerHTML = `${open.map(card).join('')}${offer}${!open.length && !offer ? `<div class="empty card"><div class="ei">${icon('store', 'lg')}</div><b>No package now</b><span>You can order it when your shop is active.</span></div>` : ''}${past.length ? `<h3 class="ds-h">Before</h3>${past.map(card).join('')}` : ''}`;

    const kitOf = (el) => { const c = el.closest('[data-id]'); return c && d.kits.find((k) => k.id === Number(c.dataset.id)); };
    const prints = (k) => TN.kitPrints(k, d.company);
    view.querySelectorAll('[data-pic]').forEach((el) => { const k = kitOf(el); TN.kitPicture(el, prints(k)[el.dataset.pic], el.dataset.pic === 'board' ? 'Outdoor board' : 'A5 stand').catch(() => {}); });
    const act = async (b, fn) => { b.disabled = true; try { await fn(); toast('Saved'); await page(view); } catch (ex) { toast(ex.message, 'error'); b.disabled = false; } };
    view.onchange = async (e) => {
      if (e.target.dataset.slip === undefined || !e.target.files[0]) return;
      const k = kitOf(e.target); const up = e.target.closest('label'); up.classList.add('busy');
      try { await api(`/api/dealer/kits/${k.id}/slip`, { method: 'POST', body: { data: await TN.readUpload(e.target.files[0]) } }); toast('We got your slip'); await page(view); } catch (ex) { toast(ex.message, 'error'); up.classList.remove('busy'); e.target.value = ''; }
    };
    view.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const k = kitOf(b); const post = (path, body) => api(`/api/dealer/kits/${k.id}/${path}`, { method: 'POST', body });
      if (b.dataset.copy) return void TN.copyText(b.dataset.copy);
      if (b.dataset.order !== undefined) {
        const key = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
        return void dialog({ title: 'Order the package', ok: 'Order it', html: `${free.length > 1 ? field('For which branch?', `<select class="select" name="branch_id">${free.map((x) => `<option value="${x.id}">${esc(x.shop)}, ${esc(x.city)}</option>`).join('')}</select>`) : `<p style="margin:0"><span>Shop:</span> <b>${esc(free[0].shop)}, ${esc(free[0].city)}</b></p>`}
            <div class="kt-due"><span>You pay once</span><b>${money(d.plan.price)}</b></div>${terms(d.plan.terms)}<label class="check"><input type="checkbox" name="agree" required><span>I read this and I agree.</span></label>`,
          save: async (f) => { await api('/api/dealer/kits', { method: 'POST', body: { branch_id: f.branch_id ? f.branch_id.value : free[0].id, sku: d.plan.sku, terms_version: d.plan.version, agree: f.agree.checked, request_key: key } }); toast('We got your order'); await page(view); scrollTo(0, 0); } });
      }
      if (b.dataset.print) { b.disabled = true; try { await prints(k)[b.dataset.print].save(); } catch (ex) { toast(ex.message, 'error'); } b.disabled = false; return; }
      if (b.dataset.yes !== undefined) {
        if (await TN.confirmBox('We print the board and the A5 stand exactly like this. After that we cannot change it.', { title: 'Approve this artwork?', okText: 'Approve it' })) await act(b, () => post('proof', { version: k.proof.version, ok: true }));
      } else if (b.dataset.no !== undefined) {
        dialog({ title: 'Ask for changes', ok: 'Send', html: field('What should we change?', '<textarea class="textarea" name="reply" rows="3" maxlength="500" required></textarea>'), save: async (f) => { await post('proof', { version: k.proof.version, ok: false, reply: f.reply.value }); toast('Saved'); await page(view); } });
      } else if (b.dataset.got) await act(b, () => post('received', { item: b.dataset.got }));
      else if (b.dataset.stop !== undefined) {
        if (await TN.confirmBox('You did not pay anything yet. You can order it again later.', { title: 'Cancel the order?', okText: 'Cancel the order', danger: true })) await act(b, () => api(`/api/dealer/kits/${k.id}`, { method: 'DELETE' }));
      } else if (b.dataset.issue !== undefined) dialog({ title: 'Write to us about the package', ok: 'Send', html: field('What happened?', '<textarea class="textarea" name="text" rows="4" maxlength="1000" required></textarea>'), save: async (f) => { await post('issue', { text: f.text.value }); toast('We got your message'); await page(view); } });
    };
  };
})();
