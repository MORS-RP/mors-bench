'use strict';
const byId = (id) => document.getElementById(id);
if (location.origin === 'http://127.0.0.1:8755') {
  const profile = document.createElement('a');
  profile.className = 'browse';
  profile.href = 'http://127.0.0.1:8756/profile';
  profile.textContent = 'My profile';
  byId('audience').replaceWith(profile);
}
const base = location.pathname.replace(/\/me$/, '');
const storage = 'mors.creator-lab.reviewer.v1:' + base;
const filter = byId('status-filter');
const rights = 'Anyone with this link can read, edit and submit your saved reviews.';
let reviews = [];
function dashboardKey() {
  try {
    const value = localStorage.getItem(storage);
    return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}
function rememberDashboard(value) {
  try {
    if (value) localStorage.setItem(storage, value);
    else localStorage.removeItem(storage);
  } catch {
    throw Error('Allow browser storage to use My reviews. Keep your original invitations.');
  }
}
async function request(action, key, body = {}) {
  const response = await fetch(location.pathname + '/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const message =
      response.status === 403 || response.status === 410
        ? action === 'start' || action === 'add'
          ? 'Invitation unavailable. Check the link or ask the organizer for a new one.'
          : 'Dashboard unavailable. Check your private link or add an invitation.'
        : 'Could not update My reviews. Please try again.';
    throw Object.assign(Error(message), { status: response.status });
  }
  return response.json();
}
const stages = {
  progress: ['In progress', 'Continue review', 'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4'],
  ready: ['Ready to submit', 'Check & submit', 'M20 4 9 15l-5-5M4 20h16'],
  new: ['Not started', 'Start review', 'M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3'],
  submitted: ['Submitted', null, 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM8 12l3 3 5-6'],
  expired: ['Expired', null, 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 7v5l3 2'],
  unavailable: ['Unavailable', null, 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 8v5m0 3v.1'],
};
const active = (item) => !!stages[item.stage][1];
function row(item) {
  const node = byId('row').content.firstElementChild.cloneNode(true);
  const el = (sel) => node.querySelector(sel);
  const { id, title, stage, total, reviewed, skipped, expires } = item;
  const [label, action, icon] = stages[stage];
  node.dataset.stage = stage;
  el('.tile path').setAttribute('d', icon);
  el('h3').textContent = title || (stage === 'expired' ? 'Invitation expired' : 'Review unavailable');
  el('.chip').textContent = label;
  el('.remove').onclick = () => remove(item);
  if (title) el('.remove').setAttribute('aria-label', 'Remove ' + title + ' from My reviews');
  const open = el('.open');
  open.hidden = !action;
  el('.meter').hidden = !total;
  if (!total) {
    el('.metadata').textContent = 'Ask the organizer for a new invitation.';
    return node;
  }
  const bar = el('progress');
  bar.max = total;
  bar.value = reviewed;
  bar.setAttribute('aria-label', 'Replies reviewed in ' + title);
  el('.counts').textContent = reviewed + ' of ' + total + ' reviewed';
  el('.breakdown').textContent = reviewed - skipped + ' rated · ' + skipped + ' skipped';
  if (action) {
    const date = new Date(expires);
    el('.metadata').textContent =
      'Link expires ' + date.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
    el('.metadata').title = date.toLocaleString('en');
    open.textContent = action;
    open.setAttribute('aria-label', action + ' · ' + title);
    open.onclick = () => location.assign(base + '#saved/' + id);
  } else el('.metadata').textContent = 'Review received and locked';
  return node;
}
function display() {
  const shown = reviews.filter(
    (item) =>
      filter.value === 'all' ||
      filter.value === item.stage ||
      (filter.value === 'active' && active(item)) ||
      (filter.value === 'unavailable' && item.stage === 'expired'),
  );
  byId('list').replaceChildren(...shown.map(row));
  const empty = byId('empty');
  empty.hidden = shown.length > 0;
  if (!shown.length) {
    empty.querySelector('h3').textContent = reviews.length ? 'No matching reviews' : 'No saved reviews';
    empty.querySelector('p').textContent = reviews.length
      ? 'Clear the filter to see all your reviews.'
      : 'Add a private invitation to start your queue.';
    byId('reset').hidden = !reviews.length;
  }
}
function draw(data) {
  const order = Object.keys(stages);
  reviews = data.reviews.sort(
    (a, b) => order.indexOf(a.stage) - order.indexOf(b.stage) || (a.expires ?? 0) - (b.expires ?? 0),
  );
  const pending = reviews.filter(active);
  const left = pending.reduce((sum, item) => sum + item.total - item.reviewed, 0);
  const done = reviews.filter((item) => item.stage === 'submitted').length;
  byId('summary').textContent =
    pending.length +
    (pending.length === 1 ? ' active review' : ' active reviews') +
    ' · ' +
    left +
    (left === 1 ? ' reply left' : ' replies left') +
    ' · ' +
    done +
    ' submitted';
  display();
}
function add(value = '') {
  ui.ask(
    {
      title: 'Add invitation',
      field: 'Private review link',
      value,
      body: 'Use your invitation from the organizer. This browser will remember your dashboard. ' + rights,
      button: 'Add review',
    },
    async (input) => {
      const invitation = ui.tokenFrom(input, base, 'review');
      if (!ui.key) {
        const result = await request('start', invitation);
        if (dashboardKey())
          throw Error('Another dashboard is open. Check My reviews before adding an invitation.');
        rememberDashboard(result.key);
        return location.replace(location.pathname);
      }
      const result = await request('add', ui.key, { invitation });
      filter.value = 'all';
      await ui.refresh(true);
      if (!byId('notice').classList.contains('error'))
        ui.notice(result.added ? 'Review added.' : 'This review is already saved.');
    },
  );
}
function remove(item) {
  ui.ask(
    {
      title: 'Remove from My reviews?',
      body:
        (item.title ? '“' + item.title + '”' : 'This review') +
        ' will disappear from this dashboard. Your draft or submitted ballot stays with the organizer. Keep the original invitation to return while it is valid.',
      button: 'Remove',
    },
    async () => {
      await request('remove', ui.key, { id: item.id });
      await ui.refresh(true);
    },
  );
}
filter.onchange = display;
byId('reset').onclick = () => {
  filter.value = 'all';
  display();
};
const ui = mountDashboard({
  dashboardKey,
  rememberDashboard,
  load: (key) => request('reviews', key),
  draw,
  add,
  clear: () => {
    reviews = [];
  },
  rights,
  welcome: 'Your first invitation creates a private dashboard in this browser. Keep your links safe.',
  importLink: (token) => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return ui.notice('This invitation is incomplete.', true);
    add(location.origin + base + '#' + token);
  },
});
