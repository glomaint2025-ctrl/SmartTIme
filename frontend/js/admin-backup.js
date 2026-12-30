/* Admin -> Backup: a locked copy of the whole shop, made and tested every night. admin.js calls TN.backup({ shell }) once and gets { view }.
   The server side is backend/src/backup.js, and backend/restore.js puts a file back. */
(function () {
  'use strict';
  const { icon, esc, $, api, toast } = TN;
  const HOW = { daily: 'Every night', hand: 'Back up now', download: 'Downloaded', photos: 'Downloaded with photos' };
  const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const when = (s) => `${TN.fmtDate(s)}, ${s.slice(11, 16)}`;

  TN.backup = function ({ shell }) {
    function download() {
      const m = TN.modal({ title: 'Download a backup', body: `<form class="form-grid" id="bkForm" novalidate>
          <p class="muted" style="margin:0">The file is locked with your backup key. Keep it on your PC or a USB drive, not in a public place.</p>
          <label class="check"><input type="checkbox" name="files"> <span>With photos and videos <span class="hint">(takes longer)</span></span></label>
          <label class="field"><span>Your current password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
          <div class="form-error" role="alert" hidden></div></form>`,
        foot: `<button type="button" class="btn ghost" data-close>Close</button><button type="submit" form="bkForm" class="btn primary" id="bkGo">${icon('download', 'sm')}Download</button>` });
      const f = $('#bkForm', m.el); const err = $('.form-error', f); const b = $('#bkGo', m.el);
      f.onsubmit = async (e) => {
        e.preventDefault(); err.hidden = true; TN.setBusy(b, true, 'Making the file...');
        try {
          const r = await fetch('/api/admin/backups/download', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: f.password.value, files: f.files.checked }) });
          if (!r.ok) throw new Error(((await r.json().catch(() => null)) || {}).error || 'The backup could not be made');
          const name = (/filename="([^"]+)"/.exec(r.headers.get('content-disposition')) || [])[1] || 'smarttime.stbackup';
          const blob = await r.blob().catch(() => { throw new Error('The download stopped before the end. Try again.'); });
          const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
          a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
          m.close(); toast(`Saved ${name}`); shell.refresh();
        } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(b, false); }
      };
    }

    async function view(page) {
      const d = await api('/api/admin/backups');
      page.innerHTML = '<div class="cx"></div>'; // a box of its own, so its clicks do not stay behind on the next page
      const el = page.firstChild;
      const good = d.list.find((x) => x.ok && !x.error && x.how !== 'photos'); // that one is not tested
      const line = (tone, ic, title, text) => `<div class="sec-row"><span class="sec-ic ${tone}">${icon(ic)}</span><div><b>${title}</b><small>${text}</small></div></div>`;
      const setup = `<section class="card"><div class="card-title"><h3>Turn on backups</h3><span class="badge warn">Off</span></div>
        <p class="muted" style="margin:0 0 10px">Each backup is locked with a key that only you have.</p>
        <ol class="cx-steps"><li>Press <b>Copy a new backup key</b>. It is not shown or saved here.</li>
          <li><b>Keep it in two safe places</b>, like a password manager and on paper. Without it no backup can be opened, not even by us.</li>
          <li>Vercel &rarr; this project &rarr; Settings &rarr; Environment Variables: add <code>BACKUP_KEY</code>, paste the key as its value, and save.</li>
          <li>Vercel &rarr; Deployments &rarr; the newest one &rarr; Redeploy. Then open this page again.</li></ol>
        <button type="button" class="btn sm primary" data-key style="margin-top:14px">${icon('copy', 'sm')}Copy a new backup key</button></section>`;
      const status = `<section class="card"><div class="card-title"><h3>Your backups</h3>${d.state ? `<span class="badge ${d.state === 'failed' ? 'bad' : 'warn'}">${d.state === 'failed' ? 'Problem' : 'Needs a backup'}</span>` : '<span class="badge ok">Safe</span>'}</div>
        ${good ? line(d.state === 'late' ? 'warn' : 'ok', 'check', `Last good backup: ${when(good.created_at)}`, good.rows ? `${good.rows} rows, ${size(good.size)}. Put back in a test, and every row was the same.` : size(good.size)) : line('warn', 'alert', 'No backup yet', 'Press Back up now to make the first one.')}
        ${d.auto && d.to ? line('ok', 'refresh', 'Every night, about 2', `Made, tested and sent to ${esc(d.to)}`) : line('warn', 'alert', 'Not every night yet', d.to ? 'Set CRON_SECRET in Vercel. Settings, Payment reminders shows how.' : 'Email is not set up, so a backup has nowhere to go. You can still download one.')}
        ${line('', 'image', 'Photos and videos', 'They are not in the email. Download a backup with photos about once a month.')}
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:14px"><button type="button" class="btn sm primary" data-now ${d.to ? '' : 'disabled'}>${icon('shield', 'sm')}Back up now</button><button type="button" class="btn sm ghost" data-dl>${icon('download', 'sm')}Download</button></div></section>`;
      el.innerHTML = `${d.ready ? status : setup}
        <section class="card" style="margin-top:18px"><div class="card-title"><h3>Getting the shop back</h3></div>
          <ol class="cx-steps"><li>You need a backup file and the backup key${d.ready ? ` (key <code>${esc(d.key_id)}</code>)` : ''}.</li>
            <li>To see that a file is good, run <code>npm run restore-test -- file</code> on the PC that has the project. The live shop is not touched.</li>
            <li>After an accident, make a new empty database and run <code>npm run restore -- file</code>. The README has every step.</li></ol></section>
        ${d.list.length ? `<section class="card" style="margin-top:18px"><div class="card-title"><h3>Last backups</h3></div>${d.list.map((x) => line(x.error ? 'bad' : 'ok', x.error ? 'alert' : 'check', when(x.created_at),
          x.error ? esc(x.error) : `${HOW[x.how] || esc(x.how)}, ${size(x.size)}${x.rows ? `, ${x.rows} rows` : ''}${x.sent_to ? `, sent to ${esc(x.sent_to)}` : x.who && x.how !== 'daily' ? ` by ${esc(x.who)}` : ''}${x.key_id !== d.key_id ? `, older key ${esc(x.key_id)}` : ''}`)).join('')}</section>` : ''}`;
      el.onclick = async (e) => {
        if (e.target.closest('[data-key]')) {
          const key = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
          TN.copyText(key).then(() => toast('Key copied. Save it in a safe place now.'), () => toast('The key could not be copied', 'error'));
        }
        if (e.target.closest('[data-dl]')) download();
        const b = e.target.closest('[data-now]');
        if (b) {
          TN.setBusy(b, true, 'Making and testing...');
          try { const r = await api('/api/admin/backups', { method: 'POST', body: {} }); toast(`Backup is good, and sent to ${r.sent_to}`); } catch (ex) { toast(ex.message, 'error'); }
          shell.refresh(); shell.refreshBell();
        }
      };
    }
    return { view };
  };
})();
