'use strict';
const $ = (s) => document.querySelector(s),
  $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const paths = {
  page: 'M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM3 8h18M7 12h10M7 16h6',
  picture:
    'M4 3H20Q22 3 22 5V19Q22 21 20 21H4Q2 21 2 19V5Q2 3 4 3ZM8 10a2 2 0 1 1 0-4 2 2 0 1 1 0 4Zm14 5-6-5L5 21',
  more: 'M12 5h.02M12 12h.02M12 19h.02',
  users:
    'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8M16 3a4 4 0 0 1 0 7m2 5q4 1 4 6',
  models: 'm12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  scenes: 'M20 3H4Q2 3 2 5v11q0 2 2 2h3v4l5-4h8q2 0 2-2V5q0-2-2-2ZM7 8h10M7 13h6',
  run: 'M6 4v16l14-8Z',
  pause: 'M8 4v16M16 4v16',
  jury: 'M8 5H5v16h14V5h-3M8 3h8v4H8zM8 13l3 3 5-6',
  reports: 'M4 20V4m0 16h17M9 15v-4m5 4V6m5 9V9',
  plus: 'M12 5v14M5 12h14',
  edit: 'M15 5l4 4M4 20l5-1L21 7q1-1 0-2l-2-2q-1-1-2 0L5 15z',
  x: 'M6 6l12 12M6 18 18 6',
  check: 'm4 12 5 5L20 6',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  gear: 'M4 7h8m4 0h4M4 17h3m4 0h9M16 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  right: 'M5 12h14m-6-6 6 6-6 6',
  open: 'M13 4h7v7m0-7L10 14m0-9H4v15h15v-6',
  save: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  card: 'M5 3h14v18H5zM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM8 17q4-5 8 0',
  lore: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  preset: 'M4 6h8m4 0h4M4 12h3m4 0h9M4 18h8m4 0h4M12 4v4h4V4zM7 10v4h4v-4zM12 16v4h4v-4z',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  refresh: 'M21 5v6h-6M3 19v-6h6M20 10A8.5 8.5 0 0 0 4 7m0 7a8.5 8.5 0 0 0 16 3',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
};
const icon = (k) =>
  k
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`
    : '';
const btn = (a, t, k = '', cls = '', i = '', extra = '') =>
  `<button type="button" class="${cls}" data-action="${a}" data-index="${i}" ${extra}>${icon(k)}${t}</button>`;
const mini = (a, label, k, i = '') =>
  btn(a, '', k, 'mini', i, `aria-label="${esc(label)}" title="${esc(label)}"`);
const noun = (n, s) =>
  n + ' ' + (n === 1 ? s : s === 'entry' ? 'entries' : s === 'reply' ? 'replies' : s + 's');
const pages = {
  users: 'Entries',
  models: 'Models',
  scenes: 'Scenes',
  run: 'Run',
  jury: 'Jury',
  reports: 'Reports',
};
const stages = {
  draft: 'Draft',
  running: 'Running',
  paused: 'Paused',
  review: 'Jury review',
  final: 'Finalized',
};
let state,
  tab = 'users',
  catalog = { online: false, models: [] },
  timer,
  toastTimer,
  working = false;
const modal = $('#modal');
const editable = () => state.stage === 'draft';
const startTab = () =>
  ({ draft: 'users', running: 'run', paused: 'run', review: 'jury', final: 'reports' })[state.stage];
function notice(message, bad = false) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.toggle('bad', bad);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), bad ? 7000 : 3200);
}
const site = globalThis.creatorLabSite;
const sessionKey = 'creator-lab.desktop.v1';
let owner = '';
function desktopHeaders() {
  return { 'X-Creator-Lab': '1', ...(owner && { Authorization: 'Bearer ' + owner }) };
}
async function request(path, body) {
  if (site) {
    if (path === '/api/action') return site.send('command', { command: body });
    if (path === '/api/models') return site.send('models');
    if (path.startsWith('/api/state'))
      return site.send('state', { id: new URL(path, 'https://localhost').searchParams.get('id') });
    throw Error('Unsupported organizer request.');
  }
  const r = await fetch(path, {
    headers: { ...desktopHeaders(), ...(body && { 'Content-Type': 'application/json' }) },
    redirect: 'error',
    credentials: 'omit',
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  const data = await r.json();
  if (r.status === 403 && state) {
    modal.close();
    clearTimeout(timer);
    state = null;
    $('#tools').replaceChildren();
    $('#main').textContent = data.error;
  }
  if (!r.ok) throw Error(data.error || 'Unable to complete this step.');
  return data;
}
const call = (action, body = {}) =>
  request('/api/action', { action, id: state.id, version: state.version, ...body });
function rememberContest() {
  if (site) site.send('selected', { id: state.id }).catch(() => {});
  else history.replaceState(null, '', '#' + state.id);
}
async function load(id, initial = false) {
  state = await request('/api/state' + (id ? '?id=' + encodeURIComponent(id) : ''));
  if (initial) tab = startTab();
  rememberContest();
  render();
}
async function change(action, data = {}, next, message) {
  const before = state.stage;
  state = await call(action, data);
  if (next) tab = next;
  rememberContest();
  render();
  if (message) notice(message);
  if (before === 'draft' && state.stage === 'running') window.scrollTo(0, 0);
}
function save(draft, message = 'Changes saved') {
  return change('save', { draft }, null, message);
}
async function guarded(fn) {
  if (working) return;
  working = true;
  const submit = $('#modal button[type=submit]');
  if (submit) submit.disabled = true;
  try {
    await fn();
  } catch (e) {
    const msg =
      e.message === 'Failed to fetch'
        ? 'Cannot reach Creator Lab. Reopen the local app and refresh.'
        : e.message;
    if (modal.open && $('#form-error')) {
      $('#form-error').textContent = msg;
      $('#form-error').hidden = false;
    } else notice(msg, true);
  } finally {
    working = false;
    if (submit) submit.disabled = false;
  }
}
function form(title, content, submit, handler, wide = false) {
  modal.className = wide ? 'wide' : '';
  modal.innerHTML = `<form><div class="dialog-head"><h2 id="modal-title">${title}</h2>${mini('close', 'Close', 'x')}</div>
 <div class="dialog-body">${content}</div><div class="form-actions"><div role="alert" hidden id="form-error"></div>
 ${btn('close', 'Cancel')}<button type="submit" class="primary">${submit}</button></div></form>`;
  modal.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    guarded(async () => {
      await handler(Object.fromEntries(new FormData(e.target)));
      if (modal.querySelector('form') === e.target) modal.close();
    });
  };
  if (!modal.open) modal.showModal();
}
const input = (label, name, value, attrs = 'required maxlength="200"') =>
  `<label class="field">${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const num = (label, name, value, min, max, step = 1) =>
  input(label, name, value, `type="number" step="${step}" min="${min}" max="${max}" required`);
const help = (s) => `<p class="hint">${s}</p>`;
const block = (title, tool, body, cls = '') =>
  `<section class="panel ${cls}"><div class="panel-head"><h2>${title}</h2>${tool}</div>${body}</section>`;
const blank = (k, title, desc, action = '') =>
  `<div class="blank"><span class="tile">${icon(k)}</span><h3>${title}</h3>${help(desc)}${action}</div>`;
const d = () => state.draft;
const fName = (r) => esc(state.names[r]);
const planAction = () =>
  !d().entries.length
    ? btn('entry', 'Add entry', 'plus', 'primary full')
    : !d().models.length
      ? btn('tab', 'Choose models', 'models', 'primary full', 'models')
      : btn('plan', 'Review & run', 'run', 'primary full');
function sidebar() {
  const draft = d();
  const row = (k, name, x) =>
    `<div class="summary-label">${name}</div><button class="summary-row" data-action="tab" data-index="${k}">${icon(k)}<span>${x}</span>${icon(editable() ? 'edit' : 'right')}</button>`;
  const detail = (name, x) =>
    `<button data-action="settings" class="detail"><span class="summary-label">${name}</span><b>${x}</b></button>`;
  const show = (a, format) =>
    a.length > 3
      ? a.slice(0, 2).map(format).join('<br>') + '<br>+' + (a.length - 2) + ' more'
      : a.map(format).join('<br>');
  return block(
    'Run setup',
    '',
    row('models', 'Models', show(draft.models, (m) => esc(m.id)) || 'Choose models') +
      row(
        'scenes',
        'Scenes',
        show(draft.scenes, (s) => esc(s.id) + ' <small> · ' + noun(s.turns.length, 'turn') + '</small>'),
      ) +
      '<div class="pair">' +
      detail(
        draft.seeds.length === 1 ? 'Seed' : 'Seeds',
        draft.seeds.length === 1 ? draft.seeds[0] : draft.seeds.length + ' selected',
      ) +
      detail('Jurors', draft.judges) +
      '</div>' +
      (editable()
        ? planAction()
        : btn(
            'tab',
            state.stage === 'review'
              ? 'Review ballots'
              : state.stage === 'final'
                ? 'View reports'
                : 'Run progress',
            'right',
            'primary full',
            startTab(),
          )),
    'aside',
  );
}
function intakePanel() {
  if (!editable() || !state.participantOrigin) return '';
  const scheduled = state.intakeStatus === 'upcoming';
  const expired = state.page?.closes <= Date.now();
  const title = state.accepting
    ? 'Submissions open'
    : scheduled
      ? 'Submissions scheduled'
      : expired
        ? 'Submissions closed'
        : 'Participant submissions';
  const hint = state.accepting
    ? 'New entries appear here automatically. Starting a run closes the form.'
    : scheduled
      ? 'Opens ' + new Date(state.page.opens).toLocaleString('en') + '.'
      : expired
        ? 'The deadline has passed. Edit the dates to reopen submissions.'
        : 'Let participants submit their own files on this computer.';
  return `<div class="intake"><div><h3>${title}</h3>${help(hint)}</div>
  <div class="actions">${expired ? btn('page', 'Edit dates', 'clock') : btn('open-intake', state.intakeEnabled ? 'View form link' : 'Open submissions', 'users', 'primary')}${state.intakeEnabled ? btn('close-intake', 'Close form') : ''}</div></div>`;
}
async function participantLink(entry) {
  const { secret, participantOrigin } = await call(entry ? 'reset-receipt' : 'open-intake', { entry });
  await load(state.id);
  const url =
    site?.catalog && !entry && state.page?.visible
      ? pageURL() + '/submit'
      : participantOrigin + (entry ? '/entry#' : '/submit#') + secret;
  form(
    entry ? 'New private link' : 'Submission form',
    help(
      entry
        ? 'Give this link only to the author. It replaces the previous link and opens their personal report when results are final.'
        : state.intakeStatus === 'upcoming'
          ? 'This form will accept entries starting ' + new Date(state.page.opens).toLocaleString('en') + '.'
          : 'Anyone with this link can submit an entry on this computer. Each author receives a separate private link after submitting.',
    ) +
      `<label class="field">${entry ? 'Private link' : 'Form link'}<input readonly id="invite-url" value="${esc(url)}"></label>
    <div class="actions">${btn('copy-link', 'Copy link', 'copy', 'primary')}<a class="button" rel="noreferrer noopener" target="_blank" href="${esc(url)}">${icon('open')}${entry ? 'Open entry' : 'Open form'}</a></div>`,
    'Done',
    () => {},
  );
  linkDialog();
}
function entryPage() {
  const received = new Set((state.submissions ?? []).map((row) => row.entry));
  const rows = d()
    .entries.map((e, i) => {
      const kinds = [
        ...(e.card ? ['card'] : []),
        ...(e.preset ? ['preset'] : []),
        ...(e.lorebooks?.length ? ['lore'] : []),
      ];
      const attachments = [e.card, e.preset, ...(e.lorebooks || []).map((b) => b.file)].filter(Boolean);
      return `<article class="entry"><div class="identity"><div class="tile tone-${kinds[0]}">${icon(kinds[0])}</div>
   <div><h3>${esc(e.title)}</h3><span>${esc(e.author || 'Anonymous')}${received.has(e.id) ? ' · Submitted' : ''}</span></div></div>
   <div class="tags">${kinds.map((k) => `<span class="chip">${{ card: 'Card', preset: 'Preset', lore: 'Lorebook' }[k]}</span>`).join('')}</div>
   <small class="attachments">${attachments.map(fName).join(' · ')}</small>
   <div class="entry-actions">${received.has(e.id) ? mini('new-receipt', 'Replace private link for ' + e.title, 'lock', i) : editable() ? mini('entry', 'Edit ' + e.title, 'edit', i) : ''}${editable() ? mini('delete-entry', 'Remove ' + e.title, 'trash', i) : ''}</div></article>`;
    })
    .join('');
  const add = btn('entry', 'Add entry', 'plus', rows ? '' : 'primary');
  return (
    block(
      `Entries <span class="count">${d().entries.length}</span>`,
      editable() ? add : '',
      intakePanel() +
        (rows
          ? `<div class="column-labels"><span>Entry & author</span><span>Type</span><span>File</span></div>${rows}
    <div class="privacy">${icon('lock')}<span>Jurors see only the dialogue.</span></div>`
          : blank(
              'users',
              'Add your first entry',
              state.accepting
                ? 'Waiting for the first submission. You can also add an entry yourself.'
                : 'Upload a character card, preset, lorebook or a combination of files.',
            )),
    ) + sidebar()
  );
}
function pageURL() {
  return (site?.catalog ? site.catalog + '/' : state.participantOrigin + '/contest/') + state.page.handle;
}
function openPage() {
  return `<a class="button" rel="noopener noreferrer" target="_blank" href="${esc(pageURL())}">${icon('open')}View page</a>`;
}
function localMinute(value) {
  if (value == null) return '';
  const date = new Date(value);
  return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function editPage() {
  const p = state.page ?? {};
  const checkbox = (name, text, checked) =>
    `<label class="checkbox"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}>${text}</label>`;
  const date = (name, label) => input(label, name, localMinute(p[name]), 'type="datetime-local"');
  const share = p.visible
    ? `<div class="page-link"><input id="invite-url" aria-label="Contest page link" readonly value="${esc(pageURL())}">${btn('copy-link', 'Copy link', 'copy')}${openPage()}</div>`
    : '';
  form(
    'Contest page',
    `<label class="field">Page visibility<select name="visibility">
      <option value="hidden" ${!p.visible ? 'selected' : ''}>Hidden</option>
      <option value="link" ${p.visible && p.listed === false ? 'selected' : ''}>Direct link only</option>
      <option value="listed" ${p.visible && p.listed !== false ? 'selected' : ''}>Listed in All contests</option>
    </select></label>` +
      help(
        'Anyone with the local link can read the page and see final scores. Author names, comments and reports stay private.',
      ) +
      share +
      `<label class="field">Description<textarea name="description" rows="3" maxlength="6000" placeholder="What are you inviting creators to make?">${esc(p.description)}</textarea></label>
    <label class="field">Rules · one per line<textarea name="rules" rows="4" maxlength="12000" placeholder="Include eligible formats, limits and judging criteria.">${esc(p.rules)}</textarea></label>` +
      (state.cover ? checkbox('showCover', 'Show the current cover on the contest page', p.showCover) : '') +
      '<h3>Schedule</h3>' +
      help(
        'Optional dates in ' +
          esc(Intl.DateTimeFormat().resolvedOptions().timeZone) +
          '. Visitors see their local time.',
      ) +
      (editable()
        ? checkbox('intake', 'Accept entries during the submission window', state.intakeEnabled) +
          help(
            'Direct form links follow these dates even when the page is hidden. Leave either date blank for no limit. Unchecking closes the form and invalidates its direct link.',
          )
        : help('Submissions are locked. These dates are for display only.')) +
      `<div class="pair">${date('opens', 'Submissions open')}${date('closes', 'Submission deadline')}</div>` +
      date('results', 'Expected results') +
      help('Winners appear when the organizer finalizes the results, even if the date changes.'),
    'Save page',
    async (v) => {
      const page = {
        visible: v.visibility !== 'hidden',
        listed: v.visibility === 'listed',
        showCover: !!v.showCover,
        description: v.description,
        rules: v.rules,
      };
      for (const field of ['opens', 'closes', 'results']) {
        if (!v[field]) continue;
        const n = new Date(v[field]).getTime();
        if (!Number.isFinite(n) || localMinute(n) !== v[field])
          throw Error('Choose a valid local date and time.');
        page[field] = n;
      }
      await change(
        'save-page',
        { page, intakeEnabled: !!v.intake },
        null,
        page.visible ? 'Contest page available locally' : 'Page saved · Hidden',
      );
    },
    true,
  );
}
const defaultArtwork = site?.artwork || '/coast.svg';
function coverURL() {
  return state.cover && !owner && !site
    ? '/cover?id=' + state.id + '&v=' + encodeURIComponent(state.cover.file)
    : defaultArtwork;
}
let coverObject;
async function showCover(img) {
  if ((!owner && !site) || !state.cover) return;
  if (site) {
    const { data } = await site.cover(state.id, state.cover.file);
    if (!img.isConnected) return;
    img.src = 'data:image/jpeg;base64,' + data;
    const preview = $('.cover-preview .art');
    if (preview && preview.getAttribute('src') === defaultArtwork && !$('#frame').disabled)
      preview.src = img.src;
    return;
  }
  const res = await fetch('/cover?id=' + state.id, {
    headers: desktopHeaders(),
    credentials: 'omit',
    redirect: 'error',
  });
  if (!res.ok) throw Error('Could not load the cover. Reopen the desktop organizer.');
  const cover = await res.blob();
  if (!img.isConnected) return;
  if (coverObject) URL.revokeObjectURL(coverObject);
  img.src = coverObject = URL.createObjectURL(cover);
  const preview = $('.cover-preview .art');
  if (preview && preview.getAttribute('src') === defaultArtwork && !$('#frame').disabled)
    preview.src = coverObject;
}
function position(img, frame) {
  const { x, y, zoom } = frame || { x: 50, y: 50, zoom: 100 };
  img.style.objectPosition = x + '% ' + y + '%';
  img.style.transformOrigin = x + '% ' + y + '%';
  img.style.transform = 'scale(' + zoom / 100 + ')';
}
function render() {
  clearTimeout(timer);
  const draft = d(),
    stage = state.stage;
  document.title = draft.title + ' · Creator Lab';
  $('#tools').innerHTML =
    `${!site && state.participantOrigin ? `<a class="browse" target="_blank" rel="noopener noreferrer" href="${esc(state.participantOrigin)}/contests">All contests ${icon('open')}</a>` : ''}
    <select id="switch" aria-label="Switch contest">${state.contests.map((c) => `<option value="${c.id}" ${state.id === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>
 ${btn('new', 'New contest', 'plus')}`;
  $('#main').innerHTML = `<section class="hero"><div class="hero-text">
 <div class="kicker">Contest organizer</div>
 <div class="headline"><h1>${esc(draft.title)}</h1><span class="pill ${stage}">${stages[stage]}</span></div>
 <div class="meta"><span>${icon('users')}${noun(draft.entries.length, 'entry')}</span><span>${icon('models')}${noun(draft.models.length, 'model')}</span><span>${icon('scenes')}${noun(state.progress.total, 'reply')}</span></div>
 ${state.participantOrigin ? `<div class="actions page-tools">${btn('page', 'Contest page', 'page')}${state.page?.visible ? openPage() : ''}</div>` : ''}</div>
 <img class="art" src="${coverURL()}" alt="">${btn('cover', '<span>Change cover</span>', 'picture', 'cover-button', '', 'aria-label="Change cover"')}</section>
 <div class="navigation"><nav aria-label="Contest sections">${Object.entries(pages)
   .map(([k, label]) =>
     btn('tab', label, k, tab === k ? 'active' : '', k, tab === k ? 'aria-current="page"' : ''),
   )
   .join('')}</nav>
 <div class="extras">${mini('copy', 'Duplicate as draft', 'copy') + mini('settings', 'Contest settings', 'gear')}</div></div>
 <div class="grid ${['jury', 'reports'].includes(tab) ? 'single' : ''}">${{ users: entryPage, models: modelPage, scenes: scenePage, run: runPage, jury: juryPage, reports: reportPage }[tab]()}</div>`;
  position($('.hero .art'), state.cover);
  showCover($('.hero .art')).catch((e) => notice(e.message, true));
  if (stage === 'running' || state.running || stage === 'review' || state.intakeEnabled)
    timer = setTimeout(poll, stage === 'running' ? 1200 : 3000);
}
async function poll() {
  if (working || modal.open) {
    timer = setTimeout(poll, 900);
    return;
  }
  const id = state.id,
    version = state.version;
  try {
    const next = await request('/api/state?id=' + id);
    if (state.id !== id || state.version !== version || working || modal.open) {
      if (state.id === id) timer = setTimeout(poll, 900);
      return;
    }
    if (next.submissions?.length > state.submissions?.length) notice('New submission received');
    if (next.jury?.received > state.jury?.received)
      notice('Review received · ' + next.jury.received + ' of ' + next.draft.judges + ' returned');
    if (
      state.stage === next.stage &&
      version === next.version &&
      state.intakeStatus === next.intakeStatus &&
      JSON.stringify(state.access) === JSON.stringify(next.access) &&
      state.stage !== 'running'
    ) {
      const changed = JSON.stringify(next.jury) !== JSON.stringify(state.jury);
      state = next;
      if (tab === 'jury' && changed) refreshJury();
      if (next.running || next.stage === 'review' || next.intakeEnabled) timer = setTimeout(poll, 3000);
      return;
    }
    if (state.stage === next.stage && version === next.version && next.running) {
      state = next;
      if (tab === 'run' && next.stage === 'running') $('.grid').innerHTML = runPage();
      timer = setTimeout(poll, 1200);
      return;
    }
    if (
      tab === 'jury' &&
      state.stage === 'review' &&
      next.stage === 'review' &&
      JSON.stringify(state.cover) === JSON.stringify(next.cover)
    ) {
      state = next;
      refreshJury();
      timer = setTimeout(poll, 3000);
      return;
    }
    const wasRunning = state.stage === 'running';
    state = next;
    if (wasRunning && state.stage === 'review') notice('Run complete. Review sheets are ready.');
    render();
  } catch {
    if (!state) return;
    notice('Connection lost. Retrying…', true);
    timer = setTimeout(poll, 3000);
  }
}
function settings() {
  const draft = d();
  const content = draft.includeRequests ? 'turns' : draft.includeReplies ? 'replies' : 'none';
  form(
    'Contest settings',
    `<fieldset ${editable() ? '' : 'disabled'}>${input('Contest title', 'title', draft.title)}
 <div class="pair">${num('Jurors', 'judges', draft.judges, 1, 100)}${num('Ratings required per reply', 'minimum', draft.minimum, 1, 100)}</div>
 ${input('Seeds, separated by commas', 'seeds', draft.seeds.join(', '), 'required')}
 ${input('Player name', 'player', draft.player)}
 <label class="field">Private report content<select name="reportContent">
   ${option('none', 'Checks and feedback only', content)}
   ${option('replies', 'Model replies only', content)}
   ${option('turns', 'Full turns · user request and model reply', content)}
 </select></label>
 ${help('Checks and feedback are always included. Full turns show each author the test messages and replies for their entry. Review private reports before finalizing.')}</fieldset>
 ${help('Every model uses the same scenes and seeds. Each juror receives every scored reply. All ballots must be returned before finalizing.')}`,
    editable() ? 'Save settings' : 'Done',
    async (v) => {
      if (!editable()) return;
      if (!/^\s*\d+(\s*,\s*\d+)*\s*$/.test(v.seeds)) throw Error('Use whole numbers separated by commas.');
      await save({
        ...draft,
        title: v.title.trim(),
        judges: +v.judges,
        minimum: +v.minimum,
        seeds: v.seeds.split(',').map(Number),
        player: v.player.trim(),
        includeReplies: v.reportContent === 'replies' || v.reportContent === 'turns',
        includeRequests: v.reportContent === 'turns',
      });
    },
  );
}
function newContest(copy) {
  form(
    copy ? 'Duplicate as draft' : 'New contest',
    input('Contest title', 'title', copy ? d().title + ' · Copy' : '') +
      (copy
        ? help(
            'Copy the entries, files and settings into a new draft. Votes and results stay in the original contest.',
          )
        : `<label class="checkbox"><input type="checkbox" name="sample">Use The Last Ferry example</label>${help('The example includes two sample cards, a preset, a lorebook and a short scene.')}`),
    copy ? 'Create copy' : 'Create contest',
    (v) => change(copy ? 'copy' : 'create', { title: v.title, sample: !!v.sample }, 'users', 'Draft created'),
  );
}
function danger(title, detail, label, fn) {
  form(title, `<p>${detail}</p>`, label, fn);
}
function slot(kind, label, ref) {
  const accept = kind === 'card' ? '.png,.json' : '.json';
  return `<div class="file-slot" data-kind="${kind}" data-ref="${ref || ''}"><span>${label}</span>
 <label class="picker">${icon('upload')}<span>${ref ? fName(ref) : kind === 'card' ? 'Choose JSON or PNG' : 'Choose JSON'}</span><input type="file" accept="${accept}" aria-label="${label}"></label>
 ${mini('clear-file', 'Clear ' + label, 'x')}</div>`;
}
function bookRow(b = {}, index = 0) {
  return `<div class="book-row">${slot('lore', 'Lorebook', b.file)}<div class="pair">${input('Binding', 'binding', b.binding || 'book' + (index + 1), 'required maxlength="96" pattern="[a-zA-Z0-9][a-zA-Z0-9._\\-]*"')}
 <label class="field">Scope<select name="kind">${['character', 'chat', 'global', 'persona'].map((k) => `<option ${b.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label></div></div>`;
}
function fileFields(a) {
  return `<div class="pair">${slot('card', 'Character card', a.card)}${slot('preset', 'MORS preset', a.preset)}</div>
 <div id="books">${(a.lorebooks || []).map(bookRow).join('')}</div>${btn('more-book', 'Add lorebook', 'plus', 'subtle')}`;
}
async function fileRef(node) {
  const file = node.querySelector('input').files[0];
  if (!file) return node.dataset.ref || undefined;
  if (file.size > 16777216) throw Error('Choose a file up to 16 MiB.');
  const data = await base64(file);
  return (await call('upload', { data, kind: node.dataset.kind, name: file.name })).ref;
}
async function attachments() {
  const card = await fileRef($('[data-kind=card]')),
    preset = await fileRef($('[data-kind=preset]'));
  const lorebooks = [];
  for (const node of $$('.book-row')) {
    const file = await fileRef(node.querySelector('.file-slot'));
    if (!file) throw Error('Choose a lorebook file or remove the empty row.');
    lorebooks.push({
      file,
      binding: node.querySelector('[name=binding]').value,
      kind: node.querySelector('[name=kind]').value,
    });
  }
  return { ...(card && { card }), ...(preset && { preset }), ...(lorebooks.length && { lorebooks }) };
}
function entry(i) {
  const draft = d(),
    e = draft.entries[i];
  let n = draft.entries.length + 1;
  const next = () => 'entry-' + String(n).padStart(2, '0');
  while (draft.entries.some((row) => row.id === next())) n++;
  form(
    e ? 'Edit entry' : 'Add entry',
    input('Entry title', 'title', e?.title || '') +
      `<div class="pair">${input('Author · private', 'author', e?.author || '', 'maxlength="200" placeholder="Optional"')}${input('Public entry ID', 'id', e?.id || next(), 'required maxlength="96"')}</div>` +
      help(
        'Attach at least one asset. Entry files override the corresponding shared files for every scene.',
      ) +
      fileFields(e || {}),
    e ? 'Save entry' : 'Add entry',
    async (v) => {
      const assets = await attachments();
      if (!Object.keys(assets).length) throw Error('Choose a card, preset or lorebook.');
      const row = {
        title: v.title.trim(),
        id: v.id.trim(),
        ...(v.author.trim() && { author: v.author.trim() }),
        ...assets,
      };
      const entries = [...draft.entries];
      if (e) entries[i] = row;
      else entries.push(row);
      await save({ ...draft, entries }, e ? 'Entry saved' : 'Entry added');
    },
    true,
  );
}

function editCover() {
  let custom = !!state.cover,
    data,
    preview,
    serial = 0;
  const settings = state.cover || { x: 50, y: 50, zoom: 100 };
  const slider = (text, key, min, max) =>
    `<label class="field">${text}<input type="range" min="${min}" max="${max}" name="${key}" value="${settings[key]}"></label>`;
  form(
    'Contest cover',
    `<div class="cover-preview"><img class="art" src="${coverURL()}" alt="Cover preview"><strong>${esc(d().title)}</strong></div>
 <div class="actions"><label class="picker">${icon('upload')}Choose image<input id="cover-file" type="file" accept="image/png,image/jpeg,image/webp"></label>
 ${btn('reset-cover', 'Restore default cover', 'refresh')}</div>
 ${help('PNG, JPEG or WebP up to 16 MiB. New images are private until you choose to show them in Contest page.')}
 <fieldset id="frame" ${custom ? '' : 'disabled'}>${slider('Zoom', 'zoom', 100, 300)}<div class="pair">${slider('Horizontal position', 'x', 0, 100)}${slider('Vertical position', 'y', 0, 100)}</div></fieldset>`,
    'Save cover',
    (v) =>
      change(
        'cover',
        custom ? { x: +v.x, y: +v.y, zoom: +v.zoom, data } : { reset: true },
        null,
        custom ? 'Cover saved' : 'Default cover restored',
      ),
    true,
  );
  const img = $('.cover-preview .art'),
    frame = $('#frame'),
    pick = $('#cover-file'),
    submit = $('#modal button[type=submit]');
  if ((owner || site) && custom) img.src = $('.hero .art').src;
  const reset = () => {
    for (const key of ['x', 'y', 'zoom']) frame.elements[key].value = key === 'zoom' ? 100 : 50;
  };
  const refresh = () => position(img, Object.fromEntries(new FormData($('#modal form'))));
  const release = () => {
    if (preview) URL.revokeObjectURL(preview);
    preview = undefined;
  };
  modal.addEventListener(
    'close',
    () => {
      serial++;
      release();
    },
    { once: true },
  );
  $('#modal [data-action=reset-cover]').onclick = () => {
    serial++;
    release();
    pick.value = '';
    custom = false;
    data = undefined;
    img.src = defaultArtwork;
    frame.disabled = true;
    reset();
    position(img);
    submit.disabled = false;
    $('#form-error').hidden = true;
  };
  frame.oninput = refresh;
  const hero = $('.hero');
  $('.cover-preview').style.aspectRatio = String(hero.clientWidth / hero.clientHeight);
  position(img, settings);
  pick.onchange = async () => {
    const file = pick.files[0];
    if (!file) return;
    const mine = ++serial;
    submit.disabled = true;
    $('#form-error').hidden = true;
    try {
      if (!['image/jpeg', 'image/webp', 'image/png'].includes(file.type) || file.size > 16777216)
        throw Error('Choose a PNG, JPEG or WebP up to 16 MiB.');
      const image = await createImageBitmap(file).catch(() => {
        throw Error('Cannot read this image. Try another file.');
      });
      if (mine !== serial) {
        image.close();
        return;
      }
      // Re-encode pixels locally so EXIF and other embedded metadata stay out of the workspace.
      const canvas = document.createElement('canvas'),
        scale = Math.min(1, 2560 / image.width, 1800 / image.height);
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#e9edff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      image.close();
      const jpeg = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.91));
      if (!jpeg || jpeg.size > 8 * 1024 * 1024) throw Error('Try a smaller image.');
      const bytes = await base64(jpeg);
      if (mine !== serial) return;
      release();
      preview = URL.createObjectURL(jpeg);
      img.src = preview;
      data = bytes;
      custom = true;
      frame.disabled = false;
      reset();
      refresh();
    } catch (e) {
      if (mine === serial) {
        $('#form-error').textContent = e.message;
        $('#form-error').hidden = false;
      }
    } finally {
      if (mine === serial) {
        submit.disabled = false;
        pick.value = '';
      }
    }
  };
}
function base64(file) {
  return new Promise((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(reader.result.split(',')[1]);
    reader.onerror = () => fail(Error('Cannot read this file.'));
    reader.readAsDataURL(file);
  });
}
function item(k, title, detail, actions = '', extra = '') {
  return `<article class="row"><div class="identity"><div class="tile">${icon(k)}</div><div><h3>${title}</h3><span>${detail}</span></div></div><div class="actions">${actions}</div>${extra}</article>`;
}
function editButtons(type, title, i, remove = true) {
  return editable()
    ? mini(type, 'Edit ' + title, 'edit', i) +
        (remove ? mini('delete-' + type, 'Remove ' + title, 'trash', i) : '')
    : '';
}
function modelPage() {
  const selected = d()
    .models.map((m, i) =>
      item(
        'models',
        esc(m.id),
        esc(m.model) +
          ' · ' +
          (m.api === 'ollama.chat' ? 'Ollama' : 'OpenAI compatible') +
          '<br>' +
          m.context_tokens +
          ' context · ' +
          m.max_tokens +
          ' output · Temp ' +
          (m.params?.temperature ?? 'default') +
          (m.params?.top_p === undefined ? '' : ' · Top P ' + m.params.top_p),
        editButtons('model', m.id, i),
      ),
    )
    .join('');
  const rows = catalog.models
    .map((m, i) => {
      const added = d().models.some((model) => model.model === m.name && model.api === 'ollama.chat');
      return `<div class="local-model" data-search="${esc(m.name.toLowerCase())}"><span>${esc(m.name)}<small>${m.size ? (m.size / 1e9).toFixed(1) + ' GB' : ''}</small></span>
   ${added ? '<span class="chip success">Selected</span>' : btn('choose-model', 'Select', 'plus', '', i)}</div>`;
    })
    .join('');
  const discover = editable()
    ? block(
        'Local Ollama models',
        mini('refresh', 'Refresh models', 'refresh'),
        rows
          ? `<input type="search" id="search-model" placeholder="Find an installed model" aria-label="Find an installed model"><div class="catalog">${rows}</div><p class="hint" id="no-match" hidden>No matches. Try a shorter name.</p>`
          : help(
              catalog.online
                ? 'No models found. Install a model in Ollama, then refresh.'
                : 'Ollama is unavailable at 127.0.0.1:11434. Start it and refresh, or add a local endpoint manually.',
            ),
      )
    : '';
  return (
    '<div class="stack">' +
    block(
      'Selected models <span class="count">' + d().models.length + '</span>',
      editable() ? btn('model', 'Add manually', 'plus') : '',
      selected || help('Select installed models below or connect a local OpenAI-compatible endpoint.'),
    ) +
    experimentPanel() +
    challengePanel() +
    discover +
    '</div>' +
    sidebar()
  );
}
function experimentalProfiles() {
  return d().models.filter((m) => m.api === 'ollama.chat' && m.context_tokens);
}
function experimentPanel() {
  const x = d().contextExperiment;
  const base = experimentalProfiles().find((m) => m.id === x?.model_id);
  const title = base
    ? esc(base.id) + ' · ' + base.context_tokens + ' vs ' + x.context_tokens + ' tokens'
    : 'Off';
  return block(
    'Context experiment',
    editable() && experimentalProfiles().length
      ? btn('experiment', x ? 'Edit experiment' : 'Set up', 'edit')
      : '',
    '<strong>' +
      title +
      '</strong>' +
      help(
        base
          ? 'Each entry gets a private comparison. Only the original context goes to the jury and standings.'
          : 'Select an Ollama profile to compare its scored run with a larger context in private reports.',
      ),
  );
}
function challengePanel() {
  const x = d().contextExperiment;
  if (!x) return '';
  const c = x.challenge;
  return block(
    'Long Context Challenge',
    editable() ? btn('challenge', c ? 'Edit challenge' : 'Add challenge', 'edit') : '',
    c
      ? `<strong>${esc(c.id)} · ${noun(c.turns.length, 'turn')}</strong>` +
          help(
            esc(x.model_id) +
              ' · ' +
              c.turns.length * d().seeds.length * 2 +
              ' extra replies' +
              ' per entry. Both windows run privately. No jury ratings or points.',
          )
      : help(
          'Add a separate scene at both context sizes. Each conversation starts fresh and stays out of judging.',
        ),
  );
}
function challengeForm() {
  const draft = d(),
    x = draft.contextExperiment,
    c = x.challenge;
  form(
    'Long Context Challenge',
    help(
      'Import one JSON document with id, turns and checks. Each entry uses the first scene’s files, the selected model and both windows. No scored dialogue is copied.',
    ) +
      `<label class="field">Import challenge<input type="file" id="challenge-file" accept=".json,application/json"></label>
     <label class="field">Challenge JSON<textarea name="challenge" rows="11" spellcheck="false" required>${c ? esc(JSON.stringify(c, null, 2)) : ''}</textarea></label>
     ${c ? '<label><input type="checkbox" name="remove"> Remove this challenge and keep the short experiment</label>' : ''}`,
    'Save challenge',
    async (v) => {
      const updated = { ...x };
      if (v.remove) delete updated.challenge;
      else {
        try {
          updated.challenge = JSON.parse(v.challenge);
        } catch {
          throw Error('Enter valid JSON for the challenge.');
        }
      }
      await save(
        { ...draft, contextExperiment: updated },
        v.remove ? 'Challenge removed' : 'Challenge saved',
      );
    },
    true,
  );
  const text = $('#modal [name=challenge]');
  if (c)
    $('#modal [name=remove]').onchange = (e) => {
      text.disabled = e.target.checked;
    };
  $('#challenge-file').onchange = (e) =>
    guarded(async () => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) throw Error('Choose a challenge file up to 2 MiB.');
      const contents = await file.text();
      text.value = contents.replace(/^\uFEFF/, '');
    });
}
function experimentForm() {
  const draft = d(),
    x = draft.contextExperiment;
  const profiles = experimentalProfiles();
  const id = x?.model_id ?? profiles[0].id;
  form(
    'Context experiment',
    `<label class="field">Scored profile<select name="baseline">
      ${option('', 'Off', id)}
      ${profiles.map((m) => option(m.id, m.id + ' · ' + m.context_tokens + ' tokens', id)).join('')}
    </select></label>
    ${num('Experimental context tokens', 'window', x?.context_tokens ?? 16384, 2, 2147483647)}
    ${help('Uses the same files, player turns, seeds and generation settings. The extra replies stay out of scoring. Your private report settings apply to both runs.')}`,
    'Save experiment',
    async (v) => {
      const updated = { ...draft };
      if (v.baseline) updated.contextExperiment = { ...x, model_id: v.baseline, context_tokens: +v.window };
      else if (x?.challenge)
        throw Error('Remove the Long Context Challenge before switching off its windows.');
      else delete updated.contextExperiment;
      await save(updated, 'Experiment saved');
    },
  );
  $('#modal [name=baseline]').onchange = (e) => {
    $('#modal [name=window]').disabled = !e.target.value;
  };
}
function model(i, local) {
  const draft = d(),
    m = draft.models[i];
  const name = local?.name || m?.model || '';
  const id = (
    name
      .split('/')
      .pop()
      .split(':')[0]
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/^[^a-zA-Z0-9]+/, '') || 'model'
  ).slice(0, 85);
  let proposed = id,
    n = 1;
  while (draft.models.some((a) => a.id === proposed)) proposed = id + '-' + ++n;
  const ollama = m ? m.api === 'ollama.chat' : !!local;
  form(
    m ? 'Edit model' : 'Add model',
    `<div class="pair">${input('Profile ID', 'id', m?.id || proposed, 'required maxlength="96"')}
 <label class="field">API<select name="api"><option value="ollama.chat" ${ollama ? 'selected' : ''}>Ollama</option><option value="openai.chat" ${ollama ? '' : 'selected'}>OpenAI compatible</option></select></label></div>
 ${input('Model name', 'model', name, 'required maxlength="512" placeholder="Exact name used by the local server"')}
 ${input('Local server URL', 'url', m?.base_url || (ollama ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1'), 'required type="url"')}
 ${help('Use a loopback address without an API key. Only select models served locally.')}
 <div class="pair">${num('Context tokens', 'context', m?.context_tokens ?? 8192, 2, 2147483647)}${num('Max output tokens', 'tokens', m?.max_tokens ?? 256, 1, 2147483647)}</div>
 <div class="pair">${num('Temperature', 'temp', m?.params?.temperature ?? 0.65, 0, 10, 'any')}
 ${input('Top P', 'top_p', m?.params?.top_p ?? '', 'type="number" min="0" max="1" step="any" placeholder="Model default"')}</div>
 <div><label class="field" id="think" ${ollama ? '' : 'hidden'}>Thinking<select name="think"><option value="">Model default</option><option value="off" ${m?.think === false ? 'selected' : ''}>Off</option><option value="on" ${m?.think === true ? 'selected' : ''}>On</option></select></label></div>`,
    m ? 'Save model' : 'Add model',
    async (v) => {
      const profile = {
        id: v.id.trim(),
        model: v.model.trim(),
        api: v.api,
        base_url: v.url.trim(),
        context_tokens: +v.context,
        max_tokens: +v.tokens,
        params: { ...m?.params, temperature: +v.temp },
      };
      if (v.top_p === '') delete profile.params.top_p;
      else profile.params.top_p = +v.top_p;
      if (v.api === 'ollama.chat' && v.think) profile.think = v.think === 'on';
      const models = [...draft.models];
      if (m) models[i] = profile;
      else models.push(profile);
      const updated = { ...draft, models };
      if (m && draft.contextExperiment?.model_id === m.id) {
        if (profile.api !== 'ollama.chat')
          throw Error('Turn off the context experiment before switching API.');
        updated.contextExperiment = { ...draft.contextExperiment, model_id: profile.id };
      }
      await save(updated, m ? 'Profile saved' : 'Model selected');
    },
  );
  $('#modal [name=api]').onchange = (e) => {
    const ollama = e.target.value === 'ollama.chat';
    $('#think').hidden = !ollama;
    const server = $('#modal [name=url]');
    if (['http://127.0.0.1:11434', 'http://127.0.0.1:1234/v1'].includes(server.value))
      server.value = ollama ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1';
  };
}
function scenePage() {
  const draft = d(),
    a = draft.shared;
  const checks = indexChecks();
  const rows = draft.scenes
    .map((s, i) =>
      item(
        'scenes',
        esc(s.id),
        noun(s.turns.length, 'turn'),
        editButtons('scene', s.id, i, draft.scenes.length > 1),
        sceneTurns(s, i, checks),
      ),
    )
    .join('');
  const files = [
    ['Character card', fName(a.card) || 'No shared card'],
    ['Preset', fName(a.preset) || 'Creator Lab · Neutral'],
    ['Lorebooks', a.lorebooks?.map((b) => fName(b.file)).join(', ') || 'None'],
  ];
  return (
    '<div class="stack">' +
    checkOverview() +
    block('Scenes', editable() ? btn('scene', 'Add scene', 'plus') : '', rows) +
    block(
      'Shared files',
      editable() ? btn('shared', 'Edit files', 'edit') : '',
      help('Used for every scene unless an entry supplies its own file of the same type.') + facts(files),
    ) +
    '</div>' +
    sidebar()
  );
}
function facts(pairs) {
  return (
    '<dl>' + pairs.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('') + '</dl>'
  );
}
function scene(i, focusTurn) {
  const draft = d(),
    s = draft.scenes[i];
  const checks = indexChecks();
  if (state.checkEditor.error) return notice('Replace or clear invalid checks before changing scenes.', true);
  form(
    s ? 'Edit scene' : 'Add scene',
    input('Scene ID', 'id', s?.id || '', 'required maxlength="96" placeholder="harbor-crossing"') +
      help(
        'Enter the player messages in order. Each model sees its own previous responses. Add optional checks below each turn to evaluate the reply, lore or state.',
      ) +
      `<div id="turns">${(s?.turns || ['']).map((text, n) => turn(text, s ? checksFor(checks, s.id, n + 1) : [])).join('')}</div>${btn('more-turn', 'Add turn', 'plus', 'subtle')}`,
    s ? 'Save scene' : 'Add scene',
    async (v) => {
      const nodes = $$('#turns .turn');
      const row = { id: v.id.trim(), turns: nodes.map((node) => node.querySelector('.player-text').value) };
      if (!row.turns.length) throw Error('Add at least one player turn.');
      const scenes = [...draft.scenes];
      if (s) scenes[i] = row;
      else scenes.push(row);
      await saveSceneChecks(
        scenes,
        s?.id,
        nodes.flatMap((node, n) => readChecks(node, row.id, n + 1)),
        'Scene saved',
      );
    },
    true,
  );
  if (focusTurn !== undefined) {
    const node = $$('#turns .turn')[focusTurn];
    const existing = node.querySelector('.check-kind');
    if (!existing) addCheck(node);
    else {
      existing.focus();
      node.scrollIntoView({ block: 'start' });
    }
  }
}
function shared() {
  const draft = d();
  form(
    'Shared files',
    help(
      'Entry files override shared files by type. Leave the preset empty to use the built-in neutral preset.',
    ) + fileFields(draft.shared),
    'Save files',
    async () => save({ ...draft, shared: await attachments() }, 'Shared files saved'),
    true,
  );
}

function runPage() {
  const { stage, progress: p } = state,
    draft = d();
  const other = state.running && state.running !== state.id;
  const action = other
    ? help('Another contest is running. You can start this one when it finishes.')
    : stage === 'running'
      ? btn('pause', p.stopping ? 'Pausing…' : 'Pause run', 'pause', '', '', p.stopping ? 'disabled' : '')
      : stage === 'paused'
        ? btn('resume', 'Resume run', 'run', 'primary')
        : stage === 'draft'
          ? planAction()
          : btn('tab', 'Open jury', 'jury', 'primary', 'jury');
  const status = {
    draft: 'Ready for review',
    running: 'Generating replies',
    paused: 'Run paused',
    review: 'Run complete',
    final: 'Run complete',
  };
  return (
    block(
      status[stage],
      '',
      `<div class="run-status" role="status"><b>${p.done} / ${p.total} replies</b><span>${noun(p.errors, 'failed attempt')}</span></div>
 <progress value="${p.done}" max="${p.total || 1}"></progress>
 ${
   p.experiment
     ? `<div class="run-status"><b>Unscored · ${p.experiment.done} / ${p.experiment.total} replies</b><span>${noun(p.experiment.errors, 'failed attempt')}</span></div>
 <progress aria-label="Context experiment" value="${p.experiment.done}" max="${p.experiment.total || 1}"></progress>
 ${help(esc(draft.contextExperiment.model_id) + ' · ' + draft.contextExperiment.context_tokens + ' tokens · private reports only')}`
     : ''
 }
 ${
   p.challenge
     ? `<div class="run-status"><b>Long Context Challenge · ${p.challenge.done} / ${p.challenge.total} replies</b><span>${noun(p.challenge.errors, 'failed attempt')}</span></div>
 <progress aria-label="Long Context Challenge" value="${p.challenge.done}" max="${p.challenge.total || 1}"></progress>
 ${help('Both windows are unscored. Only complete pairs appear in the private comparison.')}`
     : ''
 }
 ${p.last ? help(esc(p.last)) : ''}${p.error ? `<p class="warning">${esc(p.error)}</p>` : ''}
 ${facts([
   ['Model profiles', draft.models.map((m) => esc(m.id)).join(', ') || 'None selected'],
   ['Player turns per scene', draft.scenes.map((s) => esc(s.id) + ' · ' + s.turns.length).join(', ')],
   ['Seeds', draft.seeds.join(', ')],
   ['Review sheets', draft.judges],
   ['Required ratings per reply', draft.minimum],
 ])}
 ${help(stage === 'draft' ? 'Review validates the files and shows the full workload before generation.' : 'Successful turns and MORS traces are saved locally. Duplicate this contest to run a different setup.')}
 <div class="actions bottom">${action}</div>`,
    ) +
    block(
      'Contest files',
      '',
      help('Entries, models and scenes are fixed once a run begins. You can still update the cover.') +
        btn('copy', 'Duplicate as draft', 'copy', 'full') +
        btn('settings', 'Contest settings', 'gear', 'full'),
      'aside',
    )
  );
}
async function review() {
  const p = await call('plan');
  form(
    'Review & run',
    facts([
      ['Entries', p.entries],
      ['Models', p.models],
      ['Conversations', p.conversations],
      ['Replies per juror', p.replies_per_sheet],
      ...(p.experiment
        ? [
            [
              'Unscored experiment',
              esc(p.experiment.model_id) + ' · ' + p.experiment.context_tokens + ' tokens',
            ],
            ['Extra replies for private reports', p.experiment.turns],
            ...(p.challenge
              ? [
                  ['Long Context Challenge · unscored', p.challenge.turns],
                  ['Challenge windows', p.challenge.contexts.join(' vs ') + ' tokens'],
                ]
              : []),
            ['Total replies to generate', p.turns + p.experiment.turns + (p.challenge?.turns ?? 0)],
          ]
        : []),
      ['Jurors', p.judges],
      ['Ratings required per reply', p.min_reviews],
    ]) +
      help(
        'All files passed validation. Starting closes submissions and locks entries, scenes and model settings. You can pause and resume this run.',
      ) +
      help(
        'Your model servers will receive the prompts. Check that the selected models run locally before starting.',
      ),
    'Start run',
    () => change('run', {}, 'run', 'Run started'),
  );
}
function link(kind, n, label, open = false) {
  if (site)
    return btn('site-file', label, open ? 'open' : 'save', '', n, `data-kind="${kind}" data-open="${open}"`);
  const url = '/file?id=' + state.id + '&kind=' + kind + '&n=' + n + (open ? '&open=1' : '');
  if (owner) return btn('export-file', label, open ? 'open' : 'save', '', '', 'data-path="' + esc(url) + '"');
  return `<a class="button" href="${url}" ${open ? 'target="_blank" rel="noopener"' : 'download'}>${icon(open ? 'open' : 'save')}${label}</a>`;
}
function awaitRun(title) {
  return block(
    title,
    '',
    blank(
      'clock',
      'Waiting for replies',
      'Blind sheets become available after the scored replies succeed and any context experiment finishes.',
      btn('tab', 'Go to run', 'run', 'primary', 'run'),
    ),
  );
}
const accessLabels = { local: 'Local review links', proxy: 'HTTPS review links' };
function accessPanel() {
  const { mode, reviewUrl } = state.access;
  const text =
    mode === 'local'
      ? 'These links work on this computer only. Open each one in a separate tab to test the jury workflow.'
      : 'Each link grants access to one review. Send it privately to a single judge.';
  return `<div class="access-panel"><div class="tile">${icon('lock')}</div><div><h3>${accessLabels[mode]}</h3>${help(text)}${mode === 'proxy' ? '<small>' + esc(reviewUrl) + '</small>' : ''}</div></div>`;
}
async function invite(number) {
  const { secret, expires, access } = await call('invite', { number });
  const url = access.reviewUrl + '#' + secret;
  await load(state.id);
  form(
    'Personal link · Sheet ' + String(number).padStart(3, '0'),
    `<div><h3>${accessLabels[access.mode]}</h3>${help(access.mode === 'local' ? 'For testing on this computer only. Open it in a new tab to try the judge’s view.' : 'Send this link privately to one judge. Anyone who has it can access the assigned review.')}</div>
 <label class="field">Review link<input readonly id="invite-url" value="${esc(url)}"></label>
 <div class="actions">${btn('copy-link', 'Copy link', 'copy', 'primary')}<a class="button" rel="noreferrer noopener" target="_blank" href="${esc(url)}">${icon('open')}Open review</a></div>
 ${help('Valid through ' + new Date(expires).toLocaleString('en') + ' or until the review is submitted or revoked. Revoking clears the saved draft.')}`,
    'Done',
    () => {},
  );
  linkDialog();
}
function linkDialog() {
  modal.querySelector('[data-action=close]:not(.mini)').hidden = true;
  modal.querySelector('a[target="_blank"]').addEventListener('click', () => modal.close());
  modal.addEventListener(
    'close',
    () => {
      if (!modal.open) modal.replaceChildren();
    },
    { once: true },
  );
}
async function copyLink(b) {
  const field = $('#invite-url');
  try {
    if (site) await site.send('copy', { text: field.value });
    else await navigator.clipboard.writeText(field.value);
    b.textContent = 'Copied';
  } catch {
    field.select();
    b.textContent = 'Select and copy';
  }
}
function feedbackRows(j) {
  if (!j.feedback) return '';
  const number = (n) => (n === null ? '—' : n.toFixed(2));
  return (
    '<div class="feedback"><h3>Submitted feedback</h3>' +
    help('Each rated reply has equal weight. Skips do not lower scores.') +
    j.feedback
      .map(
        (row, i) =>
          `<details data-feedback="${i}"><summary>${esc(d().entries[i].title)} · ${number(row.score)} / 5 · ${noun(row.comments.length, 'comment')}</summary>
    <div class="jury-stats">${[
      ['voice', 'Character voice'],
      ['prose', 'Prose'],
      ['continuity', 'Continuity'],
      ['agency', 'Player agency'],
    ]
      .map(
        ([key, title]) =>
          `<div><strong>${number(row.scores?.[key] ?? null)}</strong><span>${title}</span></div>`,
      )
      .join('')}</div>
    ${row.comments.map((c) => `<blockquote><small>${esc(c.model)} · ${esc(c.scene)} · seed ${c.seed} · turn ${c.turn}</small><p dir="auto">${esc(c.text)}</p></blockquote>`).join('')}</details>`,
      )
      .join('') +
    '</div>'
  );
}
function refreshJury() {
  const open = $$('details[data-feedback][open]').map((node) => node.dataset.feedback);
  $('.grid').innerHTML = juryPage();
  for (const detail of $$('details[data-feedback]')) detail.open = open.includes(detail.dataset.feedback);
}
function juryPage() {
  const j = state.jury;
  if (!j)
    return block(
      'Jury',
      '',
      accessPanel() +
        blank(
          'clock',
          'Waiting for replies',
          'Personal links become available once all model turns have succeeded.',
          btn('tab', 'Go to run', 'run', 'primary', 'run'),
        ),
    );
  const final = state.stage === 'final';
  const rows = j.sheets
    .map((s) => {
      const returned = s.ratings !== null,
        expired = s.expires && s.expires <= Date.now(),
        active = s.expires && !expired;
      const detail = returned
        ? 'Submitted · ' + s.ratings + ' of ' + state.progress.total + ' rated'
        : expired
          ? 'Link expired'
          : active
            ? s.reviewed + ' of ' + state.progress.total + ' reviewed · Draft'
            : 'Waiting for review';
      const online =
        returned || final
          ? ''
          : btn('invite', active ? 'View link' : 'Create link', 'copy', 'primary', s.number) +
            (active ? btn('revoke', 'Revoke', '', '', s.number) : '');
      return item(
        returned ? 'check' : 'jury',
        'Sheet ' + String(s.number).padStart(3, '0'),
        detail,
        online +
          (returned && !final ? btn('replace', 'Replace', 'refresh', '', s.number) : '') +
          link('sheet', s.number, 'Preview', true) +
          link('sheet', s.number, 'Offline sheet'),
      );
    })
    .join('');
  const counts = `<div class="jury-stats" aria-live="polite">${[
    [j.received + ' / ' + d().judges, 'Submitted'],
    [j.ratings, 'Ratings'],
    [j.comments, 'Comments'],
    [j.missing, 'Below minimum'],
  ]
    .map(([value, label]) => `<div><strong>${value}</strong><span>${label}</span></div>`)
    .join('')}</div>`;
  return block(
    'Jury',
    final
      ? btn('tab', 'View reports', 'reports', 'primary', 'reports')
      : btn('ballots', 'Import ballots', 'upload'),
    (final ? '' : accessPanel()) +
      counts +
      help(
        final
          ? 'Reviews are locked and invitation links are closed.'
          : 'Preview the dialogue for identifying details, then give each judge a separate link. Submitted reviews appear here automatically. Drafts do not count toward scores.',
      ) +
      rows +
      feedbackRows(j) +
      `<div class="actions bottom"><p class="hint">${j.missing ? noun(j.missing, 'reply') + ' below the rating minimum.' : 'All replies meet the rating minimum.'}</p>
 ${btn('tab', final ? 'View results' : 'Go to reports', 'right', 'primary', 'reports')}</div>`,
  );
}
function ballots(replace) {
  form(
    replace ? 'Replace ballot for sheet ' + replace : 'Import ballots',
    `<label class="picker">${icon('upload')}<span>Choose completed .ballot.json files</span><input type="file" accept=".json" required id="ballots" ${replace ? '' : 'multiple'}></label>` +
      help(
        replace
          ? 'This replaces the previous scores and comments for this sheet and clears any preview.'
          : 'Each file must belong to this round. Drafts and duplicate ballots are rejected. Adding scores clears the current preview.',
      ),
    replace ? 'Replace ballot' : 'Import ballots',
    async () => {
      const uploads = Array.from($('#ballots').files);
      if (uploads.reduce((sum, f) => sum + f.size, 0) > 22 * 1024 * 1024)
        throw Error('Choose a smaller batch of ballots.');
      const ballots = await Promise.all(
        uploads.map(async (file) => {
          try {
            return JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
          } catch {
            throw Error('Invalid JSON in ' + file.name);
          }
        }),
      );
      await change('ballots', { ballots, replace }, 'jury', replace ? 'Ballot replaced' : 'Ballots imported');
    },
  );
}
function reportPage() {
  const j = state.jury;
  if (!j) return awaitRun('Reports');
  const final = state.stage === 'final',
    complete = j.received === d().judges && !j.missing;
  const actions = final
    ? '<span class="chip success">Final</span>'
    : `<div class="actions">${btn('preview', state.results ? 'Refresh preview' : 'Generate preview', 'reports')}${btn('final', 'Finalize results', 'check', 'primary', '', complete ? '' : 'disabled')}</div>`;
  let body = final
    ? help('The final ranking is locked. Share each private report only with its author.')
    : help(
        complete
          ? 'All ballots are in and the minimum is met. Finalizing awards places and locks the scores.'
          : j.received +
              ' of ' +
              d().judges +
              ' ballots returned. ' +
              noun(j.missing, 'reply') +
              ' below the minimum. Preview reports at any time. Final results require all ballots and enough ratings for each reply.',
      ) + btn('tab', 'Review ballots', 'jury', '', 'jury');
  if (state.results) {
    const { table, gaps } = state.results;
    body += `<div class="actions bottom"><h3>${final ? 'Final standings' : 'Provisional scores'}</h3>${link('table', 0, 'Open table', true)}${link('table', 0, 'HTML')}${link('json', 0, 'JSON')}</div>`;
    body += `<div class="table-wrap"><table><thead><tr><th>Place</th><th>Entry</th><th>Score / 5</th><th>Reviewed</th><th>Private report</th></tr></thead><tbody>${table.entries
      .map((e) => {
        const i = d().entries.findIndex((row) => row.id === e.id);
        return `<tr><td>${e.rank ?? '—'}</td><td><strong>${esc(e.title)}</strong><small>${esc(d().entries[i].author || e.id)}</small></td><td>${e.score?.toFixed(2) ?? '—'}</td><td>${e.reviewed} / ${e.replies}</td><td><div class="actions">${link('report', i, 'Open', true)}${link('report', i, 'Download')}</div></td></tr>`;
      })
      .join('')}</tbody></table></div>`;
    if (gaps.length)
      body += `<details><summary>${noun(gaps.length, 'reply')} below the minimum</summary><ul>${gaps.map((g) => `<li>${esc(g.scenario_id)} · ${esc(g.model_id)} · seed ${g.seed} · turn ${g.turn} · ${noun(g.reviews, 'rating')}</li>`).join('')}</ul></details>`;
    body += help(
      'Standings omit private author labels, comments and dialogue. Check entry titles and reports before sharing.',
    );
  }
  return block('Reports', actions, body);
}
async function discover() {
  catalog = { ...(await request('/api/models')), loaded: true };
  if (tab === 'models') render();
}
function remove(type, i) {
  const group = { entry: 'entries', model: 'models', scene: 'scenes' }[type];
  const values = d()[group],
    row = values[i];
  if (type === 'model' && d().contextExperiment?.model_id === row.id)
    throw Error('Turn off the context experiment or choose another profile before removing this model.');
  const count = type === 'scene' ? checkCount(savedChecks().filter((c) => c.scenario_id === row.id)) : 0;
  danger(
    'Remove ' + type + '?',
    `Remove <strong>${esc(row.title || row.id)}</strong> from this draft? ${count ? 'This will also remove ' + noun(count, 'check') + '. ' : ''}${type === 'entry' && state.submissions.some((s) => s.entry === row.id) ? 'The author’s private link will stop working. ' : ''}Your original files will stay on this computer.`,
    'Remove',
    () =>
      type === 'scene'
        ? saveSceneChecks(
            values.filter((_, idx) => idx !== i),
            row.id,
            [],
            'Scene removed',
          )
        : save({ ...d(), [group]: values.filter((_, idx) => idx !== i) }, 'Removed'),
  );
}
function go(k) {
  tab = k;
  render();
  if (tab === 'models' && editable() && !catalog.loaded) guarded(discover);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-action]');
  if (!b || working) return;
  const { action: a, index } = b.dataset,
    i = index !== '' ? Number(index) : undefined;
  switch (a) {
    case 'site-file':
      if (site)
        guarded(() =>
          site.send('file', { id: state.id, kind: b.dataset.kind, n: i, open: b.dataset.open === 'true' }),
        );
      break;
    case 'export-file': {
      const path = b.dataset.path;
      const popup = path.endsWith('&open=1') ? window.open('about:blank', '_blank') : null;
      if (popup) popup.opener = null;
      guarded(async () => {
        try {
          const file = await request('/api/export', { path });
          if (popup) popup.location.replace(file.path);
          else {
            const anchor = document.createElement('a');
            anchor.href = file.path;
            anchor.download = '';
            anchor.click();
          }
        } catch (e) {
          popup?.close();
          throw e;
        }
      });
      break;
    }
    case 'retry':
      if (site) guarded(init);
      break;
    case 'tab':
      go(index);
      break;
    case 'new':
      newContest(false);
      break;
    case 'copy':
      newContest(true);
      break;
    case 'settings':
      settings();
      break;
    case 'page':
      editPage();
      break;
    case 'cover':
      editCover();
      break;
    case 'close':
      modal.close();
      break;
    case 'open-intake':
      guarded(() => participantLink());
      break;
    case 'close-intake':
      danger(
        'Close submissions?',
        'This form link will stop working. Submitted entries and private author links will stay active. Reopening creates a new form link.',
        'Close form',
        () => change('close-intake', {}, 'users', 'Submissions closed'),
      );
      break;
    case 'new-receipt': {
      const e = d().entries[i];
      danger(
        'Replace the private link?',
        `The previous link for <strong>${esc(e.title)}</strong> will stop working. Give the replacement only to the author.`,
        'Replace link',
        () => participantLink(e.id),
      );
      break;
    }
    case 'entry':
      entry(i);
      break;
    case 'challenge':
      challengeForm();
      break;
    case 'experiment':
      experimentForm();
      break;
    case 'model':
      model(i);
      break;
    case 'choose-model':
      model(undefined, catalog.models[i]);
      break;
    case 'import-checks':
      importChecks();
      break;
    case 'clear-checks':
      danger(
        'Clear all checks?',
        'This removes checks from every scene in this draft. Export JSON first if you need a backup.',
        'Clear checks',
        () => change('save', { draft: d(), expectations: null }, null, 'Checks cleared'),
      );
      break;
    case 'turn-checks':
      scene(i, Number(b.dataset.turn));
      break;
    case 'add-check':
      addCheck(b.closest('.turn'));
      break;
    case 'remove-check':
      b.closest('.check-row').remove();
      break;
    case 'scene':
      scene(i);
      break;
    case 'shared':
      shared();
      break;
    case 'delete-entry':
    case 'delete-model':
    case 'delete-scene':
      remove(a.slice(7), i);
      break;
    case 'clear-file': {
      if (b.closest('.book-row')) {
        b.closest('.book-row').remove();
        break;
      }
      const el = b.closest('.file-slot');
      el.dataset.ref = '';
      el.querySelector('input').value = '';
      el.querySelector('.picker span').textContent =
        el.dataset.kind === 'card' ? 'Choose JSON or PNG' : 'Choose JSON';
      break;
    }
    case 'more-book': {
      let n = 1;
      const used = $$('[name=binding]').map((node) => node.value);
      while (used.includes('book' + n)) n++;
      $('#books').insertAdjacentHTML('beforeend', bookRow({}, n - 1));
      $$('.book-row input[type=file]').at(-1).focus();
      break;
    }
    case 'more-turn':
      $('#turns').insertAdjacentHTML('beforeend', turn(''));
      $$('#turns .player-text').at(-1).focus();
      break;
    case 'remove-turn':
      b.closest('.turn').remove();
      break;
    case 'refresh':
      guarded(discover);
      break;
    case 'plan':
      guarded(review);
      break;
    case 'pause':
      guarded(() => change('stop', {}, 'run'));
      break;
    case 'resume':
      guarded(() => change('run', {}, 'run', 'Resuming saved run'));
      break;
    case 'invite':
      guarded(() => invite(i));
      break;
    case 'copy-link':
      guarded(() => copyLink(b));
      break;
    case 'revoke':
      danger(
        'Revoke this link?',
        'The current link will stop working and its unsubmitted draft will be removed. You can then invite another judge.',
        'Revoke link',
        () => change('revoke', { number: i }, 'jury', 'Link revoked'),
      );
      break;
    case 'ballots':
      ballots();
      break;
    case 'replace':
      ballots(i);
      break;
    case 'preview':
      guarded(() => change('finish', { preview: true }, 'reports', 'Preview generated'));
      break;
    case 'final':
      danger(
        'Finalize results?',
        'This locks the returned ballots and awards places. You can still open and download all final reports.',
        'Finalize results',
        () => change('finish', { preview: false }, 'reports', 'Results finalized'),
      );
      break;
  }
});
document.addEventListener('change', (e) => {
  const target = e.target;
  changeCheck(target);
  if (target.id === 'switch') {
    const id = target.value;
    target.value = state.id;
    guarded(() => load(id, true));
  }
  if (target.matches('.file-slot input, #ballots') && target.files.length) {
    target.closest('.picker').querySelector('span').textContent = Array.from(
      target.files,
      (f) => f.name,
    ).join(', ');
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'search-model') return;
  for (const node of $$('.local-model'))
    node.hidden = !node.dataset.search.includes(e.target.value.trim().toLowerCase());
  $('#no-match').hidden = !!$('.local-model:not([hidden])');
});
modal.oncancel = (e) => {
  if (working) e.preventDefault();
};
async function init() {
  try {
    if (site) {
      const start = await site.ready;
      site.catalog = start.catalog;
      await load(start.id, true);
      return;
    }
    if (location.hash.startsWith('#launch=')) {
      const launch = location.hash.slice(8);
      history.replaceState(null, '', '/');
      owner = (await request('/api/desktop', { launch })).token;
      try {
        sessionStorage.setItem(sessionKey, owner);
      } catch {
        /* Tab memory only. */
      }
    } else {
      try {
        owner = sessionStorage.getItem(sessionKey) || '';
      } catch {
        /* Storage disabled. */
      }
    }
    const id = location.hash.slice(1);
    try {
      await load(id, true);
    } catch (e) {
      if (!id) throw e;
      await load('', true);
    }
  } catch (e) {
    $('#main').innerHTML = blank(
      'refresh',
      e.message.startsWith('Open MORS Creator Lab')
        ? 'Organizer access required'
        : 'Could not open your workspace',
      esc(e.message),
      site
        ? btn('retry', 'Retry', 'refresh')
        : e.message.startsWith('Open MORS Creator Lab')
          ? '<a class="button" href="http://127.0.0.1:8756/profile">My profile</a>'
          : '<a class="button" href="/">Retry</a>',
    );
  }
}
window.addEventListener('hashchange', () => {
  if (site || !state || working || modal.open) return;
  guarded(() => load(location.hash.slice(1), true));
});
init();
