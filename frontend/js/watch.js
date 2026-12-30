/* Tells the server when something breaks on this screen, so it can be fixed (Admin -> Settings -> Errors). Loaded first, before the other scripts.
   Sent: the error, the file and line, and the page without what comes after "?". Never what was typed. */
(function () {
  'use strict';
  let sent = 0;
  const ours = (u) => { try { return new URL(u, location.href).origin === location.origin; } catch { return false; } };
  const path = (u) => { try { return new URL(u, location.href).pathname; } catch { return ''; } };
  // Not ours: a lost connection, a page that is being left, and browser add-ons.
  const SKIP = /Script error|ResizeObserver|Cannot reach the server|Failed to fetch|NetworkError|Load failed|network|aborted|AbortError|extension:/i;
  function tell(what, file, line) {
    what = String(what || '').slice(0, 300);
    if (sent >= 3 || !what || SKIP.test(what) || navigator.onLine === false) return;
    sent++;
    try {
      fetch('/api/problems', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ what, file: path(file || ''), line: Number(line) || 0, page: location.pathname }) }).catch(() => {});
    } catch { /* nothing more to do */ }
  }
  addEventListener('error', (e) => {
    const t = e.target;
    if (t && t !== window && t.tagName) { // a file of the page that did not load
      if (t.tagName === 'SCRIPT' && ours(t.src)) tell(`${path(t.src)} did not load`, t.src);
      return;
    }
    if (e.filename && ours(e.filename)) tell(e.message, e.filename, e.lineno);
  }, true);
  addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    if (!r || typeof r !== 'object' || r.status) return; // an answer of the server ("Please sign in"), not a mistake in the page
    const m = /(https?:\/\/[^\s)]+?):(\d+):\d+/.exec(r.stack || '');
    if (m && ours(m[1])) tell(`${r.name || 'Error'}: ${r.message || ''}`, m[1], m[2]);
  });
})();
