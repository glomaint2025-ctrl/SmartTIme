/* Home page: a training lesson anybody can watch, before they sign up as an agent.
   The admin opens a lesson in Training ("Everyone can watch it on the home page"). Of the others the server sends the name only. */
(function () {
  'use strict';
  const { icon, esc, api, $, $$ } = TN;
  const SHOWN = 4; // names in the list; the rest are only counted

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
      box.innerHTML = `<button type="button">${TN.materialPic({ ...now, section: 'training' })}<span class="fl-go">${icon('play')}</span><span class="fl-name">${esc(now.name)}</span></button>`;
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
