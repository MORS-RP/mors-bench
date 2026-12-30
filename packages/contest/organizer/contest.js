'use strict';
const path = location.pathname;
let jumpToResults = location.hash === '#results';
const notes = {
  upcoming: 'Read the rules before the submission window opens.',
  open: 'Submit a character card, preset, lorebook or a combination.',
  closed: 'This contest is not accepting entries right now.',
  running: 'The models are generating replies for the judges.',
  paused: 'Model runs are paused. Submitted entries are saved.',
  review: 'The jury is reviewing the replies. Check back here for the results.',
  final: 'Judging is complete. Explore the winners and scores below.',
};
function schedule(data) {
  const dates = byId('dates');
  const ended = !['upcoming', 'open', 'closed'].includes(data.phase);
  const items = [
    ['Submissions open', data.opens, data.phase === 'open' || ended ? 'Opened' : 'To be announced'],
    ['Submission deadline', data.closes, ended ? 'Closed' : 'No date set'],
    ['Expected results', data.results, 'After judging'],
  ];
  dates.replaceChildren(
    ...items.map(([label, ms, empty], i) => {
      const line = make('li'),
        date = make('div', undefined, 'calendar'),
        info = make('div');
      if (ms != null) {
        date.append(
          make('b', format(ms, { month: 'short' })),
          make('strong', format(ms, { day: '2-digit' })),
        );
      } else date.append(make('span', '—'));
      let text = ms == null ? empty : dateTime(ms);
      if (i === 2 && data.phase === 'final') {
        label = 'Results';
        text = 'Final standings available';
        date.replaceChildren(make('strong', '✓'));
        date.classList.add('complete');
      }
      const value = make(ms != null && !(i === 2 && data.phase === 'final') ? 'time' : 'span', text);
      if (value.tagName === 'TIME') value.dateTime = new Date(ms).toISOString();
      info.append(make('h3', label), value);
      line.append(date, info);
      return line;
    }),
  );
  byId('zone').textContent =
    'Times shown in ' + Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ') + '.';
}
function standings(entries) {
  byId('results').hidden = !entries;
  if (!entries) return;
  byId('count').textContent = entries.length + (entries.length === 1 ? ' entry' : ' entries') + ' · Out of 5';
  const winners = entries.filter((e) => e.rank <= 3);
  byId('winner-heading').textContent = winners.length === 1 ? 'Winner' : 'Winners';
  byId('winners').replaceChildren(
    ...winners.map((e) => {
      const card = make('article', undefined, 'prize place-' + e.rank);
      const medal = make('div', String(e.rank), 'medal');
      medal.setAttribute('aria-hidden', 'true');
      const info = make('div'),
        title = make('h3', e.title);
      title.dir = 'auto';
      info.append(
        make('span', ['', 'First place', 'Second place', 'Third place'][e.rank], 'kicker'),
        title,
        make('span', e.score.toFixed(2) + ' / 5', 'prize-score'),
      );
      card.append(medal, info);
      return card;
    }),
  );
  const columns = ['rank', 'title', 'voice', 'prose', 'continuity', 'agency', 'score'];
  const labels = Array.from(document.querySelectorAll('thead th'), (th) => th.textContent);
  byId('rows').replaceChildren(
    ...entries.map((e) => {
      const tr = make('tr');
      for (const [i, key] of columns.entries()) {
        const cell = make('td', i < 2 ? String(e[key]) : e[key].toFixed(2));
        cell.dataset.label = labels[i];
        if (key === 'title') cell.dir = 'auto';
        tr.append(cell);
      }
      return tr;
    }),
  );
}
function paint(data) {
  const { title, description, rules, phase, cover } = data;
  document.title = title + ' · MORS Creator Lab';
  byId('title').textContent = title;
  byId('title').dir = 'auto';
  const badge = byId('phase');
  badge.textContent = labels[phase];
  badge.className = 'pill ' + (['open', 'final'].includes(phase) ? 'success' : '');
  byId('subtitle').textContent =
    phase === 'open' && data.closes != null
      ? 'Enter by ' + dateTime(data.closes)
      : phase === 'upcoming'
        ? 'Submissions open ' + dateTime(data.opens)
        : notes[phase];
  const action = byId('action');
  action.hidden = !['open', 'final'].includes(phase);
  action.href = phase === 'open' ? path + '/submit' : '#results';
  action.querySelector('span').textContent = phase === 'open' ? 'Submit your entry' : 'View results';
  artwork(byId('cover'), path, cover, defaultCover(data));
  byId('description').textContent = description;
  byId('rule-list').replaceChildren(
    ...rules
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const item = make('li'),
          text = make('span', s);
        text.dir = 'auto';
        item.append(text);
        return item;
      }),
  );
  schedule(data);
  standings(data.standings);
  if (jumpToResults && data.standings && location.hash === '#results') {
    byId('results').scrollIntoView();
    jumpToResults = false;
  }
}

let copyTimer;
byId('copy').onclick = async () => {
  const button = byId('copy'),
    text = button.querySelector('span');
  try {
    await navigator.clipboard.writeText(location.origin + path);
    clearTimeout(copyTimer);
    button.classList.add('copied');
    text.textContent = 'Copied';
    copyTimer = setTimeout(() => {
      text.textContent = 'Copy link';
      button.classList.remove('copied');
    }, 2200);
  } catch {
    prompt('Copy the contest link', location.origin + path);
  }
};

watchPublicPage(path + '/info', paint, 'Contest unavailable');
