/* "Order now, pay within 3 days": the days as calendar pages with their real dates, from today to the last day to pay.
   On the home page and the pages customers open from an agent's link. The number of days comes from Settings. */
(function () {
  'use strict';
  const { icon } = TN;
  TN.payLaterBand = (cls = '') => {
    const n = TN.payDays();
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' }); // the same day the server counts from
    const day = (i) => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() + i); return d; };
    const month = (d) => (window.I18N ? I18N.date(d, { month: 'short' }) : d.toLocaleString('en-GB', { month: 'short' }));
    const last = day(n);
    const page = (i) => {
      const d = day(i), end = i === n;
      return `<li class="${i === 0 ? 'first' : end ? 'last' : ''}"><div class="py-page"><small>${month(d)}</small><b>${d.getDate()}</b>${i === 0 ? `<i>${icon('bag')}</i>` : end ? `<i>${icon('bank')}</i>` : ''}</div>${i === 0 ? '<span>Order today</span>' : end ? '<span>Last day to pay</span>' : ''}</li>`;
    };
    const days = n <= 4 ? Array.from({ length: n + 1 }, (x, i) => page(i)) : [page(0), page(1), '<li class="gap"><div>&middot;&middot;&middot;</div></li>', page(n)]; // many days: the middle is left out
    return `<section class="py ${cls}"><div class="py-text"><h2>Order now. Pay within ${n} days.</h2><p>No payment when you order. We start when your payment is confirmed.</p>
        <p class="sr-only">Pay by ${TN.fmtDate(last.toISOString())}</p></div>
      <ol class="py-days" aria-hidden="true">${days.map((x, i) => x.replace('<li', `<li style="--i:${i}"`)).join('')}</ol></section>`;
  };
})();
