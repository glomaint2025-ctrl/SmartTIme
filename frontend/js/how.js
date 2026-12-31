/* Home page > How it works: a phone that plays the five steps of an agent's first sale.
   The steps are in index.html; this draws the phone, plays it while it is on screen, and lets people tap a step. */
(function () {
  'use strict';
  const { icon, esc, money, $, $$ } = TN;
  const STEP_MS = 5600;
  // Example sale (Settings and each product hold the real numbers).
  const PRICE = 30000, RATE = 10, CODE = 'ST-SP-014';

  const at = (s) => `style="--d:${s}"`;
  const field = (label, value, s) => `<div class="hw-field"><small>${label}</small><b class="hw-type" ${at(s)}>${value}</b></div>`;
  const line = (title, note, s, pic = 'check') => `<div class="hw-line hw-in" ${at(s)}>${icon(pic, 'sm')}<div><b>${title}</b><small>${note}</small></div></div>`;
  const done = (text, s) => `<div class="hw-done hw-in" ${at(s)}>${icon('check', 'sm')}<span>${text}</span></div>`;
  const screens = () => [
    `<h3>Become an agent</h3>${field('Full name', 'Nimal Perera', .3)}${field('Mobile number', '077 123 4567', 1)}${field('District', 'Galle', 1.7)}
      <div class="hw-send" ${at(2.6)}>Send</div>${done('We got it. We will call you.', 3)}`,
    `<h3>Messages</h3><div class="hw-sms hw-in" ${at(.3)}><small>SMS</small><p>You are approved. Welcome to SmartTime.</p></div>
      <div class="hw-code hw-in" ${at(1.3)}><span>Your agent code</span><b>${CODE}</b></div>${done('You are ready to sell', 2.3)}`,
    `<div class="hw-msg me hw-in" ${at(.3)}><div class="hw-pic">${icon('globe')}</div><b>Website for a shop</b><span>${esc(money(PRICE))}</span><i>smarttime.lk/?ref=${CODE}</i></div>
      <div class="hw-msg hw-in" ${at(1.7)}>Is this for my shop?</div><div class="hw-msg me hw-in" ${at(2.6)}>Yes. We build it for you.</div><div class="hw-msg hw-in" ${at(3.6)}>Good, I will take it.</div>`,
    `<h3>Customer order</h3>${line('Ordered with your link', 'Website for a shop', .3)}${line('Paid by bank transfer', esc(money(PRICE)), 1.2, 'bank')}${line('Payment confirmed', 'By SmartTime', 2.1)}${line('Delivered', 'We tell the customer', 3)}`,
    `<h3>Wallet</h3><div class="hw-wallet"><span>Your commission</span><b id="hwSum"></b></div>${line('Website for a shop', `<span>${RATE}% of ${esc(money(PRICE))}</span>`, 1.6)}${line('Paid to your bank', 'On the payout day', 2.6, 'bank')}`,
  ];

  TN.howItWorks = function (sec) {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stage = $('.hw-stage', sec), steps = $$('.hw-steps button', sec), pause = $('#hwPause', sec);
    stage.innerHTML = `${[-150, 120, -80, 160].map((x, i) => `<span class="hw-coin" style="--d:${.4 + i * .25};--x:${x}px">Rs</span>`).join('')}
      <div class="hw-phone"><div class="hw-bar"><span>9:41</span><span>SmartTime</span></div>${screens().map((s, i) => `<div class="hw-screen ${i === 2 ? 'chat' : ''}">${s}</div>`).join('')}</div>`;
    const views = $$('.hw-screen', stage), sum = $('#hwSum', stage), total = PRICE * RATE / 100;
    let step = 0, timer, playing = !calm, seen = false, run = 0;

    function countUp() {
      const id = ++run, from = performance.now() + 900;
      if (calm) { sum.textContent = money(total); return; }
      sum.textContent = money(0);
      const tick = (t) => {
        if (id !== run) return;
        const k = Math.max(0, Math.min(1, (t - from) / 900));
        sum.textContent = money(Math.round(total * (1 - (1 - k) ** 3)));
        if (k < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
    function arm() {
      clearTimeout(timer);
      sec.classList.remove('hw-play');
      const on = playing && seen && !document.hidden;
      if (on) { void sec.offsetWidth; sec.classList.add('hw-play'); timer = setTimeout(() => go((step + 1) % steps.length), STEP_MS); }
    }
    function go(i) {
      step = i; run++;
      stage.dataset.step = i;
      views.forEach((v, k) => { v.classList.toggle('on', k === i); v.classList.toggle('past', k < i); });
      steps.forEach((b, k) => { b.classList.toggle('on', k === i); b.classList.toggle('done', k < i); b.setAttribute('aria-expanded', k === i); });
      if (i === steps.length - 1) countUp();
      arm();
    }
    const label = () => { if (pause) pause.innerHTML = `${icon(playing ? 'pause' : 'play', 'sm')}<span>${playing ? 'Pause' : 'Play'}</span>`; };
    steps.forEach((b, k) => b.addEventListener('click', () => go(k)));
    if (pause) pause.addEventListener('click', () => { playing = !playing; label(); arm(); });
    document.addEventListener('visibilitychange', arm);
    // Every open step is as tall as the longest one, so the page below does not jump while it plays.
    const tallest = (sel) => `${Math.ceil(Math.max(...$$(sel, sec).map((e) => e.offsetHeight)))}px`;
    const fit = () => { sec.style.setProperty('--hw-text', tallest('.hw-text > span')); sec.style.setProperty('--hw-title', tallest('.hw-steps b')); };
    new ResizeObserver(fit).observe($('.hw-steps', sec));
    if (document.fonts) document.fonts.ready.then(fit);
    if ($('.acct-btn')) $('.hw-acts a', sec).hidden = true; // already an agent, or the admin
    label(); fit(); go(0);
    new IntersectionObserver(([e]) => {
      if (e.isIntersecting === seen) return;
      seen = e.isIntersecting;
      if (seen) go(step); else arm();
    }, { threshold: .25 }).observe(stage);

    // The menu: mark "How it works" while this part is on screen, and go there smoothly.
    const links = $$('a[href="/#how-it-works"]'), home = $$('.nav-links a[href="/"], .m-menu nav a[href="/"]');
    new IntersectionObserver(([e]) => {
      links.forEach((a) => a.classList.toggle('active', e.isIntersecting));
      home.forEach((a) => a.classList.toggle('active', !e.isIntersecting));
    }, { rootMargin: '-45% 0px -45% 0px' }).observe(sec);
    links.forEach((a) => a.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      history.replaceState(null, '', '#how-it-works');
      sec.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
      $('h2', sec).focus({ preventScroll: true });
    }));
    if (location.hash === '#how-it-works') sec.scrollIntoView({ behavior: 'instant' }); // the header was just added above it
  };
})();
