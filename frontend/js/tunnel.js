/* The tunnel of products behind the big search on the home page (and, smaller, on the shop page).
   Each picture is the main photo of a real product, or its drawn picture (pictures.js), and opens its page.
   It stops when it is off screen, and stands still for people who ask their device for less motion. */
(function () {
  'use strict';
  TN.tunnel = async function tunnel(hero, { rings = 8, speed = 170 } = {}) {
    let products;
    try { ({ products } = await TN.loadProducts()); } catch { return; } // the page says why; the search still works
    if (!products.length) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const small = innerWidth < 700;
    if (small) rings = Math.min(rings, 5);
    const PER_RING = 6;
    const DEPTH = 375 * rings;
    const FRONT = 480; // how close a picture comes before it starts again at the far end

    // One image for each product: many tiles fly at once, so a drawn picture is a plain image here, without its movement.
    const tiles = TN.productPictures(products).map(([pic, bg]) => {
      const drawn = pic.startsWith('<svg') && pic.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="250" font-family="Figtree, Helvetica, Arial, sans-serif" font-weight="600"');
      return `<div class="media" style="background:${bg}">${drawn ? `<img src="data:image/svg+xml,${encodeURIComponent(drawn)}" alt="" decoding="async">` : pic.replace('loading="lazy"', 'decoding="async"')}</div>`;
    });

    const stage = document.createElement('div');
    stage.className = 'tunnel';
    stage.setAttribute('aria-hidden', 'true'); // the same products are in the list below, in reading order
    let cards = [];
    for (let r = 0; r < rings; r++) {
      for (let j = 0; j < PER_RING; j++) {
        const at = (r * 5 + j) % products.length;
        const a = document.createElement('a');
        a.href = TN.productUrl(products[at]);
        a.tabIndex = -1;
        a.draggable = false;
        a.innerHTML = tiles[at];
        a.querySelector('img').onerror = () => { a.hidden = true; }; // a photo that was deleted or moved
        stage.append(a);
        cards.push({ a, angle: (j + (r % 2) * 0.5) * (360 / PER_RING), z: (r * DEPTH) / rings });
      }
    }
    hero.prepend(stage);

    let pos = 0, turn = 0, sx = 0, sy = 0, gx = 0, gy = 0, boost = 0, lastScroll = scrollY;
    function draw() {
      const radius = innerWidth < 700 ? 270 : 430;
      stage.style.transform = `rotateY(${(sx * 22).toFixed(2)}deg) rotateX(${(-sy * 22).toFixed(2)}deg) rotateZ(${turn.toFixed(2)}deg)`;
      for (const c of cards) {
        const z = ((c.z + pos) % DEPTH) - DEPTH + FRONT;
        const seen = Math.min(1, (z + DEPTH - FRONT) / 900) * Math.min(1, (FRONT + 20 - z) / 160);
        c.a.style.opacity = seen.toFixed(2);
        c.a.style.pointerEvents = seen < 0.3 ? 'none' : '';
        c.a.style.transform = `rotateZ(${c.angle}deg) translate3d(0,${-radius}px,${z.toFixed(1)}px) rotateX(-68deg) rotateZ(${(-c.angle - turn).toFixed(2)}deg)`; // the last turn keeps the photo the right way up
      }
    }
    draw();
    if (still) return;

    hero.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const b = hero.getBoundingClientRect();
      gx = (e.clientX - b.left) / b.width - 0.5;
      gy = (e.clientY - b.top) / b.height - 0.5;
    });
    hero.addEventListener('pointerleave', () => { gx = gy = 0; });
    addEventListener('scroll', () => { boost = Math.min(1500, Math.abs(scrollY - lastScroll) * 30); lastScroll = scrollY; }, { passive: true });

    let raf = 0, last = 0, frames = 0, spent = 0;
    function tick(now) {
      raf = requestAnimationFrame(tick);
      const gap = (now - (last || now)) / 1000;
      last = now;
      const d = Math.min(gap, 0.05);
      // A slow phone: after the first two seconds or so, keep only every second picture.
      if (gap && gap < 0.5 && frames < 60) {
        spent += gap;
        if (++frames === 60 && spent / 60 > 0.034) cards = cards.filter((c, i) => i % 2 === 0 || c.a.remove());
      }
      boost *= Math.exp(-3.7 * d);
      pos += (speed + boost) * d;
      turn += 2.2 * d;
      const ease = 1 - Math.exp(-3 * d);
      sx += (gx - sx) * ease;
      sy += (gy - sy) * ease;
      draw();
    }
    new IntersectionObserver(([e]) => {
      cancelAnimationFrame(raf);
      last = 0;
      if (e.isIntersecting) raf = requestAnimationFrame(tick);
    }).observe(hero);
  };
})();
