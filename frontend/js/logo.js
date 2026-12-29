/* The SmartTime mark as separate pieces that fly together.
   On a page with a form, the more fields are filled in, the more pieces are in place. Without a form (shop) it puts
   itself together once and gives a small jump while someone searches. It rests when off screen, and does not move for
   people who ask their device for less motion. */
(function () {
  'use strict';
  // colour, shape, where the piece waits (percent of the logo's size)
  const PIECES = [
    ['#e9eff8', 'M370 70L735 70L862 258L562 258L378 530L572 825L445 1005L400 1005L65 518z', -4, 3],
    ['#ffffff', 'M370 70L735 70L700 133L400 133z', -2, -10],
    ['#cdd8e8', 'M735 70L862 258L785 240L700 133z', 13, -5],
    ['#c3cfe1', 'M370 70L400 133L148 518L65 518z', -13, -4],
    ['#9fb0c9', 'M65 518L148 518L430 945L400 1005z', -13, 9],
    ['#cd9844', 'M675 385L943 385L1057 550L750 1005L455 1005L590 830L792 545L568 545z', 5, 4],
    ['#f4c46f', 'M675 385L943 385L918 447L700 447z', 8, -13],
    ['#e6b15a', 'M943 385L1057 550L980 552L918 447z', 14, -5],
    ['#a96c20', 'M1057 550L750 1005L718 942L980 552z', 13, 10],
    ['#8f5714', 'M750 1005L455 1005L520 942L718 942z', 5, 13],
    ['#b98232', 'M675 385L700 447L645 530L568 545z', -9, -9],
    ['#9a631b', 'M455 1005L520 942L590 830L572 825L445 1005z', -8, 13],
  ];
  const ORDER = [0, 5, 3, 8, 1, 9, 4, 7, 2, 6, 10, 11]; // the two big pieces are always there

  // form: true = follow the fields of the forms on the page.
  TN.logoBuild = function logoBuild(box, { form = false } = {}) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = `<div class="lb-turn">${PIECES.map(([c, d]) => `<svg viewBox="50 55 1022 965"><path d="${d}" fill="${c}" stroke="${c}" stroke-width="1.5" stroke-linejoin="round"/></svg>`).join('')}</div>`;
    const turn = box.firstElementChild;
    const parts = [...turn.children].map((el, i) => ({ el, i, x: PIECES[i][2], y: PIECES[i][3], big: i === 0 || i === 5, at: 0, speed: 0, to: 0 }));
    let time = 0, last = 0, kick = 0, spin = 0, finished = false;
    let px = 0, py = 0, sx = 0, sy = 0; // pointer, and the same smoothed

    const filled = (f) => { if (f.value) return true; try { return f.matches(':autofill'); } catch { return false; } };
    function count() {
      let n = PIECES.length;
      if (form && !finished) {
        const fields = TN.$$('form input, form select').filter((f) => f.offsetParent);
        if (fields.length) n = 2 + Math.round((fields.filter(filled).length / fields.length) * (PIECES.length - 2));
      }
      ORDER.forEach((p, i) => { parts[p].to = i < n ? 1 : 0; });
    }
    function draw(dt) {
      time += dt;
      kick *= Math.exp(-dt * 5);
      spin *= Math.exp(-dt * 1.6);
      sx += (px - sx) * Math.min(1, dt * 5);
      sy += (py - sy) * Math.min(1, dt * 5);
      turn.style.transform = `rotateY(${sx * 16 - 8 + spin}deg) rotateX(${4 - sy * 12}deg)`;
      for (const p of parts) {
        if (still) p.at = p.to;
        else { p.speed += ((p.to - p.at) * 46 - p.speed * 8.5) * dt; p.at += p.speed * dt; }
        const out = 1 - p.at + kick * 0.16;
        const drift = still ? 0 : Math.sin(time * 0.8 + p.i * 1.7) * (1 - p.to) * 1.6;
        p.el.style.transform = `translate3d(${p.x * out}%, ${p.y * out + drift}%, ${(p.big ? 0 : 14) + out * (p.i % 3 - 1) * 90}px) rotate(${out * (p.i % 2 ? 13 : -11)}deg)`;
      }
    }
    count();
    draw(0);
    if (still) {
      if (form) setInterval(() => { count(); draw(0); }, 600);
    } else {
      let visible = true, frames = 0;
      new IntersectionObserver((e) => { visible = e[e.length - 1].isIntersecting; }).observe(box);
      const loop = (ms) => {
        const dt = Math.max(0, Math.min(0.04, (ms - last) / 1000));
        last = ms;
        if (visible) {
          // Looking again now and then also catches passwords the browser fills in by itself.
          if (frames++ % 20 === 0) count();
          draw(dt);
        }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { px = (e.clientX / innerWidth) * 2 - 1; py = (e.clientY / innerHeight) * 2 - 1; } }, { passive: true });
      document.addEventListener('input', () => { kick = 0.6; count(); });
    }
    return { done() { finished = true; spin = still ? 0 : 360; count(); draw(0); } };
  };
})();
