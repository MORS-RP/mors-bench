function renderSheet(data, online) {
  'use strict';
  const { packet, scenes } = data;
  const id = (name) => document.getElementById(name);
  const entries = scenes.flatMap((scene, s) => scene.map((turn, t) => ({ ...turn, s, t })));
  const fields = [...document.querySelectorAll('fieldset')];
  const keys = fields.map((f) => f.dataset.key);
  const storageKey = 'mors.judge.' + packet;
  const empty = () => ({ scores: {}, comment: '', skipped: false });
  let marks = entries.map(empty),
    current = 0;
  const rated = (item) => keys.every((k) => Number.isInteger(item.scores[k]));
  const done = (item) => item.skipped || rated(item);
  const hasWork = (item) => item.skipped || item.comment || Object.keys(item.scores).length;
  const draft = () => ({ format: 'mors.bench.draft', version: '0.1', packet, current, marks });
  function parseDraft(text) {
    const d = JSON.parse(text);
    if (
      d?.format !== 'mors.bench.draft' ||
      d.version !== '0.1' ||
      d.packet !== packet ||
      !Number.isInteger(d.current) ||
      !entries[d.current] ||
      !Array.isArray(d.marks) ||
      d.marks.length !== entries.length
    )
      throw Error();
    const clean = d.marks.map((item) => {
      if (
        !item ||
        typeof item.comment !== 'string' ||
        item.comment.length > 1500 ||
        typeof item.skipped !== 'boolean' ||
        !item.scores ||
        typeof item.scores !== 'object' ||
        Array.isArray(item.scores)
      )
        throw Error();
      const scores = {};
      for (const [k, v] of Object.entries(item.scores)) {
        if (!keys.includes(k) || !Number.isInteger(v) || v < 1 || v > 5) throw Error();
        scores[k] = v;
      }
      return { scores, comment: item.comment, skipped: item.skipped };
    });
    return { marks: clean, current: d.current };
  }
  function save() {
    if (online) return online.save(draft());
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft()));
      id('storage').textContent = 'Draft saved in this browser.';
    } catch {
      id('storage').textContent = 'Autosave is unavailable. Download your draft before closing the sheet.';
    }
  }
  function stats() {
    let ready = 0,
      skipped = 0;
    for (const [i, item] of marks.entries()) {
      if (item.skipped) skipped++;
      else if (rated(item)) ready++;
      const e = entries[i];
      id('choose').options[i].textContent =
        (item.skipped ? '– ' : rated(item) ? '✓ ' : hasWork(item) ? '• ' : '') +
        `Dialogue ${e.s + 1} · turn ${e.t + 1}`;
    }
    const count = ready + skipped;
    const complete = count === entries.length;
    id('progress').max = entries.length;
    id('progress').value = count;
    id('counter').textContent = `Reviewed ${count} of ${entries.length}`;
    id('counts').textContent = `Rated · ${ready}  Skipped · ${skipped}`;
    id('export').disabled = !complete;
    id('finish').hidden = !complete;
    const item = marks[current];
    id('length').textContent = (item.skipped ? 0 : item.comment.length) + ' / 1500';
    id('status').textContent = item.skipped
      ? 'Skipped'
      : rated(item)
        ? 'Rated'
        : Object.keys(item.scores).length + ' of ' + keys.length;
    id('status').classList.toggle('scored', !item.skipped && rated(item));
    id('next').disabled = !done(item);
    id('next').querySelector('span').textContent = complete ? 'Finish review' : 'Next';
  }
  function history() {
    const { s, t } = entries[current];
    const box = id('history');
    box.replaceChildren();
    if (!id('context').open) return;
    for (const { user, reply } of scenes[s].slice(0, t)) {
      for (const [name, value] of [
        ['Player', user],
        ['Character', reply],
      ]) {
        const label = document.createElement('b'),
          paragraph = document.createElement('p');
        label.textContent = name;
        paragraph.dir = 'auto';
        paragraph.textContent = value || '—';
        box.append(label, paragraph);
      }
    }
  }
  function draw() {
    const { s, t, user, reply } = entries[current],
      item = marks[current];
    id('scene').textContent = 'Dialogue ' + String(s + 1).padStart(2, '0');
    id('step').textContent = `Turn ${t + 1} of ${scenes[s].length}`;
    id('context').hidden = t === 0;
    id('context').open = false;
    id('history').replaceChildren();
    id('player').textContent = user || 'Empty message';
    id('answer').textContent = reply.trim() ? reply : 'Empty reply after processing';
    id('answer').classList.toggle('empty', !reply.trim());
    id('choose').selectedIndex = current;
    id('back').disabled = current === 0;
    id('forward').disabled = current === entries.length - 1;
    for (const field of fields) {
      field.disabled = item.skipped;
      for (const radio of field.querySelectorAll('input')) {
        radio.checked = !item.skipped && item.scores[field.dataset.key] === Number(radio.value);
      }
    }
    id('comment').disabled = item.skipped;
    id('comment').value = item.skipped ? '' : item.comment;
    id('skip').querySelector('span').textContent = item.skipped ? 'Resume rating' : 'Skip';
    stats();
  }
  function go(index) {
    if (!entries[index]) return;
    current = index;
    draw();
    save();
    document.querySelector('.reading').scrollTop = 0;
    id('scene').focus({ preventScroll: true });
    document.querySelector('.columns').scrollIntoView({ block: 'start' });
  }
  function nextUnfinished() {
    const later = marks.findIndex((m, i) => i > current && !done(m));
    return later < 0 ? marks.findIndex((m) => !done(m)) : later;
  }
  function next() {
    if (marks.every(done)) {
      id('download').focus();
      return;
    }
    go(nextUnfinished());
  }
  function download(value, extension) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }),
    );
    a.download = 'review-' + packet.slice(0, 10) + '.' + extension + '.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function exportBallot() {
    if (!marks.every(done)) return;
    if (online) return online.submit(draft());
    const items = marks.map((m, i) => ({
      token: entries[i].token,
      scores: m.skipped ? null : m.scores,
      comment: m.skipped ? '' : m.comment.trim(),
    }));
    download({ format: 'mors.bench.ballot', version: '0.1', packet, items }, 'ballot');
  }
  entries.forEach(() => id('choose').add(new Option()));
  id('context').addEventListener('toggle', history);
  id('ratings').addEventListener('change', (e) => {
    marks[current].scores[e.target.name] = Number(e.target.value);
    stats();
    save();
  });
  id('comment').addEventListener('input', () => {
    marks[current].comment = id('comment').value;
    id('length').textContent = id('comment').value.length + ' / 1500';
    save();
  });
  id('back').onclick = () => go(current - 1);
  id('forward').onclick = () => go(current + 1);
  id('choose').onchange = (e) => go(e.target.selectedIndex);
  id('skip').onclick = () => {
    const item = marks[current];
    if (
      !item.skipped &&
      hasWork(item) &&
      !confirm('Skip this reply? Your scores and comment will remain in the draft only.')
    )
      return;
    item.skipped = !item.skipped;
    draw();
    save();
    if (item.skipped) next();
  };
  id('next').onclick = next;
  id('export').onclick = exportBallot;
  id('download').onclick = exportBallot;
  if (online) {
    if (online.draft) {
      const restored = parseDraft(JSON.stringify({ ...draft(), ...online.draft }));
      marks = restored.marks;
      current = restored.current;
      if (online.resume && done(marks[current]) && !marks.every(done)) current = nextUnfinished();
    }
    draw();
    return;
  }
  id('backup').onclick = () => download(draft(), 'draft');
  id('resume').onclick = () => id('file').click();
  id('file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = parseDraft(await file.text());
      if (marks.some(hasWork) && !confirm('Replace your current ratings with this draft?')) return;
      marks = data.marks;
      go(data.current);
    } catch {
      alert('This draft is invalid or belongs to a different sheet. Your work is unchanged.');
    }
  };
  try {
    const text = localStorage.getItem(storageKey);
    if (text) {
      const data = parseDraft(text);
      marks = data.marks;
      current = data.current;
      id('storage').textContent = 'Draft restored from this browser.';
    } else id('storage').textContent = 'Drafts are saved in this browser only.';
  } catch {
    id('storage').textContent = 'Could not load a local draft. You can load a draft from a file.';
  }
  draw();
}
