'use strict';
const byId = (id) => document.getElementById(id);
const make = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const format = (ms, options) => new Intl.DateTimeFormat('en', options).format(ms);
const dateTime = (ms) =>
  format(ms, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
const labels = {
  upcoming: 'Opening soon',
  open: 'Submissions open',
  closed: 'Submissions closed',
  running: 'Model runs',
  paused: 'Run paused',
  review: 'Blind review',
  final: 'Results announced',
};

function defaultCover({ phase, opens }) {
  if (phase === 'upcoming' || (phase === 'closed' && opens > Date.now())) return '/dawn.svg';
  if (phase === 'final') return '/night.svg';
  return '/coast.svg';
}

function artwork(img, path, cover, fallback) {
  img.onerror = () => {
    if (img.getAttribute('src') !== fallback) artwork(img, path, undefined, fallback);
  };
  if (cover) {
    const src = path + '/cover?v=' + cover.revision;
    if (img.getAttribute('src') !== src) img.src = src;
    img.style.objectPosition = img.style.transformOrigin = cover.x + '% ' + cover.y + '%';
    img.style.transform = 'scale(' + cover.zoom / 100 + ')';
  } else {
    if (img.getAttribute('src') !== fallback) img.src = fallback;
    img.removeAttribute('style');
  }
}
function watchPublicPage(endpoint, paint, failureTitle) {
  let last = '',
    timer,
    loading = false;
  async function refresh() {
    if (loading) return;
    loading = true;
    clearTimeout(timer);
    let wait = 10000;
    try {
      const res = await fetch(endpoint, {
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw Error(res.status === 404 ? 'hidden' : 'network');
      const data = await res.json();
      const next = JSON.stringify(data);
      byId('notice').hidden = true;
      byId('content').hidden = false;
      if (next !== last) {
        paint(data);
        last = next;
      }
      for (const item of data.contests ?? [data]) {
        const change =
          item.phase === 'upcoming' || item.category === 'upcoming'
            ? item.opens
            : item.phase === 'open'
              ? item.closes
              : undefined;
        if (change != null) wait = Math.min(wait, Math.max(500, change - Date.now() + 100));
      }
    } catch (e) {
      last = '';
      byId('content').hidden = true;
      const notice = byId('notice');
      notice.hidden = false;
      notice.querySelector('h2').textContent = failureTitle;
      notice.querySelector('p').textContent =
        e.message === 'hidden'
          ? 'This page is hidden or the link is invalid.'
          : 'Check that Creator Lab is running on this computer.';
      byId('retry').hidden = false;
    } finally {
      loading = false;
      if (!document.hidden) timer = setTimeout(refresh, wait);
    }
  }
  byId('retry').onclick = refresh;

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
    else clearTimeout(timer);
  });
  window.addEventListener('pageshow', refresh);
  refresh();
}
