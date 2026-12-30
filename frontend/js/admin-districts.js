/* Admin -> Districts: the map of the 25 districts, and the team of each one.
   admin.js calls TN.districts({ shell, dateSpan, datePresets, openAgent, approve }) once and gets { view }.
   The colours are worked out by the server from the agents in the database (districtState in server.js). */
(function () {
  'use strict';
  const { icon, esc, $, $$, money, api, toast } = TN;
  const STATE = { full: 'Full team', active: 'Manager active', pending: 'Application waiting', agents: 'Agents, no manager', vacant: 'No agents' };
  const ROLE = { 1: 'District Manager', 2: 'Business Agent', 3: 'Sales Partner' };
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
      let data = null;
      let turn = 0;
      el.innerHTML = `<div class="ds-stats" id="dsStats"></div>
        <div class="ds-filters">
          <label><span class="sr-only">District</span><select class="select" id="dsName"><option value="">All districts</option>${TN.DISTRICTS.map((d) => `<option>${esc(d)}</option>`).join('')}</select></label>
          <label><span class="sr-only">Status</span><select class="select" id="dsState"><option value="">Any status</option>${Object.entries(STATE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          <label><span class="sr-only">Sales dates</span><select class="select" id="dsWhen">${datePresets().filter(([k]) => k !== 'custom').map(([k, v]) => `<option value="${k}">${k ? `Sales: ${v.toLowerCase()}` : 'Sales: all time'}</option>`).join('')}</select></label></div>
        <div class="ds-grid"><section class="card ds-map" aria-label="Map of districts"><div id="dsMap"></div>
            <div class="ds-key">${Object.keys(STATE).map(pill).join('')}</div>
            <p class="small muted" style="margin:10px 0 0">Map: Survey Department of Sri Lanka / OCHA, CC BY-IGO, simplified.</p></section>
          <section class="card" id="dsSide" aria-live="polite"><div class="skel" style="height:320px;border-radius:14px"></div></section></div>`;

      const span = () => { const s = dateSpan(when); return s ? `?from=${s.from || ''}&to=${s.to || ''}` : ''; };
      const M = TN.DISTRICT_MAP;
      $('#dsMap').innerHTML = `<svg viewBox="${M.box}" role="group" aria-label="Sri Lanka, 25 districts">${TN.DISTRICTS.map((d) => `<path d="${M.paths[d]}" data-d="${esc(d)}" tabindex="0" role="button"><title>${esc(d)}</title></path>`).join('')}<path class="ds-ring" id="dsRing" d=""/>
        ${TN.DISTRICTS.map((d) => `<text x="${M.at[d][0]}" y="${M.at[d][1]}" data-t="${esc(d)}">${d.split(' ').map((w, i) => `<tspan x="${M.at[d][0]}" dy="${i ? 13 : 0}">${esc(w)}</tspan>`).join('')}</text>`).join('')}</svg>`;

      function drawMap() {
        $('#dsRing').setAttribute('d', M.paths[open] || ''); // drawn last, so the neighbours do not cover the line
        for (const p of $$('#dsMap path[data-d]')) {
          const d = data.districts.find((x) => x.name === p.dataset.d);
          p.setAttribute('class', `ds-${d.state}${state && d.state !== state ? ' dim' : ''}`);
          p.setAttribute('aria-label', `${d.name}: ${STATE[d.state]}, ${plural(d.managers + d.agents + d.partners, 'active person', 'active people')}`);
          p.setAttribute('aria-pressed', String(open === d.name));
          $('title', p).textContent = `${d.name}: ${STATE[d.state]}`;
        }
        for (const t of $$('#dsMap text')) t.setAttribute('class', `on-${data.districts.find((x) => x.name === t.dataset.t).state}`);
      }
      function drawStats() {
        const sum = (k) => data.districts.reduce((t, d) => t + d[k], 0);
        const rest = data.unknown.plans + data.direct;
        const withManager = data.districts.filter((d) => d.managers).length;
        $('#dsStats').innerHTML = [['pin', 'Districts with a manager', withManager, 25], ['users', 'Business Agents', sum('agents'), 25 * data.cap.agents], ['users', 'Sales Partners', sum('partners'), 25 * data.cap.partners], ['clock', 'Applications waiting', sum('pending') + data.unknown.pending, 0]]
          .map(([ic, label, n, of]) => TN.statCard({ label, ic, value: `${n}${of ? ` <span class="ds-of">/ ${of.toLocaleString('en-US')}</span>` : ''}` })).join('')
          + TN.statCard({ label: 'Income every month', ic: 'refresh', value: money(sum('monthly')), sub: `${plural(sum('plans'), 'running plan', 'running plans')}${rest ? `, ${rest} more outside the districts` : ''}` });
      }
      function drawList() {
        const rows = data.districts.filter((d) => !state || d.state === state);
        const u = data.unknown;
        const lost = u.managers + u.agents + u.partners + u.pending + u.suspended;
        $('#dsSide').innerHTML = `<div class="card-title"><h3>Districts <span class="count">${rows.length}</span></h3></div>
          ${lost ? `<button type="button" class="ds-warn" data-open="none">${icon('pin', 'sm')}<span>${plural(lost, 'agent has', 'agents have')} no district, so the map does not count them.</span></button>` : ''}
          ${rows.length ? `<div class="ds-list">${rows.map((d) => `<button type="button" class="ds-row" data-open="${esc(d.name)}"><span class="ds-who"><b>${esc(d.name)}</b><small>${d.managers > 1 ? `${d.managers} managers, only 1 allowed` : d.managers ? esc(d.manager[0].name) : 'No manager'}</small>${d.plans ? `<small>${running(d)}</small>` : ''}</span>
            <span class="ds-num"><b>${d.agents}</b><small>agents</small></span><span class="ds-num"><b>${d.partners}</b><small>partners</small></span>
            <span class="ds-num wide"><b>${money(d.sales)}</b><small>sales</small></span>${pill(d.state)}</button>`).join('')}</div>` : '<p class="muted">No district has this status.</p>'}`;
      }
      const bar = (label, n, of) => `<div class="ds-bar"><span>${label}</span><b>${n} / ${of}</b><i><u style="width:${Math.min(100, Math.round((n / Math.max(1, of)) * 100))}%"></u></i></div>`;
      async function drawOne(name) {
        const me = ++turn;
        const d = await api(`/api/admin/districts/${encodeURIComponent(name)}${span()}`);
        if (me !== turn || !$('#dsSide')) return;
        const waiting = d.people.filter((p) => p.status === 'pending');
        const team = d.people.filter((p) => p.status !== 'pending');
        const person = (p) => {
          const outside = p.parent && p.parent_district !== p.district ? ` (${p.parent_district || 'no district'})` : '';
          return `<div class="ds-person"><button type="button" class="ds-link" data-code="${esc(p.agent_code)}"><span class="avatar lv-${p.level}">${esc(TN.initials(p.name))}</span>
              <span class="ds-who"><b>${esc(p.name)}</b><small>${ROLE[p.level] || 'Agent'}${p.parent ? ` · under ${esc(p.parent)}${esc(outside)}` : ''}</small>${p.plans ? `<small>${running(p)}</small>` : ''}</span></button>
            <span class="ds-num wide"><b>${money(p.sales)}</b><small>${plural(p.orders, 'order', 'orders')}</small></span>
            ${p.status === 'suspended' ? '<span class="badge bad">Suspended</span>' : ''}
            ${name !== 'none' && p.status === 'active' && p.level > 1 && d.managers < 2 ? `<button type="button" class="btn sm ghost" data-manager="${p.id}">Make manager</button>` : ''}
            ${p.status === 'active' && p.level === 1 && d.managers > 1 ? `<button type="button" class="btn sm ghost" data-under="${p.id}">Put under a leader</button>` : ''}</div>`;
        };
        $('#dsSide').innerHTML = `<button type="button" class="btn sm ghost" data-open="" style="margin-bottom:14px">${icon('arrowLeft', 'sm')}All districts</button>
          <div class="card-title"><h3>${name === 'none' ? 'No district' : esc(name)}</h3>${d.state ? pill(d.state) : ''}</div>
          ${name === 'none' ? '<p class="muted">Open each person and choose their district.</p>' : `
          ${d.managers > 1 ? `<p class="ds-warn">${icon('users', 'sm')}<span>${d.managers} people are managers here, and only 1 is allowed. Keep one, and put the others under a leader.</span></p>` : ''}
          ${bar('District Manager', d.managers, 1)}${bar('Business Agents', d.agents, d.cap.agents)}${bar('Sales Partners', d.partners, d.cap.partners)}`}
          <dl class="ds-facts"><div><dt>Sales</dt><dd>${money(d.sales)}</dd></div><div><dt>Paid orders</dt><dd>${d.orders}</dd></div><div><dt>Commission to pay</dt><dd>${money(d.owed)}</dd></div>
            <div><dt>Running plans</dt><dd>${d.plans}${d.late ? ` <small class="ds-late">${d.late} overdue</small>` : ''}</dd></div><div><dt>Income every month</dt><dd>${money(d.monthly)}</dd></div></dl>
          ${waiting.length ? `<h4>Applications <span class="count">${waiting.length}</span></h4>${waiting.map((p) => `<div class="ds-person"><span class="avatar lv-${p.level}">${esc(TN.initials(p.name))}</span>
            <span class="ds-who"><b>${esc(p.name)}</b><small>${p.parent ? `Asked by ${esc(p.parent)}` : p.want_level ? `Wants to be a ${ROLE[p.want_level]}` : 'Applied on the site'} · ${TN.timeAgo(p.created_at)}</small></span><button type="button" class="btn sm primary" data-approve="${p.id}">Approve</button></div>`).join('')}` : ''}
          <h4>Team <span class="count">${team.length}</span></h4>${team.length ? team.map(person).join('') : '<p class="muted">Nobody here yet.</p>'}`;
      }
      const side = () => (open ? drawOne(open) : (turn++, drawList()));
      async function load() {
        const me = ++turn;
        const fresh = await api(`/api/admin/districts${span()}`);
        if (me !== turn || !$('#dsMap')) return;
        data = fresh;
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
      $('#dsSide').addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        try {
          if (b.dataset.open !== undefined) return void await choose(b.dataset.open);
          if (b.dataset.code) return void openAgent(b.dataset.code);
          if (!b.dataset.approve && !b.dataset.manager && !b.dataset.under) return;
          const all = await api('/api/admin/agents');
          const a = all.find((x) => x.id === Number(b.dataset.approve || b.dataset.manager || b.dataset.under));
          if (!a) return;
          if (b.dataset.approve) approve(a, all, load);
          else if (b.dataset.manager) makeManager(a, all);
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
      function makeManager(a, all) {
        const old = all.find((x) => x.level === 1 && x.status === 'active' && x.district === a.district);
        ask(`Make ${a.name} the manager?`, `<p style="margin:0">${old ? `${esc(a.name)} takes the place and the team of ${esc(old.name)}, and ${esc(old.name)} takes the place of ${esc(a.name)}.` : `${esc(a.name)} becomes the District Manager of ${esc(a.district)}, with their own team.`}</p>
          <p class="small muted" style="margin:0">Commission of orders already placed does not change. The change is written in the audit log.</p>`, 'Make manager',
        async () => { await api(`/api/admin/districts/${encodeURIComponent(a.district)}/manager`, { method: 'POST', body: { agent_id: a.id } }); return `${a.name} is the District Manager of ${a.district}`; });
      }
      function putUnder(a, all) {
        const leaders = all.filter((x) => x.id !== a.id && x.status === 'active' && x.team_limit > x.team_size).sort((x, y) => (y.district === a.district) - (x.district === a.district) || x.level - y.level || x.name.localeCompare(y.name));
        ask(`Put ${a.name} under a leader`, `<label class="field"><span>Leader</span><select class="select" id="dsLead">${leaders.map((x) => `<option value="${x.id}">${esc(x.name)} (${esc(x.district || 'no district')}, ${x.team_size}/${x.team_limit})</option>`).join('')}</select></label>
          <p class="small muted" style="margin:0">Their team goes with them. Commission of orders already placed does not change.</p>`, 'Move',
        async (box) => { await api(`/api/admin/agents/${a.id}/move`, { method: 'POST', body: { parent_id: Number($('#dsLead', box).value) } }); return `${a.name} is moved`; });
      }

      await load();
    }
    return { view };
  };
})();
