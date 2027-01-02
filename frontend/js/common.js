/* Shared helpers for every page: icons, API, money, buying, theme, toasts, modals, store chrome. */
(function () {
  'use strict';

  // ---------------------------------------------------------------- icons
  const P = {
    phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
    laptop: '<rect x="4" y="4" width="16" height="11" rx="2"/><path d="M2 19h20"/>',
    headphones: '<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="3" y="14" width="5" height="7" rx="2"/><rect x="16" y="14" width="5" height="7" rx="2"/>',
    watch: '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 6l1-4h4l1 4M9 18l1 4h4l1-4M12 9.5v3l1.5 1"/>',
    gamepad: '<path d="M6 8h12a4 4 0 0 1 4 4v1a4 4 0 0 1-7 2.6l-.6-.6H9.6l-.6.6A4 4 0 0 1 2 13v-1a4 4 0 0 1 4-4z"/><path d="M7 10.5v3M5.5 12h3"/><circle cx="16" cy="11" r=".9"/><circle cx="18" cy="13.2" r=".9"/>',
    plug: '<path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5"/>',
    camera: '<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>',
    tv: '<rect x="2" y="5" width="20" height="13" rx="2"/><path d="M8 21h8"/>',
    tablet: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M11 18h2"/>',
    box: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/>',
    bag: '<path d="M5.5 7h13l1 13.5h-15L5.5 7z"/><path d="M9 9.5V7a3 3 0 0 1 6 0v2.5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    truck: '<path d="M2 6h12v10H2zM14 9h4l3 3.5V16h-7"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"/><path d="m9 12 2 2 4-4"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"/>',
    check: '<path d="M5 12.5 10 17 19 7"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>',
    whatsapp: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7L4 20z"/><path d="M9.2 9c.2 2.8 3 5.6 5.8 5.8l1-1.6-1.9-.9-.9.9a5 5 0 0 1-2.4-2.4l.9-.9-.9-1.9L9.2 9z"/>',
    chart: '<path d="M3 20h18M6 16v-5M11 16V7M16 16v-8M21 16v-3"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
    wallet: '<path d="M4 7a2 2 0 0 1 2-2h12v3"/><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16 13.5h2"/>',
    settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8L3 12z"/><circle cx="7.5" cy="8.5" r="1.3"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    shrink: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
    arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>',
    chevronRight: '<path d="m9 6 6 6-6 6"/>',
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9z"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    alert: '<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10v4M18 10v4"/>',
    bank: '<path d="M3 10h18L12 4 3 10zM5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
    share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    file: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 12.5 9 5 9-5M3 17l9 5 9-5"/>',
    puzzle: '<path d="M10 5.5a2 2 0 1 1 4 0V7h4a1 1 0 0 1 1 1v4h-1.500a2 2 0 1 0 0 4H19v4a1 1 0 0 1-1 1h-4v-1.500a2 2 0 1 0-4 0V21H6a1 1 0 0 1-1-1v-4H3.500a2 2 0 1 1 0-4H5V8a1 1 0 0 1 1-1h4z"/>',
    cog: '<circle cx="12" cy="12" r="3"/><path d="m10.300 3-.5 2.400-1.700 1-2.300-.8-1.700 3 1.800 1.600v2l-1.800 1.600 1.700 3 2.300-.8 1.700 1 .5 2.400h3.400l.5-2.400 1.700-1 2.300.8 1.700-3-1.800-1.600v-2l1.800-1.600-1.700-3-2.300.8-1.700-1-.5-2.400z" transform="translate(0 .8)"/>',
    store: '<path d="M3 9l2-5h14l2 5M3 9h18M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12v8h14v-8"/>',
    percent: '<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17v4M17 19h4"/>',
    phoneCall: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    pin: '<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.7 1.7-1.7H16a5 5 0 0 0 5-5c0-4-4-7.2-9-7.2z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="15" cy="7.5" r="1.2"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
    cart: '<path d="M3 4h2l2.4 11h10.2L20 7H6"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="16" cy="19.5" r="1.3"/>',
    robot: '<rect x="4" y="8" width="16" height="11" rx="4"/><path d="M12 8V4.5M9 13v1.5M15 13v1.5M2 12v3M22 12v3"/><circle cx="12" cy="3.5" r="1"/>',
    megaphone: '<path d="M4 10v4h3l9 5V5l-9 5z"/><path d="M19 9.5c1.3 1.5 1.3 3.5 0 5M8 14.5 9.5 20"/>',
    briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M14.5 8.5l2 2"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    pause: '<path d="M9 6v12M15 6v12"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
    play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.7l-12-7.5A1 1 0 0 0 7 4.5z"/>',
    download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14h4"/>',
    send: '<path d="M4 12 20 4l-4 16-4-6-8-2z"/><path d="m12 14 8-10"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    trendUp: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    trendDown: '<path d="M3 7l6 6 4-4 8 8"/><path d="M15 17h6v-6"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z"/>',
  };
  function icon(name, cls) {
    return `<svg class="icon ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || P.box}</svg>`;
  }

  // ---------------------------------------------------------------- utils
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const LANG = window.I18N || { date: (d, opts) => d.toLocaleString('en-GB', opts), menu: () => '', row: () => '' }; // i18n.js; the admin panel is English only
  let CURRENCY = 'Rs.';
  const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
  const money = (n) => `${CURRENCY} ${num(n)}`;
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  function fmtDate(s, withTime) {
    if (!s) return '';
    const d = new Date(String(s).replace(' ', 'T'));
    if (isNaN(d)) return s;
    const opts = { day: 'numeric', month: 'short', year: 'numeric' };
    if (withTime) Object.assign(opts, { hour: 'numeric', minute: '2-digit' });
    return LANG.date(d, opts);
  }
  function timeAgo(s) {
    const d = new Date(String(s).replace(' ', 'T'));
    const sec = (Date.now() - d.getTime()) / 1000;
    if (sec < 60) return 'just now';
    if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
    if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
    if (sec < 86400 * 7) return `${Math.floor(sec / 86400)}d ago`;
    return fmtDate(s);
  }
  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  async function api(path, opts = {}) {
    const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
    // The server only accepts JSON for anything that changes data (blocks cross-site form posts), so DELETE sends {} too.
    const body = opts.body !== undefined ? opts.body : (init.method !== 'GET' ? {} : undefined);
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(path, init); } catch { throw new Error('Cannot reach the server. Check your connection.'); }
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // ---------------------------------------------------------------- theme
  // Every page is light, and turns dark when the phone or computer itself is set to dark. It changes at once, with no button.
  // Admin is always light with the navy menu, like the picture the owner chose.
  const darkDevice = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => darkDevice.matches && document.documentElement.dataset.app !== 'admin';
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', isDark() ? 'dark' : 'light');
    $$('.admin-app, .agent-app, .modal.dash').forEach((a) => a.classList.toggle('dashboard-dark', isDark()));
  }
  // A box in the dashboard's own colours.
  const dashModal = (el) => { el.classList.add('dash'); el.classList.toggle('dashboard-dark', isDark()); };
  try { localStorage.removeItem('theme'); } catch { /* storage is off */ } // the choice of the old button
  applyTheme();
  if (darkDevice.addEventListener) darkDevice.addEventListener('change', applyTheme); else darkDevice.addListener(applyTheme);
  // Colour theme chosen by the admin. Remembered locally so the next page load paints in it straight away.
  function applyPalette(p) {
    if (!p) return;
    document.documentElement.setAttribute('data-palette', p);
    store.set('palette', p);
  }

  // ---------------------------------------------------------------- motion
  // Cards and sections slide in as they scroll into view, and money amounts count up.
  // Nothing moves for visitors whose device asks for reduced motion.
  const REDUCED = !window.matchMedia || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const REVEAL_SEL = '.p-card, .how li, .cta-steps > div, .cat-card, .trust-item, .cta-band, .section-head, .bento > .tile, .plan-opt, .stat, .earn-hero, .dash-grid > *, .kpi, .panel';
  function countUp(root) {
    const els = root.matches && root.matches('.v, .amt, .kpi-val, [data-count]') ? [root] : [...root.querySelectorAll('.v, .amt, .kpi-val, [data-count]')];
    for (const el of els) {
      if (el.children.length) continue;
      const txt = el.textContent;
      const nums = txt.match(/\d[\d,]*(\.\d+)?/g);
      if (!nums || nums.length !== 1) continue;
      const target = Number(nums[0].replace(/,/g, ''));
      if (!(target >= 2)) continue;
      const [pre, post] = [txt.slice(0, txt.indexOf(nums[0])), txt.slice(txt.indexOf(nums[0]) + nums[0].length)];
      const dec = (nums[0].split('.')[1] || '').length;
      const t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / 900);
        const v = target * (1 - Math.pow(1 - k, 3));
        el.textContent = pre + v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + post;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }
  if (!REDUCED && 'IntersectionObserver' in window && 'MutationObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = e.target;
        io.unobserve(el);
        el.classList.add('in');
        countUp(el);
        // Hand the element back to its normal hover transitions once it has arrived.
        setTimeout(() => el.classList.remove('rv', 'in'), 950 + (parseInt(el.style.getPropertyValue('--rv-d'), 10) || 0));
      }
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.04 });
    const prep = (root) => {
      if (!root || root.nodeType !== 1) return;
      const els = root.matches(REVEAL_SEL) ? [root] : [];
      els.push(...root.querySelectorAll(REVEAL_SEL));
      for (const el of els) {
        if (el.dataset.rv) continue;
        el.dataset.rv = '1';
        const idx = el.parentElement ? [...el.parentElement.children].indexOf(el) : 0;
        el.style.setProperty('--rv-d', `${Math.min(Math.max(idx, 0), 7) * 55}ms`);
        el.classList.add('rv');
        io.observe(el);
      }
    };
    new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) prep(n); })
      .observe(document.documentElement, { childList: true, subtree: true });
    if (document.body) prep(document.body);
    document.addEventListener('DOMContentLoaded', () => prep(document.body));
  }

  // ---------------------------------------------------------------- toasts
  function toast(msg, type) {
    let box = $('.toasts');
    if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = 'toast' + (type === 'error' ? ' err' : '');
    t.innerHTML = icon(type === 'error' ? 'alert' : 'check') + `<span>${esc(msg)}</span>`;
    box.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 220); }, type === 'error' ? 4200 : 2600);
  }

  // ---------------------------------------------------------------- modal
  function modal({ title, body, foot, wide, onClose }) {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" tabindex="-1" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="btn icon-btn sm ghost" data-close aria-label="Close">${icon('x', 'sm')}</button></div>
      <div class="modal-body">${body || ''}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => back.classList.add('open'));
    const prevFocus = document.activeElement;
    // Phone keyboard: keep the whole window (title, form and buttons) in the part of the screen still in view.
    const vv = window.visualViewport;
    function fit() {
      if (vv.scale > 1.01) return; // zoomed in by hand
      const top = Math.max(0, vv.offsetTop), bottom = Math.max(0, back.offsetHeight - vv.height - top);
      back.style.setProperty('--vt', `${Math.round(top)}px`);
      back.style.setProperty('--vb', `${Math.round(bottom)}px`);
      const f = document.activeElement;
      if (bottom > 100 && f && f.matches('input, select, textarea') && back.contains(f)) f.scrollIntoView({ block: 'nearest' });
    }
    if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit(); }
    function close() {
      back.classList.remove('open');
      if (vv) { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); }
      document.removeEventListener('keydown', onKey);
      setTimeout(() => { back.remove(); if (!$('.modal-back')) document.body.style.overflow = ''; }, 200);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      if (onClose) onClose();
    }
    // Escape closes only the window on top (e.g. Edit over a profile).
    function onKey(e) { if (e.key === 'Escape' && [...document.querySelectorAll('.modal-back')].pop() === back) close(); }
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    $$('[data-close]', back).forEach((b) => b.addEventListener('click', close));
    // On touch screens do not jump into the first box: the keyboard would cover half the window.
    setTimeout(() => {
      if (back.contains(document.activeElement)) return;
      const f = matchMedia('(pointer: coarse)').matches ? $('.modal', back) : $('input:not([type=hidden]), select, textarea', back);
      if (f) f.focus({ preventScroll: true });
    }, 60);
    return { el: back, body: $('.modal-body', back), close };
  }
  function confirmBox(message, { title = 'Are you sure?', okText = 'Confirm', danger = false } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const m = modal({
        title,
        body: `<p style="margin:0">${esc(message)}</p>`,
        foot: `<button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okText)}</button>`,
        onClose: () => { if (!done) resolve(false); },
      });
      $('[data-ok]', m.el).addEventListener('click', () => { done = true; resolve(true); m.close(); });
    });
  }
  function setBusy(btn, busy, label) {
    if (!btn) return;
    if (busy) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spin"></span>${label ? esc(label) : ''}`; }
    else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ } ta.remove();
    }
    toast('Copied to clipboard');
  }

  // ---------------------------------------------------------------- referral (agent code)
  const REF_DAYS = 30;
  function getRef() {
    const r = store.get('ref', null);
    if (!r || !r.code) return null;
    if (Date.now() - (r.at || 0) > REF_DAYS * 86400000) { store.del('ref'); return null; }
    return r;
  }
  async function captureRef() {
    const code = new URLSearchParams(location.search).get('ref');
    if (!code) return;
    try {
      const a = await api(`/api/ref/${encodeURIComponent(code)}`);
      store.set('ref', { code: a.code, name: a.name, at: Date.now() });
      return a;
    } catch { /* unknown code: ignore */ }
  }
  function clearRef() { store.del('ref'); }
  const refQuery = () => { const r = getRef(); return r ? `ref=${encodeURIComponent(r.code)}` : ''; };

  // ---------------------------------------------------------------- the shop a customer came from (/?shop=ST001)
  // The server remembers the shop with a cookie. Only its name is kept here, so the line on top of the page is there at once.
  const shopHint = () => { const s = store.get('shop', null); return s && s.shop && Date.now() - (s.at || 0) < REF_DAYS * 86400000 ? s : null; };
  const shopLine = (s) => (s ? `<div class="agent-strip shop-strip"><div class="wrap">${icon('store', 'sm')}<span>Your shop: <b>${esc(s.shop)}</b>, ${esc(s.city)}</span><span class="badge ok">Approved dealer</span><span class="spacer"></span><button type="button" data-clear-shop>Remove</button></div></div>` : '');
  const shopGone = () => `<div class="agent-strip shop-strip gone" role="status"><div class="wrap">${icon('info', 'sm')}<span>This shop code does not work now. You can still see all products.</span><span class="spacer"></span><a href="/dealers">Find a dealer shop</a></div></div>`;
  function showShop(s, gone = false) {
    if (s) store.set('shop', { shop: s.shop, city: s.city, ref: s.ref || '', at: Date.now() }); else store.del('shop');
    const box = $('#shopLine');
    if (box) box.innerHTML = gone ? shopGone() : shopLine(s);
    document.dispatchEvent(new Event('tn:shop')); // the checkout asks for an agent only when no shop sells
  }
  // A WhatsApp button of the store, used by somebody who came with the link of a shop: the message says which shop, with a short number, and the tap is counted once.
  // product = its id, or 0 for the button at the bottom of the page.
  function shopWa(url, product) {
    const s = shopHint();
    if (!s || !s.ref || !/^https:\/\/wa\.me\/\d/.test(url)) return url;
    fetch('/api/shop/whatsapp', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ product_id: product || 0 }) }).catch(() => {});
    const u = new URL(url);
    u.searchParams.set('text', `${u.searchParams.get('text') || 'Hi'}\n(Shop: ${s.shop}, ${s.ref})`);
    return u.href.replace(/\+/g, '%20');
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-wa]');
    if (!a) return;
    if (!a.dataset.url) a.dataset.url = a.href;
    a.href = shopWa(a.dataset.url, Number(a.dataset.wa));
  }, true);
  async function checkShop() {
    const u = new URL(location.href);
    const code = u.searchParams.get('shop');
    try {
      if (!code) { if (shopHint()) { const r = await api('/api/shop'); showShop(r.shop, !r.shop); } return; }
      u.searchParams.delete('shop');
      history.replaceState(history.state, '', u);
      const r = await api('/api/shop', { method: 'POST', body: { code } });
      if (!r.ask) return showShop(r.shop, r.gone);
      // Another shop was chosen before: the customer decides.
      const m = modal({ title: 'Change your shop?', body: `<p>You came from <b>${esc(r.now.shop)}</b>, ${esc(r.now.city)}. Do you want to change to <b>${esc(r.shop.shop)}</b>, ${esc(r.shop.city)}?</p>`,
        foot: `<button type="button" class="btn ghost" data-close>Keep ${esc(r.now.shop)}</button><button type="button" class="btn primary" id="shopYes">Change</button>` });
      showShop(r.now);
      $('#shopYes', m.el).onclick = async () => {
        try { const x = await api('/api/shop', { method: 'POST', body: { code, change: true } }); showShop(x.shop, x.gone); m.close(); } catch (ex) { toast(ex.message, 'error'); }
      };
    } catch (ex) { if (code) toast(ex.message, 'error'); }
  }

  // ---------------------------------------------------------------- buying
  // There is no cart: "Buy now" remembers one plan and opens the checkout. [{ plan_id, qty }]
  const Buying = {
    items() { return store.get('buying', []).filter((i) => i && i.plan_id && i.qty > 0); },
    clear() { store.del('buying'); },
  };
  function buyNow(planId, qty = 1) { store.set('buying', [{ plan_id: planId, qty }]); location.href = '/checkout'; }
  // Most a customer can buy of one plan in one order.
  function maxQty(product, plan) {
    if (product.type === 'website') return 1;
    return plan.available === null || plan.available === undefined ? 10 : Math.min(10, plan.available);
  }

  // ---------------------------------------------------------------- shared data
  let settingsP = null;
  function loadSettings() {
    if (!settingsP) settingsP = api('/api/settings').then((s) => { CURRENCY = s.currency || 'Rs.'; TN.settings = s; applyPalette(s.palette); return s; });
    return settingsP;
  }
  // Customers order first and pay within some days (Settings, Days to pay).
  const payDays = () => (TN.settings && TN.settings.pay_days) || 3;
  const payLater = () => `${icon('clock', 'sm')}<span><b>Order now, pay later.</b> <span>You have ${payDays()} days to pay after you order.</span></span>`;
  // One badge for an order that is not paid: how many days are left.
  const payBadge = (o) => (o.pay_left === null || o.pay_left === undefined ? '' : o.pay_left < 0 ? '<span class="badge bad">Payment is late</span>'
    : `<span class="badge ${o.pay_left < 2 ? 'warn' : ''}">${o.pay_left === 0 ? 'Last day to pay' : o.pay_left === 1 ? '1 day left to pay' : `${o.pay_left} days left to pay`}</span>`);
  let meP = null;
  function loadMe() {
    if (!meP) meP = api('/api/auth/me').then((r) => { TN.user = r.user; return r.user; }).catch(() => null);
    return meP;
  }
  let categoriesP = null;
  function loadCategories() { if (!categoriesP) categoriesP = api('/api/categories'); return categoriesP; }
  let productsP = null;
  // A product with the Sinhala or Tamil texts typed in admin; anything not typed stays in English.
  function inMyLanguage(p) {
    const w = (p.words && p.words[LANG.lang]) || null;
    if (!w) return p;
    const out = { ...p, ...w, find: p.tagline }; // find: the English line, so searching in English still works
    if (!p.requirements_prompt) out.requirements_prompt = '';
    return out;
  }
  function loadProducts(force) {
    if (!productsP || force) {
      const q = refQuery();
      productsP = api('/api/products' + (q ? `?${q}` : '')).then((r) => {
        r.products = r.products.map(inMyLanguage);
        TN.productMap = new Map(r.products.map((p) => [p.id, p]));
        TN.planMap = new Map();
        for (const p of r.products) for (const pl of p.plans) TN.planMap.set(pl.id, { product: p, plan: pl });
        TN.pricingAgent = r.agent;
        return r;
      });
    }
    return productsP;
  }

  // ---------------------------------------------------------------- product UI
  // The names of the three agent levels, the same as ROLE_NAME in backend/server.js. More than one: add an "s".
  const LEVEL_NAME = { 1: 'Business Development Manager', 2: 'Team Leader', 3: 'Sales Partner' };
  const TYPE_LABEL = { software: 'Software', website: 'Website', digital: 'Download' };
  const TYPE_ICON = { software: 'key', website: 'globe', digital: 'download' };
  // ---- product cover art (used until the admin uploads a real photo)
  const ART_HUES = ['violet', 'blue', 'teal', 'green', 'amber', 'orange', 'rose', 'slate'];
  const GENERIC = new Set(['pro', 'premium', 'personal', 'plus', 'pack', 'the', 'and', 'for']);
  function hashStr(s) { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
  // Two-letter badge from the product name: "Adobe Photoshop" -> "Ph", "CapCut Pro" -> "CC", "Online Store Website" -> "OS".
  function monogram(name, brand) {
    const all = String(name || '').split(/\s+/).filter(Boolean);
    const strip = (ws) => ws.filter((w) => !GENERIC.has(w.toLowerCase()));
    // Drop a leading brand ("Adobe Photoshop" -> "Photoshop"), but keep it when it is the product ("Canva Pro" -> "Canva").
    const noBrand = brand && all.length > 1 && all[0].toLowerCase() === String(brand).toLowerCase() ? all.slice(1) : all;
    let words = strip(noBrand);
    if (!words.length) words = strip(all);
    if (!words.length) words = all;
    if (!words.length) return '?';
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    const w = words[0];
    if (/^\d+$/.test(w)) return w.slice(0, 3);
    const caps = w.match(/[A-Z]/g) || [];
    if (caps.length >= 2) return caps.slice(0, 2).join('');
    const second = (w[1] || '').toLowerCase();
    // A lowercase "l" next to a capital "I" reads as "II", so use capitals there.
    return w[0].toUpperCase() + (second === 'l' ? 'L' : second);
  }
  // Product picture: first photo, or cover art with the product's own colour, badge and a category watermark.
  function media(p, extraCls) {
    const img = (p.images && p.images[0]) || p.image;
    const name = p.name || p.product_name || '';
    if (img) return `<div class="media ${extraCls || ''}"><img src="${esc(img)}" alt="${esc(name)}" loading="lazy"></div>`;
    const ic = p.category_icon || p.icon || 'box';
    const hue = ART_HUES[hashStr(name) % ART_HUES.length];
    return `<div class="media gen art art-${hue} ${extraCls || ''}" role="img" aria-label="${esc(name)}">
      <span class="art-mark" aria-hidden="true">${icon(ic)}</span><span class="art-badge" aria-hidden="true">${esc(monogram(name, p.brand))}</span></div>`;
  }
  // Biggest discount among a product's plans (or for a single plan).
  function discountPct(p) {
    const list = p.plans || [p];
    let best = 0;
    for (const pl of list) if (pl.compare_price && pl.compare_price > pl.price) best = Math.max(best, Math.round((1 - pl.price / pl.compare_price) * 100));
    return best;
  }
  function stockNote(p) {
    if (!p.in_stock) return '<span class="stock-note out">Sold out</span>';
    return '';
  }
  function productUrl(p) { return `/product?id=${p.id}`; }
  // The plan a card starts on: the first one that can be bought.
  const canBuy = (x) => x.billing !== 'ask' && (x.available === null || x.available > 0);
  function firstPlan(p) { return p.plans.find(canBuy) || p.plans.find((x) => x.billing === 'ask') || p.plans[0]; }
  // "3 Months" -> 3, "1 Year" -> 12. Anything else (a name the admin made up, days, weeks) -> 0.
  function planMonths(name) {
    const m = /^\s*(\d+)\s*(month|year)s?\s*$/i.exec(name || '');
    return m ? Number(m[1]) * (m[2].toLowerCase() === 'year' ? 12 : 1) : 0;
  }
  const isLength = (name) => /^\s*(\d+\s*(day|week|month|year)s?|lifetime)\s*$/i.test(name || '');
  // "Rs. 1,242 / month" for plans longer than a month.
  function perMonth(plan) {
    if (plan.billing === 'month' || plan.billing === 'year') return `<span class="per">every ${plan.billing}</span>`;
    const n = planMonths(plan.name); return n > 1 ? `<span class="per">${money(Math.round(plan.price / n))} / month</span>` : '';
  }
  // A plan paid every month or year can have a setup fee, paid once with the first payment.
  const setupNote = (plan) => (plan.setup_fee ? `+ ${money(plan.setup_fee)} setup fee, one time` : '');
  const ASK_PRICE = 'Price on request';
  function cardPrice(plan) {
    if (plan.billing === 'ask') return `<span class="price ask">${ASK_PRICE}</span>`;
    const off = discountPct(plan);
    return `<span class="price">${money(plan.price)}</span>${off ? `<span class="was"><s>${money(plan.compare_price)}</s><span class="off">-${off}%</span></span>` : ''}${perMonth(plan)}${plan.setup_fee ? `<span class="per">${setupNote(plan)}</span>` : ''}`;
  }
  function cardButton(p, plan) {
    if (plan.billing === 'ask') return `<a class="btn go" href="${productUrl(p)}" data-card-go aria-label="Ask about ${esc(p.name)}">Ask us</a>`;
    return p.in_stock ? `<button class="btn go" data-card-go data-buy="${plan.id}" aria-label="Buy ${esc(p.name)} now">Buy now</button>` : '<button class="btn" disabled>Sold out</button>';
  }
  // The cards of the shop. A product without a photo gets its moving picture (pictures.js).
  function productCards(list) {
    const pics = TN.productPictures(list);
    return list.map((p, i) => productCard(p, pics[i])).join('');
  }
  function productCard(p, [pic, bg]) {
    const plan = firstPlan(p);
    const tags = p.video ? `<span class="badge dark">${icon('play', 'sm')}Video</span>` : '';
    const sold = (x) => x.billing !== 'ask' && x.available !== null && x.available <= 0;
    // Up to four lengths are shown as buttons. Longer lists, or longer names, use a drop-down.
    const buttons = p.plans.length <= 4 && p.plans.every((x) => isLength(x.name));
    const plans = p.plans.length < 2 ? `<span class="p-plan">${esc(plan.name)}</span>`
      : buttons ? `<div class="p-dur" role="group" aria-label="How long, for ${esc(p.name)}">${p.plans.map((x) =>
        `<button type="button" data-card-pick="${x.id}" aria-pressed="${x === plan}" ${sold(x) ? 'disabled' : ''}>${esc(x.name)}</button>`).join('')}</div>`
        : `<select class="select" data-card-plan aria-label="Plan for ${esc(p.name)}">${p.plans.map((x) =>
          `<option value="${x.id}" ${x === plan ? 'selected' : ''} ${sold(x) ? 'disabled' : ''}>${esc(x.name)}${sold(x) ? ' (sold out)' : ''}</option>`).join('')}</select>`;
    return `<article class="p-card" data-card>
      <a href="${productUrl(p)}" tabindex="-1" aria-hidden="true"><div class="media ${pic.startsWith('<img') ? '' : 'pic'}" style="--bg:${bg}">${pic}</div></a>
      <div class="tags">${tags}</div>
      <div class="p-body">
        <a href="${productUrl(p)}" class="p-name">${esc(p.name)}</a>
        ${p.tagline ? `<span class="p-tag">${esc(p.tagline)}</span>` : ''}
        <div class="p-buy">${plans}<div class="p-foot"><div class="p-price" data-card-price>${cardPrice(plan)}</div>
          ${cardButton(p, plan)}</div></div>
      </div>
    </article>`;
  }
  // Choosing another plan on a card changes its price and what the button buys.
  function pickCardPlan(el, planId) {
    const hit = TN.planMap && TN.planMap.get(Number(planId));
    if (!hit) return;
    const card = el.closest('[data-card]');
    const price = card.querySelector('[data-card-price]');
    price.innerHTML = cardPrice(hit.plan);
    if (!REDUCED) price.animate([{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'ease-out' });
    card.querySelectorAll('[data-card-pick]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
    const btn = card.querySelector('[data-card-go]');
    if (btn) btn.outerHTML = cardButton(hit.product, hit.plan);
  }
  document.addEventListener('change', (e) => { const s = e.target.closest('[data-card-plan]'); if (s) pickCardPlan(s, s.value); });
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-card-pick]'); if (b) pickCardPlan(b, b.dataset.cardPick); });
  // Turn a YouTube / Vimeo / MP4 link into an embeddable player.
  // autoplay: starts muted and loops (browsers only allow muted autoplay); viewers can turn the sound on.
  const YOUTUBE = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\/?\?(?:[^#\s]*&)?v=|shorts\/|embed\/(?!videoseries)|live\/)|youtu\.be\/)([\w-]{6,})/i; // one video, not a playlist or a channel; the same as in backend/server.js
  const VIMEO = /^https:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d+)/i;
  function videoEmbed(url, title, { autoplay = false, controls = true } = {}) {
    if (!url) return '';
    const t = esc(title || 'Video');
    let m = YOUTUBE.exec(url);
    if (m) {
      const id = esc(m[1]);
      const auto = autoplay ? `&autoplay=1&mute=1&loop=1&playlist=${id}&playsinline=1` : '';
      return `<iframe src="https://www.youtube-nocookie.com/embed/${id}?rel=0${auto}" title="${t}" allow="autoplay; accelerometer; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    }
    m = VIMEO.exec(url);
    if (m) {
      const auto = autoplay ? '?autoplay=1&muted=1&loop=1' : '';
      return `<iframe src="https://player.vimeo.com/video/${esc(m[1])}${auto}" title="${t}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>`;
    }
    return autoplay
      ? `<video src="${esc(url)}" ${controls ? 'controls' : ''} playsinline autoplay muted loop preload="auto" aria-label="${t}"></video>`
      : `<video src="${esc(url)}" controls playsinline preload="metadata" aria-label="${t}"></video>`;
  }
  // Training lessons and marketing files: does the link play on the page, and the picture of an item (its photo, the video's, or an icon).
  const isVideo = (url) => YOUTUBE.test(url || '') || VIMEO.test(url || '') || /\.(mp4|webm)(\?|$)/i.test(url || '');
  function materialPic(m) {
    const yt = YOUTUBE.exec(m.link || '');
    const src = m.image || (yt ? `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg` : '');
    const mp4 = !src && /\.(mp4|webm)(\?|$)/i.test(m.link || '');
    return `<span class="mt-pic">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : mp4 ? `<video src="${esc(m.link)}#t=0.5" muted playsinline preload="metadata"></video>` : icon(isVideo(m.link) ? 'play' : m.section === 'training' ? 'book' : 'image')}${(src || mp4) && isVideo(m.link) ? `<i>${icon('play', 'sm')}</i>` : ''}</span>`;
  }
  function skeletonCards(n) {
    return Array.from({ length: n }, () => `<div class="p-card"><div class="skel" style="aspect-ratio:4/3;border-radius:18px"></div>
      <div class="p-body"><div class="skel" style="height:12px;width:40%"></div><div class="skel" style="height:16px;width:90%;margin-top:6px"></div>
      <div class="skel" style="height:20px;width:50%;margin-top:14px"></div></div></div>`).join('');
  }
  // "Buy now" on any product card.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-buy]');
    if (b) { e.preventDefault(); buyNow(Number(b.dataset.buy)); }
  });

  // ---------------------------------------------------------------- store chrome
  function storeHeader(active, s, user) {
    // Customers never sign in, so there is no "Sign in" here. Agents sign in from the footer or "Become an agent".
    const acct = !user ? null : user.role === 'agent' ? { href: '/agent', label: 'Dashboard' } : user.role === 'dealer' ? { href: '/dealer', label: 'My shop' } : { href: '/admin', label: 'Admin' };
    const link = (href, label, key) => `<a href="${href}" class="${active === key || (active === 'product' && key === 'shop') ? 'active' : ''}">${label}</a>`;
    const links = link('/', 'Home', 'home') + link('/#how-it-works', 'How it works', 'how') + link('/products', 'Products', 'shop') + link('/track', 'My orders', 'track') + link('/register', 'Become an agent', 'agent');
    return `<header class="site-header" id="siteHeader"><div class="wrap">
      <a href="/" class="logo" aria-label="${esc(s.store_name)} home"><span class="gn"><i class="gn-mark"></i><span class="gn-word">SmartTime</span></span></a>
      <nav class="nav-links" aria-label="Main">${links}</nav>
      <form class="header-search" action="/products" role="search"><div class="input-group">${icon('search', 'sm')}
        <input class="input" type="search" name="q" placeholder="Search software, websites..." aria-label="Search products"></div></form>
      <div class="header-actions">
        ${LANG.menu()}
        ${acct ? `<a href="${acct.href}" class="btn sm ghost acct-btn">${icon('user', 'sm')}${acct.label}</a>` : '<a href="/register" class="btn sm brand join-btn">Become an agent</a>'}
        <details class="m-menu"><summary aria-label="Menu">${icon('menu')}${icon('x')}</summary>
          <div><nav aria-label="Menu">${links}${link('/dealers', 'Find a dealer shop', 'dealers')}</nav>${LANG.row()}</div></details>
      </div>
    </div></header>`;
  }
  function agentStrip(user) {
    if (user && user.role === 'agent' && user.status === 'active') {
      return `<div class="agent-strip"><div class="wrap">${icon('bolt', 'sm')}<span>Agent mode: orders you place here are credited to you (${esc(user.agent_code)}).</span><span class="spacer"></span><a href="/agent" style="text-decoration:underline">Dashboard</a></div></div>`;
    }
    const r = getRef();
    if (r) {
      return `<div class="agent-strip"><div class="wrap">${icon('user', 'sm')}<span>Buying with agent <b>${esc(r.name)}</b></span><span class="spacer"></span><button data-clear-ref>Remove</button></div></div>`;
    }
    return '';
  }
  // "Contact us" in the footer. Everything comes from Admin -> Settings, and what is empty is left out.
  function footerContact(s) {
    const phones = [...new Set([s.contact_phone, s.hotline].filter(Boolean))];
    const address = String(s.address || '').split('\n').map((x) => x.trim()).filter(Boolean).join(' ');
    if (!phones.length && !s.whatsapp && !address) return '';
    return `<div class="f-contact" id="contact"><h4>Contact us</h4>${s.company ? `<p>${esc(s.company)}</p>` : ''}
        ${phones.map((p) => `<a href="tel:${esc(p.replace(/[^\d+]/g, ''))}">${icon('phoneCall', 'sm')}<span>${esc(p)}</span></a>`).join('')}
        ${s.whatsapp ? `<a data-wa="0" href="https://wa.me/${esc(s.whatsapp)}" target="_blank" rel="noopener">${icon('whatsapp', 'sm')}<span>WhatsApp us</span></a>` : ''}
        ${address ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}" target="_blank" rel="noopener">${icon('pin', 'sm')}<span>${esc(address)}</span></a>` : ''}</div>`;
  }
  function storeFooter(s) {
    return `<footer class="site-footer" id="site-footer"><div class="wrap"><div class="cols">
      <div><a href="/" class="logo" aria-label="${esc(s.store_name)} home" style="margin-bottom:12px"><span class="gn"><i class="gn-mark"></i><span class="gn-word">SmartTime</span></span></a>
        <p style="max-width:34ch">${esc(s.tagline)}</p></div>
      <div><h4>Products</h4><a href="/products">All products</a><a href="/products?type=software">Software</a><a href="/products?type=website">Websites</a><a href="/products?type=digital">Downloads</a></div>
      <div><h4>Help</h4><a href="/track">My orders</a><a href="/dealers">Find a dealer shop</a><a href="/terms">Terms</a><a href="/privacy">Privacy Policy</a></div>
      <div><h4>Agents</h4><a href="/#how-it-works">How it works</a><a href="/register">Become an agent</a><a href="/login">Agent sign in</a></div>
      <div><h4>Dealer shops</h4><a href="/register?shop=1">Become a dealer shop</a><a href="/dealer">Dealer sign in</a></div>
      ${footerContact(s)}
    </div><p class="small foot-end"><span>&copy; ${new Date().getFullYear()} ${esc(s.store_name)}. All prices in ${esc(String(s.currency).replace(/\.$/, ''))}.</span></p></div></footer>`;
  }
  function orderTotals(lines) {
    const setup = lines.reduce((t, l) => t + (l.plan.setup_fee || 0), 0);
    return { setup, total: lines.reduce((t, l) => t + l.plan.price * l.qty, setup) };
  }
  // [{ p, plan, qty }] being bought, skipping plans that no longer exist.
  function orderLines() {
    const map = TN.planMap || new Map();
    return Buying.items().map((i) => { const hit = map.get(i.plan_id); return hit && hit.plan.billing !== 'ask' && { p: hit.product, plan: hit.plan, qty: i.qty }; }).filter(Boolean);
  }

  // ---------------------------------------------------------------- "I am not a robot" (Cloudflare Turnstile)
  // Draws the check in the box and returns { token(), reset() }. Each tick works for one request, so reset() after a failed one.
  // token() is '' while the store has not set the check up, and throws when the person still has to do it.
  async function robot(box) {
    const key = await loadSettings().then((s) => s.robot_key).catch(() => '');
    if (!key) return { token: () => '', reset() {} };
    box.classList.add('robot');
    let id = null;
    const broken = () => { box.innerHTML = '<p class="form-error">The robot check could not load. Refresh the page or try another browser.</p>'; };
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.onerror = broken;
    s.onload = () => {
      if (!window.turnstile) { broken(); return; }
      const dark = isDark();
      id = window.turnstile.render(box, { sitekey: key, theme: dark ? 'dark' : 'light', size: box.clientWidth < 300 ? 'compact' : 'flexible' });
    };
    document.head.append(s);
    return {
      token() { const t = id && window.turnstile.getResponse(id); if (!t) throw new Error('Please confirm that you are not a robot'); return t; },
      reset() { if (id) window.turnstile.reset(id); },
    };
  }
  // The tick under the sign-up and checkout forms.
  const agreeBox = () => '<label class="check agree"><input type="checkbox" name="agree"> <span>I agree to the <a href="/terms" target="_blank">Terms</a> and the <a href="/privacy" target="_blank">Privacy Policy</a>.</span></label>';

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-clear-ref]')) { clearRef(); location.reload(); }
    if (t.closest('[data-clear-shop]')) api('/api/shop', { method: 'DELETE', body: {} }).then(() => showShop(null), (ex) => toast(ex.message, 'error'));
  });
  async function mountStore(active) {
    // Everything the page needs is asked for at the same time. Only the prices wait for the agent code in the link.
    const [, settingsResult, user] = await Promise.all([
      captureRef().then(() => { if (active !== 'track') { loadProducts().catch(() => {}); if (active) loadCategories().catch(() => {}); } }),
      loadSettings().then((settings) => ({ settings }), (error) => ({ error })),
      loadMe(),
    ]);
    const settingsError = settingsResult.error;
    const s = settingsResult.settings || {
      store_name: 'SmartTime',
      tagline: 'Your Network. Your Business. Your Future.',
      currency: 'Rs.',
      whatsapp: '',
      hotline: '',
    };
    if (settingsError) {
      CURRENCY = s.currency;
      TN.settings = s;
      console.error('Unable to load public store settings:', settingsError);
    }
    document.title = document.title.replace('%STORE%', s.store_name);
    const main = document.querySelector('main');
    main.insertAdjacentHTML('beforebegin', `${agentStrip(user)}<div id="shopLine">${shopLine(shopHint())}</div>` + storeHeader(active, s, user));
    main.insertAdjacentHTML('afterend', storeFooter(s));
    checkShop();
    if (settingsError) toast('Store settings are unavailable. Some store features may not work.', 'error');
    const h = $('#siteHeader');
    const onScroll = () => h.classList.toggle('scrolled', window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    const qInput = $('.header-search input');
    const q = new URLSearchParams(location.search).get('q');
    if (qInput && q) qInput.value = q;
    return { settings: s, user };
  }

  // ---------------------------------------------------------------- simple bar chart (SVG)
  function barChart(series, { keys, labels, height = 220, fmt = num }) {
    // series: [{label, a, b}] ; keys: ['a','b']
    const W = 640, H = height, padL = 46, padB = 26, padT = 10;
    const max = Math.max(4, ...series.flatMap((d) => keys.map((k) => d[k] || 0)));
    let nice = niceMax(max);
    // Four grid steps: keep small scales on whole numbers (0, 2, 4, 6, 8 instead of 0, 1, 3, 4, 5).
    if (nice < 100) nice = Math.ceil(nice / 4) * 4;
    const cw = (W - padL) / Math.max(1, series.length);
    const bw = Math.max(4, Math.min(18, (cw - 8) / keys.length));
    let g = '';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (H - padT - padB) * (1 - i / 4);
      g += `<line class="grid" x1="${padL}" x2="${W}" y1="${y}" y2="${y}"/><text x="${padL - 8}" y="${y + 4}" text-anchor="end">${shortNum(nice * i / 4)}</text>`;
    }
    series.forEach((d, i) => {
      const x0 = padL + i * cw + (cw - bw * keys.length - 2 * (keys.length - 1)) / 2;
      keys.forEach((k, j) => {
        const v = Math.max(0, d[k] || 0);
        const h = (H - padT - padB) * (v / nice);
        const x = x0 + j * (bw + 2);
        const y = H - padB - h;
        g += `<rect class="${j ? 'bar2' : 'bar'}" x="${x}" y="${y}" width="${bw}" height="${Math.max(h, v ? 2 : 0)}" rx="${Math.min(4, bw / 2)}"><title>${esc(d.label)}: ${esc(labels[j])} ${esc(fmt(v))}</title></rect>`;
      });
      if (series.length <= 14 && (i % (series.length > 8 ? 2 : 1) === 0)) {
        g += `<text x="${padL + i * cw + cw / 2}" y="${H - 8}" text-anchor="middle">${esc(d.short || d.label)}</text>`;
      }
    });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Chart">${g}</svg>`;
  }
  function niceMax(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  function shortNum(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n % 1e3 ? 1 : 0) + 'k';
    return String(Math.round(n));
  }
  function lastNDays(n, rows, map) {
    const out = [];
    const by = new Map(rows.map((r) => [r.d, r]));
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const r = by.get(key) || {};
      out.push({ label: LANG.date(d, { day: 'numeric', month: 'short' }), short: String(d.getDate()), ...map(r) });
    }
    return out;
  }

  // Sri Lanka's 25 districts (same list as backend/src/districts.js on the server).
  // "Town, District". A shop that gave only its district shows it once.
  const townOf = (city, district) => (city === district ? `<span>${esc(city)}</span>` : `<span>${esc(city)}</span>, <span>${esc(district)}</span>`);
  const DISTRICTS = ['Ampara', 'Anuradhapura', 'Badulla', 'Batticaloa', 'Colombo', 'Galle', 'Gampaha', 'Hambantota', 'Jaffna',
    'Kalutara', 'Kandy', 'Kegalle', 'Kilinochchi', 'Kurunegala', 'Mannar', 'Matale', 'Matara', 'Monaragala', 'Mullaitivu',
    'Nuwara Eliya', 'Polonnaruwa', 'Puttalam', 'Ratnapura', 'Trincomalee', 'Vavuniya'];
  const STATUS_LABEL = { awaiting_payment: 'Waiting for payment', paid: 'Paid', in_progress: 'In progress', delivered: 'Delivered', cancelled: 'Cancelled', refunded: 'Refunded',
    pending: 'Waiting', active: 'Active', suspended: 'Suspended' };
  const statusPill = (s) => `<span class="st st-${esc(s)}">${esc(STATUS_LABEL[s] || s)}</span>`;

  // Shrink a photo in the browser before upload (keeps uploads small and fast on mobile data).
  async function resizeImage(file, max = 1600, type = 'image/webp') {
    if (!/^image\//.test(file.type)) throw new Error('Please choose a photo (JPG, PNG or WebP)');
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that photo')); i.src = url; });
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      const g = c.getContext('2d');
      if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); } // a JPG has no see-through parts
      g.drawImage(img, 0, 0, c.width, c.height);
      let out = c.toDataURL(type, 0.86);
      if (!out.startsWith(`data:${type}`)) out = c.toDataURL('image/jpeg', 0.88);
      return out;
    } finally { URL.revokeObjectURL(url); }
  }

  const isPdf = (u) => /\.pdf(\?|$)/i.test(String(u || '')) || /^data:application\/pdf/i.test(String(u || ''));

  async function readUpload(file, maxMb = 4) {
    if (!file) throw new Error('No file chosen');
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
      if (file.size > maxMb * 1024 * 1024) throw new Error(`PDF is too large (max ${maxMb} MB)`);
      return new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result || ''));
        r.onerror = () => rej(new Error('Could not read that PDF'));
        r.readAsDataURL(file);
      });
    }
    return resizeImage(file);
  }

  // The middle of a photo as a small square, for the picture of a person.
  async function squarePhoto(file, size) {
    const img = new Image(); img.src = await resizeImage(file, 1600, 'image/jpeg'); await img.decode();
    const side = Math.min(img.width, img.height); const c = document.createElement('canvas'); c.width = c.height = Math.min(size, side);
    // A tall photo of a person has the face in the upper part.
    c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / (img.height > img.width ? 4 : 2), side, side, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.86);
  }

  // A training lesson: its card, and its window. url marks it as finished, for this person; then() draws the page again.
  const LESSON_LANG = { en: 'English', si: 'සිංහල', ta: 'தமிழ்' };
  const lessonCard = (m, i) => `<button type="button" class="card mt-card" data-lesson="${m.id}">${materialPic(m)}
      <span class="mt-in"><small><span>Lesson ${m.sort || i + 1}</span> ${m.lang ? `<span class="badge">${LESSON_LANG[m.lang]}</span>` : ''}</small><b>${esc(m.name)}</b>
      ${m.done ? `<span class="badge ok">${icon('check', 'sm')}Finished</span>` : '<span class="badge">Not finished</span>'}</span></button>`;
  function openLesson(m, url, then) {
    const box = modal({ title: m.name, wide: true,
      body: `<div class="mt-lesson">${isVideo(m.link) ? `<div class="vid-prev">${videoEmbed(m.link, m.name)}</div>` : ''}
          ${m.image ? `<img src="${esc(m.image)}" alt="">` : ''}${m.body ? `<pre class="mt-text full">${esc(m.body)}</pre>` : ''}
          <div class="row wrap-row">${m.file ? `<a class="btn sm ghost" href="${esc(m.file)}" target="_blank" rel="noopener">${icon('receipt', 'sm')}PDF</a>` : ''}
          ${m.link ? `<a class="btn sm ghost" href="${esc(m.link)}" target="_blank" rel="noopener">${icon(isVideo(m.link) ? 'play' : 'link', 'sm')}${isVideo(m.link) ? 'Video' : 'Open link'}</a>` : ''}</div></div>`,
      foot: `<button class="btn ghost" data-close>Close</button><button class="btn ${m.done ? 'ghost' : 'primary'}" data-done>${icon('check', 'sm')}${m.done ? 'Mark as not finished' : 'I finished this lesson'}</button>` });
    $('[data-done]', box.el).onclick = async (e) => {
      const b = e.currentTarget;
      setBusy(b, true);
      try { await api(url, { method: 'POST', body: { done: !m.done } }); m.done = !m.done; box.close(); then(); } catch (ex) { toast(ex.message, 'error'); setBusy(b, false); }
    };
  }

  // Orders placed on this device, so customers can find their order page again.
  function myOrders() { return store.get('myOrders', []).filter((o) => o && o.no && o.t); }
  function rememberOrder(no, t, total) {
    const list = myOrders().filter((o) => o.no !== no);
    list.unshift({ no, t, total, at: Date.now() });
    store.set('myOrders', list.slice(0, 30));
  }

  // Chat bubbles grouped by day. msgs: [{ body, at: 'YYYY-MM-DD HH:MM:SS', mine, from, admin }]. Links become clickable.
  function chatHtml(msgs) {
    let day = '';
    const link = (t) => t.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener nofollow">$1</a>');
    return msgs.map((m) => {
      const d = String(m.at || '').slice(0, 10);
      const sep = d !== day ? `<div class="msg-day"><span>${fmtDate(m.at)}</span></div>` : '';
      day = d;
      return `${sep}<div class="msg ${m.mine ? 'mine' : ''} ${m.admin && !m.mine ? 'store' : ''}"><div class="msg-b">${m.mine && !m.showFrom ? '' : `<div class="msg-from">${esc(m.from || '')}</div>`}
        <div class="msg-t">${link(esc(m.body))}</div><div class="msg-at">${String(m.at || '').slice(11, 16)}</div></div></div>`;
    }).join('');
  }

  const TN = {
    icon, esc, $, $$, money, num, initials, fmtDate, timeAgo, store, debounce, api, toast, modal, confirmBox, setBusy, copyText,
    applyTheme, dashModal, applyPalette, getRef, captureRef, clearRef, refQuery, Buying, buyNow, loadSettings, payDays, payLater, payBadge, loadMe, loadProducts, loadCategories, inMyLanguage, media, productCards,
    skeletonCards, discountPct, stockNote, productUrl, mountStore, robot, agreeBox, orderLines, orderTotals, barChart, lastNDays,
    statusPill, STATUS_LABEL, DISTRICTS, townOf, chatHtml, videoEmbed, maxQty, LEVEL_NAME, TYPE_LABEL, TYPE_ICON, rememberOrder, myOrders, resizeImage, squarePhoto, lessonCard, openLesson, shopWa, readUpload, isPdf, isVideo, materialPic,
    perMonth, planMonths, isLength, canBuy, ASK_PRICE, setupNote,
    settings: null, user: null, productMap: null, planMap: null,
    setCurrency(c) { CURRENCY = c || 'Rs.'; },
  };
  window.TN = TN;

  // Save the rows shown as a CSV file (opens in Excel).
  TN.downloadCsv = function (name, header, rows) {
    // Text that starts like a formula (=, +, -, @) gets a ' in front, so Excel shows it and never runs it. Numbers stay numbers.
    const cell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d ,.]+$/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
})();
