/* Customer leads and meetings. agent.js calls TN.leads.agent({ shell, team }) and admin.js calls TN.leads.office({ shell }); each gives { view }.
   The agent page is translated: every text of it is in words.js, exactly as it is written here. */
(function () {
  'use strict';
  const { icon, esc, $, $$, api, toast } = TN;
  const ROLE = TN.LEVEL_NAME;
  const field = (label, html, hint) => `<label class="field"><span><span>${label}</span>${hint ? ` <span class="hint">${hint}</span>` : ''}</span>${html}</label>`;
  const waPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('0') ? `94${d.slice(1)}` : d; };
  const day = (d) => TN.fmtDate(`${String(d).slice(0, 10)} 00:00:00`);
  const time = (d) => TN.fmtDate(`${d}:00`, true);
  const STATE = { open: ['Active', 'ok'], late: ['Days are over', 'warn'], review: ['Being checked', 'info'], won: ['Sold', 'ok'], lost: ['Not sold', ''] };
  const pill = (s) => `<span class="badge ${STATE[s][1]}">${STATE[s][0]}</span>`;
  const KIND = { call: 'Call', whatsapp: 'WhatsApp', demo: 'Demo', quotation: 'Quotation', note: 'Note' };
  const EVENT = { ...KIND, new: 'Added', meeting: 'Meeting planned', met: 'Meeting done', unmet: 'Meeting did not happen', accept: 'Accepted by the office', extend: 'More days given', transfer: 'Moved to another agent',
    won: 'Sold', lost: 'Not sold', ask: 'Asked for a review', keep: 'Stays with the agent' };
  const BY = { you: 'You', office: 'Office', before: 'The agent before you' };
  const daysLeft = (until, now) => Math.ceil((Date.parse(until.replace(' ', 'T')) - Date.parse(now.replace(' ', 'T'))) / 864e5);
  const isLive = (x) => ['open', 'late', 'review'].includes(x.state);
  const districts = (now = '') => `<option value="">Choose district</option>${TN.DISTRICTS.map((d) => `<option value="${esc(d)}"${d === now ? ' selected' : ''}>${esc(d)}</option>`).join('')}`;
  const fact = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '');
  const reach = (phone) => `<div class="ap-reach"><a class="btn ghost" href="tel:${esc(String(phone).replace(/[^\d+]/g, ''))}">${icon('phone', 'sm')}<span>${esc(phone)}</span></a>
    <a class="btn ghost" href="https://wa.me/${esc(waPhone(phone))}" target="_blank" rel="noopener">${icon('whatsapp', 'sm')}<span>WhatsApp</span></a></div>`;
  const facts = (x) => `${fact('Contact person', esc(x.person))}${fact('District', esc(x.district))}${fact('What they need', esc(x.needs))}${fact('First talked on', day(x.first_day))}
    ${fact('Next follow-up', isLive(x) && x.next_at ? day(x.next_at) : '')}${fact('Order', esc(x.order_no))}${fact('Why not sold', esc(x.lost_reason))}`;

  const history = (list) => `<ol class="ap-hist">${list.map((e) => {
    const more = ['meeting', 'met', 'unmet'].includes(e.kind) ? time(e.new_value) : ['new', 'accept', 'extend'].includes(e.kind) ? (e.new_value ? `<span>Until ${day(e.new_value)}</span>` : '')
      : e.kind === 'transfer' ? (e.who ? `${esc(e.old_value)} to ${esc(e.new_value)}` : '') : e.kind === 'won' || e.kind === 'ask' ? esc(e.new_value) : KIND[e.kind] && e.new_value ? `<span>Next: ${day(e.new_value)}</span>` : '';
    return `<li><div><b>${EVENT[e.kind] || esc(e.kind)}</b>${more ? ` · ${more}` : ''}</div>${e.note ? `<p>${esc(e.note)}</p>` : ''}<small><span>${e.by ? BY[e.by] : esc(e.who)}</span>, <span>${TN.fmtDate(e.created_at, true)}</span></small></li>`;
  }).join('')}</ol>`;
  const MEET = { planned: ['Planned', 'info'], done: ['Done', 'ok'], cancelled: ['Did not happen', ''] };
  const where = (m) => (m.online ? '<span>Online</span>' : esc(m.district)) + (m.place ? `, ${esc(m.place)}` : '');
  const meetings = (list, buttons) => (list.length ? `<div class="ld-meets">${list.map((m) => `<div class="ld-meet"><div class="grow"><b>${time(m.at)}</b> <span class="badge ${MEET[m.status][1]}">${MEET[m.status][0]}</span>
      <div class="small">${where(m)}</div>${m.people ? `<div class="small muted">${esc(m.people)}</div>` : ''}${m.helper ? `<div class="small muted"><span>Helper:</span> ${esc(m.helper)}</div>` : ''}${m.result ? `<p>${esc(m.result)}</p>` : ''}</div>
      ${buttons && m.status === 'planned' ? `<button type="button" class="btn sm ghost" data-result="${m.id}">Write the result</button>` : ''}</div>`).join('')}</div>` : '<p class="muted small" style="margin:0">No meetings yet.</p>');

  // A window with one form. save(form) sends it and may give back a text to show; a mistake stays in the window.
  function ask({ title, body, ok, danger, save, onReady }) {
    const m = TN.modal({ title, body: `<form class="form-grid" novalidate>${body}<div class="form-error" role="alert" hidden></div><button hidden></button></form>`,
      foot: `<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-ok>${ok}</button>` });
    const f = $('form', m.el); const btn = $('[data-ok]', m.el); const err = $('.form-error', m.el);
    const go = async () => {
      err.hidden = true;
      if (!f.reportValidity() || btn.disabled) return;
      TN.setBusy(btn, true, 'Saving...');
      try { await save(f, m); m.close(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); go(); });
    btn.onclick = go;
    if (onReady) onReady(f, m);
    return m;
  }

  // The list on the left and one lead on the right, for both pages. On a phone the lead opens over the list.
  function board(view, { tabs, first, rowsOf, rowHtml, detail, empty, find }) {
    view.innerHTML = `<div id="ld"><div class="toolbar"><div class="pl-tabs" id="ldTabs" role="group" aria-label="Show"></div>
      <div class="input-group">${icon('search', 'sm')}<input class="input" id="ldQ" type="search" placeholder="${find}" aria-label="${find}"></div></div><div id="ldList"></div></div>`;
    const root = $('#ld');
    const st = { tab: first || tabs()[0][0], q: '', sel: null };
    let turn = 0;
    const openOne = async () => {
      const me = ++turn;
      $$('#ldList [data-sel]').forEach((b) => { const on = Number(b.dataset.sel) === st.sel; b.classList.toggle('on', on); b.setAttribute('aria-current', String(on)); });
      const box = $('#ldDetail');
      box.innerHTML = '<div class="pl-body"><div class="skel" style="height:220px;border-radius:14px"></div></div>';
      let html;
      try { html = await detail(st.sel); } catch (ex) { html = `<p class="form-error">${esc(ex.message)}</p>`; }
      if (me === turn && box.isConnected) box.innerHTML = `<button type="button" class="btn sm ghost pl-back" data-back>${icon('arrowLeft', 'sm')}<span>All customers</span></button><div class="pl-body">${html}</div>`;
    };
    const draw = () => {
      if (!tabs().some(([k]) => k === st.tab)) st.tab = tabs()[0][0];
      $('#ldTabs').innerHTML = tabs().map(([k, l, n]) => `<button type="button" data-tab="${k}" class="${st.tab === k ? 'on' : ''}" aria-pressed="${st.tab === k}"><span>${l}</span><small>${n}</small></button>`).join('');
      const r = rowsOf(st.tab, st.q);
      if (r.html !== undefined || !r.rows.length) {
        st.sel = null; turn++; root.classList.remove('pl-open');
        $('#ldList').innerHTML = r.html || (st.q ? `<div class="empty card"><div class="ei">${icon('search', 'lg')}</div><b>Nothing found</b></div>` : empty(st.tab));
        return;
      }
      if (!r.rows.some((x) => x.id === st.sel)) { st.sel = r.rows[0].id; root.classList.remove('pl-open'); }
      $('#ldList').innerHTML = `<div class="pl-split"><div class="pl-list" role="group" aria-label="Customers">${r.rows.map((x) => `<button type="button" class="pl-row" data-sel="${x.id}">${rowHtml(x)}</button>`).join('')}</div>
        <div class="pl-detail" id="ldDetail" tabindex="-1"></div></div>`;
      openOne();
    };
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.tab !== undefined) { st.tab = b.dataset.tab; st.sel = null; draw(); } else if (b.dataset.back !== undefined) root.classList.remove('pl-open');
      else if (b.dataset.sel) {
        st.sel = Number(b.dataset.sel); openOne();
        if (innerWidth < 900) { root.classList.add('pl-open'); scrollTo(0, 0); $('#ldDetail').focus({ preventScroll: true }); }
      }
    });
    $('#ldQ').addEventListener('input', TN.debounce((e) => { st.q = e.target.value.trim().toLowerCase(); draw(); }, 200));
    // Draw again, and stay on the open lead when it is still in the list.
    const again = () => { const open = root.classList.contains('pl-open'); const sel = st.sel; draw(); root.classList.toggle('pl-open', open && st.sel === sel && sel !== null); };
    draw();
    return { root, st, draw, again };
  }

  // ================================================================ the agent's page
  function agent({ shell, team }) {
    async function view(page) {
      let data = await api('/api/agent/leads');
      let one = null;
      if (!data.now) return;
      const today = () => data.now.slice(0, 10);
      const due = (x) => isLive(x) && x.next_at && x.next_at <= today();
      const group = (x) => (isLive(x) ? 'open' : x.state);
      shell.actions(`<button type="button" class="btn sm brand" id="ldNew">${icon('plus', 'sm')}<span>Add customer</span></button>`);
      const has = (x, q) => !q || `${x.business} ${x.person || ''} ${x.phone || ''} ${x.product} ${x.district} ${x.owner || ''}`.toLowerCase().includes(q);
      const left = (x) => { const n = daysLeft(x.protected_until, data.now); return n <= 1 ? 'Last day' : `${n} days left`; };
      const teamHtml = (q) => {
        const rows = data.team.filter((x) => has(x, q));
        return rows.length ? `<p class="muted small ld-note">You see which businesses your team talks to. The contact person, the phone number and the notes stay with the agent.</p>
          <div class="m-list ld-cards">${rows.map((x) => `<div class="m-item"><div class="grow"><b>${esc(x.business)}</b><div class="small">${esc(x.product)}, <span>${esc(x.district)}</span></div>
            <div class="small muted">${esc(x.owner)}</div></div><div class="end">${pill(x.state)}<div class="small muted" style="margin-top:6px">${isLive(x) && x.next_at ? `<span>Next: ${day(x.next_at)}</span>` : ''}</div></div></div>`).join('')}</div>` : undefined;
      };
      const helpHtml = () => `<p class="muted small ld-note">Another agent asked you to help at these meetings.</p><div class="m-list ld-cards">${data.helps.map((m) => `<div class="m-item"><div class="grow"><b>${time(m.at)}</b>
        <div class="small">${where(m)}</div><div class="small">${esc(m.business)}, ${esc(m.product)}</div><div class="small muted"><span>With</span> ${esc(m.owner)}</div></div>
        <div class="end"><a class="btn sm ghost" href="tel:${esc(String(m.owner_phone).replace(/[^\d+]/g, ''))}">${icon('phone', 'sm')}<span>${esc(m.owner_phone)}</span></a></div></div>`).join('')}</div>`;
      const ASK = { open: ['Waiting for the office', 'info'], moved: ['The customer is yours now', 'ok'], kept: ['Stays with the other agent', ''], free: ['Free now: you can add them', 'ok'] };
      const askHtml = () => `<div class="m-list ld-cards">${data.asks.map((a) => `<div class="m-item"><div class="grow"><b>${esc(a.business)}</b><div class="small">${esc(a.product)}</div><div class="small muted">${TN.fmtDate(a.created_at)}</div>
        ${a.answer ? `<p class="small">${esc(a.answer)}</p>` : ''}</div><div class="end"><span class="badge ${ASK[a.status][1]}">${ASK[a.status][0]}</span></div></div>`).join('')}</div>`;

      const b = board(page, {
        find: 'Search customers',
        tabs: () => { const n = (g) => data.own.filter((x) => group(x) === g).length;
          return [['open', 'Active', n('open')], ['won', 'Sold', n('won')], ['lost', 'Not sold', n('lost')], ...(team ? [['team', 'My team', data.team.length]] : []),
            ...(data.helps.length ? [['help', 'Help at meetings', data.helps.length]] : []), ...(data.asks.length ? [['asks', 'My requests', data.asks.length]] : [])]; },
        rowsOf: (tab, q) => (tab === 'team' ? { html: teamHtml(q), rows: [] } : tab === 'help' ? { html: helpHtml() } : tab === 'asks' ? { html: askHtml() }
          : { rows: data.own.filter((x) => group(x) === tab && has(x, q)).sort((x, y) => (due(y) ? 1 : 0) - (due(x) ? 1 : 0) || (due(x) ? x.next_at.localeCompare(y.next_at) : 0) || y.id - x.id) }),
        empty: (tab) => (tab === 'open' ? `<div class="empty card"><div class="ei">${icon('briefcase', 'lg')}</div><b>No customers yet</b><span>Add a business you are talking to. They stay yours for ${data.days} days.</span></div>`
          : `<div class="empty card"><div class="ei">${icon('briefcase', 'lg')}</div><b>Nothing here yet</b></div>`),
        rowHtml: (x) => `<span class="pl-row-t"><b>${esc(x.business)}</b><small>${esc(x.product)}</small>${x.meeting ? `<small><span>Meeting:</span> ${time(x.meeting)}</small>` : ''}
          ${due(x) ? `<small class="ap-due">${x.next_at === today() ? 'Follow up today' : 'Follow-up is late'}</small>` : isLive(x) && x.next_at ? `<small><span>Next: ${day(x.next_at)}</span></small>` : ''}</span>
          ${x.state === 'open' ? `<span class="badge ${daysLeft(x.protected_until, data.now) <= 2 ? 'warn' : ''}">${left(x)}</span>` : pill(x.state)}`,
        detail: async (id) => {
          const x = one = await api(`/api/agent/leads/${id}`);
          const n = x.state === 'open' ? daysLeft(x.protected_until, data.now) : 0;
          const say = x.state === 'open' ? [n <= 2 ? 'warn' : '', `This customer stays with you until ${day(x.protected_until)}.`] : x.state === 'late' ? ['warn', 'The days are over. The office decides now. Write what you do, so they can give you more days.']
            : x.state === 'review' ? ['warn', 'The office checks this customer first, because the name or the number looks like one we have.'] : null;
          return `<div class="pl-top"><div><h2>${esc(x.business)}</h2><p class="muted">${esc(x.product)}</p></div>${pill(x.state)}</div>${reach(x.phone)}
            ${say ? `<p class="ld-say ${say[0]}">${icon('clock', 'sm')}<span>${say[1]}</span></p>` : ''}<dl class="ap-facts">${facts(x)}</dl>
            ${isLive(x) ? `<form id="ldForm"><fieldset class="ap-steps"><legend>What did you do?</legend><div>${Object.entries(KIND).map(([k, l], i) => `<label><input type="radio" name="kind" value="${k}"${i ? '' : ' checked'}><span>${l}</span></label>`).join('')}</div></fieldset>
              <div class="ap-two">${field('Next follow-up', `<input class="input" type="date" name="next_at" min="${x.next_at && x.next_at < today() ? x.next_at : today()}" value="${esc(x.next_at)}">`)}
                ${field('Result', '<textarea class="textarea" name="note" rows="2" maxlength="1000" placeholder="What did they say?"></textarea>')}</div>
              <div class="form-error" id="ldErr" role="alert" hidden></div>
              <div class="pl-actions"><button class="btn brand" id="ldSave">Save</button><span class="grow"></span><button type="button" class="btn ghost" data-lost>Not sold</button>
                ${x.state === 'review' ? '' : '<button type="button" class="btn ghost" data-won>Sold</button>'}</div></form>` : ''}
            <div class="ld-h"><h3>Meetings</h3>${isLive(x) ? `<button type="button" class="btn sm ghost" data-meet>${icon('plus', 'sm')}<span>Plan a meeting</span></button>` : ''}</div>${meetings(x.meetings, true)}
            <div class="ld-h"><h3>History</h3></div>${history(x.events)}`;
        },
      });
      const load = async () => { data = await api('/api/agent/leads'); if (b.root.isConnected) { b.again(); shell.refreshBell(); } };

      b.root.addEventListener('submit', async (e) => {
        if (e.target.id !== 'ldForm') return;
        e.preventDefault();
        const f = e.target; const btn = $('#ldSave'); const err = $('#ldErr'); err.hidden = true;
        TN.setBusy(btn, true, 'Saving...');
        try { await api(`/api/agent/leads/${one.id}/follow`, { method: 'POST', body: { kind: f.kind.value, note: f.note.value, next_at: f.next_at.value } }); toast('Saved'); await load(); }
        catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
      });
      b.root.addEventListener('click', (e) => {
        const t = e.target.closest('button');
        if (!t || !one) return;
        const id = one.id;
        const post = (path, body) => api(`/api/agent/leads/${id}${path}`, { method: 'POST', body });
        if (t.dataset.meet !== undefined) {
          ask({ title: 'Plan a meeting', ok: 'Save meeting',
            body: `${field('Day and time', '<input class="input" type="datetime-local" name="at" required>')}
              <div class="seg ld-seg"><label><input type="radio" name="how" value="place" checked><span>At a place</span></label><label><input type="radio" name="how" value="online"><span>Online</span></label></div>
              <div data-place>${field('District', `<select class="select" name="district">${districts(one.district)}</select>`)}</div>
              ${field('Place', '<input class="input" name="place" maxlength="200">')}
              ${field('Who comes', '<input class="input" name="people" maxlength="300">', '(optional)')}
              ${field("Helper's agent code", '<input class="input" name="helper_code" maxlength="20" autocomplete="off" autocapitalize="characters">', '(optional)')}
              <p class="muted small" style="margin:0">A helper sees only the time, the place, the business and your number. Helping at a meeting does not change the commission.</p>`,
            onReady: (f) => { f.addEventListener('change', () => { $('[data-place]', f).hidden = f.how.value === 'online'; }); },
            save: async (f) => { await post('/meetings', { at: f.at.value, online: f.how.value === 'online', district: f.district.value, place: f.place.value, people: f.people.value, helper_code: f.helper_code.value.trim() }); toast('Meeting saved'); await load(); } });
        } else if (t.dataset.result) {
          ask({ title: 'Write the result', ok: 'Save',
            body: `<div class="seg ld-seg"><label><input type="radio" name="status" value="done" checked><span>We met</span></label><label><input type="radio" name="status" value="cancelled"><span>It did not happen</span></label></div>
              ${field('Result', '<textarea class="textarea" name="result" rows="3" maxlength="1000" required></textarea>')}`,
            save: async (f) => { await post(`/meetings/${t.dataset.result}`, { status: f.status.value, result: f.result.value }); toast('Saved'); await load(); } });
        } else if (t.dataset.lost !== undefined) {
          ask({ title: 'Not sold', ok: 'Close this customer', danger: true,
            body: `<p style="margin:0">The history stays. Another agent can talk to this customer after this.</p>${field('Reason', '<input class="input" name="reason" maxlength="300" required>')}`,
            save: async (f) => { await post('/close', { status: 'lost', reason: f.reason.value }); toast('Saved'); await load(); } });
        } else if (t.dataset.won !== undefined) {
          if (!one.orders.length) { TN.modal({ title: 'Sold', body: '<p style="margin:0">There is no order from you for this product yet. Place the order or send your link first, then come back here.</p>', foot: '<button type="button" class="btn ghost" data-close>Close</button><a class="btn primary" href="/products">Place an order</a>' }); return; }
          ask({ title: 'Sold', ok: 'Save', body: field('Choose the order', `<select class="select" name="order_no">${one.orders.map((o) => `<option value="${esc(o.order_no)}">${esc(`${o.order_no}, ${o.customer_name}, ${TN.money(o.total)}`)}</option>`).join('')}</select>`),
            save: async (f) => { await post('/close', { status: 'won', order_no: f.order_no.value }); toast('Saved'); await load(); } });
        }
      });

      // Somebody else has this customer: ask the office.
      const review = (what) => ask({ title: 'This customer is with another agent', ok: 'Ask for a review',
        body: `<p style="margin:0">Another agent wrote down this customer for the same product first. For another product you can still add them.</p>
          ${field('Why should the office look at it?', '<select class="select" name="reason"><option value="first">I talked to them first</option><option value="asked">The customer asked for me</option><option value="other">Another reason</option></select>')}
          ${field('Note', '<textarea class="textarea" name="note" rows="2" maxlength="500"></textarea>')}`,
        save: async (f) => { await api('/api/agent/leads/ask', { method: 'POST', body: { ...what, reason: f.reason.value, note: f.note.value } }); toast('The office will look at it'); await load(); } });
      $('#ldNew').onclick = () => ask({ title: 'Add a customer', ok: 'Add customer',
        body: `<p style="margin:0">The first agent who adds a customer for a product keeps them for ${data.days} days.</p>
          ${field('Business name', '<input class="input" name="business" maxlength="100" required>')}
          <div class="grid-2">${field('Contact person', '<input class="input" name="person" maxlength="80" required>')}${field('Phone number', '<input class="input" name="phone" type="tel" maxlength="20" required placeholder="07X XXX XXXX">')}</div>
          <div class="grid-2">${field('District', `<select class="select" name="district" required>${districts()}</select>`)}
            ${field('Product', `<select class="select" name="product_id" required><option value="">Choose a product</option>${data.products.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>`)}</div>
          ${field('What they need', '<textarea class="textarea" name="needs" rows="2" maxlength="1000"></textarea>', '(optional)')}
          <div class="grid-2">${field('First talked on', `<input class="input" type="date" name="first_day" max="${today()}" value="${today()}">`)}${field('Next follow-up', `<input class="input" type="date" name="next_at" min="${today()}">`, '(optional)')}</div>`,
        save: async (f, m) => {
          const body = Object.fromEntries(new FormData(f));
          const r = await api('/api/agent/leads', { method: 'POST', body });
          if (r.taken) { m.close(); setTimeout(() => review({ business: body.business, phone: body.phone, product_id: body.product_id }), 250); return; }
          toast(r.status === 'review' ? 'Saved. The office checks it first.' : 'Customer added');
          b.st.tab = 'open'; b.st.q = $('#ldQ').value = ''; b.st.sel = r.id; await load();
        } });
    }
    return { view };
  }

  // ================================================================ the office's page (English)
  function office({ shell }) {
    const CHECK = { like: 'Looks like another one', late: 'The days are over', owner: 'The agent is not active', asked: 'Another agent asks for it' };
    async function view(page) {
      let data = await api('/api/admin/leads');
      let one = null;
      shell.actions(`<button type="button" class="btn sm ghost" id="ldDays">${icon('clock', 'sm')}<span>Kept for ${data.days} days</span></button>`);
      const has = (x, q) => !q || `${x.business} ${x.person} ${x.phone} ${x.product} ${x.district} ${x.owner} ${x.owner_code} ${x.order_no}`.toLowerCase().includes(q);
      const IN = { check: (x) => x.check.length > 0, open: isLive, won: (x) => x.state === 'won', lost: (x) => x.state === 'lost' };
      const meetHtml = (q) => {
        const rows = data.meetings.filter((m) => !q || `${m.business} ${m.owner} ${m.district} ${m.place} ${m.product}`.toLowerCase().includes(q));
        return rows.length ? `<div class="table-wrap"><table class="t" style="min-width:720px"><thead><tr><th>Time</th><th>Customer</th><th>Where</th><th>Agent</th><th>Status</th><th>Result</th></tr></thead><tbody>${rows.map((m) => `<tr><td style="white-space:nowrap">${time(m.at)}</td>
          <td><b>${esc(m.business)}</b><div class="small muted">${esc(m.product)}</div></td><td>${where(m)}</td><td>${esc(m.owner)}${m.helper ? `<div class="small muted">Helper: ${esc(m.helper)}</div>` : ''}</td>
          <td><span class="badge ${MEET[m.status][1]}">${MEET[m.status][0]}</span></td><td class="small">${esc(m.result)}</td></tr>`).join('')}</tbody></table></div>` : undefined;
      };
      const b = board(page, {
        first: data.leads.some(IN.check) ? 'check' : 'open',
        find: 'Business, phone, agent',
        tabs: () => [...[['check', 'To check'], ['open', 'Active'], ['won', 'Sold'], ['lost', 'Not sold']].map(([k, l]) => [k, l, data.leads.filter(IN[k]).length]), ['meet', 'Meetings', data.meetings.length]],
        rowsOf: (tab, q) => (tab === 'meet' ? { html: meetHtml(q), rows: [] } : { rows: data.leads.filter((x) => IN[tab](x) && has(x, q)) }),
        empty: (tab) => `<div class="empty card"><div class="ei">${icon(tab === 'check' ? 'check' : 'briefcase', 'lg')}</div><b>${tab === 'check' ? 'Nothing to check' : tab === 'meet' ? 'No meetings' : 'No customers here'}</b>${tab === 'check' ? 'Customers whose days are over and requests of agents come here.' : 'Agents add them on their own page.'}</div>`,
        rowHtml: (x) => `<span class="pl-row-t"><b>${esc(x.business)}</b><small>${esc(x.product)}, ${esc(x.owner)}</small>${x.check.length ? `<small class="ap-due">${x.check.map((c) => CHECK[c]).join('. ')}</small>` : isLive(x) ? `<small>Until ${day(x.protected_until)}</small>` : ''}</span>${pill(x.state)}`,
        detail: async (id) => {
          const x = one = await api(`/api/admin/leads/${id}`);
          const asks = x.asks.filter((a) => a.status === 'open');
          const notes = [x.check.includes('like') && 'The name or the number is the same as another customer for this product. Accept it, give it to one agent, or close it.',
            x.check.includes('late') && `The ${data.days} days are over. If they still talk, give more days. If not, give the customer to another agent or close it.`,
            x.check.includes('owner') && `${x.owner} is not active. Give the customer to another agent.`, asks.length && `${asks.map((a) => a.name).join(' and ')} asked for this customer. Talk to ${x.owner} first.`].filter(Boolean);
          return `<div class="pl-top"><div><h2>${esc(x.business)}</h2><p class="muted">${esc(x.product)}</p></div>${pill(x.state)}</div>${reach(x.phone)}
            ${notes.map((t) => `<p class="ld-say warn">${icon('alert', 'sm')}<span>${esc(t)}</span></p>`).join('')}
            <dl class="ap-facts">${fact('Agent', `${esc(x.owner)} (${esc(x.owner_code)}), ${ROLE[x.owner_level]}`)}${fact('Kept until', x.protected_until && TN.fmtDate(x.protected_until, true))}${facts(x)}</dl>
            ${asks.length ? `<div class="ld-h"><h3>Requests</h3></div><div class="ld-meets">${asks.map((a) => `<div class="ld-meet"><div class="grow"><b>${esc(a.name)}</b> <span class="muted small">${esc(a.code)}, ${TN.fmtDate(a.created_at)}</span><div class="small">${esc(a.why)}</div>${a.note ? `<p>${esc(a.note)}</p>` : ''}</div>
              ${a.agent_status === 'active' ? `<button type="button" class="btn sm ghost" data-do="transfer" data-code="${esc(a.code)}">Give to them</button>` : ''}</div>`).join('')}</div>` : ''}
            ${isLive(x) ? `<div class="pl-actions">${x.state === 'review' ? '<button type="button" class="btn brand" data-do="accept">Accept</button>' : '<button type="button" class="btn brand" data-do="extend">Give more days</button>'}
              <button type="button" class="btn ghost" data-do="transfer">Give to another agent</button>${asks.length ? '<button type="button" class="btn ghost" data-do="keep">Keep with this agent</button>' : ''}<span class="grow"></span>
              <button type="button" class="btn ghost" data-do="lost">Close as not sold</button></div>` : ''}
            ${x.like.length ? `<div class="ld-h"><h3>Same name or number</h3></div><div class="ld-meets">${x.like.map((l) => `<div class="ld-meet"><div class="grow"><b>${esc(l.business)}</b> <span class="badge ${STATE[l.status][1]}">${STATE[l.status][0]}</span><div class="small muted">${esc(l.phone)}, ${esc(l.owner)}, ${TN.fmtDate(l.created_at)}</div>
              <div class="small">${l.same_phone && l.same_name ? 'Same name and number' : l.same_phone ? 'Same number' : 'Same name'}</div></div></div>`).join('')}</div>` : ''}
            ${x.orders.length ? `<div class="ld-h"><h3>Orders of this number</h3></div><div class="ld-meets">${x.orders.map((o) => `<div class="ld-meet"><div class="grow"><b>${esc(o.order_no)}</b> ${TN.statusPill(o.status)}<div class="small ${o.other ? 'ap-due' : 'muted'}">${o.other ? `Sold by ${esc(o.seller || 'nobody')}, not by this agent` : `Sold by ${esc(o.seller)}`}, ${TN.fmtDate(o.created_at)}</div></div></div>`).join('')}</div>` : ''}
            <div class="ld-h"><h3>Meetings</h3></div>${meetings(x.meetings)}<div class="ld-h"><h3>History</h3></div>${history(x.events)}`;
        },
      });
      const load = async () => { data = await api('/api/admin/leads'); if (b.root.isConnected) { b.again(); shell.refreshBell(); } };
      const DO = {
        accept: ['Accept this customer', 'Accept', (x) => `<p style="margin:0">${esc(x.owner)} keeps ${esc(x.business)} for ${data.days} days from now.</p>`],
        extend: ['Give more days', 'Give more days', () => field('More days', `<input class="input" type="number" name="days" min="1" max="60" value="${Math.min(60, data.days)}" required>`)],
        transfer: ['Give to another agent', 'Give to this agent', (x, code) => `<p style="margin:0">The new agent keeps ${esc(x.business)} for ${data.days} days and sees the history. ${esc(x.owner)} does not see the customer any more. Orders and commission already saved do not change.</p>${field('Agent', `<select class="select" name="agent_code" required><option value="">Loading...</option></select>`)}`],
        keep: ['Keep with this agent', 'Send the answer', (x) => `<p style="margin:0">${esc(x.business)} stays with ${esc(x.owner)}. The agent who asked sees your reason.</p>`],
        lost: ['Close as not sold', 'Close', () => '<p style="margin:0">The history stays. After this any agent can add this customer.</p>'],
      };
      b.root.addEventListener('click', (e) => {
        const t = e.target.closest('[data-do]');
        if (!t || !one) return;
        const act = t.dataset.do; const x = one; const [title, ok, body] = DO[act];
        ask({ title, ok, danger: act === 'lost', body: `${body(x)}${field('Reason', '<input class="input" name="reason" maxlength="300" required>', '(kept in the history)')}`,
          onReady: async (f) => {
            if (act !== 'transfer') return;
            const list = (await api('/api/admin/agents').catch(() => [])).filter((a) => a.status === 'active' && a.agent_code !== x.owner_code).sort((p, q) => p.name.localeCompare(q.name));
            f.agent_code.innerHTML = `<option value="">Choose an agent</option>${list.map((a) => `<option value="${esc(a.agent_code)}"${a.agent_code === t.dataset.code ? ' selected' : ''}>${esc(`${a.name} (${a.agent_code}), ${a.district || 'no district'}`)}</option>`).join('')}`;
          },
          save: async (f) => { await api(`/api/admin/leads/${x.id}`, { method: 'POST', body: { action: act, ...Object.fromEntries(new FormData(f)) } }); toast('Saved'); await load(); } });
      });
      $('#ldDays').onclick = () => ask({ title: 'How long an agent keeps a customer', ok: 'Save', body: `${field('Days', `<input class="input" type="number" name="days" min="1" max="90" value="${data.days}" required>`)}<p class="muted small" style="margin:0">For customers added from now on. The dates already given do not change.</p>`,
        save: async (f) => { const r = await api('/api/admin/leads/days', { method: 'PUT', body: { days: f.days.value } }); toast('Saved'); $('#ldDays span').textContent = `Kept for ${r.days} days`; await load(); } });
    }
    return { view };
  }
  TN.leads = { agent, office };
})();
