/* Dashboard shell shared by the agent dashboard and admin panel:
   top bar (search, notifications, profile menu), the sections under it, hash routing.
   On phones the sections and the search are in the menu, and the page title and its buttons are below the top bar. */
(function () {
  'use strict';
  const { icon, esc, $, $$ } = TN;

  /**
   * nav:     [{ key, label, short?, icon, title? }], or { label, icon, tabs: [such items] } for one menu item that opens a list of pages
   * promo:   optional HTML for the card at the bottom of the sidebar
   * search:  optional { placeholder, find(q) -> Promise<[{ icon, label, sub, group, go() }]> }
   * bell:    optional () -> Promise<[{ icon, label, sub, href, tone }]>   (notifications)
   */
  TN.shell = function ({ user, settings, nav, roleLabel, subtitle, promo, search, bell, onRoute }) {
    const pages = nav.flatMap((n) => n.tabs || [n]);
    const groupOf = (key) => nav.find((n) => (n.tabs || [n]).some((p) => p.key === key));
    const counts = {}; // the number on each page's menu item
    const def = pages[0].key;
    const isAdmin = roleLabel === 'Administrator';
    const navLink = (n, badge) => `${icon(n.icon, 'sm')}<span>${esc(n.label)}</span><span class="badge" ${badge} hidden></span>`;
    const navItem = (n, i) => (isAdmin
      ? (n.tabs
        ? `<div class="side-grp"><div class="side-row"><a class="top-nav-link" href="#${n.tabs[0].key}" data-nav="${n.tabs[0].key}">${navLink(n, `data-badge="${n.tabs[0].key}"`)}</a>
            <button type="button" class="side-more" aria-expanded="false" aria-controls="sideSub${i}" aria-label="Pages in ${esc(n.label)}">${icon('chevronDown', 'sm')}</button></div>
          <div class="side-sub" id="sideSub${i}" hidden>${n.tabs.map((p) => `<a href="#${p.key}" data-page="${p.key}"><span>${esc(p.label)}</span><span class="badge" data-sub="${p.key}" hidden></span></a>`).join('')}</div></div>`
        : `<a class="top-nav-link" href="#${n.key}" data-nav="${n.key}" data-page="${n.key}">${navLink(n, `data-badge="${n.key}"`)}</a>`)
      : (n.tabs ? `<div class="nav-group"><button type="button" class="top-nav-link" data-nav="${n.tabs[0].key}" aria-expanded="false" aria-controls="navDrop${i}">${navLink(n, `data-badge="${n.tabs[0].key}"`)}${icon('chevronDown', 'sm')}</button>
        <div class="nav-drop" id="navDrop${i}" hidden>${n.tabs.map((p) => `<a href="#${p.key}" data-page="${p.key}">${navLink(p, `data-sub="${p.key}"`)}</a>`).join('')}</div></div>`
        : `<a class="top-nav-link" href="#${n.key}" data-nav="${n.key}">${navLink(n, `data-badge="${n.key}"`)}</a>`));
     document.body.innerHTML = `<div class="app ${isAdmin ? 'admin-app' : 'agent-app'}">
      <div class="main">
        <header class="topbar">
          <a href="/" class="topbar-logo" aria-label="SmartTime home"><span class="gn"><i class="gn-mark"></i><span class="gn-word">SmartTime</span></span></a>
          <h1 id="pageTitle"></h1>
          ${search ? `<div class="top-search" id="topSearch">
            <div class="input-group">${icon('search', 'sm')}<input class="input" id="topSearchInput" type="search" placeholder="${esc(search.placeholder || 'Search')}" autocomplete="off" aria-label="Search"></div>
            <kbd class="desktop-only">/</kbd>
            <div class="pop" id="searchPop" hidden></div></div>` : '<span class="spacer"></span>'}
          <div id="topActions" class="row top-actions" style="gap:8px"></div>
          ${bell ? `<div class="pop-wrap"><button class="btn icon-btn ghost bell" id="bellBtn" style="border:0" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">${icon('bell')}<span class="bell-dot" id="bellDot" hidden></span></button>
            <div class="pop right" id="bellPop" hidden></div></div>` : ''}
          ${window.I18N ? window.I18N.menu() : ''}
          <div class="pop-wrap"><button class="me-chip" id="meBtn" aria-haspopup="true" aria-expanded="false">
              <span class="avatar">${esc(TN.initials(user.name))}</span>
              <span class="me-who desktop-only"><b>${esc(user.name)}</b><small>${esc(roleLabel)}</small></span>${icon('chevronDown', 'sm')}</button>
            <div class="pop right" id="mePop" hidden>
              <div class="pop-head"><b>${esc(user.name)}</b><small>${esc(user.email || roleLabel)}</small></div>
              ${user.has_shop ? `<a class="pop-item" href="${location.pathname === '/dealer' ? '/agent' : '/dealer'}">${icon('user', 'sm')}${location.pathname === '/dealer' ? 'My agent page' : 'My shop'}</a>` : ''}<a class="pop-item" href="/" target="_blank" rel="noopener">${icon('store', 'sm')}View store</a>
              <button class="pop-item danger" data-logout>${icon('logout', 'sm')}Sign out</button>
            </div></div>
          <button class="btn icon-btn ghost" id="navBtn" aria-label="Menu" aria-expanded="false" aria-controls="topNav">${icon('menu')}<span class="dot" id="navDot" hidden></span></button>
        </header>
        <div class="top-nav-wrap" id="topNav">
          ${isAdmin ? `<a href="#overview" class="side-brand" aria-label="SmartTime Admin"><span class="gn"><i class="gn-mark"></i><span class="gn-word">SmartTime</span></span><small>BY GLOMA INTERNATIONAL</small></a>` : ''}
          <nav class="top-nav" aria-label="Dashboard">${nav.map(navItem).join('')}</nav>
        </div>
        <div class="page-head" id="pageHead"></div>
        <div class="content" id="view"></div>
      </div>
    </div>`;
    TN.applyTheme();

    // ---- phones: move the search into the menu, and the title and its buttons below the top bar
    const bar = $('.topbar');
    const navWrap = $('#topNav');
    const narrow = matchMedia('(max-width: 1023px)');
    const place = () => {
      const title = $('#pageTitle'), box = $('#topSearch'), acts = $('#topActions');
      if (narrow.matches) {
        $('#pageHead').append(title, acts);
        if (box) navWrap.prepend(box);
      } else {
        bar.querySelector('.topbar-logo').after(title);
        if (box) title.after(box);
        (box || bar.querySelector('.spacer')).after(acts);
      }
    };
    // The lists of pages in the menu: one is open at a time.
    const openDrop = (btn) => $$('.nav-group > button').forEach((b) => { const on = b === btn; b.setAttribute('aria-expanded', String(on)); b.nextElementSibling.hidden = !on; });
    $$('.nav-group > button').forEach((b) => { b.onclick = () => openDrop(b.getAttribute('aria-expanded') === 'true' ? null : b); });
    document.addEventListener('click', (e) => { if ((!isAdmin || narrow.matches) && (e.target.closest('.nav-drop a') || !e.target.closest('.nav-group'))) openDrop(null); });
    document.addEventListener('keydown', (e) => {
      const b = e.key === 'Escape' && $('.nav-group > button[aria-expanded="true"]');
      if (b && (!isAdmin || narrow.matches)) { openDrop(null); if (!narrow.matches) b.focus(); }
    });
    // The admin menu: the small arrow opens the pages of an item without leaving the page.
    const openSub = (want) => $$('.side-more').forEach((b) => { const on = want(b); b.setAttribute('aria-expanded', String(on)); b.parentElement.nextElementSibling.hidden = !on; });
    $$('.side-more').forEach((b) => { b.onclick = () => { const open = b.getAttribute('aria-expanded') !== 'true'; openSub((x) => (x === b ? open : x.getAttribute('aria-expanded') === 'true')); }; });
    const setNav = (open) => {
      navWrap.classList.toggle('open', open);
      $('#navBtn').setAttribute('aria-expanded', String(open));
      $('#navBtn').setAttribute('aria-label', open ? 'Close menu' : 'Menu');
      $('#navBtn .icon').outerHTML = icon(open ? 'x' : 'menu');
    };
    place();
    narrow.addEventListener('change', () => { setNav(false); place(); });
    $('#navBtn').addEventListener('click', (e) => { e.stopPropagation(); const open = !navWrap.classList.contains('open'); closePops(); setNav(open); });
    document.addEventListener('click', (e) => { if (navWrap.classList.contains('open') && (e.target.closest('a.top-nav-link, .nav-drop a, .side-sub a') || !e.target.closest('#topNav, #navBtn'))) setNav(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && navWrap.classList.contains('open')) { setNav(false); $('#navBtn').focus(); } });

    // ---- small pop-up menus (profile, notifications, search results)
    const pops = () => $$('.pop');
    const closePops = (except) => pops().forEach((p) => { if (p !== except) { p.hidden = true; const b = p.previousElementSibling; if (b && b.hasAttribute('aria-expanded')) b.setAttribute('aria-expanded', 'false'); } });
    const toggle = (btn, pop) => {
      const open = pop.hidden;
      closePops(pop);
      pop.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    };
    $('#meBtn').addEventListener('click', (e) => { e.stopPropagation(); toggle($('#meBtn'), $('#mePop')); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.pop') && !e.target.closest('.pop-wrap')) closePops(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closePops();
      if (e.key === '/' && search && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); $('#topSearchInput').focus(); }
    });

    // ---- notifications
    // "New" is what came after this person last opened the bell on this device.
    const seenKey = `bell-seen-${user.id}`;
    let bellData = { todo: [], feed: [] };
    let bellSeen = TN.store.get(seenKey, '');
    let bellTurn = 0;
    const parts = (list) => list.map((x) => `<span>${esc(x)}</span>`).join(' · ');
    const bellRow = (n, i, list) => `<a class="pop-item notif ${n.t && n.t > bellSeen ? 'new' : ''}" href="${esc(n.href)}" data-list="${list}" data-i="${i}"><span class="n-ic tone-${esc(n.tone || 'brand')}">${icon(n.icon, 'sm')}</span>
      <span class="n-text"><b>${esc(n.label)}</b>${n.sub && n.sub.length ? `<small>${parts([].concat(n.sub))}</small>` : ''}</span>${n.t ? `<small class="n-time">${esc(TN.timeAgo(n.t))}</small>` : ''}</a>`;
    function drawBell() {
      const { todo, feed } = bellData;
      const fresh = feed.filter((n) => n.t > bellSeen).length;
      $('#bellDot').hidden = !fresh;
      $('#bellDot').textContent = fresh > 9 ? '9+' : fresh;
      $('#bellBtn').setAttribute('aria-label', fresh ? `Notifications, ${fresh} new` : 'Notifications');
      $('#bellPop').innerHTML = `<div class="pop-head"><b>Notifications</b><small>${parts([fresh && `${fresh} new`, todo.length && `${todo.length} waiting for you`].filter(Boolean)) || 'You are all caught up'}</small></div>
        ${todo.length ? `<div class="pop-group">Waiting for you</div>${todo.map((n, i) => bellRow(n, i, 'todo')).join('')}` : ''}
        ${feed.length ? `<div class="pop-group">Last 7 days</div>${feed.map((n, i) => bellRow(n, i, 'feed')).join('')}` : ''}
        ${todo.length || feed.length ? '' : `<div class="pop-empty">${icon('check')}<span>Nothing in the last 7 days.</span></div>`}`;
    }
    async function loadBell() {
      if (!bell) return;
      const turn = ++bellTurn;
      let data;
      try { data = await bell(); } catch { return; } // keep what is there, and try again later
      if (turn !== bellTurn) return;
      bellData = data;
      if ($('#bellPop').hidden) drawBell(); // an open list does not move under the finger
    }
    if (bell) {
      $('#bellBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        drawBell(); // with the new ones marked
        toggle($('#bellBtn'), $('#bellPop'));
        if ($('#bellPop').hidden) return;
        $('#bellPop').scrollTop = 0;
        if (bellData.feed.length && bellData.feed[0].t > bellSeen) { bellSeen = bellData.feed[0].t; TN.store.set(seenKey, bellSeen); }
        $('#bellDot').hidden = true;
      });
      $('#bellPop').addEventListener('click', (e) => {
        const a = e.target.closest('a');
        if (!a) return;
        closePops();
        const n = bellData[a.dataset.list][a.dataset.i];
        if (n && n.go) { e.preventDefault(); n.go(); }
      });
      setTimeout(loadBell); // after the page has the shell, because bell() also sets the menu numbers
      // New ones come in by themselves while the page is on screen.
      setInterval(() => { if (!document.hidden) loadBell(); }, 45000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) loadBell(); });
    }

    // ---- search
    if (search) {
      const input = $('#topSearchInput');
      const pop = $('#searchPop');
      let results = [];
      let active = -1;
      const show = () => {
        if (!input.value.trim()) { pop.hidden = true; return; }
        let group = '';
        pop.innerHTML = results.length ? results.map((r, i) => {
          const head = r.group !== group ? `<div class="pop-group">${esc(r.group)}</div>` : '';
          group = r.group;
          return `${head}<button class="pop-item ${i === active ? 'on' : ''}" data-i="${i}">${icon(r.icon || 'search', 'sm')}<span><b>${esc(r.label)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span></button>`;
        }).join('') : `<div class="pop-empty">${icon('search')}<span>No matches for "${esc(input.value.trim())}"</span></div>`;
        pop.hidden = false;
      };
      const run = TN.debounce(async () => {
        const q = input.value.trim();
        if (!q) { pop.hidden = true; return; }
        try { results = (await search.find(q)).slice(0, 12); } catch { results = []; }
        active = results.length ? 0 : -1;
        show();
      }, 160);
      const pick = (i) => { const r = results[i]; if (!r) return; pop.hidden = true; setNav(false); input.value = ''; input.blur(); r.go(); };
      input.addEventListener('input', run);
      input.addEventListener('focus', () => { if (input.value.trim()) show(); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(results.length - 1, active + 1); show(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); show(); }
        if (e.key === 'Enter') { e.preventDefault(); pick(active); }
      });
      pop.addEventListener('mousedown', (e) => { const b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); pick(Number(b.dataset.i)); } });
    }

    document.addEventListener('click', async (e) => {
      const n = e.target.closest('button[data-nav]:not(.top-nav-link)');
      if (n) location.hash = n.dataset.nav;
      if (e.target.closest('[data-logout]')) {
        try { await TN.api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
        location.href = '/login';
      }
    });

    const setCount = (el, n) => { if (!el) return; el.textContent = n; el.hidden = !n; };
    function drawCounts() {
      for (const n of nav) { // a group shows the sum of its pages
        const list = n.tabs || [n];
        setCount($(`[data-badge="${list[0].key}"]`), list.reduce((t, p) => t + (Number(counts[p.key]) || 0), 0));
      }
      $$('[data-sub]').forEach((el) => setCount(el, counts[el.dataset.sub] || 0));
      $('#navDot').hidden = !pages.some((p) => counts[p.key]);
    }

    function route() {
      const key = (location.hash || '').slice(1) || def;
      const item = pages.find((n) => n.key === key) || pages[0];
      const group = groupOf(item.key);
      $$('[data-nav]').forEach((el) => el.classList.toggle('active', el.dataset.nav === (group.tabs || [group])[0].key));
      openSub((b) => Boolean(b.closest('.side-grp').querySelector(`[data-page="${item.key}"]`))); // the list of the page we are on
      $$('[data-page]').forEach((el) => { if (el.dataset.page === item.key) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); });
      const here = isAdmin && !narrow.matches && ($('.side-sub [aria-current]') || $('.top-nav-link.active'));
      if (here) here.scrollIntoView({ block: 'nearest' }); // a short screen: the menu scrolls to the page
      $('#pageTitle').textContent = item.title || item.label;
      $('#topActions').innerHTML = '';
      closePops();
      const view = $('#view');
      view.innerHTML = '<div class="stats">' + '<div class="skel" style="height:110px;border-radius:20px"></div>'.repeat(4) + '</div>';
      window.scrollTo(0, 0);
      Promise.resolve(onRoute(item.key, view)).catch((err) => {
        view.innerHTML = `<div class="notice warn">${icon('alert')}<div>${esc(err.message)}</div></div>`;
        if (err.status === 401) location.href = '/login';
      });
    }
    window.addEventListener('hashchange', route);
    // Run after the caller has stored the returned shell object.
    setTimeout(route, 0);

    return {
      setBadge(key, n) {
        counts[key] = n;
        drawCounts();
      },
      actions(html) { $('#topActions').innerHTML = html; },
      refresh: route,
      refreshBell: loadBell,
    };
  };

  // Stat card helper
  TN.statCard = ({ label, value, sub, ic, hl, tone }) => `<div class="stat ${hl ? 'hl' : ''} ${tone ? `tone-${esc(tone)}` : ''}">
    <div class="k"><span class="si">${icon(ic || 'chart', 'sm')}</span>${esc(label)}</div>
    <div class="v" title="${esc(String(value).replace(/<[^>]+>/g, ''))}">${value}</div>${sub ? `<div class="d">${sub}</div>` : ''}</div>`;

  const SL_BANKS = [
    'Bank of Ceylon (BOC)', "People's Bank", 'Commercial Bank', 'Hatton National Bank (HNB)', 'Sampath Bank',
    'Seylan Bank', 'Nations Trust Bank (NTB)', 'National Development Bank (NDB)', 'DFCC Bank',
    'National Savings Bank (NSB)', 'Pan Asia Bank', 'Union Bank', 'Amana Bank', 'Cargills Bank',
    'Regional Development Bank (RDB)', 'Sanasa Development Bank (SDB)', 'HSBC', 'Standard Chartered Bank', 'Other',
  ];

  // The bank account for payouts: of an agent, or of the owner of a dealer shop.
  TN.bankForm = function ({ details, url, onSaved }) {
    const { $, api, toast } = TN;
    const lines = String(details || '').split('\n');
    const [savedBank = '', savedBranch = ''] = String(lines[1] || '').split(' - ');
    const knownBank = SL_BANKS.includes(savedBank) ? savedBank : (savedBank ? 'Other' : '');
    const m = TN.modal({
      title: details ? 'Update bank details' : 'Add bank details',
      body: `<form class="form-grid" id="bkf">
        <div class="notice" style="padding:10px 12px">${icon('shield', 'sm')}<div class="small">Type your account number twice to prevent mistakes. The office will verify it before your payout.</div></div>
        <label class="field"><span>Account holder name</span><input class="input" name="holder" required minlength="2" maxlength="80" value="${esc(lines[0] || '')}" placeholder="e.g. K. A. Perera"></label>
        <div class="grid-2">
          <label class="field"><span>Bank</span><select class="select" name="bank_name" required><option value="">Choose bank</option>${SL_BANKS.map((b) => `<option value="${esc(b)}"${knownBank === b ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></label>
          <label class="field"><span>Branch</span><input class="input" name="branch" required minlength="2" maxlength="60" value="${esc(savedBranch)}" placeholder="e.g. Colombo"></label>
        </div>
        <label class="field" id="bkOtherWrap" ${knownBank === 'Other' ? '' : 'hidden'}><span>Other bank name</span><input class="input" name="bank_other" maxlength="60" value="${esc(knownBank === 'Other' ? savedBank : '')}" placeholder="Type bank name"></label>
        <label class="field"><span>Account number</span><input class="input" name="account" required minlength="5" maxlength="40" autocomplete="off" placeholder="Enter account number"></label>
        <label class="field"><span>Confirm account number</span><input class="input" name="account_confirm" required minlength="5" maxlength="40" autocomplete="off" placeholder="Type account number again"></label>
        <div class="form-error" id="bkerr" hidden></div><button hidden></button></form>`,
      foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="bksave">Save bank details</button>',
    });
    const f = $('#bkf', m.el);
    f.bank_name.addEventListener('change', () => { $('#bkOtherWrap', m.el).hidden = f.bank_name.value !== 'Other'; });
    f.account_confirm.addEventListener('paste', (e) => e.preventDefault());
    const save = async () => {
      const err = $('#bkerr', m.el); err.hidden = true;
      const bankLabel = f.bank_name.value === 'Other' ? f.bank_other.value.trim() : f.bank_name.value.trim();
      const branch = f.branch.value.trim();
      const body = { holder: f.holder.value.trim(), bank: branch ? `${bankLabel} - ${branch}` : bankLabel, account: f.account.value.trim(), account_confirm: f.account_confirm.value.trim() };
      const norm = (s) => s.replace(/[\s-]+/g, '');
      if (body.holder.length < 2) { err.textContent = 'Enter the account holder name'; err.hidden = false; return; }
      if (!bankLabel || bankLabel.length < 2) { err.textContent = 'Choose your bank'; err.hidden = false; return; }
      if (branch.length < 2) { err.textContent = 'Enter your bank branch'; err.hidden = false; return; }
      if (body.account.length < 5) { err.textContent = 'Enter a valid account number'; err.hidden = false; return; }
      if (norm(body.account) !== norm(body.account_confirm)) { err.textContent = 'Account numbers do not match. Please type it twice.'; err.hidden = false; f.account_confirm.focus(); return; }
      const btn = $('#bksave', m.el); TN.setBusy(btn, true, 'Saving');
      try {
        const r = await api(url, { method: 'PUT', body });
        toast('Bank details saved. The office will verify them before your payout.');
        m.close(); onSaved(r);
      } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); save(); });
    $('#bksave', m.el).onclick = save;
  };

  // Guard: require a signed-in user with the given role.
  TN.requireRole = async function (role) {
    const [settings, user] = await Promise.all([TN.loadSettings(), TN.loadMe()]);
    if (!user) { location.replace(`/login?next=${encodeURIComponent(location.pathname)}`); return null; }
    if (user.must_change_password) { location.replace(`/login?next=${encodeURIComponent(location.pathname)}`); return null; }
    const area = user.role === 'agent' || user.role === 'dealer' ? user.role : 'admin'; // a finance account uses the admin panel, with only its own pages. An agent can have a shop too.
    if (area !== role && !(role === 'dealer' && user.has_shop)) { location.replace(`/${area}`); return null; }
    document.title = document.title.replace('%STORE%', settings.store_name);
    return { settings, user };
  };
})();
