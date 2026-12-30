'use strict';
// Common private-link controls for two independent origins. Each supplies its own credentials and API.
function mountDashboard({
  dashboardKey,
  rememberDashboard,
  load,
  draw,
  add,
  clear,
  welcome,
  rights,
  importLink,
}) {
  const byId = (id) => document.getElementById(id);
  function issue(id, text) {
    byId(id).textContent = text;
    byId(id).hidden = !text;
  }
  const route = location.pathname;
  const summary = byId('summary').textContent;
  const list = byId('list');
  const isKey = (value) => /^[A-Za-z0-9_-]{43}$/.test(value);
  const modal = byId('prompt');
  const link = byId('link');

  let key = dashboardKey(),
    timer,
    checking = false,
    refreshPending = false;
  function notice(text = '', bad = false) {
    issue('notice', text);
    byId('notice').classList.toggle('error', bad);
  }
  function help(error) {
    if (error.status || error.name === 'Error') return error.message;
    return 'Could not reach Creator Lab. Check that the local app is running and try again.';
  }

  function shell() {
    byId('welcome').hidden = !!key;
    if (byId('start')) byId('start').hidden = !!key;
    byId('tools').hidden = byId('leave').hidden = byId('collection').hidden = !key;
    byId('privacy').textContent = key
      ? 'This browser remembers your dashboard. Save your dashboard link and sign out on shared devices.'
      : welcome;
    if (!key) notice('');
  }
  function syncSession() {
    if (key !== dashboardKey()) {
      clear();
      modal.close();
      list.replaceChildren();
      byId('collection').hidden = true;
      location.replace(route);
    }
  }
  let previous;
  async function refresh(force = false) {
    if (!key) return;
    if (checking) {
      if (force) refreshPending = true;
      return;
    }
    checking = true;
    clearTimeout(timer);
    byId('refresh').disabled = true;
    try {
      const data = await load(key);
      if (key !== dashboardKey()) return syncSession();
      const snapshot = JSON.stringify(data);
      if (force || previous !== snapshot) {
        draw(data);
        previous = snapshot;
      }
      if (byId('notice').classList.contains('error') || force) notice('');
    } catch (error) {
      if (key !== dashboardKey()) return syncSession();
      if (error.status === 403) {
        rememberDashboard(null);
        key = null;
        clear();
        byId('summary').textContent = summary;
        list.replaceChildren();
        shell();
      }
      notice(help(error), true);
    } finally {
      byId('refresh').disabled = false;
      checking = false;
      if (refreshPending) {
        refreshPending = false;
        await refresh(true);
      } else if (key && !document.hidden) timer = setTimeout(refresh, 6000);
    }
  }

  function ask({ title, body, button, field, value = '', readonly = false }, confirm) {
    byId('heading').textContent = title;
    byId('explain').textContent = body;
    byId('confirm').textContent = button;
    byId('confirm').disabled = false;
    link.value = value;
    link.readOnly = readonly;
    link.type = 'password';
    link.required = !!field && !readonly;
    byId('show').textContent = 'Show';
    byId('link-field').hidden = !field;
    byId('link-field').querySelector('span').textContent = field ?? '';
    byId('copy-tools').hidden = !readonly;
    byId('copy').textContent = 'Copy link';
    issue('error', '');
    modal.querySelector('form').onsubmit = async (event) => {
      event.preventDefault();
      if (byId('confirm').disabled) return;
      byId('confirm').disabled = true;
      try {
        if (dashboardKey() !== key) return syncSession();
        await confirm(link.value.trim());
        modal.close();
      } catch (error) {
        issue('error', help(error));
      } finally {
        byId('confirm').disabled = false;
      }
    };
    modal.showModal();
    if (field && !readonly) link.focus();
  }
  modal.onclose = () => {
    link.value = '';
    modal.querySelector('form').onsubmit = null;
  };
  byId('cancel').onclick = byId('dismiss').onclick = () => modal.close();
  byId('show').onclick = () => {
    link.type = link.type === 'password' ? 'text' : 'password';
    byId('show').textContent = link.type === 'password' ? 'Show' : 'Hide';
  };
  byId('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      byId('copy').textContent = 'Copied';
    } catch {
      link.type = 'text';
      link.select();
      byId('show').textContent = 'Hide';
      byId('copy').textContent = 'Select and copy';
    }
  };
  function tokenFrom(value, path, label = 'dashboard') {
    const prefix = location.origin + path + '#';
    const token = value.slice(prefix.length);
    if (!value.startsWith(prefix) || !isKey(token))
      throw Error('Paste a complete private ' + label + ' link from this Creator Lab.');
    return token;
  }

  function restore(value = '') {
    ask(
      {
        title: 'Open dashboard',
        body:
          'Use only your own private dashboard link. This browser will remember it until you sign out. ' +
          rights,
        field: 'Private dashboard link',
        value,
        button: 'Open dashboard',
      },
      async (input) => {
        const next = tokenFrom(input, route);
        await load(next);
        if (key !== dashboardKey()) return syncSession();
        rememberDashboard(next);
        location.replace(route);
      },
    );
  }
  function access(leave) {
    ask(
      {
        title: leave ? 'Sign out of this browser?' : 'Private dashboard link',
        body:
          'Keep a copy of this link to reopen your dashboard. ' +
          rights +
          ' Signing out clears access in this browser.',
        field: 'Dashboard link',
        value: location.origin + route + '#' + key,
        readonly: true,
        button: leave ? 'Sign out' : 'Done',
      },
      () => {
        if (leave) {
          rememberDashboard(null);
          syncSession();
        }
      },
    );
  }

  byId('access').onclick = () => access(false);
  byId('leave').onclick = () => access(true);
  byId('import').onclick = byId('add').onclick = () => add();
  byId('restore').onclick = () => restore();

  byId('refresh').onclick = () => refresh(true);
  window.addEventListener('storage', syncSession);
  window.addEventListener('pageshow', syncSession);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else {
      syncSession();
      refresh();
    }
  });
  function incoming() {
    const candidate = location.hash.slice(1);
    if (!candidate) return;
    history.replaceState(null, '', route);
    if (importLink && candidate.startsWith('add/')) return importLink(candidate.slice(4));
    if (!isKey(candidate)) return notice('This dashboard link is incomplete.', true);
    if (candidate === key) return;
    if (key)
      return notice(
        'A different dashboard is open. Save its link and sign out before opening another.',
        true,
      );
    restore(location.origin + route + '#' + candidate);
  }
  shell();
  refresh(true).then(incoming);
  window.addEventListener('hashchange', incoming);

  return {
    get key() {
      return key;
    },
    ask,
    tokenFrom,
    notice,
    help,
    refresh,
  };
}
