/* The pages a customer sees from an agent's links, without a menu:
     /product?id=1&ref=CODE  one product, the price and one button
     /products?ref=CODE      every product with a search; a product opens the page above
   Without an agent code in the link, product.html and the shop show the usual pages. */
{
  const { esc, icon, $ } = TN;
  const tel = (n) => `tel:${n.replace(/[^\d+]/g, '')}`;
  const bar = () => `<div class="of-bar"><span class="logo" role="img" aria-label="SmartTime"><span class="gn"><i class="gn-mark"></i><span class="gn-word">SmartTime</span></span></span><a class="of-track" href="/track">${icon('receipt', 'sm')}<span>Track order</span></a>${window.I18N ? I18N.menu() : ''}<button type="button" class="of-theme" data-toggle-theme data-theme-icon aria-label="Light or dark mode">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button></div>`;
  const foot = (s) => {
    const phone = s.hotline || s.contact_phone;
    return `<footer class="of-foot"><div class="of-about"><h2>Smart Solutions for Your Business</h2><p>Explore innovative digital products and technology solutions for your business.</p></div><a href="/terms">Terms</a><a href="/privacy">Privacy Policy</a><a href="/track">Track order</a>${phone ? `<a href="${esc(tel(phone))}">${esc(phone)}</a>` : ''}${s.company ? `<p class="of-by">Powered by ${esc(s.company)}</p>` : ''}</footer>`;
  };
  function page(html, cls = '') {
    document.body.className = `store-page offer ${cls}`;
    document.body.querySelectorAll('.sticky-buy').forEach((x) => x.remove());
    const main = $('main');
    main.className = 'of';
    main.innerHTML = html;
    return main;
  }
  // One product: what is given, and the small links below.
  TN.offerFrame = (s, body, after = '') => page(`<div class="of-in of-body">${bar()}${body}${foot(s)}</div>${after}`, 'board one');

  // How wide each tile is, so that no row has an empty place. Phone: 2 columns, computer: 4.
  function widths(n) {
    const wide = Array.from({ length: n }, (x, i) => i === 0 || (i === n - 1 && n % 2 === 0)); // the first one, and the last one when it would be alone
    const big = [];
    for (let left = n, odd = true; left > 0; odd = !odd) {
      const row = left === 4 ? [1, 1, 1, 1] : left >= 3 ? (odd ? [2, 1, 1] : [1, 1, 2]) : left === 2 ? [2, 2] : [4];
      big.push(...row);
      left -= row.length;
    }
    return big.map((w, i) => `${wide[i] ? 'w' : ''} d${w}`);
  }

  TN.offerShop = async () => {
    const code = new URLSearchParams(location.search).get('ref') || '';
    if (!code) return false;
    const [agent, list, set, allCats] = await Promise.all([
      TN.captureRef(),
      TN.api(`/api/products?ref=${encodeURIComponent(code)}`).catch(() => null),
      TN.loadSettings().catch(() => null),
      TN.loadCategories().catch(() => []),
    ]);
    if (!agent || !list || !list.products.length) return false;
    const products = list.products.map(TN.inMyLanguage).sort((a, b) => (b.in_stock - a.in_stock) || (b.featured - a.featured));
    const looks = new Map(TN.productPictures(products).map((x, i) => [products[i].id, x]));
    const price = (p) => {
      const can = p.plans.filter(TN.canBuy);
      const low = (can.length ? can : p.plans.filter((x) => x.billing !== 'ask')).sort((a, b) => a.price - b.price)[0];
      if (!low) return `<b>${TN.ASK_PRICE}</b>`;
      return `${p.plans.length > 1 ? '<small>From</small> ' : ''}<b>${TN.money(low.price)}</b>${['month', 'year'].includes(low.billing) ? ` <small>every ${low.billing}</small>` : ''}${can.length ? '' : '<small class="bo-out">Sold out</small>'}`;
    };
    const tile = (p, cls, i) => {
      const [pic, bg, fg] = looks.get(p.id);
      return `<a class="bo-tile ${cls}" style="--bg:${bg};--fg:${fg};--i:${i}" href="/product?id=${p.id}&ref=${encodeURIComponent(agent.code)}"><div class="bo-pic">${pic}</div>
        <div class="bo-text"><h2>${esc(p.name)}</h2>${p.tagline ? `<p>${esc(p.tagline)}</p>` : ''}<div class="bo-price">${price(p)}</div></div></a>`;
    };
    // The seven categories are always there: one without products asks the customer to tell what they need. Any other one only with products.
    const COLOURS = [['#2a63b3', '#fff'], ['#dca94f', '#0b172a'], ['#bcd3f0', '#0b172a'], ['#f1dcae', '#0b172a'], ['#1f4f95', '#fff']];
    const cats = allCats.filter((c) => c.main || products.some((p) => p.category_id === c.id));
    const catButton = (slug, name, ic, [bg, fg]) => `<button type="button" data-cat="${esc(slug)}" style="--c:${bg};--t:${fg}"><i>${icon(ic)}</i><span>${esc(name)}</span></button>`;
    const ask = (c) => {
      const wa = (set || {}).whatsapp, tel1 = (set || {}).hotline || (set || {}).contact_phone;
      return `<div class="bo-ask">${icon(c.icon)}<h2>${esc(c.name)}</h2><p>Tell us what you need and we will give you a price.</p>
        ${wa ? `<a class="btn go" href="https://wa.me/${esc(wa)}?text=${encodeURIComponent(`Hi, I need ${c.name} (agent ${agent.code})`)}" target="_blank" rel="noopener">${icon('whatsapp')}<span>Ask on WhatsApp</span></a>`
    : tel1 ? `<a class="btn go" href="${esc(tel(tel1))}">${icon('phoneCall')}<span>${esc(tel1)}</span></a>` : ''}</div>`;
    };
    document.title = `Products | ${(set || {}).store_name || 'SmartTime'}`;
    page(`<div class="of-in">
      ${bar()}
      <div class="bo-top"><h1>Transform Your Business with Technology</h1>
        <form class="bo-find" role="search">${icon('search')}<label class="sr-only" for="boQ">Search products</label><input id="boQ" type="search" placeholder="Search products" autocomplete="off" enterkeyhint="search"><button type="button" class="bo-x" aria-label="Clear the search" hidden>${icon('x')}</button></form>
        <p class="sr-only" id="boN" aria-live="polite"></p></div>
      ${cats.length > 1 ? `<div class="bo-cats" role="group" aria-label="Categories">${catButton('', 'All products', 'grid', ['transparent', 'inherit'])}${cats.map((c, i) => catButton(c.slug, c.name, c.icon, COLOURS[i % COLOURS.length])).join('')}</div>` : ''}
      <div id="boLater">${TN.payLaterBand('slim')}</div>
      <div class="bo-grid"></div>
      ${foot(set || {})}
    </div>`, 'board');
    const input = $('#boQ');
    // Found in every language: somebody can read the page in English and type in Sinhala.
    const wordsOf = new Map(list.products.map((p) => [p.id, [p.name, p.brand, p.category_name, p.tagline, ...Object.values(p.words || {}).map((w) => `${w.name || ''} ${w.tagline || ''}`)].join(' ').toLowerCase()]));
    let shown = '';
    let cat = null; // the chosen category; typing looks in all of them again
    const draw = (first) => {
      const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const found = products.filter((p) => (!cat || p.category_id === cat.id) && words.every((w) => wordsOf.get(p.id).includes(w)));
      $('.bo-x').hidden = !input.value;
      $('#boLater').hidden = !!(cat || words.length); // only what was asked for
      document.querySelectorAll('.bo-cats button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cat === (cat ? cat.slug : ''))));
      const key = found.map((p) => p.id).join() || `none ${cat ? cat.slug : ''}`;
      if (key === shown) return; // the pictures keep moving while somebody types
      shown = key;
      $('#boN').textContent = first ? '' : `${found.length} product${found.length === 1 ? '' : 's'}`;
      const size = widths(found.length);
      $('.bo-grid').innerHTML = found.map((p, i) => tile(p, size[i], i)).join('')
        || (cat ? ask(cat) : `<div class="empty bo-none"><div class="ei">${icon('search', 'lg')}</div><b>Nothing found</b>Try a shorter word, or look at everything we have.<br><br><button type="button" class="btn go" data-all>Show all products</button></div>`);
    };
    // Kept in the address, so the search and the category are still there when the customer comes back from a product.
    const keep = () => {
      const q = new URLSearchParams(location.search);
      if (input.value.trim()) q.set('q', input.value.trim()); else q.delete('q');
      if (cat) q.set('category', cat.slug); else q.delete('category');
      history.replaceState(null, '', `/products?${q}`);
    };
    const clear = () => { cat = null; input.value = ''; draw(); keep(); input.focus(); };
    const middle = (smooth) => {
      const row = $('.bo-cats'), b = row && row.querySelector('[aria-pressed="true"]');
      if (b) row.scrollTo({ left: b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2, behavior: smooth ? 'smooth' : 'auto' });
    };
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const asked = new URLSearchParams(location.search);
    input.value = asked.get('q') || '';
    cat = (!input.value && cats.find((c) => c.slug === asked.get('category'))) || null;
    input.addEventListener('input', () => { const had = cat; cat = null; draw(); if (had) middle(!calm); keep(); });
    if ($('.bo-cats')) {
      $('.bo-cats').addEventListener('click', (e) => {
        const b = e.target.closest('[data-cat]');
        if (!b) return;
        cat = cats.find((c) => c.slug === b.dataset.cat) || null;
        input.value = '';
        draw(); keep(); middle(!calm);
      });
    }
    $('.bo-find').addEventListener('submit', (e) => { e.preventDefault(); input.blur(); });
    $('.bo-x').onclick = clear;
    $('.bo-grid').addEventListener('click', (e) => { if (e.target.closest('[data-all]')) clear(); });
    draw(true);
    middle();
    return true;
  };
}
TN.offerPage = async (id, asked) => {
  'use strict';
  const { esc, icon, $, $$, money } = TN;
  const code = new URLSearchParams(location.search).get('ref') || '';
  if (!code) return false;
  // Asked for together. Without the settings the page still works, as on the other store pages.
  const [agent, product, set] = await Promise.all([
    TN.captureRef(),
    TN.api(`/api/products/${id}?ref=${encodeURIComponent(code)}`).catch(() => null),
    TN.loadSettings().catch(() => null),
  ]);
  if (!agent || !product) return false;
  const s = set || { store_name: 'SmartTime' };
  const p = TN.inMyLanguage(product.product);
  const isWeb = p.type === 'website';
  const open = (pl) => TN.canBuy(pl) || pl.billing === 'ask';
  let plan = p.plans.find((pl) => pl.id === asked && open(pl)) || p.plans.find(TN.canBuy) || p.plans.find(open) || p.plans[0];
  let qty = 1;
  document.title = `${p.name} | ${s.store_name}`;

  const wa = (text) => (s.whatsapp ? `https://wa.me/${s.whatsapp}?text=${encodeURIComponent(`${text} (agent ${agent.code})`)}` : '');
  const askUrl = wa(`Hi, I have a question about ${p.name}`);
  const phone = s.hotline || s.contact_phone;
  const priceUrl = wa(`Hi, what is the price of ${p.name}?`) || (phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : '');

  const isLink = (u) => /^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be|vimeo\.com)\//i.test(u);
  const video = p.video || p.images.find(isLink);
  const pics = [video && TN.videoEmbed(video, p.name), ...p.images.filter((u) => !isLink(u)).map((u) => `<img src="${esc(u)}" alt="${esc(p.name)}">`)].filter(Boolean);

  const look = TN.productPictures([p])[0]; // the same moving picture and colour as on the page with all products

  const planRow = (pl) => {
    const ask = pl.billing === 'ask';
    const off = pl.compare_price ? Math.round((1 - pl.price / pl.compare_price) * 100) : 0;
    return `<label class="plan-row-opt ${open(pl) ? '' : 'sold'}"><input type="radio" name="plan" value="${pl.id}" ${pl === plan ? 'checked' : ''} ${open(pl) ? '' : 'disabled'}>
      <span class="pr-name"><b>${esc(pl.name)}</b>${off > 0 ? `<small class="pr-off">Save ${off}%</small>` : ''}${open(pl) ? '' : '<small class="stock-note out">Sold out</small>'}</span>
      <span class="pr-price"><b>${ask ? TN.ASK_PRICE : money(pl.price)}</b>${TN.perMonth(pl)}</span></label>`;
  };
  const delivery = p.delivery_mode === 'auto'
    ? `<b>${esc(p.delivery_time || 'Right after payment is confirmed')}</b>: your ${p.type === 'digital' ? 'download link' : 'key / activation details'} appears on your order page.`
    : `<b>${esc(p.delivery_time || 'We will contact you')}</b>. We start when your payment is confirmed.`;
  const step = (title, text) => `<li><h3>${title}</h3><p>${text}</p></li>`;
  const acts = (where) => `<div class="of-acts ${where}">${askUrl ? `<a class="btn ghost of-ask" href="${esc(askUrl)}" target="_blank" rel="noopener" aria-label="Ask a question on WhatsApp">${icon('whatsapp')}<span>WhatsApp</span></a>` : ''}
    <button type="button" class="btn lg of-go"></button></div>`;

  const main = TN.offerFrame(s, `
      <article class="of-card">
        <div class="of-pics" style="--bg:${look[1]}" ${pics.length > 1 ? `tabindex="0" role="group" aria-label="Photos"` : ''}>${pics.length ? pics.map((x) => `<div>${x}</div>`).join('') : `<div class="of-scene">${look[0]}</div>`}</div>
        <div class="of-info">
          <h1>${esc(p.name)}</h1>
          ${p.tagline ? `<p class="of-tag">${esc(p.tagline)}</p>` : ''}
          <div class="of-price"><strong id="ofPrice"></strong><s id="ofWas"></s><span id="ofPer"></span></div>
          <p class="of-setup" id="ofSetup"></p>
          ${p.plans.length > 1 ? `<div class="pdp-plans" role="radiogroup" aria-label="${p.plans.every((x) => TN.isLength(x.name)) ? 'How long do you need it?' : 'Choose a plan'}">${p.plans.map(planRow).join('')}</div>` : ''}
          ${isWeb ? '' : `<div class="pdp-qty" id="ofQty"><span>Quantity</span><div class="qty lg"><button type="button" data-q="-1" aria-label="Decrease">${icon('minus', 'sm')}</button><span></span><button type="button" data-q="1" aria-label="Increase">${icon('plus', 'sm')}</button></div></div>`}
          <p class="of-note" id="ofNote"></p>
          ${acts('here')}
          <p class="pay-later" id="ofLater">${TN.payLater()}</p>
        </div>
      </article>
      <div id="ofBand">${TN.payLaterBand()}</div>
      <div class="of-more">
        <div>
          ${p.features.length ? `<section><h2>What you get</h2><ul class="pdp-perks">${p.features.map((f) => `<li>${icon('check', 'sm')}<span>${esc(f)}</span></li>`).join('')}</ul></section>` : ''}
          ${p.description ? `<section><h2>About ${esc(p.name)}</h2><p class="pdp-detail-copy">${esc(p.description)}</p></section>` : ''}
          ${p.specs.length ? `<section><h2>Details</h2><table class="spec-table">${p.specs.map((x) => `<tr><td>${esc(x.k)}</td><td>${esc(x.v)}</td></tr>`).join('')}</table></section>` : ''}
        </div>
        <section class="of-next"><h2>What happens next</h2><ol class="of-steps">
          ${step('Order here', 'No account or sign in needed to buy.')}${step('Make the payment', `Pay within ${TN.payDays()} days by bank transfer and upload the slip.`)}${step(isWeb ? 'We build your website' : 'You get your product', delivery)}</ol>
          ${p.requirements_prompt ? `<h2>What we ask at checkout</h2><p class="pdp-detail-copy">${esc(p.requirements_prompt)}</p>` : ''}</section>
      </div>
      <a class="btn lg ghost of-all" href="/products?ref=${encodeURIComponent(agent.code)}">See all products</a>`, acts('stick'));

  function refresh() {
    const ask = plan.billing === 'ask';
    const max = TN.maxQty(p, plan);
    const sold = !ask && max <= 0;
    const every = ['month', 'year'].includes(plan.billing) ? plan.billing : '';
    qty = Math.max(1, Math.min(qty, max || 1));
    const put = (sel, text) => { $(sel).textContent = text; $(sel).hidden = !text; };
    put('#ofPrice', ask ? TN.ASK_PRICE : money(plan.price));
    put('#ofWas', plan.compare_price ? money(plan.compare_price) : '');
    put('#ofPer', every && `every ${every}`);
    put('#ofSetup', TN.setupNote(plan));
    put('#ofNote', !every ? '' : plan.setup_fee ? `This order is ${money(plan.setup_fee + plan.price * qty)}: the setup fee and 1 ${every}. We never charge you automatically.`
      : `This order pays for 1 ${every}. We never charge you automatically.`);
    if (!isWeb) {
      $('#ofQty').hidden = ask || max < 2;
      $('#ofQty .qty span').textContent = qty;
      $('#ofQty [data-q="-1"]').disabled = qty <= 1;
      $('#ofQty [data-q="1"]').disabled = qty >= max;
    }
    $('#ofLater').hidden = $('#ofBand').hidden = ask || sold;
    $$('.of-go').forEach((b) => {
      b.disabled = sold || (ask && !priceUrl);
      b.innerHTML = `<span>${sold ? 'Sold out' : ask ? 'Ask for the price' : 'Order now'}</span>${sold ? '' : icon('arrowRight', 'sm')}`;
    });
  }
  main.addEventListener('change', (e) => { if (e.target.name === 'plan') { plan = p.plans.find((x) => x.id === Number(e.target.value)); refresh(); } });
  main.addEventListener('click', (e) => {
    const q = e.target.closest('[data-q]');
    if (q) { qty += Number(q.dataset.q); refresh(); return; }
    if (!e.target.closest('.of-go')) return;
    if (plan.billing !== 'ask') TN.buyNow(plan.id, qty);
    else if (s.whatsapp) window.open(priceUrl, '_blank', 'noopener');
    else location.href = priceUrl;
  });
  refresh();
  return true;
};
