'use strict';

// A Metrics record groups every assertion for one (scene, turn) pair.
// Keep the rows on their turn in the dialog until the entire scene is saved.
const checkLabels = {
  contains: 'Reply contains',
  excludes: 'Reply excludes',
  exact_answer: 'Exact answer',
  no_dialogue: 'No dialogue',
  contains_any: 'Contains any',
  occurrence_count: 'Occurrence count',
  word_count: 'Word count',
  line_count: 'Line count',
  memory_recall: 'Memory recall',
  cross_turn_repetition: 'Cross-turn repetition',
  delivered: 'Lore delivered',
  absent: 'Lore absent',
  state_after: 'State after reply',
};
const checkHelp = {
  exact_answer: 'Match the selected text exactly. Surrounding quotes and punctuation are allowed.',
  no_dialogue:
    'Flag speech in quotation marks or on a dialogue line starting with a dash. Unmarked prose is treated as narration.',
  contains_any: 'One phrase per line. At least one must appear as whole words.',
  occurrence_count: 'Count non-overlapping whole phrases. Set equal limits for an exact count.',
  word_count: 'Count words in the selected text. Enter one or both limits.',
  line_count: 'Count non-empty lines. Enter one or both limits.',
  memory_recall: 'Match a whole phrase or a number. For example, C14 also matches C-fourteen.',
  cross_turn_repetition:
    'Flag this many consecutive words shared with any earlier reply in the same conversation.',
};
const speechChecks = [
  'contains',
  'excludes',
  'contains_any',
  'exact_answer',
  'word_count',
  'line_count',
  'occurrence_count',
  'memory_recall',
];
const singleChecks = ['no_dialogue', 'exact_answer', 'word_count', 'line_count', 'cross_turn_repetition'];
function checkRows(record) {
  if (!record) return [];
  const options = new Map((record.options ?? []).map((o) => [o.kind + '/' + (o.index ?? 1), o]));
  const rows = Object.keys(checkLabels).flatMap((kind) => {
    const data = record[kind];
    if (data === undefined) return [];
    if (kind === 'state_after')
      return Object.entries(data).map(([target, value]) => ({ kind, target, value }));
    if (kind === 'occurrence_count') return data.map((value) => ({ kind, target: value.phrase, value }));
    if (kind === 'word_count' || kind === 'line_count') return [{ kind, value: data }];
    if (singleChecks.includes(kind)) return [{ kind, target: data }];
    return data.map((target) => ({ kind, target }));
  });
  const counts = new Map();
  return rows.map((row) => {
    const index = (counts.get(row.kind) ?? 0) + 1;
    counts.set(row.kind, index);
    return { ...row, ...options.get(row.kind + '/' + index) };
  });
}
function checkDescription({ kind, target, value }) {
  if (kind === 'no_dialogue') return 'Silent beat';
  if (kind === 'state_after') return target + ' = ' + JSON.stringify(value);
  if (kind === 'contains_any') return target.join(' or ');
  if (kind === 'cross_turn_repetition') return target + '+ words';
  if (value) {
    const range =
      value.min === value.max
        ? value.min
        : value.max === undefined
          ? value.min + '+'
          : (value.min ?? 0) + '–' + value.max;
    return (target ? target + ' × ' : '') + range;
  }
  return target;
}
function savedChecks() {
  return state.checkEditor.document?.checks ?? [];
}
function indexChecks() {
  return new Map(savedChecks().map((c) => [c.scenario_id + '/' + c.turn, c]));
}
function checksFor(index, id, n) {
  return checkRows(index.get(id + '/' + n));
}
function checkCount(records) {
  return records.reduce((n, c) => n + checkRows(c).length, 0);
}
function checkOverview() {
  const count = checkCount(savedChecks());
  const error = state.checkEditor.error;
  const actions = [
    editable() ? btn('import-checks', 'Import JSON', 'upload') : '',
    d().checks ? link('checks', 0, 'Export JSON') : '',
    editable() && d().checks ? mini('clear-checks', 'Clear all checks', 'trash') : '',
  ];
  return block(
    'Checks',
    '<div class="actions">' + actions.join('') + '</div>',
    error
      ? '<p class="check-error" role="alert">' +
          esc(error) +
          ' Export a backup, then replace or clear the checks to continue editing scenes.</p>'
      : '<p class="hint">' +
          (count
            ? '<strong>' + noun(count, 'check') + ' on ' + noun(savedChecks().length, 'turn') + '.</strong> '
            : editable()
              ? 'Add a check under any player turn. '
              : 'This contest has no checks. ') +
          'Technical errors affect the check pass rate. Diagnostic warnings are reported separately. Neither changes jury scores. Direct speech combines all quoted lines and dialogue dashes. A reply with no speech markers is checked in full.</p>',
  );
}
function sceneTurns(s, index, checks) {
  return (
    '<ol class="turns">' +
    s.turns
      .map((text, i) => {
        const rows = checksFor(checks, s.id, i + 1);
        const chips = rows
          .map((row) => {
            const { kind } = row;
            const description = checkDescription(row);
            return `<span class="check-chip${row.severity === 'warning' ? ' diagnostic' : ''}"><b>${checkLabels[kind]}${row.scope === 'speech' ? ' · Direct speech' : ''} · ${row.severity === 'warning' ? 'Warning' : 'Error'}</b> ${esc(description.length > 84 ? description.slice(0, 81) + '…' : description)}</span>`;
          })
          .join('');
        const actions =
          editable() && !state.checkEditor.error
            ? btn(
                'turn-checks',
                rows.length ? 'Edit checks' : 'Add check',
                rows.length ? 'edit' : 'plus',
                'subtle',
                index,
                `data-turn="${i}"`,
              )
            : '';
        return `<li><div class="turn-text">${esc(text)}</div><div class="check-chips">${chips}${actions}</div></li>`;
      })
      .join('') +
    '</ol>'
  );
}
function option(value, text, selected) {
  return `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(text)}</option>`;
}
function rangeFields(value = {}) {
  const field = (name, label) =>
    `<label class="check-field">${label}<input type="number" step="1" min="0" max="9007199254740991" class="check-${name}" placeholder="Any" value="${esc(value[name] ?? '')}"></label>`;
  return `<div class="check-range">${field('min', 'Minimum')}${field('max', 'Maximum')}</div>`;
}
function targetField(kind, target = '', value) {
  if (kind === 'no_dialogue')
    return '<span class="check-field">Expected response<span class="hint">Silent beat</span></span>';
  if (kind === 'word_count' || kind === 'line_count') return rangeFields(value);
  if (kind === 'cross_turn_repetition')
    return `<label class="check-field">Consecutive words<input type="number" class="check-target" min="2" max="64" required value="${esc(target || 8)}"></label>`;
  if (kind === 'contains_any')
    return `<label class="check-field">Alternatives<textarea class="check-target" required rows="3" placeholder="rainwater&#10;rain water&#10;rain">${esc(target ? target.map((x) => x.replace(/[\r\n]+/g, ' ')).join('\n') : '')}</textarea></label>`;
  if (['occurrence_count', 'memory_recall', 'exact_answer'].includes(kind)) {
    const label = {
      occurrence_count: 'Word or phrase',
      memory_recall: 'Fact or identifier',
      exact_answer: 'Expected answer',
    }[kind];
    return `<label class="check-field">${label}<textarea class="check-target" rows="1" required>${esc(target).replace(/^\n/, '\n\n')}</textarea></label>`;
  }
  if (kind === 'contains' || kind === 'excludes')
    return `<label class="check-field">Phrase<textarea rows="1" class="check-target" required placeholder="Word or phrase · case insensitive">${esc(target).replace(/^\n/, '\n\n')}</textarea></label>`;
  const variable = kind === 'state_after';
  const label = variable ? 'Variable' : 'Lore entry';
  const choices = variable
    ? state.checkEditor.variables.map((v) => [v.path, v.path])
    : state.checkEditor.lore.map((v) => [v.ref, v.title ? v.title + ' · ' + v.ref : v.ref]);
  const custom = !choices.length || (target && !choices.some(([key]) => key === target));
  const select = choices.length
    ? `<select class="check-choice" required>
    <option value="">Choose ${variable ? 'a variable' : 'an entry'}</option>
    ${choices.map(([key, text]) => option(key, text, target)).join('')}
    ${option('*', 'Custom reference…', custom ? '*' : '')}</select>`
    : '';
  return `<label class="check-field">${label}${select}
    <input class="check-target" aria-label="Custom ${label.toLowerCase()}" placeholder="${variable ? 'chat.bells' : 'harbor/island'}"
    value="${esc(custom ? target : '')}" required ${custom ? '' : 'hidden disabled'}></label>`;
}
function valueField(type, value) {
  const control =
    type === 'boolean'
      ? `<select class="expected">${option('true', 'true', String(value))}${option('false', 'false', String(value))}</select>`
      : type === 'number'
        ? `<input class="expected" required type="number" step="any" value="${esc(value)}" placeholder="0">`
        : `<textarea class="expected" rows="1" ${type === 'json' ? 'required placeholder="JSON value"' : 'placeholder="Expected text"'}>${esc(type === 'json' ? JSON.stringify(value) : value).replace(/^\n/, '\n\n')}</textarea>`;
  return `<label class="check-field">Expected value${control}</label>`;
}
function afterField(
  value,
  type = ['number', 'string', 'boolean'].includes(typeof value) ? typeof value : 'json',
) {
  return `<div class="after-fields">
    <label class="check-field">Value type<select class="value-type">
    ${Object.entries({ number: 'Number', string: 'Text', boolean: 'Boolean', json: 'JSON' })
      .map(([v, t]) => option(v, t, type))
      .join('')}
    </select></label>${valueField(type, value)}</div>`;
}
function checkRow({ kind = 'contains', target = '', value, scope = 'reply', severity = 'error' } = {}) {
  const types = Object.entries(checkLabels)
    .map(([v, t]) => option(v, t, kind))
    .join('');
  return `<div class="check-row" data-kind="${kind}"><label class="check-field">Check type<select class="check-kind">${types}</select></label>
    ${targetField(kind, target, value)}${mini('remove-check', 'Remove check', 'trash')}
    ${kind === 'state_after' ? afterField(value, value === undefined ? 'number' : undefined) : ''}
    ${kind === 'occurrence_count' ? rangeFields(value) : ''}
    <div class="check-options">
      <label class="check-field">On mismatch<select class="check-severity">
        ${option('error', 'Technical error', severity)}${option('warning', 'Diagnostic warning', severity)}</select></label>
      ${
        speechChecks.includes(kind)
          ? `<label class="check-field">Check text<select class="check-scope">
        ${option('reply', 'Full reply', scope)}${option('speech', 'Direct speech', scope)}</select></label>`
          : ''
      }
    </div>
    ${speechChecks.includes(kind) ? '<small class="check-help speech-help">Check all quoted lines and dialogue dashes together. Unmarked replies use the full text. Unclosed quotes need review.</small>' : ''}
    ${checkHelp[kind] ? `<small class="check-help">${esc(checkHelp[kind])}</small>` : ''}</div>`;
}
function turn(text, rows = []) {
  return `<div class="turn"><label class="field">Player turn<textarea class="player-text" required rows="3" maxlength="50000">${esc(text).replace(/^\n/, '\n\n')}</textarea></label>
    ${mini('remove-turn', 'Remove turn', 'trash')}
    <div class="turn-checks"><div class="check-list">${rows.map(checkRow).join('')}</div>
    ${btn('add-check', 'Add check', 'plus', 'subtle')}</div></div>`;
}
function addCheck(node) {
  const list = node.querySelector('.check-list');
  list.insertAdjacentHTML('beforeend', checkRow());
  const field = list.lastElementChild.querySelector('.check-kind');
  field.focus();
  field.closest('.check-row').scrollIntoView({ block: 'nearest' });
}
function changeCheck(target) {
  const row = target.closest('.check-row');
  if (!row) return;
  const kind = row.querySelector('.check-kind').value;
  if (target.matches('.check-kind')) {
    const family = (k) =>
      ['contains', 'excludes'].includes(k) ? 'phrase' : ['delivered', 'absent'].includes(k) ? 'lore' : k;
    // Switching the expectation from positive to negative keeps its target.
    if (family(row.dataset.kind) === family(kind)) {
      row.dataset.kind = kind;
      return;
    }
    const oldTarget = row.querySelector('textarea.check-target')?.value;
    const target =
      oldTarget &&
      ['contains', 'excludes', 'exact_answer', 'occurrence_count', 'memory_recall', 'contains_any'].includes(
        kind,
      ) &&
      row.dataset.kind !== 'contains_any'
        ? kind === 'contains_any'
          ? [oldTarget]
          : oldTarget
        : '';
    row.insertAdjacentHTML(
      'afterend',
      checkRow({
        kind,
        target,
        severity: row.querySelector('.check-severity').value,
        scope: row.querySelector('.check-scope')?.value,
      }),
    );
    row.nextElementSibling.querySelector('.check-kind').focus();
    row.remove();
    return;
  }
  if (target.matches('.check-choice')) {
    const input = row.querySelector('.check-target');
    input.hidden = input.disabled = target.value !== '*';
    if (!input.hidden) input.focus();
    if (kind === 'state_after') {
      const type = state.checkEditor.variables.find((v) => v.path === target.value)?.type;
      if (type)
        row.querySelector('.after-fields').outerHTML = afterField(
          undefined,
          ['string', 'boolean', 'number'].includes(type) ? type : 'json',
        );
    }
  }
  if (target.matches('.value-type')) {
    row.querySelector('.expected').closest('label').outerHTML = valueField(target.value);
  }
}
function readChecks(node, id, n) {
  const record = { scenario_id: id, turn: n };
  const phrases = new Set();
  const counts = new Map();
  const lore = new Set();
  const problem = (message) => {
    throw Error('Turn ' + n + ' · ' + message);
  };
  for (const row of node.querySelectorAll('.check-row')) {
    const kind = row.querySelector('.check-kind').value;
    if (singleChecks.includes(kind) && Object.hasOwn(record, kind))
      problem('Add only one ' + checkLabels[kind] + ' check per turn.');
    const index = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, index);
    const scope = row.querySelector('.check-scope')?.value;
    const severity = row.querySelector('.check-severity').value;
    if (scope === 'speech' || severity === 'warning') {
      (record.options ??= []).push({
        kind,
        ...(index > 1 ? { index } : {}),
        ...(scope === 'speech' ? { scope } : {}),
        ...(severity === 'warning' ? { severity } : {}),
      });
    }
    if (kind === 'no_dialogue') {
      record.no_dialogue = true;
      continue;
    }
    if (kind === 'word_count' || kind === 'line_count' || kind === 'occurrence_count') {
      const limits = {};
      for (const bound of ['min', 'max']) {
        const raw = row.querySelector('.check-' + bound).value;
        if (raw !== '') limits[bound] = Number(raw);
      }
      if (!Object.keys(limits).length) problem('Enter a minimum, a maximum, or both.');
      if (limits.min > limits.max) problem('Minimum cannot exceed maximum.');
      if (kind === 'occurrence_count') {
        const phrase = row.querySelector('.check-target').value;
        if (!phrase.trim()) problem('Specify a phrase to count.');
        (record.occurrence_count ??= []).push({ phrase, ...limits });
      } else record[kind] = limits;
      continue;
    }
    const input = row.querySelector('.check-target');
    const target = input.disabled ? row.querySelector('.check-choice').value : input.value;
    if (!target.trim()) problem('Specify a reference or phrase.');
    if (kind === 'cross_turn_repetition') {
      if (n === 1) problem('Cross-turn repetition needs an earlier reply.');
      record[kind] = Number(target);
    } else if (kind === 'exact_answer') record[kind] = target;
    else if (kind === 'memory_recall') (record[kind] ??= []).push(target);
    else if (kind === 'contains_any') {
      const options = target
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (!options.length) problem('Add an alternative.');
      (record[kind] ??= []).push(options);
    } else if (kind === 'state_after') {
      if (!/^(chat|state\.[a-z][a-z0-9_]{0,63})\.[a-z][a-z0-9_]{0,63}$/.test(target))
        problem('Use chat.name or state.namespace.name for the variable.');
      const values = (record.state_after ??= Object.create(null));
      if (Object.hasOwn(values, target)) problem('Set only one expected value per variable.');
      const raw = row.querySelector('.expected').value;
      const type = row.querySelector('.value-type').value;
      try {
        values[target] = type === 'string' ? raw : type === 'number' ? Number(raw) : JSON.parse(raw);
      } catch {
        problem('Enter a valid JSON value.');
      }
      if (typeof values[target] === 'number' && !Number.isFinite(values[target]))
        problem('Enter a finite number.');
    } else {
      if (kind === 'delivered' || kind === 'absent') {
        if (!/^[^\s/]+\/[^\s/]+$/.test(target)) problem('Use binding/entry for the lore reference.');
        if (lore.has(target)) problem('Choose only one expectation per lore entry.');
        lore.add(target);
      } else {
        const phrase = scope + '/' + target.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
        if (phrases.has(phrase)) problem('Use each phrase once. Case and extra spaces are ignored.');
        phrases.add(phrase);
      }
      (record[kind] ??= []).push(target);
    }
  }
  return Object.keys(record).length > 2 ? [record] : [];
}
function saveSceneChecks(scenes, previous, rows, message) {
  if (state.checkEditor.error) throw Error('Replace or clear invalid checks before changing scenes.');
  const old = savedChecks();
  const checks = old.filter((c) => c.scenario_id !== previous);
  const position = old.findIndex((c) => c.scenario_id === previous);
  checks.splice(position < 0 ? checks.length : position, 0, ...rows);
  const draft = { ...d(), scenes };
  if (!old.length && !checks.length) return save(draft, message);
  const expectations = checks.length
    ? {
        format: 'mors.bench.expectations',
        version: '0.1',
        suite_id: state.checkEditor.document?.suite_id ?? 'lab',
        checks,
      }
    : null;
  return change('save', { draft, expectations }, null, message);
}
async function readImport(file) {
  if (!file || file.size > 16 * 1024 * 1024) throw Error('Select a JSON file up to 16 MiB.');
  let doc;
  try {
    doc = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Invalid JSON. Check your file and try again.');
  }
  if (doc?.format !== 'mors.bench.expectations' || doc.version !== '0.1' || !Array.isArray(doc.checks))
    throw Error('Choose a mors.bench.expectations JSON file (version 0.1).');
  if (!doc.checks.length)
    throw Error('This file has no checks. Use Clear all checks to remove existing checks.');
  const seen = new Set();
  const scenes = new Map(d().scenes.map((scene) => [scene.id, scene]));
  for (const [i, record] of doc.checks.entries()) {
    const scene = scenes.get(record?.scenario_id);
    if (!scene) throw Error(`Record ${i + 1} refers to an unknown scene. Check the scene ID.`);
    const n = record.turn;
    if (!Number.isInteger(n) || n < 1 || n > scene.turns.length)
      throw Error(`Record ${i + 1} needs a turn from 1 to ${scene.turns.length} in “${scene.id}”.`);
    const key = scene.id + '/' + n;
    if (seen.has(key)) throw Error(`Group all checks for “${scene.id}” turn ${n} in one record.`);
    seen.add(key);
  }
  return doc;
}
function importChecks() {
  form(
    'Import checks',
    help(
      'Choose a Metrics checks file for this contest. Scene IDs and turn numbers must match. Import replaces all saved checks after validation.',
    ) +
      '<label class="picker">' +
      icon('upload') +
      '<span>Choose JSON</span><input id="check-file" type="file" accept=".json,application/json" required aria-label="Choose checks JSON"></label>' +
      '<p id="import-info" class="hint" aria-live="polite"></p>',
    d().checks ? 'Replace checks' : 'Import checks',
    async () => {
      const expectations = await readImport($('#check-file').files[0]);
      await change('save', { draft: d(), expectations }, null, 'Checks imported');
    },
  );
  const input = $('#check-file');
  const info = $('#import-info');
  input.onchange = async () => {
    $('#form-error').hidden = true;
    const file = input.files[0];
    info.textContent = file?.name ?? '';
    if (!file) return;
    try {
      const doc = await readImport(file);
      if (input.files[0] === file)
        info.textContent =
          file.name +
          ' · ' +
          noun(doc.checks.length, 'turn') +
          ' in ' +
          noun(new Set(doc.checks.map((c) => c.scenario_id)).size, 'scene');
    } catch (e) {
      if (input.files[0] === file) info.textContent = e.message;
    }
  };
}
