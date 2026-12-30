'use strict';
const contestFilter = byId('contest-filter');
const statusFilter = byId('status-filter');
const list = byId('list');

let entries = [],
  reportBusy = false,
  viewing;
const icons = {
  'Character card': 'M5 3h14v18H5zM9 10a3 3 0 1 1 6 0 3 3 0 0 1-6 0zm-1 7q4-6 8 0',
  Preset: 'M3 6h6m4 0h8M3 12h11m4 0h3M3 18h4m4 0h10M9 4h4v4H9zM14 10h4v4h-4zM7 16h4v4H7z',
  Lorebook: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  missing: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5v5m0 3v.1',
};
function row(entry) {
  const node = byId('row').content.firstElementChild.cloneNode(true);
  const el = (sel) => node.querySelector(sel);
  const { title, contest, received, files, stage, page, unavailable } = entry;
  const type = files?.[0]?.type ?? 'missing';
  node.dataset.stage = stage ?? 'unavailable';
  el('.tile').classList.add(type === 'Character card' ? 'card' : type.toLowerCase());
  el('.tile path').setAttribute('d', icons[type]);
  el('h3').textContent = unavailable ? 'Entry unavailable' : title;
  el('.remove').onclick = () => remove(entry);
  el('.open').hidden = el('.get').hidden = stage !== 'final';
  if (unavailable) {
    el('.contest').textContent =
      'The entry was removed or its link changed. Add a replacement link if you have one.';
    el('details').hidden = el('time').hidden = el('.track').hidden = true;
    el('.chip').textContent = 'Unavailable';
    return node;
  }
  if (page) {
    const a = document.createElement('a');
    a.textContent = contest;
    a.href = '/contest/' + page + (stage === 'final' ? '#results' : '');
    el('.contest').append(a);
  } else el('.contest').textContent = contest;
  const date = new Date(received);
  el('time').dateTime = date.toISOString();
  el('time').textContent = date.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
  el('time').title = 'Submitted ' + date.toLocaleString('en');
  const types = new Set(files.map((file) => file.type));
  el('summary').textContent = [...types].join(' · ') + ' (' + files.length + ')';
  for (const file of files) {
    const li = document.createElement('li');
    li.textContent = file.name;
    el('ul').append(li);
  }
  const [step, label, info] = stages[stage];
  el('.chip').textContent = label;
  el('.stage').title = info;
  el('details').open = expanded.has(entry.id);
  el('details').ontoggle = () => {
    if (!node.isConnected) return;
    if (el('details').open) expanded.add(entry.id);
    else expanded.delete(entry.id);
  };
  el('.track')
    .querySelectorAll('i')
    .forEach((bar, i) => bar.classList.toggle('done', i <= step));
  el('.open').onclick = () => report(entry, true);
  el('.get').onclick = () => report(entry, false);
  return node;
}
const expanded = new Set();
function display() {
  const shown = entries.filter(
    (item) =>
      (!contestFilter.value || item.contest === contestFilter.value) &&
      (statusFilter.value === 'all' || (item.stage ?? 'unavailable') === statusFilter.value),
  );
  list.replaceChildren(...shown.map(row));
  const empty = byId('empty');
  empty.hidden = shown.length > 0;
  if (!shown.length) {
    empty.querySelector('h3').textContent = entries.length ? 'No matching entries' : 'No entries saved yet';
    empty.querySelector('p').textContent = entries.length
      ? 'Change the filters to see other submissions.'
      : 'Add a private entry link or submit to a contest to get started.';
    byId('reset').hidden = !entries.length;
  }
}
function draw(items) {
  if (viewing && !items.some((item) => item.id === viewing && item.stage === 'final')) {
    clearReport();
    viewing = undefined;
  }
  entries = items.sort((a, b) => (b.received ?? 0) - (a.received ?? 0));
  const ready = items.filter((item) => item.stage === 'final').length;
  const n = items.filter((item) => !item.unavailable).length;
  byId('summary').textContent =
    n +
    (n === 1 ? ' entry' : ' entries') +
    ' saved · ' +
    ready +
    (ready === 1 ? ' report ready' : ' reports ready');
  const selected = contestFilter.value;
  const titles = [...new Set(items.filter((item) => !item.unavailable).map((item) => item.contest))].sort(
    (a, b) => a.localeCompare(b, 'en'),
  );
  contestFilter.replaceChildren(
    new Option('All contests', ''),
    ...titles.map((title) => new Option(title, title)),
  );
  if (titles.includes(selected)) contestFilter.value = selected;
  display();
}

async function report(item, open) {
  if (reportBusy) return;
  reportBusy = true;
  list.setAttribute('aria-busy', 'true');
  try {
    ui.notice();
    await presentReport(ui.key, open, item);
    if (open) {
      viewing = item.id;
      if (!entries.some((entry) => entry.id === viewing && entry.stage === 'final')) clearReport();
    }
  } catch (error) {
    ui.notice(ui.help(error), true);
    if (error.status === 403 || error.status === 404) await ui.refresh();
  } finally {
    reportBusy = false;
    list.removeAttribute('aria-busy');
  }
}

function add() {
  ui.ask(
    {
      title: 'Add entry link',
      body: 'Use the private link from your submission confirmation. This browser will remember your dashboard. Anyone with the dashboard link can read your saved reports.',
      field: 'Private entry link',
      button: 'Add entry',
    },
    async (value) => {
      const result = await saveReceipt(ui.tokenFrom(value, '/entry', 'entry'), ui.key);
      if (!ui.key) return location.replace('/me');
      contestFilter.value = '';
      statusFilter.value = 'all';
      await ui.refresh(true);
      if (!byId('notice').classList.contains('error'))
        ui.notice(result.added ? 'Entry added.' : 'This entry is already saved.');
    },
  );
}

function remove(item) {
  ui.ask(
    {
      title: 'Remove from My entries?',
      body:
        (item.unavailable ? 'This unavailable entry' : '“' + item.title + '”') +
        ' will disappear from this dashboard. The contest submission stays in place. Keep your private entry link to add it back.',
      button: 'Remove',
    },
    async () => {
      await request('me/remove', ui.key, { id: item.id });
      expanded.delete(item.id);
      await ui.refresh(true);
    },
  );
}

byId('reset').onclick = () => {
  contestFilter.value = '';
  statusFilter.value = 'all';
  display();
};
contestFilter.onchange = statusFilter.onchange = display;

const ui = mountDashboard({
  dashboardKey,
  rememberDashboard,
  load: (key) => request('me/entries', key),
  draw: (data) => draw(data.entries),
  add,
  clear: () => {
    entries = [];
    clearReport();
    contestFilter.replaceChildren();
  },
  welcome: 'Your first saved entry creates a dashboard in this browser. Keep your private links safe.',
  rights: 'Anyone with the link can access all saved entries and reports.',
});
