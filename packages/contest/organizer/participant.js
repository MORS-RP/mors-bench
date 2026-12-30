'use strict';
const form = byId('submission'),
  box = byId('uploads');
const key = location.hash.slice(1);
const kinds = {
  card: [
    'Character card',
    'JSON or PNG',
    'M6 3h12l3 3v15H3V3h3Zm2 14a4 4 0 0 1 8 0M15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  ],
  preset: [
    'MORS preset',
    'JSON · mors.preset',
    'M3 6h7m4 0h7M3 12h12m4 0h2M3 18h4m4 0h10M10 4h4v4h-4zM15 10h4v4h-4zM7 16h4v4H7z',
  ],
  lore: ['Lorebook', 'JSON · mors.lore', 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14'],
};
let submitting = false,
  privateKey,
  timer,
  checking = false;
const message = (title, text, canRetry = false) => {
  for (const name of ['hero', 'form-page', 'receipt']) byId(name).hidden = true;
  const panel = byId('message');
  panel.querySelector('h2').textContent = title;
  panel.querySelector('p').textContent = text;
  byId('retry').hidden = !canRetry;
  panel.hidden = false;
};
function show(data, view) {
  document.title = data.contest + ' · Creator Lab';
  byId('contest').textContent = data.contest;
  byId('message').hidden = true;
  byId('hero').hidden = byId(view).hidden = false;
}
function updateSize() {
  const files = Array.from(box.querySelectorAll('input[type=file]'), (el) => el.files[0]).filter(Boolean);
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  byId('size').textContent = files.length
    ? files.length +
      (files.length === 1 ? ' file' : ' files') +
      ' · ' +
      (bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB')
    : 'No files selected';
  const error = files.some((f) => !f.size || f.size > 16777216)
    ? 'Each file must be non-empty and no larger than 16 MiB.'
    : bytes > 33554432
      ? 'Choose files totaling 32 MiB or less.'
      : '';
  issue('error', error);
  byId('send').disabled = !!error;
  return files;
}
function addFile(kind, extra = false) {
  const [title, format, path] = kinds[kind];
  const row = document.createElement('div');
  row.className = 'upload';
  row.dataset.type = kind;
  row.innerHTML = `<div class="identity"><div class="tile tone-${kind}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></div>
    <div><h3>${title}</h3><small>${format}</small></div></div>
    <div class="actions"><label class="picker"><span>Choose file</span><input type="file" aria-label="${title}" accept="${kind === 'card' ? '.json,.png' : '.json'}"></label>
    <button class="mini" type="button" aria-label="Remove ${title}" ${extra ? '' : 'hidden'}>✕</button></div>`;
  const field = row.querySelector('input'),
    clear = row.querySelector('button');
  if (kind === 'lore') {
    let n = 1;
    const used = Array.from(box.querySelectorAll('[name=binding]'), (el) => el.value);
    while (used.includes('book' + n)) n++;
    row.insertAdjacentHTML(
      'beforeend',
      `<div class="pair" hidden>
      <label class="field">Binding<input name="binding" value="book${n}" required maxlength="96" pattern="[a-zA-Z0-9][a-zA-Z0-9._\\-]*" disabled></label>
      <label class="field">Scope<select name="scope"><option>character</option><option>chat</option><option>global</option><option>persona</option></select></label></div>`,
    );
  }
  const changed = () => {
    const file = field.files[0];
    row.classList.toggle('filled', !!file);
    row.querySelector('small').textContent = file ? file.name : format;
    row.querySelector('.picker span').textContent = file ? 'Replace' : 'Choose file';
    clear.hidden = !file && !extra;
    if (kind === 'lore') {
      row.querySelector('.pair').hidden = !file;
      row.querySelector('[name=binding]').disabled = !file;
    }
    updateSize();
  };
  field.onchange = changed;
  row.ondragover = (e) => {
    e.preventDefault();
    row.classList.add('over');
  };
  row.ondragleave = () => row.classList.remove('over');
  row.ondrop = (e) => {
    e.preventDefault();
    row.classList.remove('over');
    if (submitting) return;
    if (e.dataTransfer.files.length !== 1) {
      issue('error', 'Drop one file into each slot.');
      return;
    }
    field.files = e.dataTransfer.files;
    changed();
  };
  clear.onclick = () => {
    if (extra) {
      row.remove();
      updateSize();
    } else {
      field.value = '';
      changed();
    }
  };
  box.append(row);
  if (extra) field.focus();
}
function read(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, data: reader.result.split(',')[1] });
    reader.onerror = () => reject(Error('Could not read the file. Choose it again.'));
    reader.readAsDataURL(file);
  });
}
function newKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}
form.onsubmit = async (e) => {
  e.preventDefault();
  if (submitting) return;
  const files = updateSize(),
    title = byId('title').value.trim(),
    author = byId('author').value.trim();
  if (!title) return issue('error', 'Enter a title for your work.');
  if (!files.length) return issue('error', 'Choose at least one card, preset or lorebook.');
  if (byId('send').disabled) return;
  privateKey ??= newKey();
  const data = { title, key: privateKey, ...(author && { author }), lorebooks: [] };
  submitting = true;
  byId('fields').disabled = true;
  byId('send').textContent = 'Checking files…';
  let sent = false;
  try {
    for (const row of box.children) {
      const file = row.querySelector('input[type=file]').files[0];
      if (!file) continue;
      const asset = await read(file);
      if (row.dataset.type === 'lore')
        data.lorebooks.push({
          ...asset,
          binding: row.querySelector('[name=binding]').value,
          kind: row.querySelector('select').value,
        });
      else data[row.dataset.type] = asset;
    }
    sent = true;
    await request('submit', key, data);
    await received();
  } catch (err) {
    // If the server committed just before a disconnect, recover the original receipt.
    if (sent && !err.status) {
      try {
        await request('status', privateKey);
        await received();
        return;
      } catch {}
    }
    submitting = false;
    byId('fields').disabled = false;
    byId('send').textContent = 'Submit entry';
    issue(
      'error',
      err.status || !sent
        ? err.message
        : 'Could not confirm submission. Keep this page open and retry with the same files.',
    );
  }
};
const initialDashboard = dashboardKey();
async function received() {
  if (byId('remember').checked) {
    // A dashboard error must never cause the browser to resubmit accepted work.
    try {
      await saveReceipt(privateKey, initialDashboard);
    } catch {
      try {
        sessionStorage.setItem('mors.entry.unsaved', '1');
      } catch {}
    }
  }
  submitting = false;
  location.replace('/entry#' + privateKey);
}
let checkedDashboard = false;
async function syncDashboard() {
  const profile = dashboardKey();
  const button = byId('add-saved');
  button.disabled = true;
  try {
    const saved = profile && (await request('me/contains', profile, { receipt: key })).saved;
    button.hidden = !!saved;
    byId('saved-note').textContent = saved
      ? 'Saved in My entries on this browser.'
      : 'Save this entry to your dashboard on this browser.';
    try {
      if (sessionStorage.getItem('mors.entry.unsaved') && !saved)
        issue(
          'save-error',
          'Your entry was submitted. It could not be saved to My entries. Copy the private link and try adding it again.',
        );
      sessionStorage.removeItem('mors.entry.unsaved');
    } catch {}
  } catch {
    issue('save-error', 'Could not check My entries. Keep your private link.');
  } finally {
    button.disabled = false;
  }
}
byId('add-saved').onclick = async () => {
  byId('add-saved').disabled = true;
  try {
    await saveReceipt(key, dashboardKey());
    issue('save-error', '');
    await syncDashboard();
  } catch (e) {
    issue(
      'save-error',
      e.status || e.name === 'Error' ? e.message : 'Could not save this entry. Keep your private link.',
    );
  } finally {
    byId('add-saved').disabled = false;
  }
};
window.addEventListener('storage', (e) => {
  if (e.key !== profileStorage && e.key !== null) return;
  if (location.pathname === '/entry' && !byId('receipt').hidden) syncDashboard();
  else if (initialDashboard !== dashboardKey()) byId('remember').checked = false;
});
function receipt(data) {
  show(data, 'receipt');
  if (!checkedDashboard) {
    checkedDashboard = true;
    syncDashboard();
  }
  byId('phase').textContent = 'My submission';
  const [index, label, info] = stages[data.stage];
  byId('badge').textContent = label;
  byId('entry-title').textContent = data.title;
  byId('received').textContent = 'Submitted ' + new Date(data.received).toLocaleString('en');
  if (byId('private-link').value !== location.href) byId('private-link').value = location.href;
  byId('saved').replaceChildren(
    ...data.files.map((f) => {
      const row = document.createElement('div');
      row.className = 'attached';
      const name = document.createElement('small'),
        type = document.createElement('span');
      name.textContent = f.name;
      type.textContent = f.type;
      row.append(type, name);
      return row;
    }),
  );
  [...byId('progress').children].forEach((li, i) => {
    li.classList.toggle('done', i < index || i === 0 || index === 3);
    if (i === index && i !== 0 && i !== 3) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  });
  byId('ready').hidden = data.stage !== 'final';
  byId('status').textContent = info;
  byId('refresh').hidden = data.stage === 'final';
  issue('status-error', '');
}
async function refresh() {
  if (checking) return;
  checking = true;
  clearTimeout(timer);
  byId('refresh').disabled = true;
  try {
    const data = await request('status', key);
    receipt(data);
    if (data.stage !== 'final') timer = setTimeout(refresh, 5000);
  } catch (e) {
    if (e.status === 403 || byId('receipt').hidden)
      message(
        'Entry unavailable',
        e.status === 403 ? e.message : 'Check that Creator Lab is running and try again.',
        e.status !== 403,
      );
    else {
      issue('status-error', 'Could not update the status. Retrying…');
      timer = setTimeout(refresh, 5000);
    }
  } finally {
    checking = false;
    byId('refresh').disabled = false;
  }
}
async function report(open) {
  byId('view').disabled = byId('download').disabled = true;
  try {
    issue('status-error', '');
    await presentReport(key, open);
  } catch (e) {
    issue('status-error', e.status ? e.message : 'Could not open the report. Try again.');
  } finally {
    byId('view').disabled = byId('download').disabled = false;
  }
}
function reveal(on) {
  byId('private-link').type = on ? 'text' : 'password';
  byId('reveal').textContent = on ? 'Hide' : 'Show';
  byId('reveal').setAttribute('aria-pressed', String(on));
}
byId('reveal').onclick = () => reveal(byId('private-link').type === 'password');
byId('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    byId('copy').textContent = 'Copied';
  } catch {
    reveal(true);
    byId('private-link').select();
    byId('copy').textContent = 'Select and copy';
  }
};
byId('view').onclick = () => report(true);
byId('download').onclick = () => report(false);
byId('refresh').onclick = refresh;
byId('retry').onclick = () => location.reload();
byId('more').onclick = () => {
  if (box.querySelectorAll('[data-type=lore]').length >= 100)
    return issue('error', 'Use up to 100 lorebooks.');
  addFile('lore', true);
};
window.addEventListener('hashchange', () => location.reload());
window.addEventListener('beforeunload', (event) => {
  if (submitting) {
    event.preventDefault();
    event.returnValue = true;
  }
});
async function init() {
  if (contestPath) {
    const back = document.createElement('a');
    back.className = 'browse';
    back.href = contestPath;
    back.textContent = 'Back to contest';
    document.querySelector('.audience').replaceWith(back);
  }
  if (!contestPath && !isKey(key))
    return message('Link required', 'Open the full Creator Lab link, including the part after #.');
  if (location.pathname === '/entry') return refresh();
  try {
    const data = await request('contest', key);
    for (const kind of Object.keys(kinds)) addFile(kind);
    show(data, 'form-page');
  } catch (e) {
    message(
      'Form unavailable',
      e.status ? e.message : 'Check that Creator Lab is running and try again.',
      !e.status || e.status >= 500,
    );
  }
}
init();
