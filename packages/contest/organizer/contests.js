'use strict';
const search = byId('search');
const cards = byId('cards');
const filters = [...document.querySelectorAll('nav a')];
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
byId('timezone').textContent = 'Times shown in ' + zone.replaceAll('_', ' ') + '.';
byId('help').onclick = () => byId('guide').showModal();
byId('close').onclick = () => byId('guide').close();

function scheduleLine(item) {
  if (item.category === 'upcoming') return ['Opens', item.opens];
  if (item.phase === 'open') return item.closes == null ? ['No deadline set'] : ['Enter by', item.closes];
  if (item.phase === 'final')
    return item.finalizedAt == null ? ['Final standings available'] : ['Finalized', item.finalizedAt];
  if (item.results != null) return ['Results expected', item.results];
  if (item.closes != null && item.closes <= Date.now()) return ['Entries closed', item.closes];
  return ['Results after judging'];
}

function card(item) {
  const node = byId('card').content.firstElementChild.cloneNode(true);
  const el = (selector) => node.querySelector(selector);
  const { phase, title, handle, category } = item;
  const path = '/contest/' + handle;
  const open = phase === 'open',
    finished = phase === 'final';
  node.dataset.phase = phase;
  el('h2 a').textContent = title;
  el('.artwork').href = el('h2 a').href = el('.details').href = path;
  artwork(el('img'), path, item.cover, defaultCover(item));
  el('.badge').textContent = category === 'upcoming' ? 'Upcoming' : labels[phase];
  el('.excerpt').textContent = item.excerpt;
  const [label, ms] = scheduleLine(item);
  const when = el('.when span');
  when.textContent = label;
  if (ms != null) {
    const time = make('time', dateTime(ms));
    time.dateTime = new Date(ms).toISOString();
    when.append(' ', time);
  }
  const action = el('.action');
  action.href = path + (open ? '/submit' : finished ? '#results' : '');
  const verb = open ? 'Submit entry' : finished ? 'View results' : 'View contest';
  el('.action span').textContent = verb;
  action.setAttribute('aria-label', verb + ' · ' + title);
  action.classList.toggle('primary', open);
  el('.details').hidden = !open && !finished;
  el('.details').setAttribute('aria-label', 'Details · ' + title);
  return node;
}

let contests = [];
function display() {
  const selected = filters.find((link) => link.hash === location.hash) ?? filters[0];
  const query = search.value.trim().toLowerCase();
  const matches = contests.filter(({ title, excerpt }) =>
    (title + ' ' + excerpt).toLowerCase().includes(query),
  );
  let shown;
  for (const link of filters) {
    const key = link.hash.slice(1);
    const group = key === 'all' ? matches : matches.filter((item) => item.category === key);
    link.querySelector('span').textContent = group.length;
    if (link === selected) {
      link.setAttribute('aria-current', 'page');
      shown = group;
    } else link.removeAttribute('aria-current');
  }
  byId('matches').textContent = shown.length + (shown.length === 1 ? ' contest' : ' contests');
  const empty = byId('empty');
  empty.hidden = shown.length > 0;
  if (!shown.length) {
    const category = selected.hash.slice(1);
    empty.querySelector('h2').textContent = !contests.length
      ? 'No contests listed yet'
      : query
        ? 'No matching contests'
        : 'No ' + category + ' contests';
    empty.querySelector('p').textContent = !contests.length
      ? 'New contests will appear here when the organizer lists them.'
      : query
        ? 'Try another search or choose a different status.'
        : 'Check back later or browse the other categories.';
    byId('reset').hidden = !contests.length;
  }
  // Retain links and artwork that have not changed during a refresh or a search.
  const current = new Map([...cards.children].map((node) => [node.dataset.handle, node]));
  let first = cards.firstElementChild;
  for (const item of shown) {
    let node = current.get(item.handle);
    if (!node || node.item !== item) {
      node = card(item);
      node.item = item;
      node.dataset.handle = item.handle;
    }
    if (node !== first) cards.insertBefore(node, first);
    else first = first.nextElementSibling;
  }
  while (first) {
    const old = first;
    first = first.nextElementSibling;
    old.remove();
  }
}
search.addEventListener('input', display);
window.addEventListener('hashchange', display);
byId('reset').onclick = () => {
  search.value = '';
  location.hash = 'all';
  display();
  search.focus();
};
watchPublicPage(
  '/api/contests',
  ({ contests: items }) => {
    const previous = new Map(contests.map((item) => [item.handle, item]));
    contests = items.map((item) => {
      const old = previous.get(item.handle);
      return old && JSON.stringify(item) === JSON.stringify(old) ? old : item;
    });
    display();
  },
  'Contests unavailable',
);
