/* Admin -> Training: lessons for the agents and the dealer shops, and marketing files for the agents.
   admin.js calls TN.training({ shell }) once and gets { view }. The agents see them on their own Training page (agent.js). */
(function () {
  'use strict';
  const { icon, esc, $, $$, api, toast } = TN;
  const MB = 1024 * 1024;
  const PDF_MAX = 4 * MB; // the same as on the server
  const VIDEO_MAX = 50 * MB; // direct to Supabase Storage (bypasses Vercel 4.5 MB limit)
  const WHO = [['', 'Agents and shops'], ['agent', 'Only agents'], ['dealer', 'Only dealer shops']];
  const NAME = { training: 'lesson', marketing: 'marketing file' };

  async function sendPdf(file) {
    const r = await fetch('/api/admin/materials/pdf', { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Upload failed. Check your connection.');
    return d.url;
  }
  function uploadXhr(method, url, headers, body, onPct) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url);
      for (const [k, v] of Object.entries(headers || {})) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && onPct) onPct(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          let d = {}; try { d = JSON.parse(xhr.responseText || '{}'); } catch {}
          resolve(d);
        } else {
          let msg = 'Video upload failed. Please try again.';
          try { const d = JSON.parse(xhr.responseText || '{}'); if (d.error) msg = d.error; } catch {}
          reject(new Error(msg));
        }
      };
      xhr.onerror = () => reject(new Error('Network error while uploading video.'));
      xhr.send(body);
    });
  }
  async function sendVideo(file, onPct) {
    const ct = file.type === 'video/webm' ? 'video/webm' : 'video/mp4';
    const sig = await api('/api/admin/materials/video-sign', { method: 'POST', body: { type: ct } });
    if (sig && sig.direct && sig.uploadUrl) {
      await uploadXhr('PUT', sig.uploadUrl, { 'Content-Type': ct, 'x-upsert': 'true' }, file, onPct);
      return sig.publicUrl;
    }
    const d = await uploadXhr('POST', '/api/admin/upload-video', { 'Content-Type': ct }, file, onPct);
    return d.url;
  }

  const uploads = new Map(); // materialId -> { pct, err }
  const ringHtml = (u) => {
    if (!u) return '';
    if (u.err) return `<span class="badge bad" title="${esc(u.err)}">Upload failed</span>`;
    const r = 13, c = 2 * Math.PI * r, off = c - (c * Math.min(100, Math.max(0, u.pct))) / 100;
    return `<span class="vid-ring" title="Uploading video ${u.pct}%"><svg width="34" height="34" viewBox="0 0 34 34"><circle cx="17" cy="17" r="${r}" class="vr-bg"/><circle cx="17" cy="17" r="${r}" class="vr-fg" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg><b>${u.pct}%</b></span>`;
  };

  TN.training = function ({ shell }) {
    let tab = 'training'; // kept while the admin panel is open

    async function form(x, list) {
      const products = await api('/api/admin/products');
      const section = x ? x.section : tab;
      const lesson = section === 'training';
      const last = Math.max(0, ...list.filter((m) => m.section === 'training').map((m) => m.sort));
      const v = x || { name: '', body: '', image: '', file: '', link: '', lang: '', product_id: null, sort: last + 1, active: 1 };
      const field = (label, html, hint) => `<label class="field"><span>${label}</span>${html}${hint ? `<small class="muted">${hint}</small>` : ''}</label>`;
      const opts = (rows, now) => rows.map(([k, l]) => `<option value="${esc(k)}" ${String(now || '') === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('');
      const m = TN.modal({
        title: x ? `Change this ${NAME[section]}` : `New ${NAME[section]}`,
        body: `<form class="form-grid" id="matForm">
          ${field('Title', `<input class="input" name="name" maxlength="120" required value="${esc(v.name)}" placeholder="${lesson ? 'How to talk to a new customer' : 'OnlineXco post for Facebook'}">`)}
          ${field(lesson ? 'Lesson text' : 'Text to share', `<textarea class="textarea" name="body" rows="${lesson ? 8 : 6}" maxlength="6000">${esc(v.body)}</textarea>`,
            lesson ? '' : "The agent's own link is added under this text by itself.")}
          ${field('Photo', '<input class="input" type="file" name="photo" accept="image/png,image/jpeg,image/webp">')}
          <div class="mt-has" data-has="image"></div>
          ${field('PDF', '<input class="input" type="file" name="pdf" accept="application/pdf,.pdf">', 'Up to 4 MB. Put a bigger one on Google Drive and paste its link below.')}
          <div class="mt-has" data-has="file"></div>
          ${field('Video file (MP4 / WebM)', '<input class="input" type="file" name="video" accept="video/mp4,video/webm">', 'Up to 50 MB. For larger videos, upload to YouTube and paste the link below.')}
          ${field('Video or other link', `<input class="input" name="link" type="text" maxlength="400" value="${esc(v.link)}" placeholder="https://www.youtube.com/watch?v=...">`, 'A YouTube, Vimeo or uploaded MP4/WebM video plays on the page. Other links open in a new tab.')}
          <div class="mt-two">
            ${field('Language', `<select class="select" name="lang">${opts([['', 'For everyone'], ['si', 'Sinhala'], ['ta', 'Tamil'], ['en', 'English']], v.lang)}</select>`)}
            ${lesson ? field('Lesson number', `<input class="input" name="sort" type="number" min="0" max="999" value="${v.sort}">`)
              : field('Product', `<select class="select" name="product_id">${opts([['', 'No product'], ...products.map((p) => [p.id, p.name])], v.product_id)}</select>`)}
          </div>
          ${lesson ? field('Who sees it', `<select class="select" name="for_who">${opts(WHO, v.for_who)}</select>`) : ''}
          <label class="check"><input type="checkbox" name="active" ${v.active ? 'checked' : ''}> ${lesson ? 'Show it' : 'Show it to the agents'}</label>
          ${lesson ? `<div><label class="check"><input type="checkbox" name="home" ${v.home === 1 || v.on_home ? 'checked' : ''}> Everyone can watch it on the home page</label>
            <small class="muted">For a lesson with a video. Your other lessons show there with a lock, by name only. Until you choose one, the first lesson with a video is there.</small></div>` : ''}
          <div class="form-error" data-err hidden></div></form>`,
        foot: `<button class="btn ghost" data-close>Close</button><button class="btn primary" form="matForm" data-ok>${x ? 'Save' : 'Add'}</button>`,
      });
      const f = $('#matForm', m.el);
      let chose = false; // did the admin touch the tick for the home page
      if (lesson) f.home.addEventListener('change', () => { chose = true; });
      const kept = { image: v.image, file: v.file };
      const showKept = () => $$('[data-has]', m.el).forEach((el) => {
        const k = el.dataset.has;
        el.hidden = !kept[k];
        el.innerHTML = kept[k] ? `${k === 'image' ? `<img src="${esc(kept[k])}" alt="">` : `<a href="${esc(kept[k])}" target="_blank" rel="noopener">${icon('receipt', 'sm')}Open the PDF</a>`}
          <button type="button" class="btn sm ghost" data-drop="${k}">Remove</button>` : '';
      });
      showKept();
      m.el.addEventListener('click', (e) => { const b = e.target.closest('[data-drop]'); if (b) { kept[b.dataset.drop] = ''; showKept(); } });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const b = $('[data-ok]', m.el); const err = $('[data-err]', m.el);
        err.hidden = true;
        TN.setBusy(b, true, 'Saving...');
        try {
          const photo = f.photo.files[0]; const pdf = f.pdf.files[0]; const video = f.video.files[0];
          if (pdf && pdf.size > PDF_MAX) throw new Error('The PDF is bigger than 4 MB. Put it on Google Drive and paste its link.');
          if (video && video.size > VIDEO_MAX) throw new Error('The video is bigger than 50 MB. Upload it to YouTube (Unlisted) and paste the link below.');
          const linkVal = f.link.value.trim();
          if (lesson && f.home.checked && (chose || v.home === 1) && !video && !TN.isVideo(linkVal)) {
            throw new Error(linkVal ? 'The home page cannot play this link. Use the link of one YouTube or Vimeo video, or upload the video file. Or take off the tick for the home page.'
              : 'There is no video to show on the home page. Choose a video file or paste a YouTube link. Or take off the tick for the home page.');
          }
          if (pdf) kept.file = await sendPdf(pdf);
          // JPG, because WhatsApp and Facebook do not take every WebP photo.
          if (photo) kept.image = (await api('/api/admin/materials/photo', { method: 'POST', body: { data: await TN.resizeImage(photo, 2000, 'image/jpeg') } })).url;
          f.pdf.value = ''; f.photo.value = ''; f.video.value = ''; showKept(); // already sent, if saving fails below
          const payload = {
            section, name: f.name.value, body: f.body.value || (video && !kept.image && !kept.file && !linkVal ? 'Video lesson' : ''),
            image: kept.image, file: kept.file, link: linkVal, lang: f.lang.value,
            product_id: lesson ? null : f.product_id.value, sort: lesson ? f.sort.value : 0, active: f.active.checked, for_who: lesson ? f.for_who.value : undefined, home: chose ? f.home.checked : undefined,
          };
          const saved = await api(x ? `/api/admin/materials/${x.id}` : '/api/admin/materials', { method: x ? 'PUT' : 'POST', body: payload });
          const matId = x ? x.id : saved.id;
          m.close();
          if (video && matId) {
            uploads.set(matId, { pct: 0, err: '' });
            toast('Lesson saved. Uploading video in the background...');
            shell.refresh();
            sendVideo(video, (pct) => {
              uploads.set(matId, { pct, err: '' });
              const slot = $(`[data-up="${matId}"]`);
              if (slot) slot.innerHTML = ringHtml({ pct, err: '' });
            }).then(async (videoUrl) => {
              await api(`/api/admin/materials/${matId}`, { method: 'PUT', body: { ...payload, link: videoUrl } });
              uploads.delete(matId);
              toast(`Video uploaded for "${payload.name}"`);
              if (location.hash === '#training') shell.refresh();
            }).catch((upErr) => {
              uploads.set(matId, { pct: 0, err: upErr.message });
              const slot = $(`[data-up="${matId}"]`);
              if (slot) slot.innerHTML = ringHtml({ pct: 0, err: upErr.message });
              toast(upErr.message, 'error');
            });
          } else {
            toast(x ? 'Saved' : 'Added');
            shell.refresh();
          }
        } catch (ex) { err.textContent = ex.message; err.hidden = false; TN.setBusy(b, false); }
      });
    }

    // Why a lesson with the tick is not on the home page; '' when it is there.
    const notHome = (m) => (m.home !== 1 || m.on_home || uploads.has(m.id) ? '' : !m.active ? 'Not on the home page, because it is hidden'
      : m.link ? 'Not on the home page: its link is not a video that can play there' : 'Not on the home page: it has no video');
    async function view(page) {
      shell.actions('');
      const { list, agents } = await api('/api/admin/materials');
      // A box of its own, so its clicks do not stay behind on the next page.
      page.innerHTML = '<div></div>';
      const el = page.firstChild;
      const LANG = { si: 'Sinhala', ta: 'Tamil', en: 'English' };
      const draw = () => {
        const rows = list.filter((m) => m.section === tab);
        const lesson = tab === 'training';
        const n = (s) => list.filter((m) => m.section === s).length;
        shell.actions(`<button class="btn sm primary" data-new>${icon('plus', 'sm')}${lesson ? 'Add lesson' : 'Add marketing file'}</button>`);
        $('#topActions [data-new], #pageHead [data-new]').onclick = () => form(null, list).catch((e) => toast(e.message, 'error'));
        el.innerHTML = `<div class="chips" role="tablist" style="margin-bottom:16px">
            ${[['training', 'Training lessons'], ['marketing', 'Marketing files']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="chip ${tab === k ? 'active' : ''}" data-tab="${k}">${l} <span class="count">${n(k)}</span></button>`).join('')}</div>
          ${rows.length ? `<div class="card mt-list">${rows.map((m) => `<div class="mt-row ${m.active ? '' : 'off'}">
            ${TN.materialPic(m)}
            <div class="grow"><b>${lesson && m.sort ? `${m.sort}. ` : ''}${esc(m.name)}</b>
              <small>${[m.product, lesson && m.for_who && WHO.find((w) => w[0] === m.for_who)[1], LANG[m.lang], m.body && 'Text', m.image && 'Photo', m.file && 'PDF', m.link && (TN.isVideo(m.link) ? 'Video' : 'Link')].filter(Boolean).map(esc).join(' &middot; ')}</small>
              ${lesson && m.active ? `<small>${m.for_who === 'dealer' ? '' : `${m.done} of ${agents} agents finished it`}${m.for_who ? '' : '. '}${m.for_who === 'agent' ? '' : `${m.done_shops} ${m.done_shops === 1 ? 'person' : 'people'} of dealer shops finished it`}</small>` : ''}${notHome(m) ? `<small class="mt-warn">${icon('alert', 'sm')}${notHome(m)}</small>` : m.on_home ? `<small class="mt-warn ok">${icon('check', 'sm')}On the home page</small>` : ''}</div>
            ${m.active ? '' : '<span class="badge warn">Hidden</span>'}
            <span data-up="${m.id}">${ringHtml(uploads.get(m.id))}</span>
            <div class="row" style="gap:6px"><button class="btn sm ghost" data-edit="${m.id}">${icon('edit', 'sm')}Change</button>
              <button class="btn icon-btn sm ghost" data-del="${m.id}" aria-label="Delete ${esc(m.name)}" title="Delete">${icon('trash', 'sm')}</button></div></div>`).join('')}</div>`
            : `<div class="empty card">${icon(lesson ? 'book' : 'image', 'lg')}<b>${lesson ? 'No lessons yet' : 'No marketing files yet'}</b>${lesson ? 'Add a text, a video or a PDF that teaches your agents.' : 'Add photos and texts your agents can share with customers.'}</div>`}`;
      };
      draw();
      el.onclick = async (e) => {
        const t = e.target.closest('[data-tab]'); const ed = e.target.closest('[data-edit]'); const del = e.target.closest('[data-del]');
        if (t) { tab = t.dataset.tab; draw(); }
        const m = ed || del ? list.find((x) => x.id === Number((ed || del).dataset.edit || (ed || del).dataset.del)) : null;
        try {
          if (ed) await form(m, list);
          if (del && await TN.confirmBox(`"${m.name}" and its files will be deleted. This cannot be undone. To keep it, choose Change and hide it from the agents.`, { title: `Delete this ${NAME[m.section]}?`, okText: 'Delete', danger: true })) {
            await api(`/api/admin/materials/${m.id}`, { method: 'DELETE', body: {} });
            toast('Deleted'); shell.refresh();
          }
        } catch (ex) { toast(ex.message, 'error'); }
      };
    }
    return { view };
  };
})();
