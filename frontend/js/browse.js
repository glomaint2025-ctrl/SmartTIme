/* Home and shop: the big search, the category buttons and the product grid. */
(function () {
  'use strict';
  const { esc, icon, $, $$ } = TN;
  // Plain-language names for the category buttons. A category that matches none of these shows its own name.
  const PLAIN = [[/video/i, 'Edit videos'], [/web/i, 'Get a website'], [/design|photo/i, 'Design and photos'],
    [/productivity|office/i, 'Work and study'], [/template|asset/i, 'Ready-made files']];
  const plainName = (c) => (PLAIN.find(([re]) => re.test(c.name)) || [0, c.name])[1];
  const TYPES = { software: 'Software', website: 'Websites', digital: 'Downloads' };

  // useUrl: keep the search and filters in the address bar (shop). limit: show only this many, then a link to the shop (home).
  TN.browse = async function browse({ useUrl = false, limit = Infinity } = {}) {
    const grid = $('#grid');
    const input = $('#q');
    const sort = $('#sort');
    const params = new URLSearchParams(useUrl ? location.search : '');
    const state = { q: params.get('q') || input.value, category: params.get('category') || '', sort: params.get('sort') || '', type: TYPES[params.get('type')] ? params.get('type') : '' };
    input.value = state.q;
    if (sort) sort.value = state.sort;
    if (params.get('focus')) input.focus();
    grid.innerHTML = TN.skeletonCards(6);

    let cats, products;
    try {
      [cats, { products }] = await Promise.all([TN.loadCategories(), TN.loadProducts()]);
    } catch (e) {
      grid.innerHTML = '<p class="muted">Products could not be loaded. Please refresh the page.</p>';
      TN.toast(e.message, 'error');
      return;
    }
    cats = cats.filter((c) => products.some((p) => p.category_slug === c.slug));
    $('#tabs').innerHTML = [{ slug: '', icon: 'grid', label: 'All' }, ...cats.map((c) => ({ slug: c.slug, icon: c.icon === 'grid' ? 'download' : c.icon, label: plainName(c) }))] // the grid icon is for All
      .map((c, i) => `<button type="button" data-cat="${esc(c.slug)}" style="--i:${i}"><i>${icon(c.icon)}</i><span>${esc(c.label)}</span></button>`).join('');
    const popular = products.filter((p) => p.in_stock).sort((a, b) => b.featured - a.featured).slice(0, 4);
    $('#popular').innerHTML = popular.length ? `<span>Popular:</span>${popular.map((p) => `<button type="button" data-find="${esc(p.name)}">${esc(p.name)}</button>`).join('')}` : '';

    let drawn = false;
    function query() {
      const p = new URLSearchParams();
      for (const k of ['q', 'category', 'sort', 'type']) if (state[k]) p.set(k, state[k]);
      return p.toString() ? `?${p}` : '';
    }
    function render() {
      const q = state.q.trim().toLowerCase();
      const list = products.filter((p) => (!state.type || p.type === state.type) && (!state.category || p.category_slug === state.category)
        && (!q || `${p.name} ${p.brand} ${p.category_name} ${p.tagline} ${p.find || ''}`.toLowerCase().includes(q)));
      if (state.sort === 'price_asc') list.sort((a, b) => (a.from_price || Infinity) - (b.from_price || Infinity) || 0);
      else if (state.sort === 'price_desc') list.sort((a, b) => b.from_price - a.from_price);
      else if (state.sort === 'newest') list.sort((a, b) => b.id - a.id);
      else if (state.sort === 'discount') list.sort((a, b) => TN.discountPct(b) - TN.discountPct(a));
      else list.sort((a, b) => (b.in_stock - a.in_stock) || (b.featured - a.featured));
      const cat = cats.find((c) => c.slug === state.category);
      $('#title').textContent = q ? `Results for "${state.q.trim()}"` : cat ? plainName(cat) : TYPES[state.type] || 'All products';
      $('#resultCount').textContent = `${list.length} product${list.length === 1 ? '' : 's'}`;
      const shown = list.slice(0, limit);
      grid.innerHTML = shown.length ? shown.map(TN.productCard).join('')
        : `<div class="empty" style="grid-column:1/-1"><div class="ei">${icon('search', 'lg')}</div><b>Nothing found</b>Try a shorter word, or look at everything we have.<br><br><button type="button" class="btn go" data-clear>Show all products</button></div>`;
      // After the first view, cards glide to their new places instead of being revealed again.
      [...grid.children].forEach((el, i) => {
        if (drawn) el.dataset.rv = '1';
        if (shown[i] && i < 24) el.style.viewTransitionName = `product-${shown[i].id}`;
      });
      drawn = true;
      $$('#tabs button').forEach((b) => {
        const on = !q && !state.type && b.dataset.cat === state.category;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      const more = $('#more');
      if (more) { more.hidden = list.length <= limit; more.firstElementChild.href = `/products${query()}`; }
    }
    const glide = document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    function update(typing) {
      if (useUrl) history.replaceState(null, '', `/products${query()}`);
      if (glide && !typing) return document.startViewTransition(render).finished;
      render();
      return Promise.resolve();
    }
    // Home: the list is below the big search, so Search and the popular names go down to it.
    const form = $('#find');
    const goToList = () => $('#products .qs-head').scrollIntoView({ behavior: glide ? 'smooth' : 'auto' });
    input.addEventListener('input', TN.debounce(() => { state.q = input.value; state.category = ''; state.type = ''; update(true); }, 180));
    if (sort) sort.addEventListener('change', () => { state.sort = sort.value; update(); });
    document.addEventListener('click', (e) => {
      const tab = e.target.closest('#tabs [data-cat]');
      const word = e.target.closest('[data-find]');
      if (!tab && !word && !e.target.closest('[data-clear]')) return;
      state.category = tab ? tab.dataset.cat : '';
      state.type = '';
      state.q = word ? word.dataset.find : '';
      input.value = state.q;
      const drawnAgain = update();
      if (word && form) drawnAgain.then(goToList, goToList); // scrolling during the glide would be cut short
    });
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        state.q = input.value; state.category = ''; state.type = '';
        update(true);
        input.blur();
        goToList();
      });
    }
    // Something may have been typed while the products were loading.
    state.q = input.value;
    render();
  };
})();
