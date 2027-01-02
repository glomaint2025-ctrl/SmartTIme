/* The pages a customer sees from an agent's links, without a menu:
     /product?id=1&ref=CODE  one product, the price and one button
     /products?ref=CODE      every product with a search; a product opens the page above
   Without an agent code in the link, product.html and the shop show the usual pages. */
{
  const { esc, icon, $ } = TN;
  const tel = (n) => `tel:${n.replace(/[^\d+]/g, '')}`;
  const logo = '<span class="logo" role="img" aria-label="SmartTime"><span class="gn"><i class="gn-mark"></i><span class="gn-word">SmartTime</span></span></span>';
  const bar = () => `<div class="of-bar">${logo}<a class="of-track" href="/track">${icon('receipt', 'sm')}<span>Track order</span></a>${window.I18N ? I18N.menu() : ''}</div>`;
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

  // A laptop with a picture on its screen: a photo of the product, or its small moving picture.
  const laptop = (pic, bg) => `<div class="lap"><div class="lap-s" style="background:${bg}">${pic}</div></div>`;
  // The big picture at the top: a shop on a laptop and on a phone. An example, so without numbers.
  const chip = (cls, x, y, fill, path) => `<g class="${cls}"><rect x="${x}" y="${y}" width="58" height="58" rx="15" fill="${fill}"/><g transform="translate(${x + 15} ${y + 15}) scale(1.17)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</g></g>`;
  const HERO = `<svg viewBox="0 0 680 420" aria-hidden="true"><path class="cp-ring" d="M70 292C20 190 170 62 360 48s268 84 262 190" fill="none" stroke="#dca94f" stroke-width="2.500" opacity=".7"/>
    <ellipse cx="335" cy="384" rx="290" ry="17" fill="#0a1f3a" opacity=".13"/>
    <rect x="128" y="76" width="410" height="268" rx="18" fill="#1a2433"/><rect x="141" y="89" width="384" height="242" rx="7" fill="#f4f7fc"/><rect x="141" y="89" width="92" height="242" fill="#0a1f3a"/>
    <rect x="153" y="104" width="52" height="9" rx="4.500" fill="#dca94f"/><rect x="149" y="128" width="76" height="22" rx="7" fill="#2a63b3"/><g fill="#5c769d"><rect x="159" y="135" width="42" height="8" rx="4" fill="#fff"/><rect x="159" y="165" width="50" height="8" rx="4"/><rect x="159" y="188" width="38" height="8" rx="4"/><rect x="159" y="211" width="46" height="8" rx="4"/><rect x="159" y="234" width="34" height="8" rx="4"/></g>
    <rect x="251" y="105" width="88" height="13" rx="6" fill="#0a1f3a"/><g fill="#fff"><rect x="251" y="133" width="78" height="50" rx="9"/><rect x="339" y="133" width="78" height="50" rx="9"/><rect x="427" y="133" width="84" height="50" rx="9"/><rect x="251" y="195" width="260" height="122" rx="11"/></g>
    <g fill="#b9c7da"><rect x="261" y="144" width="34" height="7" rx="3.500"/><rect x="349" y="144" width="40" height="7" rx="3.500"/><rect x="437" y="144" width="36" height="7" rx="3.500"/></g><g fill="#0a1f3a"><rect x="261" y="160" width="48" height="11" rx="5"/><rect x="349" y="160" width="38" height="11" rx="5"/><rect x="437" y="160" width="56" height="11" rx="5"/></g>
    <g class="cp-bars" fill="#8fb4ea"><rect x="268" y="268" width="18" height="36" rx="4"/><rect x="296" y="248" width="18" height="56" rx="4"/><rect x="324" y="258" width="18" height="46" rx="4"/><rect x="352" y="234" width="18" height="70" rx="4" fill="#2a63b3"/><rect x="380" y="246" width="18" height="58" rx="4"/><rect x="408" y="222" width="18" height="82" rx="4" fill="#2a63b3"/></g>
    <path d="M80 344h506l-22 26a14 14 0 0 1-10 4H112a14 14 0 0 1-10-4Z" fill="#c6d0dd"/><path d="M80 344h506l-4 6H84Z" fill="#e7edf5"/>
    <rect x="462" y="150" width="132" height="246" rx="24" fill="#0b1422"/><rect x="470" y="158" width="116" height="230" rx="17" fill="#fff"/><rect x="508" y="164" width="40" height="8" rx="4" fill="#0b1422"/>
    <rect x="481" y="184" width="48" height="9" rx="4.500" fill="#0a1f3a"/><rect x="470" y="204" width="116" height="72" fill="#dca94f"/><rect x="482" y="218" width="62" height="10" rx="5" fill="#fff"/><rect x="482" y="234" width="44" height="7" rx="3.500" fill="#fff" opacity=".8"/><rect x="482" y="250" width="36" height="15" rx="7.500" fill="#fff"/>
    <g fill="#eaf0f8"><rect x="480" y="286" width="46" height="62" rx="9"/><rect x="532" y="286" width="46" height="62" rx="9"/></g><circle cx="503" cy="311" r="12" fill="#2a63b3"/><rect x="544" y="299" width="22" height="25" rx="7" fill="#0a1f3a"/><g fill="#b9c7da"><rect x="488" y="333" width="30" height="6" rx="3"/><rect x="540" y="333" width="30" height="6" rx="3"/></g><rect x="480" y="358" width="98" height="20" rx="10" fill="#0a1f3a"/>
    ${chip('c1', 300, 16, '#c8902f', '<circle cx="9" cy="21" r="1"/><circle cx="18" cy="21" r="1"/><path d="M2 3h3l2.500 12.500h11L21 7H6"/>')}${chip('c2', 56, 128, '#2a63b3', '<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9.500 14.500 12 9l2.500 5.500M9 1.500V5m6-3.500V5M9 19v3.500m6-3.500v3.500M1.500 9H5m-3.500 6H5m14-6h3.500M19 15h3.500"/>')}${chip('c3', 22, 262, '#c8902f', '<path d="M4 20v-6m6 6V9m6 11V5"/>')}${chip('c4', 608, 176, '#2a63b3', '<rect x="2" y="4" width="20" height="16" rx="2.500"/><path d="M2 9h20"/>')}</svg>`;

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
    const go = (text, cls = '') => `<span class="cp-go ${cls}">${text}${icon('arrowRight', 'sm')}</span>`;
    const tile = (p, i) => {
      const [pic, bg] = looks.get(p.id);
      return `<a class="cp-card" style="--bg:${bg};--i:${i}" href="/product?id=${p.id}&ref=${encodeURIComponent(agent.code)}"><div class="cp-pic">${laptop(pic, bg)}</div>
        <div class="cp-text"><h3>${esc(p.name)}</h3><div class="bo-price">${price(p)}</div>${go('<span>View details</span>')}</div></a>`;
    };
    // Websites we made, written in the settings of the office. Nothing is shown until there is one.
    const works = ((set || {}).works || []).map((w, i) => {
      const [pic, bg] = TN.productPictures([{ name: '', type: 'website', images: w.photo ? [w.photo] : [] }])[0];
      return `<a class="cp-card" style="--bg:${bg};--i:${i}" href="${esc(w.url)}" target="_blank" rel="noopener"><div class="cp-pic">${laptop(pic, bg)}</div>
        <div class="cp-text"><h3>${esc(w.name)}</h3><div class="cp-host">${esc(new URL(w.url).hostname.replace(/^www\./, ''))}</div>${go('<span>Open website</span>', 'out')}</div></a>`;
    });
    // The seven categories are always there: one without products asks the customer to tell what they need. Any other one only with products.
    const cats = allCats.filter((c) => c.main || products.some((p) => p.category_id === c.id));
    const catButton = (slug, name, ic) => `<button type="button" data-cat="${esc(slug)}">${icon(ic)}<span>${esc(name)}</span></button>`;
    // Everything a customer asks goes to the number of the store, with the code of the agent.
    const phone = (set || {}).hotline || (set || {}).contact_phone;
    const talk = (text) => ((set || {}).whatsapp ? `href="https://wa.me/${esc(set.whatsapp)}?text=${encodeURIComponent(`${text} (agent ${agent.code})`)}" target="_blank" rel="noopener"` : phone ? `href="${esc(tel(phone))}"` : '');
    const advisor = talk('Hi, I need help to choose a solution');
    const step = (ic, text) => `<li><i>${icon(ic)}</i><span>${text}</span></li>`;
    const ask = (c) => {
      const wa = (set || {}).whatsapp, tel1 = (set || {}).hotline || (set || {}).contact_phone;
      return `<div class="bo-ask">${icon(c.icon)}<h2>${esc(c.name)}</h2><p>Tell us what you need and we will give you a price.</p>
        ${wa ? `<a class="btn go" href="https://wa.me/${esc(wa)}?text=${encodeURIComponent(`Hi, I need ${c.name} (agent ${agent.code})`)}" target="_blank" rel="noopener">${icon('whatsapp')}<span>Ask on WhatsApp</span></a>`
    : tel1 ? `<a class="btn go" href="${esc(tel(tel1))}">${icon('phoneCall')}<span>${esc(tel1)}</span></a>` : ''}</div>`;
    };
    document.title = `Products | ${(set || {}).store_name || 'SmartTime'}`;
    page(`<div class="of-in">
      <div class="cp-bar">${logo}<nav aria-label="Menu"><a href="#cpList">Solutions</a><a href="#cpHow">How it works</a><a href="/track">Track order</a></nav>${window.I18N ? I18N.menu() : ''}${advisor ? `<a class="btn cp-talk" ${advisor}>Talk to your advisor</a>` : ''}</div>
      ${advisor ? `<div class="cp-adv">${agent.photo ? `<img src="${esc(agent.photo)}" alt="${esc(agent.name)}" width="64" height="64"><p><b>${esc(agent.name)}</b><small>Your SmartTime Advisor</small></p>` : `<i>${icon('user')}</i><b>Your SmartTime Advisor</b>`}<span class="cp-help">Here to help you choose the right solution.</span><a class="btn cp-wa" ${advisor}>${(set || {}).whatsapp ? `${icon('whatsapp')}<span>WhatsApp</span>` : `${icon('phoneCall')}<span>${esc(phone)}</span>`}</a></div>` : ''}
      <section class="cp-hero"><div><h1>Technology that moves your business forward.</h1><p>Find the right software, website or AI solution for your business.</p>
          <div class="cp-acts"><a class="btn go lg" href="#cpList"><span>Explore solutions</span>${icon('arrowRight', 'sm')}</a><a class="btn ghost lg" ${talk('Hi, I would like a free demo') || 'href="/dealers"'}>Request a free demo</a></div>
          <form class="bo-find" role="search">${icon('search')}<label class="sr-only" for="boQ">Search solutions</label><input id="boQ" type="search" placeholder="Search solutions" autocomplete="off" enterkeyhint="search"><button type="button" class="bo-x" aria-label="Clear the search" hidden>${icon('x')}</button><button class="btn cp-search">Search</button></form>
          <p class="sr-only" id="boN" aria-live="polite"></p></div><div class="cp-art">${HERO}</div></section>
      ${cats.length > 1 ? `<div class="bo-cats" role="group" aria-label="Categories">${catButton('', 'All solutions', 'grid')}${cats.map((c) => catButton(c.slug, c.name, c.icon)).join('')}</div>` : ''}
      <section id="cpList"><div class="cp-head"><h2 id="cpTitle"></h2><button type="button" class="cp-go" data-all><span>View all</span>${icon('arrowRight', 'sm')}</button></div><div class="bo-grid"></div></section>
      <section class="cp-how" id="cpHow"><div class="cp-easy"><i>${icon('cart')}</i><h2><span>Easy ordering.</span> <span>Personal support.</span></h2></div>
        <ol>${step('laptop', 'Choose a solution')}${step('receipt', 'Confirm your order')}${step('bolt', 'Payment and activation')}</ol>
        <div class="cp-pay">${icon('calendar')}<p><b>Pay within ${TN.payDays()} days of ordering.</b><span>Work begins after payment confirmation.</span></p></div></section>
      ${works.length ? `<section class="cp-works"><div class="cp-head"><h2>Websites we made</h2></div><p>Open one and see how it works.</p><div class="bo-grid">${works.join('')}</div></section>` : ''}
      ${foot(set || {})}
    </div>`, 'board cp');
    const input = $('#boQ');
    // Found in every language: somebody can read the page in English and type in Sinhala.
    const wordsOf = new Map(list.products.map((p) => [p.id, [p.name, p.brand, p.category_name, p.tagline, ...Object.values(p.words || {}).map((w) => `${w.name || ''} ${w.tagline || ''}`)].join(' ').toLowerCase()]));
    let shown = '';
    let cat = null; // the chosen category; typing looks in all of them again
    const draw = (first) => {
      const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const found = products.filter((p) => (!cat || p.category_id === cat.id) && words.every((w) => wordsOf.get(p.id).includes(w)));
      $('.bo-x').hidden = !input.value;
      $('#cpTitle').textContent = cat ? cat.name : words.length ? 'Search results' : 'Popular solutions for your business';
      $('.cp-head [data-all]').hidden = !(cat || words.length);
      document.querySelectorAll('.bo-cats button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cat === (cat ? cat.slug : ''))));
      const key = found.map((p) => p.id).join() || `none ${cat ? cat.slug : ''}`;
      if (key === shown) return; // the pictures keep moving while somebody types
      shown = key;
      $('#boN').textContent = first ? '' : `${found.length} product${found.length === 1 ? '' : 's'}`;
      $('.bo-grid').innerHTML = found.map(tile).join('')
        || (cat ? ask(cat) : `<div class="empty bo-none"><div class="ei">${icon('search', 'lg')}</div><b>Nothing found</b>Try a shorter word, or look at everything we have.<br><br><button type="button" class="btn go" data-all>Show all products</button></div>`);
    };
    // Kept in the address, so the search and the category are still there when the customer comes back from a product.
    const keep = () => {
      const q = new URLSearchParams(location.search);
      if (input.value.trim()) q.set('q', input.value.trim()); else q.delete('q');
      if (cat) q.set('category', cat.slug); else q.delete('category');
      history.replaceState(null, '', `/products?${q}`);
    };
    const clear = (focus) => { cat = null; input.value = ''; draw(); keep(); middle(!calm); if (focus) input.focus(); };
    const toList = () => $('#cpList').scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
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
    $('.bo-find').addEventListener('submit', (e) => { e.preventDefault(); input.blur(); toList(); });
    $('.bo-x').onclick = () => clear(true);
    $('#cpList').addEventListener('click', (e) => { if (e.target.closest('[data-all]')) clear(); });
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
