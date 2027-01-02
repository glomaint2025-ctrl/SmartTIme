/* Languages: English, Sinhala and Tamil for the store, the sign in pages and the agent dashboard.
   Loaded in <head>. The pages are written in English; when another language is chosen, this swaps each text as it is
   put on the page, using the list in words.js. A text that is not in the list stays in English.
   Names, chat messages, bank details, keys and passwords are never changed (see SKIP). */
(function () {
  'use strict';
  const LANGS = { en: ['English', 'EN'], si: ['සිංහල', 'සිං'], ta: ['தமிழ்', 'தமி'] };
  const FONT = { si: 'Noto+Sans+Sinhala', ta: 'Noto+Sans+Tamil' };
  const MONTHS = {
    si: ['ජන', 'පෙබ', 'මාර්තු', 'අප්‍රේල්', 'මැයි', 'ජූනි', 'ජූලි', 'අගෝ', 'සැප්', 'ඔක්', 'නොවැ', 'දෙසැ'],
    ta: ['ஜன', 'பிப்', 'மார்ச்', 'ஏப்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆக', 'செப்', 'அக்', 'நவ', 'டிச'],
  };
  const root = document.documentElement;
  let lang = 'en';
  try { const v = JSON.parse(localStorage.getItem('lang')); if (Object.hasOwn(LANGS, v)) lang = v; } catch { /* private mode */ }
  root.lang = lang;

  const buttons = () => Object.entries(LANGS).map(([k, [name]]) => `<button type="button" lang="${k}" data-set-lang="${k}" aria-pressed="${k === lang}">${name}</button>`).join('');
  const globe = '<svg class="icon sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>';
  window.I18N = {
    lang,
    // Dates with our own month names, because many browsers have no Sinhala ones.
    date(d, opts) {
      const s = d.toLocaleString('en-GB', opts);
      return MONTHS[lang] && opts.month ? s.replace(/[A-Z][a-z]{2,}/, MONTHS[lang][d.getMonth()]) : s;
    },
    // A small button that opens the three languages, and the same three in a row (phone menu).
    menu: () => `<details class="lang"><summary aria-label="Language: ${LANGS[lang][0]}">${globe}<span>${LANGS[lang][1]}</span></summary><div>${buttons()}</div></details>`,
    row: () => `<div class="lang-row" role="group" aria-label="Language">${buttons()}</div>`,
    add() {},
  };
  // Changing the language loads the page again: put back what was already typed (never passwords).
  const boxes = () => [...document.querySelectorAll('form :is(input[name], select[name], textarea):not([type=password], [type=hidden], [type=file], [type=checkbox], [type=radio], [type=search])')];
  const boxId = (el) => el.name || (el.dataset.req ? `req-${el.dataset.req}` : '');
  function keepForm() {
    const typed = Object.fromEntries(boxes().filter((el) => boxId(el) && el.value).map((el) => [boxId(el), el.value]));
    try { sessionStorage.setItem('typed', JSON.stringify({ at: location.pathname, typed })); } catch { /* private mode */ }
  }
  function putBack() {
    let kept = null;
    try { kept = JSON.parse(sessionStorage.getItem('typed')); sessionStorage.removeItem('typed'); } catch { /* private mode */ }
    if (!kept || kept.at !== location.pathname) return;
    let tries = 0;
    const timer = setInterval(() => { // the form may be drawn a moment later
      for (const el of boxes()) {
        const v = kept.typed[boxId(el)];
        if (v === undefined) continue;
        delete kept.typed[boxId(el)];
        if (!el.value) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      if (++tries > 40 || !Object.keys(kept.typed).length) clearInterval(timer);
    }, 200);
  }
  const OPEN = 'details:is(.lang, .m-menu)[open]'; // the language switch and the store's phone menu close by themselves
  document.addEventListener('DOMContentLoaded', putBack);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-set-lang]');
    if (b && b.dataset.setLang !== lang) {
      try { localStorage.setItem('lang', JSON.stringify(b.dataset.setLang)); } catch { /* private mode */ }
      keepForm();
      location.reload();
      return;
    }
    document.querySelectorAll(OPEN).forEach((d) => { if (b || !d.contains(e.target) || e.target.closest('a')) d.open = false; });
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll(OPEN).forEach((d) => { d.open = false; }); });
  document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('[data-lang-slot]').forEach((el) => { el.innerHTML = window.I18N.menu(); }));
  if (lang === 'en') return;

  /* Entries in words.js: [English, Sinhala, Tamil].
     {n} {m}      a number
     {a} {b} {c}  any text, such as a name (translated too when it is in the list)
     {0} {1}      the first and second element inside the sentence, such as a link, so each language can put it where it belongs */
  const SKIP = 'script, style, textarea, pre, code, .gn, .bank-box, .msg-t, .code-pill, [data-set-lang]';
  const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  const plain = { exact: new Map(), like: [] };
  const rich = { exact: new Map(), like: [] };
  const flat = (s) => s.replace(/\s+/g, ' ').trim();
  window.I18N.add = (rows) => {
    for (const [en, si, ta] of rows) {
      const to = lang === 'si' ? si : ta;
      const set = /\{\d\}/.test(en) ? rich : plain;
      if (!/\{[a-z]\}/.test(en)) { set.exact.set(en, to); continue; }
      const names = [];
      const re = en.split(/(\{[a-z]\})/).map((part) => {
        const m = /^\{([a-z])\}$/.exec(part);
        if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        names.push(m[1]);
        return m[1] === 'n' || m[1] === 'm' ? '(\\d[\\d,.]*)' : '(.+?)';
      }).join('');
      set.like.push({ re: new RegExp(`^${re}$`), names, to, fixed: en.replace(/\{[a-z]\}/g, '').length });
    }
    for (const set of [plain, rich]) set.like.sort((a, b) => b.fixed - a.fixed); // the most exact pattern first
    walk(root);
  };

  const seen = new Map();
  function look(set, key) {
    const hit = set.exact.get(key);
    if (hit !== undefined) return hit;
    for (const p of set.like) {
      const m = p.re.exec(key);
      if (m) return p.to.replace(/\{([a-z])\}/g, (_, n) => { const v = m[p.names.indexOf(n) + 1]; return find(v) || v; });
    }
    return null;
  }
  function find(text) {
    const key = flat(text);
    if (!/[A-Za-z]/.test(key)) return null;
    if (seen.has(key)) return seen.get(key);
    let out = look(plain, key);
    if (out === null && /[·|]/.test(key)) { // "Your leader · Kandy": each part by itself
      const parts = key.split(/(\s*[·|]\s*)/);
      const done = parts.map((p, i) => (i % 2 ? null : p && find(p)));
      if (done.some(Boolean)) out = parts.map((p, i) => done[i] || p).join('');
    }
    if (seen.size > 3000) seen.clear();
    seen.set(key, out);
    return out;
  }
  const around = (old, now) => /^\s*/.exec(old)[0] + now + /\s*$/.exec(old)[0];

  function doText(node) {
    const now = find(node.data);
    if (!now || now === flat(node.data)) return; // writing the same text again would wake the watcher below for ever
    const box = node.parentNode;
    // A choice without its own value sends its text to the server, so keep the English one as the value.
    if (box && box.nodeName === 'OPTION' && !box.hasAttribute('value')) box.setAttribute('value', flat(node.data));
    node.data = around(node.data, now);
  }
  function doHints(el) {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      const now = v && find(v);
      if (now && now !== v) el.setAttribute(a, now);
    }
  }
  // A sentence with elements in it: the translation says where each element goes.
  function doSentence(el) {
    if (!el.firstElementChild) return;
    const kids = [];
    let key = '';
    let words = false;
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { key += n.data; words = words || /[A-Za-z]/.test(n.data); } else if (n.nodeType === 1) { key += `{${kids.length}}`; kids.push(n); }
    }
    if (!words || kids.length > 9) return;
    const now = look(rich, flat(key));
    if (now) el.replaceChildren(...around(key, now).split(/(\{\d\})/).filter(Boolean).map((p) => (/^\{\d\}$/.test(p) ? kids[p[1]] : document.createTextNode(p))));
  }
  function walk(node) {
    if (node.nodeType === 3) { if (node.parentElement && !node.parentElement.closest(SKIP)) doText(node); return; }
    if (node.nodeType !== 1) return;
    doHints(node);
    if (node.closest(SKIP)) return;
    doSentence(node);
    for (const n of [...node.childNodes]) walk(n);
  }
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') doHints(m.target);
      else if (m.type === 'characterData') walk(m.target);
      else if (m.addedNodes.length && !m.target.closest(SKIP)) {
        doSentence(m.target);
        m.addedNodes.forEach((n) => { if (n.isConnected) walk(n); });
      }
    }
  }).observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  const me = document.currentScript; // the server adds the address of words.js to our tag
  document.write(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${FONT[lang]}:wght@400;500;600;700&display=swap"><script src="${(me && me.dataset.words) || '/js/words.js'}"><\/script>`);
})();
