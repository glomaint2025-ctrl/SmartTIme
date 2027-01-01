/* Admin -> Districts: the map of the 25 districts, and the team of each one.
   admin.js calls TN.districts({ shell, dateSpan, datePresets, openAgent, approve }) once and gets { view }.
   The colours are worked out by the server from the agents in the database (districtState in server.js).
   Sales to customers count where the customer is, whoever sold them. Meetings count where they were.
   A person counts in the district where they live. Their team can have people of other districts. */
(function () {
  'use strict';
  const { icon, esc, $, $$, money, api, toast } = TN;
  const STATE = { many: '51 or more', more: '21 to 50 people', few: '1 to 20 people', pending: 'Only applications', vacant: 'Nobody yet' };
  const ROLE = TN.LEVEL_NAME;
  const pill = (state) => `<span class="ds-pill"><i class="ds-${state}"></i>${STATE[state]}</span>`;
  const plural = (n, one, more) => `${n} ${n === 1 ? one : more}`;
  // Monthly and yearly plans that run now. The sales dates do not change them.

  const running = (x) => `${plural(x.plans, 'plan', 'plans')}, ${money(x.monthly)} a month`;

  TN.districts = function ({ shell, dateSpan, datePresets, openAgent, approve }) {
    async function view(el) {
      shell.actions('');
      let open = '';
      let state = '';
      let when = '';
      let product = '';
      let team = '';
      let data = null;
      let turn = 0;
      el.innerHTML = `<div class="ds-stats" id="dsStats"></div>
        <div class="ds-filters">
          <label><span class="sr-only">District</span><select class="select" id="dsName"><option value="">All districts</option>${TN.DISTRICTS.map((d) => `<option>${esc(d)}</option>`).join('')}</select></label>
          <label><span class="sr-only">Status</span><select class="select" id="dsState"><option value="">Any status</option>${Object.entries(STATE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          <label><span class="sr-only">Sales dates</span><select class="select" id="dsWhen">${datePresets().filter(([k]) => k !== 'custom').map(([k, v]) => `<option value="${k}">${k ? `Sales: ${v.toLowerCase()}` : 'Sales: all time'}</option>`).join('')}</select></label>
          <label><span class="sr-only">Product</span><select class="select" id="dsProduct"><option value="">All products</option></select></label>
          <label><span class="sr-only">Team</span><select class="select" id="dsTeam"><option value="">All teams</option></select></label></div>
        <div class="ds-grid"><section class="card ds-map" aria-label="Map of districts"><div id="dsMap"></div>
            <p class="small muted" style="margin:12px 0 0">Active people who live in each district</p>
            <div class="ds-key">${Object.keys(STATE).map(pill).join('')}</div>
            <p class="small muted" style="margin:10px 0 0">Map: Survey Department of Sri Lanka / OCHA, CC BY-IGO, simplified.</p></section>
          <section class="card" id="dsSide" aria-live="polite"><div class="skel" style="height:320px;border-radius:14px"></div></section></div>`;

      const span = () => { const s = dateSpan(when) || {}; return `?from=${s.from || ''}&to=${s.to || ''}&product=${product}&team=${team}`; };
      const M = TN.DISTRICT_MAP;
      $('#dsMap').innerHTML = `<svg viewBox="${M.box}" role="group" aria-label="Sri Lanka, 25 districts">${TN.DISTRICTS.map((d) => `<path d="${M.paths[d]}" data-d="${esc(d)}" tabindex="0" role="button"><title>${esc(d)}</title></path>`).join('')}<path class="ds-ring" id="dsRing" d=""/>
        ${TN.DISTRICTS.map((d) => `<text x="${M.at[d][0]}" y="${M.at[d][1]}" data-t="${esc(d)}">${d.split(' ').map((w, i) => `<tspan x="${M.at[d][0]}" dy="${i ? 13 : 0}">${esc(w)}</tspan>`).join('')}<tspan class="ds-count" x="${M.at[d][0]}" dy="13"></tspan></text>`).join('')}</svg>`;

      function drawMap() {
        $('#dsRing').setAttribute('d', M.paths[open] || ''); // drawn last, so the neighbours do not cover the line
        for (const p of $$('#dsMap path[data-d]')) {
          const d = data.districts.find((x) => x.name === p.dataset.d);
          p.setAttribute('class', `ds-${d.state}${state && d.state !== state ? ' dim' : ''}`);
          p.setAttribute('aria-label', `${d.name}: ${plural(d.active, 'active person', 'active people')}${d.pending ? `, ${plural(d.pending, 'application', 'applications')} waiting` : ''}`);
          p.setAttribute('aria-pressed', String(open === d.name));
          $('title', p).textContent = p.getAttribute('aria-label');
        }
        for (const t of $$('#dsMap text')) {
          const d = data.districts.find((x) => x.name === t.dataset.t);
          t.setAttribute('class', `on-${d.state}`);
          $('.ds-count', t).textContent = d.active || '';
        }
      }
      function drawStats() {
        const sum = (k) => data.districts.reduce((t, d) => t + d[k], 0);
        const rest = data.unknown.plans + data.direct;
        const all = (k) => sum(k) + data.unknown[k];
        const covered = data.districts.filter((d) => d.active).length;
        const managers = all('managers');
        $('#dsStats').innerHTML = [['pin', 'Districts with people', covered, 25], ['crown', 'Business Development Managers', managers, 0], ['users', 'Team Leaders', all('agents'), managers * data.cap.agents], ['users', 'Sales Partners', all('partners'), managers * data.cap.partners], ['clock', 'Applications waiting', sum('pending') + data.unknown.pending, 0]]
          .map(([ic, label, n, of]) => TN.statCard({ label, ic, value: `${n}${of ? ` <span class="ds-of">/ ${of.toLocaleString('en-US')}</span>` : ''}` })).join('')
          + TN.statCard({ label: 'Income every month', ic: 'refresh', value: money(sum('monthly')), sub: `${plural(sum('plans'), 'running plan', 'running plans')}${rest ? `, ${rest} more outside the districts` : ''}` });
      }
      function drawList() {
        const rows = data.districts.filter((d) => !state || d.state === state);
        const u = data.unknown;
        const lost = u.managers + u.agents + u.partners + u.pending + u.suspended;
        $('#dsSide').innerHTML = `<div class="card-title"><h3>Districts <span class="count">${rows.length}</span></h3></div>
          ${data.leaderless.map((x) => `<div class="ds-warn">${icon('users', 'sm')}<span><b>${esc(x.name)}</b> (${esc(ROLE[x.level])}) is suspended. ${plural(x.waiting, 'person', 'people')} under them ${x.waiting === 1 ? 'has' : 'have'} no active leader, and nobody new can join there.
            <button type="button" class="btn sm" data-next="${x.id}">Choose who takes the place</button></span></div>`).join('')}
          ${lost ? `<button type="button" class="ds-warn" data-open="none">${icon('pin', 'sm')}<span>${plural(lost, 'agent has', 'agents have')} no district, so the map does not count them.</span></button>` : ''}
          ${data.unknown.buy_orders ? `<p class="small muted" style="margin:0 0 10px">${plural(data.unknown.buy_orders, 'paid order has', 'paid orders have')} no customer district: ${money(data.unknown.buy_sales)}. You can choose it in the order.</p>` : ''}
          ${rows.length ? `<div class="ds-list">${rows.map((d) => `<button type="button" class="ds-row" data-open="${esc(d.name)}"><span class="ds-who"><b>${esc(d.name)}</b><small>${d.managers > 1 ? `${d.managers} managers` : d.managers ? `Manager: ${esc(d.manager[0].name)}` : 'No manager lives here'}${d.pending ? ` · ${d.pending} waiting` : ''}</small>${d.plans ? `<small>${running(d)}</small>` : ''}</span>
            <span class="ds-num"><b>${d.agents}</b><small>leaders</small></span><span class="ds-num"><b>${d.partners}</b><small>partners</small></span>
            <span class="ds-num wide"><b>${money(d.buy_sales)}</b><small>bought here</small></span>${pill(d.state)}</button>`).join('')}</div>` : '<p class="muted">No district has this status.</p>'}`;
      }
      async function drawOne(name) {
        const me = ++turn;
        const d = await api(`/api/admin/districts/${encodeURIComponent(name)}${span()}`);
        if (me !== turn || !$('#dsSide')) return;
        const waiting = d.people.filter((p) => p.status === 'pending');
        // One group for each manager's team; the biggest first. The manager can live in another district.
        const teams = [];
        for (const p of d.people.filter((x) => x.status !== 'pending')) {
          let t = teams.find((x) => x.id === p.top);
          if (!t) teams.push(t = { id: p.top, name: p.top_name, people: [] });
          t.people.push(p);
        }
        teams.sort((x, y) => y.people.length - x.people.length || x.name.localeCompare(y.name));
        const person = (p) => {
          const outside = p.parent && p.parent_district !== p.district ? ` (${p.parent_district || 'no district'})` : '';
          return `<div class="ds-person"><button type="button" class="ds-link" data-code="${esc(p.agent_code)}"><span class="avatar lv-${p.level}">${esc(TN.initials(p.name))}</span>
              <span class="ds-who"><b>${esc(p.name)}</b><small>${ROLE[p.level] || 'Agent'}${p.level === 1 ? ` · ${p.team ? `${plural(p.team, 'person', 'people')} in the team` : 'no team yet'}` : ''}${p.parent ? ` · under ${esc(p.parent)}${esc(outside)}` : ''}</small>${p.plans ? `<small>${running(p)}</small>` : ''}</span></button>
            <span class="ds-num wide"><b>${money(p.sales)}</b><small>${plural(p.orders, 'order', 'orders')}</small></span>
            ${p.status === 'suspended' ? '<span class="badge bad">Suspended</span>' : ''}
            ${name !== 'none' && p.status === 'active' && p.level > 1 ? `<button type="button" class="btn sm ghost" data-manager="${p.id}">Make manager</button>` : ''}
            ${p.status === 'active' && p.level === 1 && !p.team ? `<button type="button" class="btn sm ghost" data-under="${p.id}">Put under a leader</button>` : ''}</div>`;
        };
        $('#dsSide').innerHTML = `<button type="button" class="btn sm ghost" data-open="" style="margin-bottom:14px">${icon('arrowLeft', 'sm')}All districts</button>
          <div class="card-title"><h3>${name === 'none' ? 'No district' : esc(name)}</h3>${d.state ? `<span class="ds-pill"><i class="ds-${d.state}"></i>${plural(d.active, 'active person', 'active people')}</span>` : ''}</div>
          ${name === 'none' ? '<p class="muted">Open each person and choose their district.</p>' : ''}
          <h4>Customers here</h4>
          <dl class="ds-facts"><div><dt>${name === 'none' ? 'Sales, district unknown' : 'Sales to customers here'}</dt><dd>${money(d.buy_sales)}</dd></div><div><dt>Paid orders</dt><dd>${d.buy_orders}</dd></div>${name === 'none' ? '' : `<div><dt>Meetings here</dt><dd>${d.meetings}</dd></div>`}</dl>
          <h4>People who live here</h4>
          <dl class="ds-facts"><div><dt>Business Development Managers</dt><dd>${d.managers}</dd></div><div><dt>Team Leaders</dt><dd>${d.agents}</dd></div><div><dt>Sales Partners</dt><dd>${d.partners}</dd></div></dl>
          <dl class="ds-facts"><div><dt>What they sold</dt><dd>${money(d.sales)}</dd></div><div><dt>Their paid orders</dt><dd>${d.orders}</dd></div><div><dt>Commission to pay</dt><dd>${money(d.owed)}</dd></div>
            <div><dt>Running plans</dt><dd>${d.plans}${d.late ? ` <small class="ds-late">${d.late} overdue</small>` : ''}</dd></div><div><dt>Income every month</dt><dd>${money(d.monthly)}</dd></div></dl>
          ${waiting.length ? `<h4>Applications <span class="count">${waiting.length}</span></h4>${waiting.map((p) => `<div class="ds-person"><span class="avatar lv-${p.level}">${esc(TN.initials(p.name))}</span>
            <span class="ds-who"><b>${esc(p.name)}</b><small>${p.parent ? `Asked by ${esc(p.parent)}` : p.want_level ? `Wants to be a ${ROLE[p.want_level]}` : 'Applied on the site'} · ${TN.timeAgo(p.created_at)}</small></span><button type="button" class="btn sm primary" data-approve="${p.id}">Approve</button></div>`).join('')}` : ''}
          ${teams.length ? teams.map((t) => `<h4>Team of ${esc(t.name)} <span class="count">${t.people.length}</span></h4>${t.people.map(person).join('')}`).join('') : '<p class="muted">Nobody here yet.</p>'}
          ${d.meets.length ? `<h4>Meetings here <span class="count">${d.meetings}</span></h4>${d.meets.map((m) => `<div class="ds-person"><span class="ds-who"><b>${esc(m.business)}</b><small>${esc(m.product)} · ${esc(m.owner)}</small></span><span class="ds-num wide"><b>${TN.fmtDate(`${m.at}:00`, true)}</b><small>${m.status === 'done' ? 'Done' : 'Planned'}</small></span></div>`).join('')}` : ''}
          ${d.also && d.also.length ? `<h4>Also work here <span class="count">${d.also.length}</span></h4><p class="small muted" style="margin:0 0 6px">They live in another district, so they are not in the count.</p>${d.also.map((p) => `<div class="ds-person"><button type="button" class="ds-link" data-code="${esc(p.agent_code)}"><span class="avatar lv-${p.level}">${esc(TN.initials(p.name))}</span><span class="ds-who"><b>${esc(p.name)}</b><small>${ROLE[p.level]} · lives in ${esc(p.district || 'no district')}</small></span></button></div>`).join('')}` : ''}`;
      }
      const side = () => (open ? drawOne(open) : (turn++, drawList()));
      async function load() {
        const me = ++turn;
        const fresh = await api(`/api/admin/districts${span()}`);
        if (me !== turn || !$('#dsMap')) return;
        data = fresh;
        for (const [id, list, now] of [['#dsProduct', data.products, product], ['#dsTeam', data.teams.map((t) => ({ id: t.id, name: `Team of ${t.name}` })), team]]) {
          while ($(id).options.length > 1) $(id).remove(1);
          $(id).insertAdjacentHTML('beforeend', list.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join(''));
          $(id).value = now;
        }
        drawStats(); drawMap(); await side();
      }
      const fail = (ex) => toast(ex.message, 'error');
      async function choose(name) {
        open = name;
        $('#dsName').value = name === 'none' ? '' : name;
        drawMap();
        await side();
        // On a phone the details are below the map.
        if (name && innerWidth < 1200) $('#dsSide').scrollIntoView({ block: 'start', behavior: 'smooth' });
      }

      $('#dsMap').addEventListener('click', (e) => { const p = e.target.closest('[data-d]'); if (p && data) choose(p.dataset.d).catch(fail); });
      $('#dsMap').addEventListener('keydown', (e) => { const p = e.target.closest('[data-d]'); if (p && data && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(p.dataset.d).catch(fail); } });
      $('#dsName').addEventListener('change', (e) => { if (data) choose(e.target.value).catch(fail); });
      $('#dsState').addEventListener('change', (e) => { state = e.target.value; if (data) choose('').catch(fail); });
      $('#dsWhen').addEventListener('change', (e) => { when = e.target.value; load().catch(fail); });
      $('#dsProduct').addEventListener('change', (e) => { product = e.target.value; load().catch(fail); });
      $('#dsTeam').addEventListener('change', (e) => { team = e.target.value; load().catch(fail); });
      $('#dsSide').addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        try {
          if (b.dataset.open !== undefined) return void await choose(b.dataset.open);
          if (b.dataset.code) return void openAgent(b.dataset.code);
          if (!b.dataset.approve && !b.dataset.manager && !b.dataset.under && !b.dataset.next) return;
          const all = await api('/api/admin/agents');
          const a = all.find((x) => x.id === Number(b.dataset.approve || b.dataset.manager || b.dataset.under || b.dataset.next));
          if (!a) return;
          if (b.dataset.approve) approve(a, all, load);
          else if (b.dataset.manager) makeManager(a, all);
          else if (b.dataset.next) successor(a, all);
          else putUnder(a, all);
        } catch (ex) { fail(ex); }
      });

      function ask(title, body, button, send) {
        const m = TN.modal({ title, body: `<div class="form-grid">${body}<div class="form-error" id="dsErr" hidden></div></div>`,
          foot: `<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="dsOk">${button}</button>` });
        $('#dsOk', m.el).onclick = async (ev) => {
          const btn = ev.currentTarget; const err = $('#dsErr', m.el); err.hidden = true; TN.setBusy(btn, true, 'Saving');
          try { toast(await send(m.el)); m.close(); await load(); } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
        };
      }
      const KEEP = '<p class="small muted" style="margin:0">Commission of orders already placed does not change. The change is written in the audit log.</p>';
      const WHY = '<label class="field"><span>Reason</span><input class="input" id="dsWhy" maxlength="300" placeholder="Written in their history"></label>';
      const why = (box) => { const v = $('#dsWhy', box).value.trim(); if (v.length < 3) { $('#dsWhy', box).focus(); throw new Error('Write the reason first.'); } return v; };
      const promote = (id, replace, box) => api(`/api/admin/agents/${id}/promote`, { method: 'POST', body: { replace, reason: why(box) } });
      function makeManager(a, all) {
        let top = a;
        while (top.parent_id && all.some((x) => x.id === top.parent_id)) top = all.find((x) => x.id === top.parent_id);
        const pick = (value, title, text, on) => `<label class="check-row"><input type="radio" name="dsHow" value="${value}"${on ? ' checked' : ''}><span><b>${title}</b><br><span class="small muted">${text}</span></span></label>`;
        ask(`Make ${a.name} a manager`, `${pick('', 'A new team of their own', `${esc(a.name)} leaves the team of ${esc(top.name)}. The people under ${esc(a.name)} go with them.`, true)}
          ${pick(top.id, `The place of ${esc(top.name)}`, `The two change places, and the team stays together.`)}${WHY}${KEEP}`, 'Make manager',
        async (box) => { await promote(a.id, Number($('[name=dsHow]:checked', box).value) || null, box); return `${a.name} is a manager now`; });
      }
      // Somebody of the team takes the place of a suspended leader.
      function successor(old, all) {
        const under = (x) => { for (let p = x; p; p = all.find((y) => y.id === p.parent_id)) if (p.parent_id === old.id) return true; return false; };
        const list = all.filter((x) => x.status === 'active' && under(x)).sort((x, y) => x.level - y.level || x.name.localeCompare(y.name));
        if (!list.length) return void toast(`Nobody active is left in the team of ${old.name}.`, 'error');
        ask(`Who takes the place of ${old.name}?`, `<label class="field"><span>New ${esc(ROLE[old.level])}</span><select class="select" id="dsNext">${list.map((x) => `<option value="${x.id}">${esc(x.name)} (${esc(ROLE[x.level])}, ${esc(x.district || 'no district')})</option>`).join('')}</select></label>
          <p style="margin:0">The two change places. ${esc(old.name)} stays suspended, and the team can take new people again.</p>${WHY}${KEEP}`, 'Give the place',
        async (box) => { const id = Number($('#dsNext', box).value); await promote(id, old.id, box); return `${list.find((x) => x.id === id).name} has the place of ${old.name}`; });
      }
      function putUnder(a, all) {
        const leaders = all.filter((x) => x.id !== a.id && x.status === 'active' && x.team_limit > x.team_size).sort((x, y) => (y.district === a.district) - (x.district === a.district) || x.level - y.level || x.name.localeCompare(y.name));
        ask(`Put ${a.name} under a leader`, `<label class="field"><span>Leader</span><select class="select" id="dsLead">${leaders.map((x) => `<option value="${x.id}">${esc(x.name)} (${esc(x.district || 'no district')}, ${x.team_size}/${x.team_limit})</option>`).join('')}</select></label>${WHY}
          <p class="small muted" style="margin:0">Their team goes with them. Commission of orders already placed does not change.</p>`, 'Move',
        async (box) => { await api(`/api/admin/agents/${a.id}/move`, { method: 'POST', body: { parent_id: Number($('#dsLead', box).value), reason: why(box) } }); return `${a.name} is moved`; });
      }

      await load();
    }
    return { view };
  };
})();
