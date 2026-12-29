/* The SmartTime mark as separate pieces that fly together: a clock ring in ten parts, and two hands.
   It puts itself together once when the page opens, always completely, and the hands open into the tick of the logo.
   After that it gives a small jump while someone types. It rests when off screen, and does not move for people who
   ask their device for less motion. */
(function () {
  'use strict';
  const RING = 10;
  const FROM = -10, TO = 292; // degrees, clockwise from 3 o'clock; the tick passes through the opening
  const point = (deg, r = 37.5) => [50 + r * Math.cos((deg * Math.PI) / 180), 50 + r * Math.sin((deg * Math.PI) / 180)];
  const at = (deg) => point(deg).map((n) => n.toFixed(2)).join(' ');
  const inBox = ([x, y]) => `${((x - 5) / 0.9).toFixed(2)}% ${((y - 5) / 0.9).toFixed(2)}%`; // the drawing is 90 wide and starts at 5
  const PIECES = []; // in the order they fall into place
  for (let i = 0; i < RING; i++) {
    const step = (TO - FROM) / RING;
    const a = FROM + i * step, b = a + step, mid = a + step / 2;
    const [cx, cy] = point(mid);
    const end = i === 0 ? a : i === RING - 1 ? b : null; // the two open ends are round
    PIECES.push({
      art: `<path d="M${at(a)}A37.5 37.5 0 0 1 ${at(i < RING - 1 ? b + 0.8 : b)}" fill="none" stroke="#fff" stroke-width="11"/>${end === null ? '' : `<circle cx="${point(end)[0]}" cy="${point(end)[1]}" r="5.5" fill="#fff"/>`}`,
      origin: inBox([cx, cy]), x: (cx - 50) * 0.32, y: (cy - 50) * 0.32, turn: i % 2 ? 13 : -11, depth: i % 3 - 1,
    });
  }
  const hand = (d) => `<path d="${d}" fill="none" stroke="#dca94f" stroke-width="12" stroke-linecap="round"/>`;
  const ELBOW = inBox([48.5, 62.5]); // where the two hands meet
  PIECES.push({ art: hand('M48.5 62.5L33 47'), origin: ELBOW, hand: true, small: 0.75, turn: 150 });
  PIECES.push({ art: hand('M48.5 62.5L87 20'), origin: ELBOW, hand: true, small: 0.42, turn: -70 });

  TN.logoBuild = function logoBuild(box) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = `<div class="lb-turn">${PIECES.map((p) => `<svg viewBox="5 5 90 90" style="transform-origin:${p.origin}">${p.art}</svg>`).join('')}</div>`;
    const turn = box.firstElementChild;
    const parts = [...turn.children].map((el, i) => ({ ...PIECES[i], el, at: still ? 1 : 0, speed: 0 }));
    let last = 0, kick = 0, spin = 0;
    let px = 0, py = 0, sx = 0, sy = 0; // pointer, and the same smoothed

    function draw(dt) {
      kick *= Math.exp(-dt * 5);
      spin *= Math.exp(-dt * 1.6);
      sx += (px - sx) * Math.min(1, dt * 5);
      sy += (py - sy) * Math.min(1, dt * 5);
      turn.style.transform = `rotateY(${sx * 16 - 8 + spin}deg) rotateX(${4 - sy * 12}deg)`;
      for (const p of parts) {
        if (!still) { p.speed += ((1 - p.at) * 46 - p.speed * 8.5) * dt; p.at += p.speed * dt; }
        const out = 1 - p.at;
        if (p.hand) {
          p.el.style.transform = `translate3d(${1.7 * out}%, ${-13.9 * out}%, ${16 + kick * 30}px) rotate(${p.turn * out}deg) scale(${1 - (1 - p.small) * out})`;
          continue;
        }
        const away = out + kick * 0.22;
        p.el.style.transform = `translate3d(${p.x * away}%, ${p.y * away}%, ${away * p.depth * 90}px) rotate(${p.turn * away}deg)`;
      }
    }
    draw(0);
    if (!still) {
      let visible = true;
      new IntersectionObserver((e) => { visible = e[e.length - 1].isIntersecting; }).observe(box);
      const loop = (ms) => {
        // Small steps, so that the pieces also arrive on time on a slow phone that shows few pictures a second.
        let left = last ? Math.min(1, (ms - last) / 1000) : 0;
        last = ms;
        for (; visible && left > 0; left -= 0.03) draw(Math.min(left, 0.03));
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { px = (e.clientX / innerWidth) * 2 - 1; py = (e.clientY / innerHeight) * 2 - 1; } }, { passive: true });
      document.addEventListener('input', () => { kick = 0.6; });
    }
    return { done() { spin = still ? 0 : 360; draw(0); } };
  };
})();
