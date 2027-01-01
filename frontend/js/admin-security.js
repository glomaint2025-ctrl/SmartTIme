/* Admin -> Security: overview, users, audit log, signed-in devices and the security emails.
   admin.js calls TN.security({ shell, dateSpan, datePresets, downloadCsv }) once and gets { view, badge }. */
(function () {
  'use strict';
  const { icon, esc, $, $$, api, toast } = TN;
  const TABS = [['overview', 'Overview'], ['users', 'Users'], ['log', 'Audit log'], ['devices', 'Devices'], ['protection', 'Protection']];
  const KINDS = { signin: 'Sign in', orders: 'Orders', products: 'Products', payouts: 'Payouts', users: 'Users', training: 'Training', settings: 'Settings' };
  const STATUS = { active: ['Active', 'ok'], pending: ['Waiting', 'warn'], suspended: ['Suspended', 'bad'] };

  TN.security = function ({ shell, dateSpan, datePresets, downloadCsv, finance }) {
    let tab = 'overview';
    let logFilter = {}; // filters to open the log with
    let turn = 0; // the newest screen drawn; answers for an older one are dropped

    // ---------- small helpers
    const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // "Today, 10:42" from the shop's "YYYY-MM-DD HH:MM:SS"
    const when = (s) => {
      if (!s) return 'Never';
      const y = new Date(); y.setDate(y.getDate() - 1);
      const d = s.slice(0, 10);
      return `${d === day(new Date()) ? 'Today' : d === day(y) ? 'Yesterday' : TN.fmtDate(`${d} 00:00:00`)}, ${s.slice(11, 16)}`;
    };
    const ago = (ms) => (!ms ? 'Not used lately' : Date.now() - ms < 6 * 60000 ? 'Active now' : when(`${day(new Date(ms))} ${new Date(ms).toTimeString().slice(0, 8)}`));
    const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const pill = (text, tone = '') => `<span class="badge ${tone}">${esc(text)}</span>`;
    const about = (x) => [x.place ? `About ${x.place}` : '', x.device].filter(Boolean).join(', ');
    const what = (l) => `${l.what}${l.n > 1 ? ` (${l.n} times)` : ''}`;
    const change = (l) => (l.old_value || l.new_value
      ? `${l.old_value ? `<s>${esc(l.old_value)}</s> ` : ''}<span>${esc(l.new_value)}</span>` : '<span class="muted">No values</span>');
    const isPhone = (d) => /iPhone|iPad|Android/.test(d);
    const line = (l) => `<div class="sec-row"><div><b>${esc(what(l))}</b><small>${esc(l.who)}, ${esc(when(l.at))}</small></div></div>`;

    // What is fine and what needs a look (also the number on the menu).
    function checks(o) {
      const out = [];
      const old = o.password_at && Date.now() - new Date(o.password_at.replace(' ', 'T')).getTime() > 365 * 86400000;
      out.push(o.password_at
        ? { ok: !old, title: old ? 'Your password is more than a year old' : 'Your password was changed', sub: when(o.password_at), go: old && ['Change', '#settings'] }
        : { ok: false, title: 'Change your password once', sub: 'No change has been recorded yet', go: ['Change', '#settings'] });
      out.push(o.two_step ? { ok: true, title: 'Code at sign in', sub: 'Your password plus a code from your phone' }
        : { ok: false, title: 'Turn on the code at sign in', sub: 'Then a stolen password is not enough to get in', go: ['Turn on', 'protection'] });
      out.push(!o.mail_on ? { ok: false, title: 'Security emails can\'t be sent', sub: 'Gmail is not connected', go: ['Connect', '#settings'] }
        : { ok: o.alerts_on === o.alerts, title: 'Security emails', sub: o.alerts_on === o.alerts ? 'On' : `${o.alerts_on} of ${o.alerts} are on`, go: o.alerts_on < o.alerts && ['Turn on', 'protection'] });
      out.push({ ok: !o.suspended_signed_in, title: 'Suspended users are signed out', sub: o.suspended ? many(o.suspended, 'suspended user') : 'Nobody is suspended', go: o.suspended_signed_in ? ['Check', 'devices'] : null });
      out.push(o.worst ? { ok: false, bad: true, title: `${many(o.wrong_today, 'wrong password')} today`, sub: `${o.worst.what}${o.worst.place ? `, about ${o.worst.place}` : ''}`, go: ['Check', 'wrong'] }
        : { ok: true, title: 'No attack on the sign-in page today', sub: o.wrong_today ? `${many(o.wrong_today, 'wrong password')} today` : 'No wrong passwords today' });
      return out;
    }
    const setBadge = (o) => shell.setBadge('security', checks(o).filter((c) => !c.ok).length);

    // ---------- Overview
    async function overview(out, mine) {
      const o = await api('/api/admin/security/overview');
      if (!mine()) return;
      setBadge(o);
      const list = checks(o);
      const good = list.filter((c) => c.ok).length;
      const todo = list.filter((c) => !c.ok);
      const round = 2 * Math.PI * 56;
      out.innerHTML = `<section class="card sec-hero">
          <div class="sec-ring" role="img" aria-label="${good} of ${list.length} done"><svg viewBox="0 0 128 128" aria-hidden="true"><circle cx="64" cy="64" r="56"/>${good ? `<circle class="on" cx="64" cy="64" r="56" stroke-dasharray="${(round * good) / list.length} ${round}"/>` : ''}</svg><b>${good}/${list.length}<small>done</small></b></div>
          <div><h2>${todo.length ? `${many(todo.length, 'thing')} to look at` : 'Everything looks good'}</h2><p>${esc(todo.length ? `${todo.map((c) => c.title).join('. ')}.` : 'Nothing needs you right now.')}</p></div>
          <button type="button" class="btn brand" data-go="log">See what happened</button></section>
        <div class="sec-two"><section class="card"><div class="card-title"><h3>Safety checklist</h3></div>
          ${list.map((c) => `<div class="sec-row"><span class="sec-ic ${c.ok ? 'ok' : c.bad ? 'bad' : 'warn'}">${icon(c.ok ? 'check' : 'alert')}</span><div><b>${esc(c.title)}</b><small>${esc(c.sub)}</small></div>
            ${c.go ? `<button type="button" class="btn sm ghost" data-go="${c.go[1]}">${c.go[0]}</button>` : ''}</div>`).join('')}
          </section>
        <section class="card"><div class="card-title"><h3>Latest changes</h3><button type="button" class="btn sm ghost" data-go="log">See all</button></div>
          ${o.latest.map(line).join('') || `<p class="sec-none">No changes yet.</p>`}</section></div>`;
    }

    // ---------- Users
    async function users(out, mine) {
      const list = await api('/api/admin/security/users');
      if (!mine()) return;
      const roles = [...new Set(list.map((u) => u.role))];
      out.innerHTML = `<section class="card"><div class="sec-tools">
          <input class="input" type="search" id="suq" placeholder="Search by name, email or code" aria-label="Search users">
          <select class="select" id="sur" aria-label="Role"><option value="">All roles</option>${roles.map((r) => `<option>${esc(r)}</option>`).join('')}</select>
          <select class="select" id="sus" aria-label="Status"><option value="">Any status</option>${Object.entries(STATUS).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
        <table class="sec-t sec-users"><thead><tr><th>User</th><th>Role</th><th>Status</th><th>Last sign in</th><th>Devices</th><th><span class="sr-only">Open</span></th></tr></thead><tbody></tbody></table>
        <p class="small muted sec-note">"Last sign in" is counted from the day this page was added.</p></section>`;
      const draw = () => {
        const q = $('#suq').value.trim().toLowerCase(); const r = $('#sur').value; const st = $('#sus').value;
        const rows = list.filter((u) => `${u.name} ${u.email} ${u.code}`.toLowerCase().includes(q) && (!r || u.role === r) && (!st || u.status === st));
        $('tbody', out).innerHTML = rows.map((u) => `<tr><td><div class="sec-who"><span class="avatar">${esc(TN.initials(u.name))}</span><div><b>${esc(u.name)}</b>${u.me ? ` ${pill('You', 'brand')}` : ''}<small>${esc(u.email)}</small></div></div></td>
          <td>${esc(u.role)}</td><td>${pill(...(STATUS[u.status] || [u.status]))}</td><td><span class="sec-lab">Last sign in: </span>${esc(when(u.last))}</td><td>${many(u.devices, 'device')}</td>
          <td><button type="button" class="btn sm ghost" data-user="${u.id}" aria-label="Open ${esc(u.name)}">Open</button></td></tr>`).join('') || '<tr><td class="sec-none" colspan="6">No users found</td></tr>';
      };
      $('.sec-tools', out).addEventListener('input', draw);
      draw();
    }
    async function openUser(id) {
      const u = await api(`/api/admin/security/users/${id}`);
      const m = TN.modal({ title: u.name, body: `<div class="row wrap-row" style="gap:8px">${pill(...(STATUS[u.status] || [u.status]))}<span class="muted">${esc(u.role)}</span></div><p class="muted" style="margin:8px 0 0;overflow-wrap:anywhere">${esc(u.email)}</p>
          <div class="sec-facts"><div><small>Last sign in</small><b>${esc(when(u.last && u.last.at))}</b>${u.last ? `<small>${esc(about(u.last))}</small>` : ''}</div><div><small>Devices</small><b>${u.devices.length}</b></div></div>
          <h4>Signed-in devices</h4>${u.devices.map((d) => device(d, false)).join('') || '<p class="sec-none">Not signed in anywhere</p>'}
          <h4>Last things they did</h4>${u.log.map((l) => `<div class="sec-row"><div><b>${esc(what(l))}</b><small>${esc(when(l.at))}</small></div></div>`).join('') || '<p class="sec-none">Nothing yet</p>'}
          <h4>Actions</h4><div class="sec-acts">
            <button type="button" class="btn ghost" data-act="out">${u.me ? 'Sign out my other devices' : 'Sign out everywhere'}</button>
            ${u.me || u.status !== 'active' ? '' : '<button type="button" class="btn ghost" data-act="pw">Ask for a new password</button>'}
            ${u.two_step && !u.me ? '<button type="button" class="btn ghost" data-act="two">Turn off their sign-in code</button>' : ''}
            ${u.admin || u.status === 'pending' ? '' : `<button type="button" class="btn ${u.status === 'suspended' ? 'primary' : 'danger'}" data-act="stop">${u.status === 'suspended' ? 'Allow again' : 'Suspend'}</button>`}</div>` });
      m.el.classList.add('sec-side');
      $('.modal', m.el).classList.toggle('dashboard-dark', document.documentElement.dataset.theme === 'dark');
      const done = (msg) => { toast(msg); m.close(); draw(); };
      m.el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act], [data-out]');
        if (!b) return;
        const act = b.dataset.act;
        try {
          if (b.dataset.out) { await signOut(b); return; }
          if (act === 'two') TWO.off(null, u, m.close);
          else if (act === 'out') {
            if (!(await TN.confirmBox(u.me ? 'Every device you are signed in on, except this one, will be signed out.' : `${u.name} will be signed out on every device. They can sign in again with their password.`, { title: 'Sign out?', okText: 'Sign out' }))) return;
            TN.setBusy(b, true);
            const r = await api(`/api/admin/security/users/${id}/sign-out`, { method: 'POST', body: {} });
            done(r.signed_out ? `${many(r.signed_out, 'device')} signed out` : 'There was no device to sign out');
          } else if (act === 'pw') {
            if (!u.mail_on) { toast('Emails are off, so the link can\'t be sent. Connect Gmail in Settings first.', 'error'); return; }
            if (!(await TN.confirmBox(`${u.name} gets an email with a link to choose a new password. Their old password stops working now, and they are signed out everywhere.`, { title: 'Ask for a new password?', okText: 'Send the email' }))) return;
            TN.setBusy(b, true, 'Sending');
            const r = await api(`/api/admin/security/users/${id}/new-password`, { method: 'POST', body: {} });
            done(`Email sent to ${r.to}`);
          } else {
            const back = u.status === 'suspended';
            if (!(await TN.confirmBox(back ? `${u.name} will be able to sign in again.` : `${u.name} will be signed out and can't sign in until you allow them again.`, { title: back ? 'Allow again?' : 'Suspend this user?', okText: back ? 'Allow again' : 'Suspend', danger: !back }))) return;
            TN.setBusy(b, true);
            await api(`/api/admin/agents/${id}`, { method: 'PUT', body: { status: back ? 'active' : 'suspended' } });
            done(back ? `${u.name} can sign in again` : `${u.name} is suspended`);
          }
        } catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); }
      });
    }

    // ---------- Audit log
    async function log(out, mine) {
      const f = { q: '', who: '', kind: '', day: '', ...logFilter };
      logFilter = {};
      const people = await api('/api/admin/security/users');
      if (!mine()) return;
      const opts = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
      out.innerHTML = `<section class="card"><div class="sec-tools">
          <input class="input" type="search" data-f="q" value="${esc(f.q)}" placeholder="Search the log" aria-label="Search the log">
          <select class="select" data-f="who" aria-label="Person">${opts([['', 'Everyone'], ...people.map((p) => [p.id, p.name]), ['none', 'Not signed in']], f.who)}</select>
          <select class="select" data-f="kind" aria-label="Type">${opts([['', 'All actions'], ...Object.entries(KINDS)], f.kind)}</select>
          <select class="select" data-f="day" aria-label="Day">${opts(datePresets().filter(([k]) => k !== 'custom').map(([k, l]) => [k, k ? l : 'Any day']), f.day)}</select>
          <button type="button" class="btn ghost" id="slDown">${icon('download', 'sm')}Download</button></div>
        <table class="sec-t sec-log"><thead><tr><th>What was done</th><th>Before and after</th><th>Who</th><th>Type</th><th>When</th></tr></thead><tbody></tbody></table>
        <div class="sec-more" hidden><button type="button" class="btn ghost" id="slMore">Show older</button></div>
        <p class="small muted sec-note">Nobody can edit or delete this log from the site, not even the admin. Places are estimated from the internet address.</p></section>`;
      const params = (extra = {}) => {
        const span = dateSpan(f.day) || {};
        return new URLSearchParams(Object.entries({ q: f.q, who: f.who, kind: f.kind, from: span.from, to: span.to, ...extra }).filter(([, v]) => v)).toString();
      };
      let last = 0; let asked = 0;
      const load = async (older) => {
        const me = ++asked;
        const r = await api(`/api/admin/security/log?${params(older ? { before: last } : {})}`);
        if (!mine() || me !== asked) return;
        last = r.rows.length ? r.rows[r.rows.length - 1].id : last;
        const html = r.rows.map((l) => `<tr><td><b>${esc(what(l))}</b><small>${esc(about(l))}</small></td><td class="sec-ch${l.old_value || l.new_value ? '' : ' none'}">${change(l)}</td><td>${esc(l.who)}</td>
          <td>${pill(KINDS[l.kind] || l.kind, l.level === 'bad' ? 'bad' : l.level === 'warn' ? 'warn' : '')}</td><td>${esc(when(l.at))}</td></tr>`).join('');
        if (older) $('tbody', out).insertAdjacentHTML('beforeend', html);
        else $('tbody', out).innerHTML = html || '<tr><td class="sec-none" colspan="5">Nothing found</td></tr>';
        $('.sec-more', out).hidden = !r.more;
      };
      const show = (ex) => toast(ex.message, 'error');
      const reload = TN.debounce(() => load().catch(show), 200);
      $('.sec-tools', out).addEventListener('input', (e) => { if (e.target.dataset.f) { f[e.target.dataset.f] = e.target.value.trim(); reload(); } });
      $('#slMore').onclick = async (e) => { const b = e.currentTarget; TN.setBusy(b, true); try { await load(true); } catch (ex) { show(ex); } TN.setBusy(b, false); };
      $('#slDown').onclick = async (e) => {
        const b = e.currentTarget; TN.setBusy(b, true);
        try {
          const r = await api(`/api/admin/security/log?${params({ all: 1 })}`);
          downloadCsv(`audit-log-${day(new Date())}.csv`, ['When', 'Who', 'Type', 'What was done', 'Times', 'Before', 'After', 'Device', 'Place (estimate)', 'Internet address'],
            r.rows.map((l) => [l.at, l.who, KINDS[l.kind] || l.kind, l.what, l.n, l.old_value, l.new_value, l.device, l.place, l.ip]));
          if (r.more) toast('Only the newest 5000 lines were saved. Choose fewer days for the rest.');
        } catch (ex) { show(ex); }
        TN.setBusy(b, false);
      };
      await load();
    }

    // ---------- Devices
    const device = (d, named = true) => `<div class="sec-row"><span class="sec-ic">${icon(isPhone(d.device) ? 'phone' : 'laptop')}</span>
      <div><b>${esc(named ? d.name : d.device || 'Unknown device')}</b><small>${esc([named ? d.device || 'Unknown device' : '', d.place ? `About ${d.place}` : '', ago(d.last_at)].filter(Boolean).join(', '))}</small></div>
      ${d.me ? '<span class="sec-now">This device</span>' : `<button type="button" class="btn sm ghost" data-out="${esc(d.id)}" aria-label="Sign out ${esc(d.name)}, ${esc(d.device)}">Sign out</button>`}</div>`;
    async function signOut(b) {
      TN.setBusy(b, true);
      try { await api(`/api/admin/security/devices/${b.dataset.out}`, { method: 'DELETE', body: {} }); b.closest('.sec-row').remove(); toast('Device signed out'); }
      catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); }
    }
    async function devices(out, mine) {
      const list = await api('/api/admin/security/devices');
      if (!mine()) return;
      out.innerHTML = `<section class="card"><div class="card-title"><h3>Signed-in devices</h3>${list.length > 1 ? '<button type="button" class="btn sm danger" id="sdAll">Sign out all others</button>' : ''}</div>
        <p class="muted" style="margin:0 0 8px">Admins and agents who are signed in now. A sign in ends by itself after 14 days.</p>${list.map((d) => device(d)).join('')}</section>`;
      if ($('#sdAll')) $('#sdAll').onclick = async (e) => {
        const b = e.currentTarget;
        if (!(await TN.confirmBox('Every other device will be signed out, for all admins and agents. They can sign in again with their password.', { title: 'Sign out all others?', okText: 'Sign out all', danger: true }))) return;
        TN.setBusy(b, true);
        try { const r = await api('/api/admin/security/devices/sign-out-others', { method: 'POST', body: {} }); toast(`${many(r.signed_out, 'device')} signed out`); draw(); }
        catch (ex) { toast(ex.message, 'error'); TN.setBusy(b, false); }
      };
    }

    // ---------- Protection
    async function protection(out, mine) {
      const [r, t] = await Promise.all([finance ? null : api('/api/admin/security/alerts'), api('/api/admin/security/two-step')]);
      if (!mine()) return;
      const always = (t, s) => `<div class="sec-row"><span class="sec-ic ok">${icon('shield')}</span><div><b>${t}</b><small>${s}</small></div>${pill('Always on', 'ok')}</div>`;
      out.innerHTML = `<div class="sec-two"><section class="card"><div class="card-title"><h3>Sign in</h3></div>
          ${always('Block after 10 wrong passwords', 'No more tries from that address for 15 minutes')}
          ${always('Sign out other devices when a password changes', 'For admins and agents')}
          <div class="sec-row"><span class="sec-ic ${t.on ? 'ok' : 'warn'}">${icon('phone')}</span><div><b>Code at sign in</b><small>${t.on ? `After your password, a code goes to ${esc(t.phone)}` : t.sms_on ? 'After your password, a 6-digit code from your phone' : 'SMS is not connected, so a code can\'t be sent'}</small></div>
            ${t.on ? pill('On', 'ok') : t.sms_on ? '<button type="button" class="btn sm primary" data-two="phone">Turn on</button>' : ''}</div>
          ${t.on ? `${t.codes_left < 3 ? `<div class="notice warn">${icon('alert')}<div>${t.codes_left ? `Only ${many(t.codes_left, 'backup code')} left.` : 'You have no backup codes left.'} Make new ones, so you can sign in without your phone.</div></div>` : ''}
          <div class="sec-acts"><button type="button" class="btn sm ghost" data-two="codes">New backup codes (${t.codes_left} left)</button><button type="button" class="btn sm ghost" data-two="phone">Change phone</button><button type="button" class="btn sm ghost" data-two="off">Turn off</button></div>` : ''}</section>
        ${finance ? '' : `<section class="card"><div class="card-title"><h3>Email the admins when</h3></div>
          ${r.mail_on ? '' : `<div class="notice warn" style="margin-bottom:8px">${icon('alert')}<div>Gmail is not connected, so these emails can't be sent. <a href="#settings">Connect it in Settings</a>.</div></div>`}
          ${r.alerts.map((a) => `<label class="sec-row sec-switch"><span>${esc(a.label)}</span><input type="checkbox" role="switch" data-alert="${esc(a.key)}" ${a.on ? 'checked' : ''}></label>`).join('')}</section>`}</div>`;
      out.addEventListener('change', onAlert);
      out.addEventListener('click', (e) => { const b = e.target.closest('[data-two]'); if (b) TWO[b.dataset.two](t); });
    }
    // ---------- the code at sign in
    const pwField = `<label class="field"><span>Your current password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <p class="small muted" style="margin:0">If you use Google and have no password, make one with "Forgot password?" on the sign-in page.</p>`;
    // A window with a form. save(form) does the work; an error is shown inside the window.
    function ask({ title, body, ok, danger, save }) {
      const m = TN.modal({ title, body: `<form class="sec-form" novalidate>${body}<div class="form-error" role="alert" hidden></div>
        <div class="row" style="justify-content:flex-end;gap:10px"><button type="button" class="btn ghost" data-cancel>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}">${ok}</button></div></form>` });
      $('.modal', m.el).classList.toggle('dashboard-dark', document.documentElement.dataset.theme === 'dark');
      const f = $('form', m.el); const b = $('button:not([type])', f); const err = $('.form-error', f);
      $('[data-cancel]', f).onclick = m.close;
      f.onsubmit = async (e) => {
        e.preventDefault(); err.hidden = true;
        TN.setBusy(b, true);
        try { await save(f, m); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
        TN.setBusy(b, false);
      };
      return m;
    }
    const post = (path, body) => api(`/api/admin/security/two-step/${path}`, { method: 'POST', body });
    const TWO = {
      phone: (t) => ask({ title: t.on ? 'Change the phone' : 'Turn on the code at sign in', ok: 'Send code',
        body: `<p class="muted" style="margin:0">We send a code to this phone first, to be sure it arrives.</p>
          <label class="field"><span>Mobile number</span><input class="input" name="phone" type="tel" autocomplete="tel" value="${t.on ? '' : esc(t.my_phone)}" placeholder="07XXXXXXXX" required></label>${pwField}`,
        save: async (f, m) => {
          const { phone } = await post('start', { phone: f.phone.value, password: f.password.value });
          m.close();
          ask({ title: 'Enter the code', ok: t.on ? 'Change phone' : 'Turn on',
            body: `<p class="muted" style="margin:0">We sent a 6-digit code to ${esc(phone)}. It works for 10 minutes.</p>
              <label class="field"><span>Code from the SMS</span><input class="input code-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" required></label>`,
            save: async (f2, m2) => {
              const r = await post('confirm', { phone, code: f2.code.value });
              m2.close(); toast(t.on ? 'Phone changed' : 'Code at sign in is on'); showCodes(r.codes); draw(); badge();
            } });
        } }),
      codes: () => ask({ title: 'Make new backup codes?', ok: 'Make new codes', body: `<p class="muted" style="margin:0">Your old backup codes stop working.</p>${pwField}`,
        save: async (f, m) => { const r = await post('codes', { password: f.password.value }); m.close(); showCodes(r.codes); draw(); } }),
      off: (t, who = null, then = null) => ask({ title: 'Turn off the code at sign in?', ok: 'Turn off', danger: true,
        body: `<p class="muted" style="margin:0">${who ? `${esc(who.name)} will sign in with only a password.` : 'Your password alone will be enough to sign in.'}</p>${pwField}`,
        save: async (f, m) => { await post('off', { password: f.password.value, ...(who ? { user_id: who.id } : {}) }); m.close(); toast('Code at sign in is off'); if (then) then(); draw(); badge(); } }),
    };
    function showCodes(codes) {
      const text = codes.join('\n');
      const m = TN.modal({ title: 'Save your backup codes', body: `<p style="margin:0 0 14px">Use one of these when you don't have your phone. Each code works once. They are shown only now, so keep them somewhere safe, not only on this phone or computer.</p>
        <div class="sec-codes">${codes.map((c) => `<code>${esc(c)}</code>`).join('')}</div>`,
      foot: `<button type="button" class="btn ghost" data-copy>${icon('copy', 'sm')}Copy</button><button type="button" class="btn ghost" data-file>${icon('download', 'sm')}Download</button><button type="button" class="btn primary" data-close>I saved them</button>` });
      $('.modal', m.el).classList.toggle('dashboard-dark', document.documentElement.dataset.theme === 'dark');
      $('[data-copy]', m.el).onclick = async () => { await TN.copyText(text); toast('Codes copied'); };
      $('[data-file]', m.el).onclick = () => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([`SmartTime backup codes\nEach code works once.\n\n${text}\n`], { type: 'text/plain' }));
        a.download = 'smarttime-backup-codes.txt'; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      };
    }
    async function onAlert(e) {
      const b = e.target.closest('[data-alert]');
      if (!b) return;
      b.disabled = true;
      try { await api('/api/admin/security/alerts', { method: 'PUT', body: { key: b.dataset.alert, on: b.checked } }); toast(b.checked ? 'Email turned on' : 'Email turned off'); badge(); }
      catch (ex) { b.checked = !b.checked; toast(ex.message, 'error'); }
      b.disabled = false; b.focus();
    }

    // ---------- the page
    const VIEWS = { overview, users, log, devices, protection };
    async function draw() {
      if (!$('#secOut')) return;
      const me = ++turn;
      // A new box each time, so nothing listens twice.
      const out = document.createElement('div');
      out.id = 'secOut'; out.setAttribute('role', 'tabpanel'); out.className = 'sec-out';
      out.innerHTML = '<div class="skel" style="height:220px;border-radius:20px"></div>';
      $('#secOut').replaceWith(out);
      $$('.sec-tabs button').forEach((b) => { const on = b.dataset.go === tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
      out.addEventListener('click', (e) => {
        const go = e.target.closest('[data-go]');
        const u = e.target.closest('[data-user]');
        const o = e.target.closest('[data-out]');
        if (go) openTab(go.dataset.go);
        if (u) { TN.setBusy(u, true); openUser(u.dataset.user).catch((ex) => toast(ex.message, 'error')).finally(() => TN.setBusy(u, false)); }
        if (o) signOut(o);
      });
      const mine = () => me === turn && document.contains(out);
      try { await VIEWS[tab](out, mine); }
      catch (ex) { if (mine()) out.innerHTML = `<div class="notice warn">${icon('alert')}<div>${esc(ex.message)}</div></div>`; if (ex.status === 401) location.href = '/login'; }
    }
    function openTab(to) {
      if (to[0] === '#') { location.hash = to; return; }
      if (to === 'wrong') { logFilter = { q: 'Wrong password', kind: 'signin', day: 'today' }; to = 'log'; }
      tab = to; draw();
    }
    function view(el) {
      el.innerHTML = `<p class="muted sec-lead">Users, sign ins and every change, in one place.</p>
        <div class="sec-tabs" role="tablist" aria-label="Security">${TABS.map(([k, l]) => `<button type="button" role="tab" data-go="${k}">${l}</button>`).join('')}</div><div id="secOut"></div>`;
      const bar = $('.sec-tabs', el);
      bar.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) openTab(b.dataset.go); });
      bar.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const i = (TABS.findIndex(([k]) => k === tab) + step + TABS.length) % TABS.length;
        openTab(TABS[i][0]); $$('button', bar)[i].focus();
      });
      return draw();
    }
    // Only the person's own sign in, for a finance account.
    function mine(el) { tab = 'protection'; el.innerHTML = '<div id="secOut"></div>'; return draw(); }
    async function badge() { if (finance) return; try { setBadge(await api('/api/admin/security/overview')); } catch { /* later */ } }
    return { view, badge, mine };
  };
})();
