/* Admin -> Dealer shops -> Packages: the one-time branding and training package. Payments, artwork, certificate, printing and delivery.
   admin.js calls TN.packages({ shell, finance }) once and gets { view }. A finance account only sees and does the money part. */
(function () {
  'use strict';
  const { icon, esc, $, $$, money, api, toast } = TN;
  const PAY = { unpaid: ['Not paid', 'warn'], refused: ['Slip not accepted', 'warn'], slip: ['Check the slip', 'bad'], part: ['A part is paid', 'warn'], over: ['Paid too much', 'bad'], paid: ['Paid', 'ok'], cancelled: ['Cancelled', ''], refunded: ['Refunded', ''] };
  const PART = { board: 'Outdoor board', certificate: 'Certificate', stand: 'A5 stand', training: 'Training' };
  const STEP = { pending: ['Not started', ''], printing: ['Printing', 'info'], ready: ['Ready', 'info'], dispatched: ['Sent', 'brand'], collected: ['Collected', 'brand'], received: ['Received', 'ok'], booked: ['Booked', 'brand'], done: ['Done', 'ok'] };
  const ART = { sent: ['Waiting for the owner', 'warn'], approved: ['Approved by the owner', 'ok'], changes: ['The owner wants changes', 'bad'], old: ['Replaced', ''] };
  const TODO = { issue: 'Answer the owner', over: 'Give the extra money back', slip: 'Check the slip', proof: 'Send the artwork', print: 'Print and deliver', training: 'Training' };
  const TABS = [['todo', 'To do', (k) => k.state === 'open' && k.todo], ['wait', 'Waiting for the owner', (k) => k.state === 'open' && !k.todo && !k.done], ['done', 'Finished', (k) => k.done], ['over', 'Closed', (k) => k.state !== 'open']];
  const pill = ([t, c]) => `<span class="badge ${c}">${t}</span>`;
  const field = (label, html, hint = '') => `<label class="field"><span>${label}${hint ? ` <span class="hint">${hint}</span>` : ''}</span>${html}</label>`;
  const say = (ic, html, warn) => `<p class="ds-warn${warn ? '' : ' kt-info'}">${icon(ic, 'sm')}<span>${html}</span></p>`;

  TN.packages = function ({ shell, finance }) {
    let tab = ''; let sel = null;
    async function view(el) {
      let data = await api('/api/admin/kits'); let company = {};
      const s = TN.settings || {}; company = { name: s.company || '', address: s.address || '', phone: s.contact_phone || '' };
      shell.actions(finance ? '' : `<button type="button" class="btn sm ghost" id="kpPlan">${icon('settings', 'sm')}<span>Price and terms</span></button>`);
      if (!finance) $('#kpPlan').onclick = plan;
      el.innerHTML = '<div id="kp"><div id="kpTop"></div><div class="pl-tabs" id="kpTabs" role="group" aria-label="Packages" style="margin-bottom:14px"></div><div id="kpList"></div></div>';
      const root = $('#kp');
      const cur = () => data.kits.find((k) => k.id === sel);
      if (!tab) tab = (TABS.find(([, , f]) => data.kits.some(f)) || TABS[0])[0];

      function draw() {
        const p = data.plan; const all = data.kits; const sum = (k, l = all) => l.reduce((t, x) => t + x[k], 0);
        $('#kpTop').innerHTML = `${p.on ? '' : `<div class="notice warn cost-note" style="margin-bottom:14px">${icon('info')}<div><b>The package is not for sale.</b> ${finance ? 'An admin has to switch it on.' : `Write what is in it, delivery, fitting, tax and refunds, then switch it on. The price is ${money(p.price)}.`}</div>${finance ? '' : '<button type="button" class="btn sm primary" data-plan>Open</button>'}</div>`}
          <div class="stats" style="margin-bottom:16px">${TN.statCard({ label: 'Received', value: money(sum('got')), sub: 'All packages', ic: 'wallet', hl: true })}${TN.statCard({ label: 'Given back', value: money(sum('back')), sub: 'Refunds', ic: 'refresh', tone: sum('back') ? 'bad' : '' })}${TN.statCard({ label: 'Still to pay', value: money(sum('due')), sub: 'Open invoices', ic: 'clock', tone: 'warn' })}${TN.statCard({ label: 'Commission', value: money(0), sub: 'A package never pays commission', ic: 'percent', tone: 'info' })}</div>`;
        $('#kpTabs').innerHTML = TABS.map(([k, l, f]) => `<button type="button" data-tab="${k}" class="${tab === k ? 'on' : ''}" aria-pressed="${tab === k}">${l}<small>${all.filter(f).length}</small></button>`).join('');
        const list = all.filter(TABS.find(([k]) => k === tab)[2]);
        if (!list.length) { root.classList.remove('pl-open'); $('#kpList').innerHTML = `<div class="empty card"><div class="ei">${icon('box', 'lg')}</div><b>${all.length ? 'Nothing here' : 'No packages yet'}</b>${all.length ? '' : 'Owners of active shops order it on their shop page.'}</div>`; return; }
        if (!list.some((k) => k.id === sel)) { sel = list[0].id; root.classList.remove('pl-open'); }
        $('#kpList').innerHTML = `<div class="pl-split"><div class="pl-list" role="group" aria-label="Packages">${list.map((k) => `<button type="button" class="pl-row${k.id === sel ? ' on' : ''}" data-sel="${k.id}" aria-current="${k.id === sel}"><span class="w-ic">${icon('box', 'sm')}</span><span class="pl-row-t"><b>${esc(k.shop)}</b><small>${k.no}, ${esc(k.city)}</small>${k.todo ? `<small class="ap-due">${TODO[k.todo]}</small>` : ''}</span>${pill(PAY[k.pay])}</button>`).join('')}</div><div class="pl-detail" id="kpDetail" tabindex="-1"></div></div>`;
        detail();
      }

      // What can be done with one part now.
      function steps(k, p) {
        if (finance || k.state !== 'open' || !k.paid_at) return '';
        const b = (to, l, main) => `<button type="button" class="btn sm ${main ? 'primary' : 'ghost'}" data-part="${p.item}" data-to="${to}">${l}</button>`;
        if (p.item === 'training') return p.state === 'done' ? '' : (p.state === 'pending' ? b('booked', 'Set the day', true) : b('done', 'Done', true) + b('booked', 'Change the day')) + (p.state === 'pending' ? b('done', 'Done') : '');
        const locked = p.item === 'certificate' ? !k.cert : !k.proof || k.proof.state !== 'approved' || k.changed;
        if (p.state === 'pending') return locked ? `<span class="small muted">${icon('lock', 'sm')} ${p.item === 'certificate' ? 'Make the certificate first' : 'The owner approves the artwork first'}</span>` : b('printing', 'Start printing', true);
        if (p.state === 'printing') return b('ready', 'It is ready', true);
        if (p.state === 'ready') return b('dispatched', 'Sent', true) + b('collected', 'Collected') + b('printing', 'Print again');
        return (p.state === 'received' ? '' : b('received', 'Received', true)) + b('printing', 'Print again');
      }
      function detail() {
        const k = cur(); const open = k.state === 'open';
        $('#kpDetail').innerHTML = `<button type="button" class="btn sm ghost pl-back" data-back>${icon('arrowLeft', 'sm')}All packages</button><div class="pl-body">
          <div class="pl-top"><div><h2>${esc(k.shop)}</h2><p class="muted">${esc(k.city)}, ${esc(k.district)}</p></div>${pill(PAY[k.pay])}</div>
          <p class="dl-nums"><span>Order <b>${k.no}</b></span><span>Dealer <b>${k.dealer}</b></span><span>Branch <b>${k.branch}</b></span><span>Ordered <b>${TN.fmtDate(k.created_at)}</b></span></p>
          ${k.active ? '' : say('alert', 'This shop is not active now. Do not print or send anything.', true)}${k.reason ? say('info', esc(k.reason)) : ''}
          ${k.issue_open ? `<div class="kt-ask"><b>The owner wrote, ${TN.fmtDate(k.issue_at)}</b><p>${esc(k.issue)}</p>${finance ? '' : '<button type="button" class="btn sm primary" data-do="issue">Answer</button>'}</div>` : ''}
          <div class="dl-do"><div class="dl-head"><h3>Payment</h3><span class="small muted">${k.invoice}${k.receipt ? `, ${k.receipt}` : ''}</span></div>
            <div class="kt-nums"><div><small>Invoice</small><b>${money(k.price)}</b></div><div><small>Here</small><b>${money(k.net)}</b></div><div><small>${k.over ? 'Too much' : 'Still to pay'}</small><b class="${k.over ? 'rp-minus' : ''}">${money(k.over || k.due)}</b></div></div>
            ${k.slip ? `<div class="kt-slip">${TN.isPdf(k.slip) ? '' : `<a href="${esc(k.slip)}" target="_blank" rel="noopener"><img src="${esc(k.slip)}" alt="Payment slip"></a>`}<div><b>The owner sent a slip</b><small>Look in the bank first. A slip is not a payment.</small><a class="linkish" href="${esc(k.slip)}" target="_blank" rel="noopener">Open the slip</a></div></div>` : ''}
            ${k.slip_note && open ? say('info', `The last slip was not accepted: ${esc(k.slip_note)}`) : ''}${k.over ? say('alert', `The owner paid ${money(k.over)} too much. Give it back, then the package counts as paid.`, true) : ''}
            ${k.payments.length ? `<div class="list-rows">${k.payments.map((p) => `<div><div style="flex:1;min-width:0;overflow-wrap:anywhere"><b>${p.kind === 'in' ? 'Came in' : 'Given back'}</b>${p.undone_at ? ' <span class="badge">Undone</span>' : ''}<div class="small muted">${TN.fmtDate(p.created_at, true)}, ref ${esc(p.ref)}, ${esc(p.who)}${p.slip ? `, <a class="linkish" href="${esc(p.slip)}" target="_blank" rel="noopener">slip</a>` : ''}</div>${p.note || p.undone_why ? `<div class="small">${esc(p.undone_why || p.note)}</div>` : ''}</div>
              <div style="text-align:right"><b class="tnum"${p.undone_at ? ' style="text-decoration:line-through"' : ''}>${p.kind === 'in' ? '' : '&minus; '}${money(p.amount)}</b>${open && p.kind === 'in' && !p.undone_at && k.parts.every((x) => x.state === 'pending') ? `<div><button type="button" class="linkish small" data-undo="${p.id}">Undo</button></div>` : ''}</div></div>`).join('')}</div>` : ''}
            <div class="pl-actions">${open && !k.paid_at && !k.over ? '<button type="button" class="btn primary" data-do="pay">Record the payment</button>' : ''}${open && k.slip ? '<button type="button" class="btn ghost" data-do="refuse">Slip is not right</button>' : ''}${open && k.net ? `<button type="button" class="btn ${k.over ? 'primary' : 'ghost'}" data-do="refund">Give money back</button>` : ''}
              <button type="button" class="btn ghost" data-print="invoice">${icon('download', 'sm')}Invoice</button>${k.receipt ? `<button type="button" class="btn ghost" data-print="receipt">${icon('download', 'sm')}Receipt</button>` : ''}</div></div>
          ${finance ? '' : `${k.paid_at ? `<div class="dl-do"><div class="dl-head"><h3>Board and A5 stand${k.proof ? `, version ${k.proof.version}` : ''}</h3>${k.proof ? pill(ART[k.proof.state]) : ''}</div>
              ${k.changed && open ? say('alert', 'The shop name, place or code changed after this artwork. Send a new one before you print.', true) : ''}${k.proof && k.proof.reply ? say('chat', esc(k.proof.reply), k.proof.state === 'changes') : ''}
              ${k.proof ? '<div class="kt-pics"><div class="kt-pic wide" data-pic="board"></div><div class="kt-pic" data-pic="stand"></div></div>' : '<p class="muted">It is made from the shop name, address, products and QR of this branch. Check them on the Shops page first.</p>'}
              <div class="pl-actions">${open ? `<button type="button" class="btn ${!k.proof || k.proof.state === 'changes' || k.changed ? 'primary' : 'ghost'}" data-do="proof">${k.proof ? 'Send a new version' : 'Send the artwork to the owner'}</button>` : ''}${k.proof ? `<button type="button" class="btn ghost" data-print="board">${icon('download', 'sm')}Board PDF</button><button type="button" class="btn ghost" data-print="stand">${icon('download', 'sm')}A5 PDF</button>` : ''}</div></div>
            <div class="dl-do"><div class="dl-head"><h3>Certificate</h3>${k.cert ? pill(k.active ? ['Valid', 'ok'] : ['On hold', 'warn']) : ''}</div>
              ${k.cert ? `<p><b>${esc(k.cert.serial)}</b>, made ${TN.fmtDate(k.cert.created_at)}</p><div class="kt-pics"><div class="kt-pic wide" data-pic="certificate"></div></div>${k.cert.shop !== k.shop || k.cert.city !== k.city ? say('alert', 'The shop name or town changed after this certificate. Make a new one.', true) : ''}` : open ? '<p class="muted">It gets a serial number and a QR. Anybody can scan it and see if the shop is active now.</p>' : '<p class="muted">None</p>'}
              <div class="pl-actions">${open ? `<button type="button" class="btn ${k.cert ? 'ghost' : 'primary'}" data-do="cert"${k.active ? '' : ' disabled'}>${k.cert ? 'Make a new one' : 'Make the certificate'}</button>` : ''}${k.cert ? `<button type="button" class="btn ghost" data-print="certificate">${icon('download', 'sm')}PDF</button><a class="btn ghost" href="/verify?c=${encodeURIComponent(k.cert.serial)}" target="_blank" rel="noopener">${icon('shield', 'sm')}Check page</a><button type="button" class="btn ghost" data-do="certstop">Stop it</button>` : ''}</div></div>
            <div class="dl-do"><h3>Parts</h3><div class="list-rows kt-parts">${k.parts.map((p) => `<div><div class="kt-part"><b>${PART[p.item]}</b><div class="small muted">${[p.at && p.item === 'training' && TN.fmtDate(`${p.at}:00`, true), p.track && `Delivery number ${esc(p.track)}`, p.note && esc(p.note), p.who && `${esc(p.who)}, ${TN.fmtDate(p.updated_at, true)}`].filter(Boolean).join('<br>')}</div><div class="kt-acts">${steps(k, p)}</div></div><div class="kt-end">${pill(STEP[p.state])}</div></div>`).join('')}</div></div>` : ''}
          ${open && !k.net && !k.slip ? '<div class="pl-actions" style="margin-top:18px"><button type="button" class="btn ghost" data-do="cancel">Cancel this order</button></div>' : ''}
          <details class="kt-more"><summary>Terms the owner agreed to, version ${k.version}</summary><dl class="kt-terms">${Object.entries(data.labels).map(([x, l]) => `<div><dt>${l}</dt><dd>${esc(k.terms[x] || '-')}</dd></div>`).join('')}</dl><p class="small muted">${esc(k.agreed_by)}, ${TN.fmtDate(k.agreed_at, true)}</p></details>
          <h3 class="ap-h">History</h3><div id="kpHist"><p class="muted small">Loading</p></div>`}</div>`;
        $$('#kpDetail [data-pic]').forEach((x) => TN.kitPicture(x, TN.kitPrints(k, company)[x.dataset.pic], PART[x.dataset.pic]).catch(() => {}));
        if (!finance) api(`/api/admin/kits/${k.id}/history`).then((rows) => { if (sel === k.id && $('#kpHist')) $('#kpHist').innerHTML = TN.dealerHistory(rows.map((r) => ({ ...r, kind: r.kind.slice(k.no.length + 1).replace(/^./, (c) => c.toUpperCase()) }))); }).catch((ex) => { if ($('#kpHist')) $('#kpHist').innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; });
      }

      const load = async () => {
        const was = root.classList.contains('pl-open');
        data = await api('/api/admin/kits');
        if (!$('#kpList')) return;
        const k = cur(); if (k && !TABS.find(([x]) => x === tab)[2](k)) tab = TABS.find(([, , f]) => f(k))[0]; // stay on the same one, also when it is in another list now
        draw(); root.classList.toggle('pl-open', was); shell.refreshBell();
      };
      // A window with a form. The button stays off while it saves.
      function ask({ title, html, ok, danger, send, done = 'Saved' }) {
        const m = TN.modal({ title, body: `<form id="kpForm" class="form-grid" novalidate>${html}<div class="form-error" role="alert" hidden></div></form>`, foot: `<button type="button" class="btn ghost" data-close>Close</button><button type="submit" form="kpForm" class="btn ${danger ? 'danger' : 'primary'}" id="kpOk">${ok}</button>` });
        $('#kpForm', m.el).addEventListener('submit', async (e) => {
          e.preventDefault();
          const f = e.target; const b = $('#kpOk', m.el); const err = $('.form-error', m.el);
          if (!f.reportValidity() || b.disabled) return;
          err.hidden = true; TN.setBusy(b, true, 'Saving');
          try { await send(f); m.close(); toast(done); await load(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(b, false); }
        });
        return m;
      }
      const text = (n, l, hint) => field(l, `<textarea class="textarea" name="${n}" rows="3" maxlength="300" ${hint ? '' : 'required'}></textarea>`, hint);
      const line = (n, l, more = '') => field(l, `<input class="input" name="${n}" maxlength="60" autocomplete="off" required ${more}>`);
      function plan() {
        const p = data.plan;
        ask({ title: 'Price and terms of the package', ok: 'Save', html: `<p style="margin:0">Owners see this before they order. A change makes a new version. Older orders keep what they agreed to.</p>${field('Price, paid once', `<input class="input" name="price" type="number" inputmode="numeric" min="1" value="${p.price}" required>`)}
            ${Object.entries(data.labels).map(([k, l]) => field(l, `<textarea class="textarea" name="t_${k}" rows="2" maxlength="400" placeholder="${{ training: 'How many hours, where, for how many people', delivery: 'Who pays it, and how many days', fitting: 'Is it in the price, or does the shop do it', tax: 'Is it in the price', cancel: 'Before printing, and after printing' }[k] || ''}">${esc(p.terms[k] || '')}</textarea>`)).join('')}
            <label class="check"><input type="checkbox" name="on"${p.on ? ' checked' : ''}><span>Shops can order it now</span></label>`,
          send: (f) => api('/api/admin/kits/plan', { method: 'PUT', body: { price: f.price.value, on: f.on.checked, terms: Object.fromEntries(Object.keys(data.labels).map((k) => [k, f[`t_${k}`].value])) } }) });
      }
      const DO = {
        pay: (k, post) => ask({ title: 'Record the payment', ok: 'Save payment', html: `<p style="margin:0">Write what is really in the bank. ${money(k.due)} is still to pay. If it is less or more, we keep it open.</p>${field('Amount', `<input class="input" name="amount" type="number" inputmode="numeric" min="1" value="${k.due}" required>`)}${line('ref', 'Bank reference')}${text('note', 'Note', '(optional)')}`, send: (f) => post('pay', { amount: f.amount.value, ref: f.ref.value, note: f.note.value }) }),
        refuse: (k, post) => ask({ title: 'The slip is not right', ok: 'Tell the owner', danger: true, html: `<p style="margin:0">The owner gets an email with the reason, and can send another slip.</p>${text('reason', 'Reason')}`, send: (f) => post('refuse', { reason: f.reason.value, slip: k.slip }) }),
        refund: (k, post) => ask({ title: 'Give money back', ok: 'Save the refund', danger: true, html: `<p style="margin:0">Send the money from the bank first, then write it here. ${k.over ? `${money(k.over)} is too much.` : `When you give back all ${money(k.net)}, the package closes. The shop stays a dealer.`} It does not touch the shop's wallet.</p>${field('Amount', `<input class="input" name="amount" type="number" inputmode="numeric" min="1" max="${k.net}" value="${k.over || k.net}" required>`)}${line('ref', 'Bank reference')}${text('reason', 'Reason')}`, send: (f) => post('refund', { amount: f.amount.value, ref: f.ref.value, reason: f.reason.value, before: k.net }) }),
        issue: (k, post) => ask({ title: 'Answer the owner', ok: 'Send and close', html: `<p style="margin:0">${esc(k.issue)}</p>${text('reply', 'Answer')}`, send: (f) => post('issue', { reply: f.reply.value }) }),
        cancel: (k, post) => ask({ title: 'Cancel this order', ok: 'Cancel the order', danger: true, html: `<p style="margin:0">Nothing was paid. The shop stays a dealer.</p>${text('reason', 'Reason')}`, send: (f) => post('cancel', { reason: f.reason.value }) }),
        proof: (k, post) => ask({ title: k.proof ? 'Send a new version' : 'Send the artwork', ok: 'Send', done: 'Sent to the owner', html: `<p style="margin:0">It is made from the details of the shop now: <b>${esc(k.shop)}</b>, ${esc(k.address)}. The owner has to approve it before you can print.</p>${text('note', 'Note to the owner', '(optional)')}`, send: (f) => post('proof', { note: f.note.value, version: (k.proof ? k.proof.version : 0) + 1 }) }),
        cert: (k, post) => ask({ title: k.cert ? 'Make a new certificate' : 'Make the certificate', ok: 'Make it', html: k.cert ? `<p style="margin:0">${esc(k.cert.serial)} stops at once. Who scans the old paper sees that it is not valid.</p>${text('reason', 'Reason')}` : `<p style="margin:0">For <b>${esc(k.shop)}, ${esc(k.city)}</b>, ${k.branch}. Check the name first. It is printed like this.</p>`, send: (f) => post('certificate', { before: k.cert ? k.cert.serial : '', reason: f.reason ? f.reason.value : '' }) }),
        certstop: (k, post) => ask({ title: 'Stop this certificate', ok: 'Stop it', danger: true, html: `<p style="margin:0">Who scans ${esc(k.cert.serial)} sees that it is not valid.</p>${text('reason', 'Reason')}`, send: (f) => post('certificate', { stop: true, before: k.cert.serial, reason: f.reason.value }) }),
      };
      function move(k, post, item, to) {
        const p = k.parts.find((x) => x.item === item);
        // Parts that are at the same step can go together, for example in one parcel.
        const same = item === 'training' ? [] : k.parts.filter((x) => x.item !== item && x.item !== 'training' && x.state === p.state && ['ready', 'dispatched', 'collected', 'received'].includes(to));
        const again = to === 'printing' && p.state !== 'pending';
        const html = { printing: again ? text('note', 'Why again?') : `<p style="margin:0">Use the PDF of this page${item === 'certificate' || !k.proof ? '' : `, version ${k.proof.version}`}. The owner approved exactly this.</p>`, ready: '<label class="check"><input type="checkbox" name="checked" required><span>I scanned the QR on the print with a phone. It opens the right page, and the name is right.</span></label>',
          dispatched: field('Delivery number', '<input class="input" name="track" maxlength="100" autocomplete="off" required placeholder="Courier and number">'), collected: text('note', 'Who took it?'), received: text('note', 'Who has it, and how do we know?'), booked: field('Day and time', '<input class="input" type="datetime-local" name="at" required>') + (p.state === 'done' ? text('note', 'Why again?') : ''), done: text('note', 'Who did the training, and who was there?') }[to];
        ask({ title: `${PART[item]}: ${{ printing: again ? 'print again' : 'start printing', ready: 'it is ready', dispatched: 'sent', collected: 'collected', received: 'received', booked: 'set the day', done: 'done' }[to]}`, ok: 'Save',
          html: `${item === 'certificate' && to === 'printing' && !again ? '<p style="margin:0">Use the PDF of this page.</p>' : html}${same.length ? `<fieldset class="ds-jobs"><legend>Together with</legend>${same.map((x) => `<label class="check"><input type="checkbox" data-with value="${x.item}"><span>${PART[x.item]}</span></label>`).join('')}</fieldset>` : ''}`,
          send: (f) => post('parts', { items: [item, ...$$('[data-with]:checked', f).map((x) => x.value)], state: to, note: f.note ? f.note.value : '', track: f.track ? f.track.value : '', at: f.at ? f.at.value : '', checked: f.checked instanceof Element ? f.checked.checked : undefined }) });
      }
      root.addEventListener('click', async (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.tab) { tab = b.dataset.tab; sel = null; return draw(); }
        if (b.dataset.plan !== undefined) return plan();
        if (b.dataset.back !== undefined) return root.classList.remove('pl-open');
        if (b.dataset.sel) { sel = Number(b.dataset.sel); draw(); if (innerWidth < 900) { root.classList.add('pl-open'); scrollTo(0, 0); $('#kpDetail').focus({ preventScroll: true }); } return; }
        const k = cur(); const post = (path, body) => api(`/api/admin/kits/${k.id}/${path}`, { method: 'POST', body });
        if (b.dataset.do) return DO[b.dataset.do](k, post);
        if (b.dataset.to) return move(k, post, b.dataset.part, b.dataset.to);
        if (b.dataset.undo) return ask({ title: 'Undo this payment', ok: 'Undo', danger: true, html: `<p style="margin:0">Only when it was typed wrong. If the money really goes back to the shop, use "Give money back".</p>${text('reason', 'Reason')}`, send: (f) => post('undo', { payment_id: Number(b.dataset.undo), reason: f.reason.value }) });
        if (b.dataset.print) { b.disabled = true; try { await TN.kitPrints(k, company)[b.dataset.print].save(); } catch (ex) { toast(ex.message, 'error'); } b.disabled = false; }
      });
      draw();
    }
    return { view };
  };
})();
