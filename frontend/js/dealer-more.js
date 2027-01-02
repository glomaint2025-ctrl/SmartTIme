/* Three pages of a dealer shop: the customers who walk in, the training lessons, and the support chat with the store.
   dealer.js calls TN.dealerMore({ dialog, field, home, badge }) once and gets { customers, training, support, watch }.
   home() loads and gives the branches of this person. Every text is in words.js, exactly as it is written here. */
(function () {
  'use strict';
  const { icon, esc, $, $$, api, toast } = TN;
  const tel = (p) => esc(String(p || '').replace(/[^\d+]/g, ''));
  const waPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('0') ? `94${d.slice(1)}` : d; };
  const day = (d) => TN.fmtDate(`${String(d).slice(0, 10)} 00:00:00`);
  const STATE = { open: ['Still talking', 'brand'], review: ['We are checking', 'info'], won: ['Bought', 'ok'], lost: ['Did not buy', ''] };
  const KIND = { call: 'Call', whatsapp: 'WhatsApp', visit: 'Came to the shop', note: 'Note' };
  const EVENT = { ...KIND, new: 'Added', accept: 'The office said yes', won: 'Bought', lost: 'Did not buy' };
  const TABS = [['open', 'Still talking', ['open', 'review']], ['won', 'Bought', ['won']], ['lost', 'Did not buy', ['lost']]];

  TN.dealerMore = ({ dialog, field, home, badge, settings }) => {
    let tab = 'open';

    // ---------- customers ----------
    async function customers(view) {
      const [data, { shops, products }] = await Promise.all([api('/api/dealer/customers'), home(true)]);
      const on = shops.filter((x) => x.state === 'active');
      const today = data.now.slice(0, 10);
      const sells = (b) => products.filter((p) => b && b.services.includes(p.id));
      const many = shops.length > 1;
      const live = (c) => c.state === 'open' || c.state === 'review';
      // Their own link of this product: an order with it belongs to the shop.
      const linkFor = (c) => { const b = on.find((x) => x.id === c.branch_id); return b && c.product_id ? `${new URL(b.link).origin}/product?id=${c.product_id}&shop=${encodeURIComponent(b.code)}` : ''; };
      const history = (c) => `<details class="sc-hist"><summary>History</summary><ol class="ap-hist">${c.events.map((e) => `<li><div><b>${EVENT[e.kind]}</b></div>${e.note ? `<p>${esc(e.note)}</p>` : ''}<small>${e.office ? '<span>Office</span>' : esc(e.who)}${e.office || e.who ? ', ' : ''}<span>${TN.fmtDate(e.created_at, true)}</span></small></li>`).join('')}</ol></details>`;
      const card = (c) => {
        const link = c.can && c.state === 'open' && linkFor(c);
        return `<section class="card ds-demo" data-id="${c.id}"><div class="ds-top"><div><h2>${esc(c.business)}</h2><p class="muted">${esc(c.product)}</p></div><span class="badge ${STATE[c.state][1]}">${STATE[c.state][0]}</span></div>
          ${c.person !== c.business ? `<p>${esc(c.person)}</p>` : ''}${c.needs ? `<p>${esc(c.needs)}</p>` : ''}
          ${c.state === 'review' ? `<p class="ld-say">${icon('info', 'sm')}<span>Our office checks this customer first. You see the answer here.</span></p>` : ''}
          ${live(c) && c.next_at ? `<p class="ds-when${c.next_at <= today ? ' sc-due' : ''}">${icon('calendar', 'sm')}<span>${c.next_at <= today ? 'Talk to them now:' : 'Talk again on:'}</span> <b>${day(c.next_at)}</b></p>` : ''}
          ${c.state === 'open' ? (c.kept_until > data.now ? `<p class="small muted"><span>Kept for your shop until</span> <span>${day(c.kept_until)}</span></p>` : '<p class="small muted">The days for your shop are over. An agent can talk to this customer now.</p>') : ''}
          ${c.order_no ? `<p class="small"><span>Order</span> <b>${esc(c.order_no)}</b></p>` : ''}${c.reason ? `<p class="small muted">${esc(c.reason)}</p>` : ''}
          <div class="row wrap-row"><a class="btn sm ghost" href="tel:${tel(c.phone)}">${icon('phoneCall', 'sm')}<span>${esc(c.phone)}</span></a>${link ? `<a class="btn sm ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(waPhone(c.phone))}?text=${encodeURIComponent(`${c.product}: ${link}`)}">${icon('whatsapp', 'sm')}<span>Send the order link</span></a>` : `<a class="btn sm ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(waPhone(c.phone))}">${icon('whatsapp', 'sm')}<span>WhatsApp</span></a>`}</div>
          ${history(c)}
          <p class="small muted ds-by">${many ? `<span>${esc(c.city)}</span> · ` : ''}<span>${TN.fmtDate(c.created_at)}</span></p>
          ${live(c) && c.can ? '<div class="row wrap-row ds-acts"><button type="button" class="btn sm primary" data-do="note">Write what happened</button><button type="button" class="btn sm ghost" data-do="lost">Did not buy</button></div>' : ''}</section>`;
      };
      // Who to talk to first, then the newest.
      const order = (a, b) => (live(a) && live(b) ? (a.next_at || '9').localeCompare(b.next_at || '9') : 0) || b.id - a.id;
      const draw = () => {
        const rows = data.customers.filter((c) => TABS.find((t) => t[0] === tab)[2].includes(c.state)).sort(order);
        view.innerHTML = `<div class="ds-bar"><p class="muted">Write down everybody who comes to your shop and wants a product. When they order with your link, the sale is yours.</p>${on.length ? `<button type="button" class="btn primary" data-add>${icon('plus', 'sm')}<span>Add a customer</span></button>` : ''}</div>
          ${data.customers.length ? `<div class="chips sc-tabs" role="group">${TABS.map(([k, l, s]) => `<button type="button" class="chip ${tab === k ? 'active' : ''}" data-tab="${k}" aria-pressed="${tab === k}"><span>${l}</span> <span class="count">${data.customers.filter((c) => s.includes(c.state)).length}</span></button>`).join('')}</div>` : ''}
          ${rows.length ? `<div class="ds-list">${rows.slice(0, 100).map(card).join('')}</div>` : `<div class="empty card"><div class="ei">${icon('users', 'lg')}</div><b>No customers here</b><span>${on.length ? 'Add the next person who asks about a product.' : 'You can add customers when your shop is active.'}</span></div>`}`;
      };
      draw();
      const again = async () => { await customers(view); };
      function add() {
        const opts = (b) => `<option value="">Choose a product</option>${sells(b).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}`;
        const key = crypto.randomUUID();
        const m = dialog({ title: 'Add a customer', ok: 'Save', html: `${on.length > 1 ? field('Branch', `<select class="select" name="branch_id" required>${on.map((x) => `<option value="${x.id}">${esc(x.shop)}, ${esc(x.city)}</option>`).join('')}</select>`) : ''}
            ${field('Customer name', '<input class="input" name="person" maxlength="80" autocomplete="off" required>')}${field('Mobile number', '<input class="input" name="phone" type="tel" inputmode="tel" maxlength="20" autocomplete="off" required>')}
            ${field('Product', `<select class="select" name="product_id" required>${opts(on[0])}</select>`)}${field('Business name', '<input class="input" name="business" maxlength="100" autocomplete="off">', true)}
            ${field('What they need', '<textarea class="textarea" name="needs" rows="2" maxlength="1000"></textarea>', true)}${field('When to talk again', `<input class="input" name="next_at" type="date" min="${today}">`, true)}
            <label class="check-row"><input type="checkbox" name="consent" required><span>The customer said yes: we can keep these details and call them</span></label>`,
          save: async (f) => {
            const v = Object.fromEntries(new FormData(f));
            const r = await api('/api/dealer/customers', { method: 'POST', body: { ...v, branch_id: v.branch_id || on[0].id, consent: f.elements.consent.checked, request_key: key } });
            tab = 'open'; toast(r.state === 'review' ? 'Saved. Our office checks this customer first.' : 'Saved'); await again();
          } });
        const b = $('[name="branch_id"]', m.el);
        if (b) b.onchange = () => { $('[name="product_id"]', m.el).innerHTML = opts(on.find((x) => x.id === Number(b.value))); };
      }
      view.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.tab) { tab = b.dataset.tab; return void draw(); }
        if (b.dataset.add !== undefined) return void add();
        if (!b.dataset.do) return;
        const c = data.customers.find((x) => x.id === Number(b.closest('[data-id]').dataset.id));
        const send = async (body) => { await api(`/api/dealer/customers/${c.id}`, { method: 'POST', body }); toast('Saved'); await again(); };
        if (b.dataset.do === 'lost') return void dialog({ title: 'The customer did not buy', ok: 'Close this customer', danger: true, html: field('Reason', '<input class="input" name="reason" maxlength="300" required>'), save: (f) => send({ action: 'lost', reason: f.elements.reason.value }) });
        dialog({ title: 'Write what happened', ok: 'Save', html: `${field('What did you do?', `<select class="select" name="kind">${Object.entries(KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('What did the customer say?', '<textarea class="textarea" name="note" rows="3" maxlength="1000" required></textarea>')}
            ${field('When to talk again', `<input class="input" name="next_at" type="date" min="${today}" value="${c.next_at >= today ? esc(c.next_at) : ''}">`, true)}`, save: (f) => send({ action: 'note', ...Object.fromEntries(new FormData(f)) }) });
      };
    }

    // ---------- training ----------
    async function training(view) {
      const [list] = await Promise.all([api('/api/dealer/lessons'), home()]); // home() also draws the numbers in the menu
      const LANG = { en: 'English', si: 'සිංහල', ta: 'தமிழ்' };
      let lang = '';
      const draw = () => {
        const langs = [...new Set(list.map((m) => m.lang).filter(Boolean))]; const done = list.filter((m) => m.done).length;
        view.innerHTML = list.length ? `<div class="mt-top"><div class="mt-prog"><b>${done} of ${list.length} lessons finished</b><div class="progress"><i style="width:${Math.round(done / list.length * 100)}%"></i></div></div>
            ${langs.length ? `<select class="select" id="mtLang" aria-label="Language"><option value="">All languages</option>${langs.map((k) => `<option value="${k}" ${k === lang ? 'selected' : ''}>${LANG[k]}</option>`).join('')}</select>` : ''}</div>
          <div class="mt-grid">${list.filter((m) => !lang || !m.lang || m.lang === lang).map((m) => TN.lessonCard(m, list.indexOf(m))).join('')}</div>`
          : `<div class="empty card"><div class="ei">${icon('book', 'lg')}</div><b>No lessons yet</b><span>We will tell you here when there is something new.</span></div>`;
        if ($('#mtLang')) $('#mtLang').onchange = (e) => { lang = e.target.value; draw(); };
      };
      draw();
      view.onclick = (e) => { const b = e.target.closest('[data-lesson]'); if (b) { const m = list.find((x) => x.id === Number(b.dataset.lesson)); TN.openLesson(m, `/api/dealer/lessons/${m.id}/done`, draw); } };
    }

    // ---------- support ----------
    const watch = async () => { try { badge('support', (await api('/api/messages/unread')).unread); } catch { /* try again later */ } };
    async function support(view) {
      view.onclick = null;
      const { shops } = await home();
      const boss = [...new Map(shops.filter((x) => x.manager && x.manager_phone).map((x) => [x.manager, x])).values()];
      const office = settings.contact_phone || settings.hotline;
      view.innerHTML = `<div class="sp-two"><section class="msg-main sp-chat"><div class="msg-head"><span class="avatar msg-av store">${icon('store', 'sm')}</span><div style="flex:1;min-width:0"><b>Write to us</b><div class="small muted">Questions about orders, products or your shop</div></div></div>
          <div class="msg-body" id="mbody" aria-live="polite"></div>
          <form class="msg-send" id="msend"><textarea class="input" id="mtext" rows="1" maxlength="2000" placeholder="Write a message" aria-label="Message"></textarea><button class="btn primary icon-btn" id="mgo" aria-label="Send">${icon('send', 'sm')}</button></form><p class="msg-note">Goes to the store admins.</p></section>
        <section class="card ds-help"><h3>Call us</h3><div class="row wrap-row">${boss.map((x) => `<a class="btn ghost" href="tel:${tel(x.manager_phone)}">${icon('phoneCall', 'sm')}<span>Call your manager, ${esc(x.manager)}</span></a>`).join('')}
          ${office ? `<a class="btn ghost" href="tel:${tel(office)}">${icon('phoneCall', 'sm')}<span>Call the office</span></a>` : ''}${settings.whatsapp ? `<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(settings.whatsapp)}">${icon('whatsapp', 'sm')}<span>WhatsApp us</span></a>` : ''}</div></section></div>`;
      let newest = -1;
      const draw = async () => {
        const t = await api('/api/messages/with/store');
        const box = $('#mbody', view); const last = t.messages.length ? t.messages[t.messages.length - 1].id : 0;
        if (!box || last === newest) return;
        newest = last;
        box.innerHTML = t.messages.length ? TN.chatHtml(t.messages.map((m) => ({ ...m, admin: !m.mine }))) : `<div class="msg-empty small">${icon('chat')}<span>No messages yet. Ask us anything.</span></div>`;
        box.scrollTop = box.scrollHeight; badge('support', 0);
      };
      const ta = $('#mtext'); const go = $('#mgo');
      const send = async () => {
        const text = ta.value.trim();
        if (!text || go.disabled) return;
        TN.setBusy(go, true);
        try { await api('/api/messages/with/store', { method: 'POST', body: { body: text } }); ta.value = ''; ta.style.height = ''; await draw(); } catch (ex) { toast(ex.message, 'error'); }
        TN.setBusy(go, false); ta.focus();
      };
      $('#msend').addEventListener('submit', (e) => { e.preventDefault(); send(); });
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
      ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(140, ta.scrollHeight)}px`; });
      await draw();
      // New answers show up by themselves while this page is open.
      const timer = setInterval(() => { if (!ta.isConnected) clearInterval(timer); else if (document.visibilityState === 'visible') draw().catch(() => {}); }, 12000);
    }
    return { customers, training, support, watch };
  };
})();
