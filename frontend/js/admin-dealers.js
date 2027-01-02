/* Admin -> Dealer shops: applications, the checklist of each shop, and the shops that are switched on.
   admin.js calls TN.dealers({ shell, chat }) once and gets { view, open, panel }. open({ tab, district, id }) chooses what the page shows next.
   panel() is the Dealer shops tab of the Overview. */
(function () {
  'use strict';
  const { icon, esc, $, $$, api, toast } = TN;
  const STATE = { submitted: ['New', 'info'], review: ['Checking', 'info'], needs_info: ['Waiting for details', 'warn'], approved: ['Approved', 'brand'], active: ['Active', 'ok'], suspended: ['Suspended', 'bad'], rejected: ['Rejected', ''], closed: ['Closed', ''] };
  const TABS = [['new', 'Applications', ['submitted', 'review', 'needs_info', 'approved']], ['active', 'Active', ['active']], ['hold', 'Suspended', ['suspended']], ['over', 'Closed', ['rejected', 'closed']]];
  const CHECKS = [['phone_ok', 'Mobile number checked', 'Call the owner'], ['docs_ok', 'Shop documents checked', 'Registration, address and photo'], ['id_ok', 'Identity card of the owner checked', 'The name, the number and both photos'], ['not_double', 'Not a double of another shop', ''], ['trained', 'Training done', 'The owner knows the products']];
  const pill = (s) => `<span class="badge ${STATE[s][1]}">${STATE[s][0]}</span>`;
  const field = (label, html) => `<label class="field"><span>${label}</span>${html}</label>`;
  const waPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('0') ? `94${d.slice(1)}` : d; };
  const tel = (p) => esc(String(p).replace(/[^\d+]/g, ''));
  const opts = (rows, on, none) => `<option value="">${none}</option>${rows.map((x) => `<option value="${x.id}"${x.id === on ? ' selected' : ''}>${esc(x.name)} (${esc(x.code)})${x.district ? `, ${esc(x.district)}` : ''}</option>`).join('')}`;

  const historyHtml = (rows) => `<ol class="ap-hist">${rows.map((r) => `<li><div>${r.kind === 'note' ? 'Note' : `${r.kind === 'state' ? '' : `${esc(r.kind)}: `}${r.old_value ? `${esc(r.old_value)} to ` : ''}<b>${esc(r.new_value)}</b>`}</div>${r.note ? `<p>${esc(r.note)}</p>` : ''}<small>${esc(r.who)}, ${TN.fmtDate(r.created_at, true)}</small></li>`).join('')}</ol>`;

  TN.dealerHistory = historyHtml; // also for the packages

  TN.dealers = function ({ shell, chat }) {
    let next = null;
    // What the owner got about this step: an email, an SMS, or both.
    const toastTold = (r, now) => {
      const got = [r.emailed && 'an email', r.texted && 'an SMS'].filter(Boolean).join(' and ');
      const bad = [r.email_error && `The email did not go out: ${r.email_error}.`, r.sms_error && `The SMS did not go out: ${r.sms_error}.`].filter(Boolean);
      toast([`${now}.`, got && `The owner got ${got}.`, ...bad].filter(Boolean).join(' '), bad.length ? 'error' : undefined);
    };
    const open = (x) => { next = x; if (location.hash === '#dealers') dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = 'dealers'; };

    // Everything that is needed to approve a shop, in one window. With all of it ticked the shop is switched on at once; without it the shop is approved and waits.
    async function approve(id, done) {
      let data; let x;
      const load = async () => { data = await api('/api/admin/dealers'); x = data.shops.find((s) => s.id === id); };
      try { await load(); } catch (ex) { return void toast(ex.message, 'error'); }
      if (!x || !TABS[0][2].includes(x.state)) { toast('This application was handled already'); return void done(); }
      // A manager is chosen already when there is only one, in the district or in all.
      const near = data.managers.filter((p) => p.district === x.district);
      const man = x.manager_id || (near.length === 1 ? near[0].id : data.managers.length === 1 ? data.managers[0].id : 0);
      const checks = CHECKS.filter(([k]) => k !== 'not_double' || x.doubles.length);
      const m = TN.modal({ title: `Approve ${x.shop}`, body: `<form id="dlAp" class="form-grid"><p style="margin:0">${esc(x.owner_name)}, ${TN.townOf(x.city, x.district)}. <a href="tel:${tel(x.owner_phone)}"><b>${esc(x.owner_phone)}</b></a></p>
          ${x.doubles.map((d) => `<p class="ds-warn" style="margin:0">${icon('alert', 'sm')}<span>Looks like <b>${esc(d.shop)}</b> in ${esc(d.city)} (${STATE[d.state][0]}).${d.same_id ? ' The owner has the same NIC number.' : ''}</span></p>`).join('')}
          <div class="id-row" style="margin:0" id="dlApId"></div>
          <fieldset class="dl-checks" style="margin:0"><legend>Checklist</legend>${checks.map(([k, l, h]) => `<label class="check-row"><input type="checkbox" name="${k}"${x[k] ? ' checked' : ''}><span><b>${l}</b>${h ? `<small>${h}</small>` : ''}</span></label>`).join('')}</fieldset>
          <div><button type="button" class="btn sm ghost" data-all>${icon('check', 'sm')}Tick all</button></div>
          ${field('Business Development Manager', `<select class="select" name="manager_id">${opts(data.managers, man, data.managers.length ? 'Choose a manager' : 'No active manager yet')}</select>`)}
          <details${x.services.length ? '' : ' open'}><summary>Products they may sell</summary><div class="work-list" style="margin-top:10px">${data.products.filter((p) => p.active || x.services.includes(p.id)).map((p) => `<label><input type="checkbox" data-service value="${p.id}"${x.services.includes(p.id) ? ' checked' : ''}><span>${esc(p.name)}</span></label>`).join('')}</div></details>
          <p class="notice" style="margin:0" id="dlApSay" aria-live="polite"></p><div class="form-error" hidden></div></form>`,
        foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="dlAp" class="btn primary" id="dlApOk">Approve</button>' });
      const f = $('#dlAp', m.el); const btn = $('#dlApOk', m.el); const err = $('.form-error', m.el);
      const services = () => $$('[data-service]:checked', f).map((c) => Number(c.value));
      const left = () => [...checks.filter(([k]) => !f.elements[k].checked).map(([, l]) => l), ...(f.manager_id.value ? [] : ['Business Development Manager']), ...(services().length ? [] : ['Products'])];
      const say = () => {
        const no = left();
        $('#dlApSay', m.el).textContent = no.length ? `Still open: ${no.join(', ')}. ${x.state === 'approved' ? 'Switch the shop on when this is done.' : 'The shop is approved now, and you switch it on when this is done.'}` : `Everything is ready. The shop is switched on, and the owner gets an email${data.sms ? ' and an SMS' : ''}.`;
        btn.textContent = no.length ? (x.state === 'approved' ? 'Save' : 'Approve only') : 'Approve and switch on';
      };
      const card = () => {
        f.id_ok.disabled = !x.has_id;
        $('#dlApId', m.el).innerHTML = `<span><b>NIC of the owner</b><small>${x.has_id ? `Ends with ${esc(x.nic_end)}` : 'We do not have it yet'}</small></span>${x.has_id ? `<button type="button" class="btn sm ghost" data-nic="show">${icon('eye', 'sm')}Open</button>` : '<button type="button" class="btn sm ghost" data-nic="add">Add it</button>'}`;
      };
      card(); say();
      f.addEventListener('change', say);
      f.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        const path = `/api/admin/dealers/${id}/identity`;
        if (b.dataset.all !== undefined) { checks.forEach(([k]) => { if (!f.elements[k].disabled) f.elements[k].checked = true; }); say(); } else if (b.dataset.nic === 'show') TN.idCard.show(path, 'NIC of the owner', x.owner_name);
        else if (b.dataset.nic === 'add') TN.idCard.add(path, x.owner_name, false, async () => { await load(); card(); say(); });
      });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const manager = Number(f.manager_id.value) || null;
        const to = left().length ? 'approved' : 'active';
        const body = Object.fromEntries(checks.filter(([k]) => !f.elements[k].disabled).map(([k]) => [k, f.elements[k].checked]));
        if (manager !== x.manager_id) Object.assign(body, { manager_id: manager, leader_id: null });
        if (services().length) body.services = services();
        const changed = checks.some(([k]) => body[k] !== undefined && body[k] !== Boolean(x[k])) || body.manager_id !== undefined || (body.services && [...body.services].sort().join() !== [...x.services].sort().join());
        err.hidden = true; TN.setBusy(btn, true, 'Saving');
        try {
          if (changed) await api(`/api/admin/dealers/${id}`, { method: 'PUT', body });
          const r = to === x.state ? {} : await api(`/api/admin/dealers/${id}/state`, { method: 'POST', body: { state: to } });
          const now = to === x.state ? 'Saved' : to === 'active' ? 'The shop is switched on' : 'The shop is approved';
          toastTold(r, now);
          m.close(); await done();
        } catch (ex) {
          err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false);
          try { await load(); card(); say(); } catch { /* the first message says what is wrong */ }
        }
      });
    }

    async function view(el) {
      let data = await api('/api/admin/dealers');
      const st = { tab: 'new', q: '', district: '', product: '', manager: '', sel: null, ...next };
      next = null;
      if (st.id) { const x = data.shops.find((s) => s.id === st.id); if (x) { st.sel = x.id; st.tab = TABS.find((t) => t[2].includes(x.state))[0]; } }
      shell.actions(`<button type="button" class="btn sm ghost" id="dlLink">${icon('link', 'sm')}<span>Copy the sign-up link</span></button>`);
      $('#dlLink').onclick = () => TN.copyText(`${location.origin}/register?shop=1`);
      el.innerHTML = `<div id="dl"><div class="toolbar"><div class="pl-tabs" id="dlTabs" role="group" aria-label="Shops"></div>
          <div class="input-group">${icon('search', 'sm')}<input class="input" id="dlQ" type="search" placeholder="Shop, owner, phone or number" aria-label="Search shops"></div>
          <div class="dl-filters"><select class="select" data-f="district" aria-label="District"></select><select class="select" data-f="product" aria-label="Product"></select><select class="select" data-f="manager" aria-label="Manager"></select></div></div><div id="dlList"></div></div>`;
      const root = $('#dl');
      const match = (x) => (!st.district || x.district === st.district) && (!st.product || x.services.includes(Number(st.product))) && (!st.manager || (st.manager === 'none' ? !x.manager_id || x.manager_status !== 'active' : x.manager_id === Number(st.manager)))
        // A WhatsApp message of a customer has the code of the shop and 4 letters: ST004-7F3A.
        && (!st.q || `${x.shop} ${x.owner_name} ${x.owner_phone} ${x.phone} ${x.city} ${x.district} ${x.dealer} ${x.branch} ${x.application} ${x.shop_code}`.toLowerCase().includes(st.q.replace(/^(st\w+)-[0-9a-f]{4}$/, '$1')));
      const choose = (k, all, rows) => { $(`[data-f="${k}"]`, root).innerHTML = [['', all], ...rows].map(([v, l]) => `<option value="${esc(v)}"${String(st[k]) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join(''); };
      const people = (level) => { const x = cur(); const rows = level === 1 ? data.managers : data.leaders.filter((l) => l.parent_id === Number($('#dlMan').value)); const id = level === 1 ? x.manager_id : x.leader_id;
        // Somebody who is not active any more is still shown as the one who was chosen.
        return id && !rows.some((r) => r.id === id) && (level === 1 || x.manager_id === Number($('#dlMan').value)) ? [...rows, { id, name: `${level === 1 ? x.manager : x.leader}, not active`, code: level === 1 ? x.manager_code : x.leader_code }] : rows; };
      const cur = () => data.shops.find((x) => x.id === st.sel);

      function draw() {
        const shops = data.shops.filter(match);
        const states = TABS.find((t) => t[0] === st.tab)[2];
        const list = shops.filter((x) => states.includes(x.state));
        $('#dlTabs').innerHTML = TABS.map(([k, l, s]) => `<button type="button" data-tab="${k}" class="${st.tab === k ? 'on' : ''}" aria-pressed="${st.tab === k}">${l}<small>${shops.filter((x) => s.includes(x.state)).length}</small></button>`).join('');
        choose('district', 'Any district', [...new Set(data.shops.map((x) => x.district))].sort().map((d) => [d, d]));
        choose('product', 'Any product', data.products.map((p) => [p.id, p.name]));
        choose('manager', 'Any manager', [['none', 'No active manager'], ...data.managers.map((m) => [m.id, m.name])]);
        if (!list.length) {
          st.sel = null; root.classList.remove('pl-open');
          const any = data.shops.some((x) => states.includes(x.state));
          $('#dlList').innerHTML = `<div class="empty card"><div class="ei">${icon('store', 'lg')}</div><b>${any ? 'Nothing found' : st.tab === 'new' ? 'No applications' : 'No shops here'}</b>${any ? 'Try removing a filter.' : st.tab === 'new' ? 'Shops that fill in the form on the sign-up page come here.' : ''}</div>`;
          return;
        }
        if (!list.some((x) => x.id === st.sel)) { st.sel = list[0].id; root.classList.remove('pl-open'); }
        $('#dlList').innerHTML = `<div class="pl-split"><div class="pl-list" role="group" aria-label="Shops">${list.map((x) => `<button type="button" class="pl-row" data-sel="${x.id}"><span class="w-ic">${icon('store', 'sm')}</span>
            <span class="pl-row-t"><b>${esc(x.shop)}</b><small>${TN.townOf(x.city, x.district)}</small>${x.state === 'active' && x.missing.length ? '<small class="ap-due">No active manager</small>' : ''}</span>${pill(x.state)}</button>`).join('')}</div><div class="pl-detail" id="dlDetail" tabindex="-1"></div></div>`;
        detail();
      }

      // The QR of the shop, and the sign-in of its owner.
      const door = (x) => `<div class="dl-door"><div class="dl-qr">${x.state === 'active' ? `<div class="dl-qr-pic">${TN.qrSvg(x.link, `QR code of ${x.shop}`)}</div>` : ''}<div><b>${x.state === 'active' ? 'Shop QR' : 'The QR does not work while the shop is suspended'}</b>
          <small>${x.visits} ${x.visits === 1 ? 'phone' : 'phones'} opened this link. ${x.whatsapp} asked on WhatsApp.</small><div class="pl-actions">${x.state === 'active' ? '<button type="button" class="btn sm ghost" data-qr="png">PNG</button><button type="button" class="btn sm ghost" data-qr="svg">SVG</button><button type="button" class="btn sm ghost" data-qr="a5">A5 page</button><button type="button" class="btn sm ghost" data-qr="link">Copy link</button>' : ''}<button type="button" class="btn sm ghost" data-newcode>New code</button></div></div></div>
        <div><b>Owner sign-in</b><small>${x.owner_id ? `${esc(x.owner_login)} signs in ${x.owner_role === 'agent' ? 'with their agent account' : `with ${esc(x.owner_email)}`}` : 'The owner has no sign-in yet'}</small>${x.owner_role === 'agent' ? '' : `<div class="pl-actions"><button type="button" class="btn sm ${x.owner_id ? 'ghost' : 'brand'}" data-login>${x.owner_id ? 'Send the link again' : 'Make a sign-in'}</button>${x.owner_id ? `<button type="button" class="btn sm ghost" data-chat="${x.owner_id}">Message</button>` : ''}</div>`}</div></div>`;
      function login() {
        const x = cur();
        const m = TN.modal({ title: 'Owner sign-in', body: `<form id="dlLog" class="form-grid"><p style="margin:0">${esc(x.owner_name)} gets a link to choose a password by email${data.sms ? ` and by SMS to <b>${esc(x.owner_phone)}</b>` : ''}.</p>${field('Email of the owner', `<input class="input" name="email" type="email" maxlength="120" value="${esc(x.owner_email)}" required>`)}<div id="dlTaken" hidden></div><div class="form-error" hidden></div></form>`,
          foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="dlLog" class="btn primary" id="dlLogOk">Send the link</button>' });
        let taken = '';
        $('#dlLog', m.el).addEventListener('input', () => { taken = ''; $('#dlTaken', m.el).hidden = true; $('#dlLogOk', m.el).textContent = 'Send the link'; });
        $('#dlLog', m.el).addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = $('#dlLogOk', m.el); const err = $('.form-error', m.el); const email = e.target.email.value.trim(); err.hidden = true;
          TN.setBusy(btn, true, 'Saving');
          try {
            const r = await api(`/api/admin/dealers/${x.id}/login`, { method: 'POST', body: { email, link: taken === email } });
            TN.setBusy(btn, false);
            if (r.taken) {
              taken = email; btn.textContent = 'Use this account';
              $('#dlTaken', m.el).innerHTML = `<p class="ds-warn">${icon('alert', 'sm')}<span>This email already has an account: <b>${esc(r.taken.name)}</b>${r.taken.code ? ` (${esc(r.taken.code)})` : ''}, ${esc(r.taken.phone)}. The phone of this shop's owner is ${esc(x.owner_phone)}. Use this account only if it is the same person.</span></p>`;
              $('#dlTaken', m.el).hidden = false;
              return;
            }
            m.close(); await load();
            if (r.link) TN.modal({ title: data.sms ? 'The email and the SMS did not go out' : 'The email did not go out', body: `<p>${esc(r.sms_error || '')}${r.sms_error ? '. ' : ''}Send this link to the owner yourself. It works once, for 48 hours.</p><input class="input" readonly value="${esc(r.link)}" aria-label="Link" onfocus="this.select()">`, foot: '<button type="button" class="btn primary" data-close>Close</button>' });
            else if (r.linked) toast('The owner opens the shop with that account');
            else toastTold(r, 'Saved');
          } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
        });
      }
      let turn = 0;
      async function detail() {
        const x = cur(); const me = ++turn;
        $$('#dlList [data-sel]').forEach((b) => { const on = Number(b.dataset.sel) === st.sel; b.classList.toggle('on', on); b.setAttribute('aria-current', String(on)); });
        const fact = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '');
        const over = ['rejected', 'closed'].includes(x.state);
        const others = data.shops.filter((y) => y.dealer_id === x.dealer_id && y.id !== x.id);
        const ACT = { submitted: [['approve', 'Approve', 'brand'], ['needs_info', 'Ask for details', 'ghost'], ['rejected', 'Reject', 'ghost']], review: [['approve', 'Approve', 'brand'], ['needs_info', 'Ask for details', 'ghost'], ['rejected', 'Reject', 'ghost']],
          needs_info: [['approve', 'Approve', 'brand'], ['rejected', 'Reject', 'ghost']], approved: [['approve', 'Switch on', 'brand'], ['rejected', 'Reject', 'ghost']], active: [['suspended', 'Suspend', 'ghost'], ['closed', 'Close', 'ghost']],
          suspended: [['active', 'Switch on again', 'brand'], ['closed', 'Close', 'ghost']], rejected: [['review', 'Check it again', 'ghost']], closed: [] }[x.state];
        const lock = (s) => s === 'active' && x.missing.length;
        // An application starts with what to do next; the rest is below.
        const early = TABS[0][2].includes(x.state);
        const steps = ACT.length ? `<div class="dl-do"><h3>Next step</h3>${x.state === 'approved' && x.missing.length ? `<p class="muted">Before you can switch it on: ${esc(x.missing.join(', '))}.</p>` : x.state === 'approved' ? '<p class="muted">Everything is ready.</p>' : x.state === 'needs_info' ? '<p class="muted">The owner has a link to send the details.</p>' : ''}
            <div class="pl-actions">${ACT.map(([s, l, c]) => `<button type="button" class="btn ${lock(s) ? 'ghost' : c}" data-state="${s}"${lock(s) ? ' disabled' : ''}>${lock(s) ? icon('lock', 'sm') : ''}${l}</button>`).join('')}</div></div>` : '';
        $('#dlDetail').innerHTML = `<button type="button" class="btn sm ghost pl-back" data-back>${icon('arrowLeft', 'sm')}All shops</button><div class="pl-body">
          <div class="pl-top"><div><h2>${esc(x.shop)}</h2><p class="muted">${TN.townOf(x.city, x.district)}</p></div>${pill(x.state)}</div>
          <p class="dl-nums">${x.active_at ? `<span>Dealer <b>${x.dealer}</b></span><span>Branch <b>${x.branch}</b></span><span>Shop code <b>${esc(x.shop_code)}</b></span>` : `<span>Application <b>${x.application}</b></span>`}</p>
          <div class="ap-reach"><a class="btn ghost" href="tel:${tel(x.owner_phone)}">${icon('phone', 'sm')}${esc(x.owner_phone)}</a><a class="btn ghost" href="https://wa.me/${esc(waPhone(x.owner_phone))}" target="_blank" rel="noopener">${icon('whatsapp', 'sm')}WhatsApp</a>
            ${x.spot ? `<a class="btn ghost" href="https://www.google.com/maps?q=${esc(x.spot)}" target="_blank" rel="noopener">${icon('pin', 'sm')}Open the map</a>` : ''}</div>
          ${early ? steps : ''}
          ${x.reason ? `<p class="ds-warn">${icon('info', 'sm')}<span>${esc(x.reason)}</span></p>` : ''}
          ${x.doubles.map((d) => `<button type="button" class="ds-warn" data-open="${d.id}">${icon('alert', 'sm')}<span>Looks like <b>${esc(d.shop)}</b> in ${esc(d.city)} (${STATE[d.state][0]}).${d.same_id ? ' The owner has the same NIC number.' : ''} Open it and compare.</span></button>`).join('')}
          ${x.active_at && x.state !== 'closed' ? door(x) : ''}
          <dl class="ap-facts">${fact('Owner', `${esc(x.owner_name)}${x.owner_agent ? `, agent ${esc(x.owner_code)}` : ''}`)}${fact('Email', esc(x.owner_email))}${fact('Type of shop', esc(x.kind))}${fact('Registration number', esc(x.reg_no) || 'Not given')}
            ${fact('Address', esc(x.address))}${fact('Shop phone', esc(x.phone))}${fact('Opening hours', esc(x.hours))}${fact('Brought by', x.agent ? `${esc(x.agent)} (${esc(x.agent_code)})` : '')}${fact('Applied', TN.fmtDate(x.created_at, true))}${fact('Active since', x.active_at ? TN.fmtDate(x.active_at) : '')}
            ${fact('Papers and photos', x.docs.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">File ${i + 1}${TN.isPdf(u) ? ' (PDF)' : ''}</a>`).join(', ') || 'None')}</dl>
          ${over ? '' : `<button type="button" class="btn sm ghost" data-facts>${icon('edit', 'sm')}Change the details</button>`}
          ${over && !x.has_id ? '' : `<div class="id-row"><span><b>NIC of the owner</b><small>${x.has_id ? `Ends with ${esc(x.nic_end)}. ${x.id_ok ? 'Checked' : 'Not checked yet'}` : 'We do not have it yet'}</small></span>
            ${x.has_id ? `<button type="button" class="btn sm ghost" data-id-show>${icon('eye', 'sm')}Open</button>` : ''}${over || (x.id_ok && x.state === 'active') ? '' : `<button type="button" class="btn sm ghost" data-id-add>${x.has_id ? 'Change' : 'Add it'}</button>`}</div>`}
          ${over ? '' : `<form id="dlForm"><fieldset class="dl-checks"><legend>Checklist</legend>${CHECKS.filter(([k]) => k !== 'not_double' || x.doubles.length || x.not_double).map(([k, l, h]) => `<label class="check-row"><input type="checkbox" name="${k}"${x[k] ? ' checked' : ''}${k === 'id_ok' && !x.has_id ? ' disabled' : ''}><span><b>${l}</b>${h ? `<small>${h}</small>` : ''}</span></label>`).join('')}</fieldset>
            <div class="grid-2">${field('Business Development Manager', `<select class="select" name="manager_id" id="dlMan"></select>`)}${field('Team Leader (optional)', `<select class="select" name="leader_id" id="dlLead"></select>`)}</div>
            <fieldset class="dl-prods"><legend>Products they may sell</legend><div class="work-list">${data.products.filter((p) => p.active || x.services.includes(p.id)).map((p) => `<label><input type="checkbox" data-service value="${p.id}"${x.services.includes(p.id) ? ' checked' : ''}><span>${esc(p.name)}</span></label>`).join('')}</div></fieldset>
            ${field('Note', '<textarea class="textarea" name="note" rows="2" maxlength="1000" placeholder="What did you talk about?"></textarea>')}
            <div class="form-error" id="dlErr" hidden></div><div class="pl-actions"><button class="btn ghost" id="dlSave">Save</button></div></form>`}
          ${early ? '' : steps}
          <div class="dl-do"><div class="dl-head"><h3>Branches</h3>${['approved', 'active'].includes(x.state) ? `<button type="button" class="btn sm ghost" data-branch>${icon('plus', 'sm')}Add a branch</button>` : ''}</div>
            ${others.length ? `<div class="exec-att">${others.map((y) => `<a href="#dealers" data-open="${y.id}">${icon('store', 'sm')}<span class="lbl">${TN.townOf(y.city, y.district)}</span>${pill(y.state)}</a>`).join('')}</div>` : '<p class="muted small" style="margin:0">This dealer has one shop.</p>'}</div>
          <h3 class="ap-h">Shop staff</h3><div id="dlStaff"><p class="muted small" style="margin:0">Loading</p></div>
          <h3 class="ap-h">History</h3><div id="dlHist"><div class="skel" style="height:60px;border-radius:12px"></div></div></div>`;
        if (!over) {
          const man = $('#dlMan'); const lead = $('#dlLead');
          man.innerHTML = opts(people(1), x.manager_id, 'Choose a manager');
          const leads = () => { const rows = people(2); lead.innerHTML = opts(rows, x.leader_id, rows.length ? 'No Team Leader' : 'No Team Leader in this team'); };
          man.addEventListener('change', leads);
          leads();
        }
        staff(x, () => me === turn);
        try { const rows = await api(`/api/admin/dealers/${x.id}/history`); if (me === turn && $('#dlHist')) $('#dlHist').innerHTML = historyHtml(rows); }
        catch (ex) { if (me === turn && $('#dlHist')) $('#dlHist').innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; }
      }
      // What the owner left empty on the short form.
      function facts(x) {
        const m = TN.modal({ title: 'Details of the shop', body: `<form id="dlFa" class="form-grid">${field('Type of shop', `<select class="select" name="kind">${data.kinds.map((k) => `<option${k === x.kind ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select>`)}${field('Shop phone', `<input class="input" name="phone" type="tel" maxlength="20" value="${esc(x.phone)}" required>`)}${field('City / town', `<input class="input" name="city" maxlength="60" value="${esc(x.city)}" required>`)}${field('Opening hours', `<input class="input" name="hours" maxlength="120" value="${esc(x.hours)}" placeholder="Mon to Sat, 9.00 to 18.00">`)}${field('Business registration number', `<input class="input" name="reg_no" maxlength="40" value="${esc(x.reg_no)}">`)}<div class="form-error" hidden></div></form>`,
          foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="dlFa" class="btn primary" id="dlFaOk">Save</button>' });
        $('#dlFa', m.el).addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = $('#dlFaOk', m.el); const err = $('.form-error', m.el); err.hidden = true; TN.setBusy(btn, true, 'Saving');
          try { await api(`/api/admin/dealers/${x.id}/details`, { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); m.close(); toast('Saved'); await load(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
        });
      }
      // The identity card (TN.idCard is in admin-applicants.js).
      const idPath = (x) => `/api/admin/dealers/${x.id}/identity`;
      const idShow = (x) => TN.idCard.show(idPath(x), 'NIC of the owner', x.owner_name);
      const idAdd = (x) => TN.idCard.add(idPath(x), x.owner_name, x.has_id, load);
      // The people who help in this shop. The owner adds them; the office can stop one.
      let helpers = [];
      async function staff(x, here) {
        try { helpers = (await api(`/api/admin/dealers/${x.id}/staff`)).staff; } catch (ex) { if (here() && $('#dlStaff')) $('#dlStaff').innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; return; }
        if (!here() || !$('#dlStaff')) return;
        $('#dlStaff').innerHTML = helpers.length ? `<div class="list-rows">${helpers.map((h) => `<div><div style="flex:1;min-width:0;overflow-wrap:anywhere"><b>${esc(h.name)}</b><div class="small muted">${[h.email, h.phone].filter(Boolean).map(esc).join(', ')}</div><div class="small muted">Sees ${h.jobs.join(' and ')}. No commission and no wallet.</div></div>
            <div style="text-align:right"><span class="badge ${h.active ? 'ok' : ''}">${h.active ? 'Active' : h.office ? 'Stopped by the office' : 'Stopped by the owner'}</span><div style="margin-top:8px"><button type="button" class="btn sm ghost" data-helper="${h.id}">${h.active ? 'Stop' : 'Start again'}</button></div></div></div>`).join('')}</div>` : '<p class="muted small" style="margin:0">Nobody yet. The owner adds people on the shop page.</p>';
      }
      async function helper(id) {
        const h = helpers.find((y) => y.id === id);
        if (!h.active) { try { await api(`/api/admin/dealer-staff/${id}`, { method: 'POST', body: { active: true } }); toast('Started again'); } catch (ex) { toast(ex.message, 'error'); } return void detail(); }
        const m = TN.modal({ title: `Stop ${h.name}`, body: `<form id="dlHp" class="form-grid"><p style="margin:0">They are signed out at once. Only the office can start them again.</p>${field('Reason', '<textarea class="textarea" name="reason" rows="3" maxlength="300" required></textarea>')}<div class="form-error" hidden></div></form>`,
          foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="dlHp" class="btn danger" id="dlHpOk">Stop</button>' });
        $('#dlHp', m.el).addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = $('#dlHpOk', m.el); const err = $('.form-error', m.el); err.hidden = true; TN.setBusy(btn, true, 'Saving');
          try { await api(`/api/admin/dealer-staff/${id}`, { method: 'POST', body: { active: false, reason: e.target.reason.value } }); m.close(); toast('Stopped'); detail(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
        });
      }
      // Stay on the same shop, also when it is in another tab now.
      const load = async (id = st.sel) => {
        const wasOpen = root.classList.contains('pl-open');
        data = await api('/api/admin/dealers');
        const x = data.shops.find((s) => s.id === id);
        if (x) { st.sel = id; st.tab = TABS.find((t) => t[2].includes(x.state))[0]; if (!match(x)) { st.q = $('#dlQ').value = ''; st.district = st.product = st.manager = ''; } }
        if (!$('#dlList')) return;
        draw();
        root.classList.toggle('pl-open', wasOpen);
        shell.refreshBell();
      };
      const show = (id) => { const x = data.shops.find((s) => s.id === id); st.tab = TABS.find((t) => t[2].includes(x.state))[0]; if (!match(x)) { st.q = $('#dlQ').value = ''; st.district = st.product = st.manager = ''; } st.sel = id; const o = root.classList.contains('pl-open'); draw(); root.classList.toggle('pl-open', o); scrollTo(0, 0); };
      // Ticks that are not saved yet would be lost with a step, so they are saved first.
      const values = (f) => ({ ...Object.fromEntries(CHECKS.filter(([k]) => f.elements[k]).map(([k]) => [k, f.elements[k].checked])), manager_id: f.manager_id.value || null, leader_id: f.leader_id.value || null,
        services: $$('[data-service]:checked', f).map((c) => Number(c.value)), note: f.note.value });
      const dirty = (f) => { const x = cur(); const v = values(f); return v.note.trim() || CHECKS.some(([k]) => v[k] !== undefined && v[k] !== Boolean(x[k])) || Number(v.manager_id || 0) !== (x.manager_id || 0) || Number(v.leader_id || 0) !== (x.leader_id || 0) || [...v.services].sort().join() !== [...x.services].sort().join(); };
      const saveForm = () => api(`/api/admin/dealers/${st.sel}`, { method: 'PUT', body: values($('#dlForm')) });

      async function step(to) {
        const x = cur();
        const ASK = { code: ['Make a new shop code', 'The old QR stops working at once. Everything the shop printed has to be printed again. Old orders stay as they are.', 'Reason', 'Make a new code'], needs_info: ['Ask for details', `${x.owner_name} gets an email with this text and a link to correct the form${data.sms ? ', and an SMS with the link' : ''}.`, 'What is missing?', 'Send'], rejected: ['Reject this shop', `${x.owner_name} gets an email with the reason.${x.has_id ? ' We delete their NIC number and photos.' : ''}`, 'Reason', 'Reject'],
          suspended: ['Suspend this shop', 'It stays in the list, and you can switch it on again.', 'Reason', 'Suspend'], closed: ['Close this shop', 'A closed shop cannot be switched on again. The owner would have to apply again.', 'Reason', 'Close'] }[to];
        const send = async (reason) => {
          if (to === 'code') { const { code } = await api(`/api/admin/dealers/${x.id}/code`, { method: 'POST', body: { reason } }); return toast(`The new code is ${code}`); }
          const f = $('#dlForm');
          if (f && dirty(f)) await saveForm();
          const r = await api(`/api/admin/dealers/${x.id}/state`, { method: 'POST', body: { state: to, reason } });
          toastTold(r, STATE[to][0]);
        };
        if (!ASK) { try { await send(''); } catch (ex) { toast(ex.message, 'error'); } return void await load(); }
        const m = TN.modal({ title: ASK[0], body: `<form id="dlWhy" class="form-grid"><p style="margin:0">${esc(ASK[1])}</p>${field(ASK[2], '<textarea class="textarea" name="reason" rows="3" maxlength="500" required></textarea>')}<div class="form-error" hidden></div></form>`,
          foot: `<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="dlWhy" class="btn ${to === 'needs_info' ? 'primary' : 'danger'}" id="dlWhyOk">${ASK[3]}</button>` });
        $('#dlWhy', m.el).addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = $('#dlWhyOk', m.el); const err = $('.form-error', m.el); err.hidden = true;
          TN.setBusy(btn, true, 'Saving');
          try { await send(e.target.reason.value); m.close(); await load(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
        });
      }

      function addBranch() {
        const x = cur();
        const m = TN.modal({ title: `New branch of ${x.shop}`, body: `<form id="dlBr" class="form-grid"><p style="margin:0">It is checked like a new shop, and gets its own shop code.</p>
            <div class="grid-2">${field('District', `<select class="select" name="district" required><option value="">Choose district</option>${TN.DISTRICTS.map((d) => `<option>${esc(d)}</option>`).join('')}</select>`)}${field('City / town', '<input class="input" name="city" maxlength="60" required>')}</div>
            ${field('Address', '<input class="input" name="address" maxlength="200" required>')}<div class="grid-2">${field('Shop phone', '<input class="input" name="shop_phone" type="tel" maxlength="20" required>')}${field('Opening hours (optional)', '<input class="input" name="hours" maxlength="120">')}</div><div class="form-error" hidden></div></form>`,
          foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" form="dlBr" class="btn primary" id="dlBrOk">Add branch</button>' });
        $('#dlBr', m.el).addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = $('#dlBrOk', m.el); const err = $('.form-error', m.el); err.hidden = true;
          TN.setBusy(btn, true, 'Adding');
          try { const { id } = await api(`/api/admin/dealers/${x.id}/branches`, { method: 'POST', body: { ...Object.fromEntries(new FormData(e.target)), services: x.services } }); m.close(); toast('Branch added'); await load(id); }
          catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
        });
      }

      root.addEventListener('click', async (e) => {
        const b = e.target.closest('button, a[data-open]');
        if (!b) return;
        if (b.dataset.tab) { st.tab = b.dataset.tab; st.sel = null; draw(); } else if (b.dataset.sel) {
          st.sel = Number(b.dataset.sel); detail();
          if (innerWidth < 900) { root.classList.add('pl-open'); scrollTo(0, 0); $('#dlDetail').focus({ preventScroll: true }); }
        } else if (b.dataset.back !== undefined) root.classList.remove('pl-open');
        else if (b.dataset.open) { e.preventDefault(); show(Number(b.dataset.open)); } else if (b.dataset.branch !== undefined) addBranch();
        else if (b.dataset.newcode !== undefined) step('code');
        else if (b.dataset.login !== undefined) login();
        else if (b.dataset.chat) chat(Number(b.dataset.chat));
        else if (b.dataset.helper) helper(Number(b.dataset.helper));
        else if (b.dataset.facts !== undefined) facts(cur());
        else if (b.dataset.idShow !== undefined) idShow(cur());
        else if (b.dataset.idAdd !== undefined) idAdd(cur());
        else if (b.dataset.qr) {
          const x = cur();
          if (b.dataset.qr === 'link') return void TN.copyText(x.link);
          b.disabled = true;
          try { await TN.shopQr({ ...x, code: x.shop_code, products: x.services.map((i) => (data.products.find((p) => p.id === i) || {}).name).filter(Boolean) })[b.dataset.qr](); } catch (ex) { toast(ex.message, 'error'); }
          b.disabled = false;
        } else if (b.dataset.state === 'approve') {
          const f = $('#dlForm');
          b.disabled = true;
          try { if (dirty(f)) { await saveForm(); await load(); } await approve(st.sel, () => load()); } catch (ex) { toast(ex.message, 'error'); }
          b.disabled = false;
        } else if (b.dataset.state) { b.disabled = true; try { await step(b.dataset.state); } finally { b.disabled = false; } }
      });
      root.addEventListener('submit', async (e) => {
        if (e.target.id !== 'dlForm') return;
        e.preventDefault();
        const err = $('#dlErr'); err.hidden = true; TN.setBusy($('#dlSave'), true, 'Saving');
        try { await saveForm(); toast('Saved'); await load(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy($('#dlSave'), false); }
      });
      root.addEventListener('change', (e) => { if (e.target.dataset.f) { st[e.target.dataset.f] = e.target.value; draw(); } });
      $('#dlQ').addEventListener('input', TN.debounce((e) => { st.q = e.target.value.trim().toLowerCase(); draw(); }, 200));
      draw();
      if (st.id && innerWidth < 900 && st.sel === st.id) root.classList.add('pl-open');
    }

    // ---------- Overview -> Dealer shops ----------
    const LEVELS = [['c-hi', '51 or more', (n) => n > 50], ['c-mid', '21 to 50', (n) => n > 20], ['c-low', '1 to 20', (n) => n > 0]];
    async function panel(box) {
      const { shops } = await api('/api/admin/dealers');
      if (!box.isConnected) return;
      const count = (s) => shops.filter((x) => s.includes(x.state)).length;
      const active = shops.filter((x) => x.state === 'active');
      const asked = new Set(shops.filter((x) => TABS[0][2].includes(x.state)).map((x) => x.district));
      const by = new Map(); for (const x of active) by.set(x.district, (by.get(x.district) || 0) + 1);
      const rows = [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const M = TN.DISTRICT_MAP;
      const cls = (d) => (LEVELS.find((l) => l[2](by.get(d) || 0)) || [asked.has(d) ? 'c-ask' : 'c-zero'])[0];
      const say = (d) => `${d}: ${by.get(d) || 0} active ${by.get(d) === 1 ? 'branch' : 'branches'}${asked.has(d) ? ', applications waiting' : ''}`;
      const todo = [['New applications', count(['submitted', 'review']), 'new', 'c-red'], ['Waiting for details', count(['needs_info']), 'new', 'c-amber'], ['Approved, not switched on', count(['approved']), 'new', 'c-blue'], ['Active without a manager', active.filter((x) => !x.manager_id || x.manager_status !== 'active').length, 'active', 'c-red'], ['Suspended', count(['suspended']), 'hold', 'c-amber']].filter((x) => x[1]);
      const stat = (ic, tone, n, l) => `<div class="exec-mstat"><span class="exec-kpi-ic ${tone}">${icon(ic, 'sm')}</span><div><b>${n}</b><small>${l}</small></div></div>`;
      box.innerHTML = `<div class="exec-grid"><section class="exec-card"><div class="exec-card-head"><h3>Dealer coverage</h3><div class="seg" role="group" aria-label="Show as"><button type="button" data-as="map">Map</button><button type="button" data-as="list">List</button></div></div>
          <div class="exec-map-body"><div id="dpShow"></div><div class="exec-map-stats">${stat('store', 't-blue', new Set(active.map((x) => x.dealer_id)).size, 'Active dealers')}${stat('grid', 't-teal', active.length, 'Active branches')}${stat('pin', 't-amber', `${by.size} / 25`, 'Districts')}</div></div>
          <div class="exec-legend">${LEVELS.map(([c, l]) => `<span><i class="${c}"></i>${l}</span>`).join('')}<span><i class="c-ask"></i>Only applications</span><span><i class="c-zero"></i>None</span></div></section>
        <div class="exec-col"><section class="exec-card"><div class="exec-card-head"><h3>Needs attention</h3></div>${todo.length ? `<div class="exec-att">${todo.map(([l, n, tab, c]) => `<a href="#dealers" data-tab="${tab}">${icon('store', 'sm')}<span class="lbl">${l}</span><span class="cnt ${c}">${n}</span></a>`).join('')}</div>` : `<div class="ov-empty" style="padding:20px 10px">${icon('check', 'lg')}<b>All caught up</b>No shop is waiting.</div>`}</section>
          <section class="exec-card"><div class="exec-card-head"><h3>Newest shops</h3><a href="#dealers" data-tab="active" class="link-arrow">View all ${icon('arrowRight', 'sm')}</a></div>${shops.length ? `<div class="exec-att">${shops.slice(0, 5).map((x) => `<a href="#dealers" data-id="${x.id}">${icon('store', 'sm')}<span class="lbl">${esc(x.shop)}<small>${TN.townOf(x.city, x.district)}</small></span>${pill(x.state)}</a>`).join('')}</div>` : `<div class="ov-empty">${icon('store', 'lg')}<b>No dealer shops yet</b>Shops join at ${esc(location.host)}/register</div>`}</section></div></div>`;
      const as = (k) => {
        TN.store.set('dealerAs', k);
        $$('[data-as]', box).forEach((b) => { b.classList.toggle('on', b.dataset.as === k); b.setAttribute('aria-pressed', String(b.dataset.as === k)); });
        $('#dpShow').innerHTML = k === 'map' ? `<svg class="exec-map-svg" viewBox="${M.box}" role="img" aria-label="Dealer shops in the districts of Sri Lanka">${Object.entries(M.paths).map(([d, p]) => `<path d="${p}" class="${cls(d)}" data-d="${esc(d)}"><title>${esc(say(d))}</title></path>`).join('')}</svg>`
          : rows.length ? `<div class="dl-bars">${rows.map(([d, n]) => `<button type="button" data-d="${esc(d)}"><span>${esc(d)}</span><i style="--w:${Math.round((n / rows[0][1]) * 100)}%"></i><b>${n}</b></button>`).join('')}</div>` : '<p class="muted">No active shops yet.</p>';
      };
      box.onclick = (e) => {
        const a = e.target.closest('[data-as], [data-d], [data-tab], [data-id]');
        if (!a) return;
        if (a.dataset.as) return as(a.dataset.as);
        e.preventDefault();
        open(a.dataset.d ? { tab: by.has(a.dataset.d) ? 'active' : 'new', district: a.dataset.d } : a.dataset.id ? { id: Number(a.dataset.id) } : { tab: a.dataset.tab });
      };
      as(TN.store.get('dealerAs', 'map') === 'list' ? 'list' : 'map');
    }
    return { view, open, panel, approve };
  };
})();
