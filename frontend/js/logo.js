/* The SmartTime mark as separate pieces that fly together: an S in three parts and a gold T in two.
   It puts itself together once when the page opens, always completely.
   After that it gives a small jump while someone types. It rests when off screen, and does not move for people who
   ask their device for less motion. */
(function () {
  'use strict';
  const BOX = '46 -93 1330 1330'; // a square around the drawing, which is wider than it is tall
  const inBox = (x, y) => `${((x - 46) / 13.3).toFixed(2)}% ${((y + 93) / 13.3).toFixed(2)}%`;
  const piece = (color, d, [x, y], more) => ({ art: `<path d="${d}" ${color}/>`, origin: inBox(x, y), ...more });
  const INK = 'class="ink"', GOLD = 'fill="#e0ac4f"'; // the S is white on navy and navy on white (style.css)
  const PIECES = [ // the S in three parts, then the T in two
    piece(INK, 'M1101 57L990 212H525C405 212 320 290 320 390C320 465 375 521 450 521H690L640 684H395C240 684 131 563 131 410C131 214 296 57 490 57z', [400, 370], { x: -24, y: -20, turn: -14, depth: -1 }),
    piece(INK, 'M166 769H605L546 954H46z', [325, 860], { x: -30, y: 22, turn: 12, depth: 1 }),
    piece(INK, 'M1015 524C1085 535 1135 595 1135 680C1135 826 1006 948 871 954z', [1010, 740], { x: 30, y: 18, turn: 26, depth: 0 }),
    piece(GOLD, 'M781 440H977L767 1088H565z', [770, 760], { x: 6, y: 42, turn: -10, depth: 1, top: true }),
    piece(GOLD, 'M555 281H1150Q1165 281 1175 270L1190 257Q1198 250 1210 250H1375L1243 444H436z', [900, 350], { x: 34, y: -26, turn: 16, depth: 1, top: true }),
  ];

  TN.logoBuild = function logoBuild(box) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = `<div class="lb-turn">${PIECES.map((p) => `<svg viewBox="${BOX}" style="transform-origin:${p.origin}">${p.art}</svg>`).join('')}</div>`;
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
        const away = out + kick * 0.22;
        p.el.style.transform = `translate3d(${p.x * away}%, ${p.y * away}%, ${away * p.depth * 90 + (p.top ? 16 + kick * 30 : 0)}px) rotate(${p.turn * away}deg)`;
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
