/* Admin -> Applicants: everyone who waits for approval, with the step, the notes and the next call of each one.
   admin.js calls TN.applicants({ shell, approve, reject }) once and gets { view, historyHtml, workBoxes, readBoxes }.
   approve(agent, all, done) and reject(agent, done) are the windows of the Agents page. */
(function () {
  'use strict';
  const { icon, esc, $, $$, api, toast } = TN;
  const STAGES = [['new', 'New'], ['contacted', 'Contacted'], ['qualified', 'Qualified'], ['registered', 'Registered'], ['interviewed', 'Interviewed'], ['recommended', 'Recommended']];
  const STAGE = Object.fromEntries(STAGES);
  const ROLE = TN.LEVEL_NAME;
  const field = (label, html, hint) => `<label class="field"><span>${label}${hint ? ` <span class="hint">${hint}</span>` : ''}</span>${html}</label>`;
  const waPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('0') ? `94${d.slice(1)}` : d; };
  const day = (d) => TN.fmtDate(`${d} 00:00:00`);

  // Tick boxes for the other districts somebody works in.
  const workBoxes = (on = []) => `<details class="work"${on.length ? ' open' : ''}><summary>Other districts they work in <span class="hint">(optional)</span></summary><div class="work-list">${TN.DISTRICTS
    .map((d) => `<label><input type="checkbox" data-work value="${esc(d)}"${on.includes(d) ? ' checked' : ''}><span>${esc(d)}</span></label>`).join('')}</div></details>`;
  const readBoxes = (box) => $$('[data-work]:checked', box).map((x) => x.value);

  // The history of one person: notes, steps, calls, approval and moves.
  const historyHtml = (rows) => (rows.length ? `<ol class="ap-hist">${rows.map((r) => {
    const what = r.kind === 'stage' ? (r.old_value ? `${esc(r.old_value)} to <b>${esc(r.new_value)}</b>` : `<b>${esc(r.new_value)}</b>`)
      : r.kind === 'call' ? (r.new_value ? `Next call on <b>${day(r.new_value)}</b>` : 'No next call')
        : r.kind === 'approved' ? `Approved as <b>${esc(r.new_value)}</b>`
          : r.kind === 'move' ? `Moved from ${esc(r.old_value)} to <b>${esc(r.new_value)}</b>` : 'Note';
    return `<li><div>${what}</div>${r.note ? `<p>${r.kind === 'move' ? 'Reason: ' : ''}${esc(r.note)}</p>` : ''}<small>${esc(r.who)}, ${TN.fmtDate(r.created_at, true)}</small></li>`;
  }).join('')}</ol>` : '<p class="muted small" style="margin:0">Nothing is written here yet.</p>');

  TN.applicants = function ({ shell, approve, reject }) {
    async function view(el) {
      let data = await api('/api/admin/applicants');
      const st = { stage: '', show: '', q: '', sel: null };
      shell.actions(`<button type="button" class="btn sm brand" id="apNew">${icon('plus', 'sm')}<span>Add applicant</span></button>`);
      el.innerHTML = `<div id="ap"><div class="toolbar"><div class="pl-tabs" id="apTabs" role="group" aria-label="Step"></div>
          <div class="input-group">${icon('search', 'sm')}<input class="input" id="apQ" type="search" placeholder="Name, phone, district" aria-label="Search applicants"></div>
          <select class="select" id="apShow" aria-label="Show"></select></div><div id="apList"></div></div>`;
      const root = $('#ap');
      const due = (x) => x.next_call && x.next_call <= data.today;
      const SHOW = { due: due, none: (x) => x.unassigned, asked: (x) => x.leader && x.leader.asked };
      const wants = (x) => (x.leader && x.leader.asked ? `${esc(x.leader.name)} asked for them as a ${ROLE[x.level]}` : x.want_level ? `Wants to be a ${ROLE[x.want_level]}` : 'Did not choose a role');
      const callText = (x) => (!x.next_call ? '' : x.next_call < data.today ? `Call was due ${day(x.next_call)}` : x.next_call === data.today ? 'Call today' : `Call on ${day(x.next_call)}`);
      const match = (x) => (!st.show || SHOW[st.show](x)) && (!st.q || `${x.name} ${x.phone} ${x.email} ${x.city} ${x.district} ${x.work_districts.join(' ')}`.toLowerCase().includes(st.q));

      function draw() {
        const people = data.people.filter(match);
        const list = people.filter((x) => !st.stage || x.stage === st.stage)
          .sort((a, b) => (due(b) ? 1 : 0) - (due(a) ? 1 : 0) || (due(a) ? a.next_call.localeCompare(b.next_call) : 0) || b.id - a.id);
        $('#apTabs').innerHTML = [['', 'All'], ...STAGES].map(([k, l]) => `<button type="button" data-stage="${k}" class="${st.stage === k ? 'on' : ''}" aria-pressed="${st.stage === k}">${l}<small>${k ? people.filter((x) => x.stage === k).length : people.length}</small></button>`).join('');
        const n = (k) => data.people.filter(SHOW[k]).length;
        $('#apShow').innerHTML = [['', `Everyone (${data.people.length})`], ['due', `To call now (${n('due')})`], ['none', `No leader yet (${n('none')})`], ['asked', `Asked by a leader (${n('asked')})`]]
          .map(([k, l]) => `<option value="${k}"${st.show === k ? ' selected' : ''}>${l}</option>`).join('');
        if (!list.length) {
          st.sel = null; root.classList.remove('pl-open');
          $('#apList').innerHTML = `<div class="empty card"><div class="ei">${icon('users', 'lg')}</div><b>${data.people.length ? 'Nobody here' : 'No applications'}</b>${data.people.length ? 'Choose another step or show everyone.' : 'New sign-ups from the site come here.'}</div>`;
          return;
        }
        if (!list.some((x) => x.id === st.sel)) { st.sel = list[0].id; root.classList.remove('pl-open'); }
        $('#apList').innerHTML = `<div class="pl-split"><div class="pl-list" role="group" aria-label="Applicants">${list.map((x) => `<button type="button" class="pl-row" data-sel="${x.id}"><span class="avatar">${esc(TN.initials(x.name))}</span>
            <span class="pl-row-t"><b>${esc(x.name)}</b><small>${esc([x.district || 'No district', x.want_level ? ROLE[x.want_level] : ''].filter(Boolean).join(', '))}</small>${x.next_call ? `<small class="${due(x) ? 'ap-due' : ''}">${callText(x)}</small>` : ''}</span>
            <span class="badge">${STAGE[x.stage]}</span></button>`).join('')}</div><div class="pl-detail" id="apDetail" tabindex="-1"></div></div>`;
        detail();
      }

      let turn = 0;
      async function detail() {
        const x = data.people.find((p) => p.id === st.sel);
        const me = ++turn;
        $$('#apList [data-sel]').forEach((b) => { const on = Number(b.dataset.sel) === st.sel; b.classList.toggle('on', on); b.setAttribute('aria-current', String(on)); });
        const lead = x.leader;
        const fact = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '');
        $('#apDetail').innerHTML = `<button type="button" class="btn sm ghost pl-back" data-back>${icon('arrowLeft', 'sm')}All applicants</button><div class="pl-body">
          <div class="pl-top"><div><h2>${esc(x.name)}</h2><p class="muted">${wants(x)}</p></div></div>
          <div class="ap-reach"><a class="btn ghost" href="tel:${esc(String(x.phone).replace(/[^\d+]/g, ''))}">${icon('phone', 'sm')}${esc(x.phone)}</a>
            <a class="btn ghost" href="https://wa.me/${esc(waPhone(x.phone))}" target="_blank" rel="noopener">${icon('whatsapp', 'sm')}WhatsApp</a></div>
          ${x.unassigned ? `<p class="ds-warn">${icon('users', 'sm')}<span>${lead ? `Their leader, ${esc(lead.name)}, is not active.` : 'They have no leader yet.'} You choose one when you approve them.</span></p>` : ''}
          <dl class="ap-facts">${fact('Lives in', esc([x.city, x.district].filter(Boolean).join(', ')))}${fact('Also works in', esc(x.work_districts.join(', ')))}
            ${fact('Leader', lead ? `${esc(lead.name)} (${esc(lead.code)}), ${ROLE[lead.level]}` : '')}${fact('Email', esc(x.email))}${fact('Applied', TN.fmtDate(x.created_at, true))}${fact('Note of the leader', esc(x.request_note))}</dl>
          <form id="apForm"><fieldset class="ap-steps"><legend>Step</legend><div>${STAGES.map(([k, l]) => `<label><input type="radio" name="stage" value="${k}"${x.stage === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></fieldset>
            <div class="ap-two">${field('Next call', `<input class="input" type="date" name="next_call" min="${x.next_call && x.next_call < data.today ? x.next_call : data.today}" value="${esc(x.next_call)}">`)}
              ${field('Note', '<textarea class="textarea" name="note" rows="2" maxlength="1000" placeholder="What did you talk about?"></textarea>')}</div>
            <div class="form-error" id="apErr" hidden></div>
            <div class="pl-actions"><button class="btn brand" id="apSave">Save</button><span class="grow"></span>
              <button type="button" class="btn ghost" data-reject>${icon('x', 'sm')}Reject</button><button type="button" class="btn ghost" data-approve>${icon('check', 'sm')}Approve</button></div></form>
          <h3 class="ap-h">History</h3><div id="apHist"><div class="skel" style="height:60px;border-radius:12px"></div></div></div>`;
        try { const rows = await api(`/api/admin/agents/${x.id}/history`); if (me === turn && $('#apHist')) $('#apHist').innerHTML = historyHtml(rows); }
        catch (ex) { if (me === turn && $('#apHist')) $('#apHist').innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; }
      }
      const load = async () => { data = await api('/api/admin/applicants'); if ($('#apList')) draw(); shell.refreshBell(); };

      root.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.stage !== undefined) { st.stage = b.dataset.stage; st.sel = null; draw(); } else if (b.dataset.sel) {
          st.sel = Number(b.dataset.sel); detail();
          if (innerWidth < 900) { root.classList.add('pl-open'); scrollTo(0, 0); $('#apDetail').focus({ preventScroll: true }); }
        } else if (b.dataset.back !== undefined) root.classList.remove('pl-open');
        else if (b.dataset.approve !== undefined || b.dataset.reject !== undefined) {
          const x = data.people.find((p) => p.id === st.sel);
          try {
            const all = await api('/api/admin/agents');
            const a = all.find((y) => y.id === x.id);
            if (!a || a.status !== 'pending') { toast('This application was handled already'); return void await load(); }
            if (b.dataset.approve !== undefined) approve(a, all, load); else reject(a, load);
          } catch (ex) { toast(ex.message, 'error'); }
        }
      });
      root.addEventListener('submit', async (e) => {
        if (e.target.id !== 'apForm') return;
        e.preventDefault();
        const f = e.target; const btn = $('#apSave'); const err = $('#apErr'); err.hidden = true;
        TN.setBusy(btn, true, 'Saving');
        try {
          await api(`/api/admin/applicants/${st.sel}`, { method: 'POST', body: { stage: f.stage.value, next_call: f.next_call.value, note: f.note.value } });
          toast('Saved');
          const open = root.classList.contains('pl-open'); const sel = st.sel;
          // Stay on this person, also when their new step is not the one that is shown.
          if (st.stage && st.stage !== f.stage.value) st.stage = '';
          st.show = SHOW[st.show] ? '' : st.show;
          await load(); if (st.sel === sel) root.classList.toggle('pl-open', open);
        } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
      });
      $('#apShow').addEventListener('change', (e) => { st.show = e.target.value; draw(); });
      $('#apQ').addEventListener('input', TN.debounce((e) => { st.q = e.target.value.trim().toLowerCase(); draw(); }, 200));
      $('#apNew').onclick = () => addForm(async (id) => { st.stage = ''; st.show = ''; st.q = $('#apQ').value = ''; st.sel = id; await load(); });
      draw();
    }

    // Somebody who called or came to the office.
    function addForm(done) {
      const m = TN.modal({ title: 'Add an applicant',
        body: `<form class="form-grid" id="anForm"><p style="margin:0">For somebody who called or came by. They cannot sign in until you approve them.</p>
          <div class="grid-2">${field('Name', '<input class="input" name="name" maxlength="80" required>')}${field('Mobile number', '<input class="input" name="phone" type="tel" maxlength="20" required placeholder="07X XXX XXXX">')}</div>
          ${field('Email', '<input class="input" name="email" type="email" maxlength="120" required>')}
          <div class="grid-2">${field('District', `<select class="select" name="district" required><option value="">Choose district</option>${TN.DISTRICTS.map((d) => `<option>${esc(d)}</option>`).join('')}</select>`)}${field('City / town', '<input class="input" name="city" maxlength="60">')}</div>
          ${workBoxes()}
          <div class="grid-2">${field('Wants to be a', `<select class="select" name="role">${[2, 3, 1].map((l) => `<option value="${l}">${ROLE[l]}</option>`).join('')}</select>`)}${field("Leader's agent code", '<input class="input" name="leader_code" maxlength="20" autocomplete="off">', '(optional)')}</div>
          ${field('Note', '<textarea class="textarea" name="note" rows="2" maxlength="1000"></textarea>', '(optional)')}
          <div class="form-error" id="anErr" hidden></div><button hidden></button></form>`,
        foot: '<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="anOk">Add applicant</button>' });
      const f = $('#anForm', m.el); const btn = $('#anOk', m.el); const err = $('#anErr', m.el);
      const manager = () => { f.leader_code.closest('.field').hidden = f.role.value === '1'; };
      f.role.addEventListener('change', manager);
      const save = async () => {
        err.hidden = true;
        if (!f.reportValidity()) return;
        TN.setBusy(btn, true, 'Adding');
        try {
          const { id } = await api('/api/admin/applicants', { method: 'POST', body: { ...Object.fromEntries(new FormData(f)), work_districts: readBoxes(f) } });
          toast('Applicant added'); m.close(); await done(id);
        } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(btn, false); }
      };
      f.addEventListener('submit', (e) => { e.preventDefault(); save(); });
      btn.onclick = save;
    }
    return { view, historyHtml, workBoxes, readBoxes, STAGE };
  };
})();
