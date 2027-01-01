/* Home page: a training lesson anybody can watch, before they sign up as an agent.
   The admin opens a lesson in Training ("Everyone can watch it on the home page"). Of the others the server sends the name only. */
(function () {
  'use strict';
  const { icon, esc, api, $, $$ } = TN;
  const SHOWN = 4; // names in the list; the rest are only counted
  // The cover of a video without a photo of its own: an agent, the phone with the order, and the money. The bottom is left free for the name.
  const COVER = `<svg class="fl-art" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="640" height="360" fill="#2a63b3"/><circle cx="330" cy="150" r="230" fill="#3470c4"/>
    <g><circle cx="176" cy="118" r="44" fill="#f1dcae"/><path d="M130 112a46 46 0 0 1 92-6c-26 4-44-2-56-14-6 12-18 20-36 20z" fill="#0a1f3a"/><path d="M84 300c0-76 36-122 92-122s92 46 92 122z" fill="#dca94f"/><path d="M152 180l24 34 24-34c-7-2-15-3-24-3s-17 1-24 3z" fill="#fff"/></g>
    <g transform="translate(14 -6)"><g class="fl-a1"><path d="M232 34h92a18 18 0 0 1 18 18v30a18 18 0 0 1-18 18h-64l-24 20 4-20h-8a18 18 0 0 1-18-18V52a18 18 0 0 1 18-18z" fill="#fff"/><path d="M234 58h86M234 76h54" stroke="#bcd3f0" stroke-width="8" stroke-linecap="round"/></g></g>
    <g><rect x="376" y="26" width="156" height="290" rx="26" fill="#0a1f3a"/><rect x="386" y="36" width="136" height="270" rx="18" fill="#fff"/><rect x="398" y="52" width="112" height="70" rx="12" fill="#bcd3f0"/><rect x="420" y="68" width="68" height="42" rx="6" fill="#fff"/><path d="M420 74a6 6 0 0 1 6-6h56a6 6 0 0 1 6 6v6h-68z" fill="#1f4f95"/>
      <path d="M400 140h76" stroke="#0a1f3a" stroke-width="9" stroke-linecap="round"/><path d="M400 160h48" stroke="#bcd3f0" stroke-width="8" stroke-linecap="round"/>
      <g class="fl-a2"><rect x="398" y="178" width="112" height="40" rx="12" fill="#e2f7ef"/><circle cx="418" cy="198" r="11" fill="#0f9f6e"/><path d="M413 198l4 4 7-8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M438 198h56" stroke="#0f9f6e" stroke-width="7" stroke-linecap="round"/></g></g>
    ${[[572, 92, 26, 3], [590, 176, 20, 4], [342, 176, 20, 5]].map(([x, y, r, n]) => `<g class="fl-a${n}"><circle cx="${x}" cy="${y}" r="${r}" fill="#dca94f"/><circle cx="${x}" cy="${y}" r="${r - 6}" fill="none" stroke="#a97714" stroke-width="2"/><text x="${x}" y="${y + r * .25}" text-anchor="middle" font-size="${r * .7}" font-weight="800" fill="#1a1204">Rs</text></g>`).join('')}
  </svg>`;

  TN.homeLessons = async function (sec) {
    if (TN.user && TN.user.role === 'agent') return; // has all of them on the Training page
    let list;
    try { list = await api('/api/lessons'); } catch { return; } // the page is fine without it
    // The lessons in the visitor's language come first.
    const mine = (x) => (x.lang === ((window.I18N || {}).lang || 'en') ? 0 : x.lang ? 2 : 1);
    list = list.map((x, i) => [x, i]).sort((a, b) => mine(a[0]) - mine(b[0]) || a[1] - b[1]).map(([x]) => x);
    const open = list.filter((x) => x.link), locked = list.filter((x) => !x.link);
    if (!open.length) return;
    let now = open[0];
    const others = open.length > 1 ? open.slice(0, SHOWN) : [];
    const names = locked.slice(0, Math.max(0, SHOWN - others.length)), more = locked.length - names.length;
    sec.classList.add('fl');
    sec.setAttribute('aria-labelledby', 'flTitle');
    sec.innerHTML = `<div class="fl-top">
        <div class="fl-text"><h2 id="flTitle">Watch a lesson now, free</h2><p>${locked.length ? 'This is how we train our agents. The other lessons open when you become one.' : 'This is how we train our agents.'}</p>
          ${TN.user ? '' : '<div class="fl-acts"><a href="/register" class="btn go lg">Become an agent</a></div>'}</div>
        <div class="fl-play"></div></div>
      ${others.length + names.length ? `<ul class="fl-list">
        ${others.map((x) => `<li><button type="button" data-lesson="${x.id}">${icon('play')}<span><b>${esc(x.name)}</b><small>Free</small></span></button></li>`).join('')}
        ${names.map((x) => `<li><a href="/register">${icon('lock')}<span><b>${esc(x.name)}</b><small>For agents</small></span></a></li>`).join('')}</ul>` : ''}
      ${more > 0 && names.length ? `<p class="fl-more">${more === 1 ? '1 more lesson for agents' : `${more} more lessons for agents`}</p>` : ''}`;
    const box = $('.fl-play', sec);
    const mark = () => $$('[data-lesson]', sec).forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.lesson) === now.id));
    function cover() {
      const pic = TN.materialPic({ ...now, section: 'training' }); // its photo, or the picture YouTube has
      box.innerHTML = `<button type="button" ${/<img/.test(pic) ? `>${pic}` : `class="drawn">${COVER}`}<span class="fl-bar"><span class="fl-go">${icon('play')}</span><span class="fl-name">${esc(now.name)}</span></span></button>`;
      $('button', box).onclick = play;
    }
    // Nothing is loaded from YouTube or Vimeo, except a picture, until somebody presses play.
    function play() {
      box.innerHTML = TN.videoEmbed(now.link, now.name);
      const f = $('iframe', box), v = $('video', box);
      if (f) f.src += `${f.src.includes('?') ? '&' : '?'}autoplay=1`;
      if (v) v.play().catch(() => {});
      (f || v).focus({ preventScroll: true });
    }
    sec.addEventListener('click', (e) => {
      const b = e.target.closest('[data-lesson]');
      if (!b) return;
      now = open.find((x) => x.id === Number(b.dataset.lesson));
      mark(); play();
      box.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    mark(); cover();
    sec.hidden = false;
  };
})();
