(async () => {
  'use strict';
  const id = (name) => document.getElementById(name);
  const fragment = location.hash.slice(1);
  const saved = fragment.match(/^saved\/([a-f0-9-]{36})$/)?.[1];
  const storage = 'mors.creator-lab.reviewer.v1:' + location.pathname;
  const dashboard = location.pathname + '/me';
  const back = id('my-reviews');
  // The host binds this sandbox to one saved review. It checks the site session on each call.
  const embedded = document.body.hasAttribute('data-profile') && parent !== window;
  if (embedded) back.textContent = 'My profile';
  function relay(action, body) {
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const timeout = setTimeout(() => {
        channel.port1.close();
        reject(Error());
      }, 20000);
      channel.port1.onmessage = ({ data }) => {
        clearTimeout(timeout);
        channel.port1.close();
        resolve({ status: data.status, ok: data.status === 200, json: async () => data.body });
      };
      parent.postMessage({ type: 'creator-lab:review', action, body }, '*', [channel.port2]);
    });
  }
  function dashboardKey() {
    try {
      return localStorage.getItem(storage);
    } catch {
      return null;
    }
  }
  const key = saved ? dashboardKey() : fragment;
  let canAdd = false,
    navigating = false;
  const main = document.querySelector('main');
  const tools = document.querySelector('.tools');
  const notice = id('message');
  let revision = 0,
    pending,
    inflight,
    timer,
    closed = false,
    sending = false;
  const explanation =
    'Your draft is saved on the contest server. Only a submitted review counts. ' +
    (embedded
      ? 'Return through My profile to continue.'
      : saved
        ? 'Return through My reviews to continue.'
        : 'Use this link to resume.');
  function message(title, text, retry = false) {
    closed = true;
    clearTimeout(timer);
    tools.hidden = main.hidden = true;
    main.replaceChildren();
    notice.querySelector('h1').textContent = title;
    notice.querySelector('p').textContent = text;
    id('retry').hidden = !retry;
    notice.hidden = false;
    window.scrollTo(0, 0);
  }
  function received() {
    message(
      'Review received',
      'Thank you. Your ratings and comments have reached the organizer. You can close this tab.',
    );
  }
  id('retry').onclick = () => location.reload();
  function checkSession() {
    if (!saved || key === dashboardKey()) return true;
    message('Dashboard closed', 'Reopen My reviews with your private dashboard link to continue.');
    return false;
  }
  window.addEventListener('storage', checkSession);
  window.addEventListener('pageshow', (event) => {
    if (checkSession() && event.persisted) location.reload();
  });
  back.onclick = async () => {
    if (sending || navigating) return;
    navigating = true;
    main.inert = tools.inert = back.disabled = true;
    clearTimeout(timer);
    try {
      if (!closed) {
        if (inflight) await inflight;
        if (pending) await flush();
        if (pending || closed) return;
      }
      if (embedded) parent.postMessage({ type: 'creator-lab:back' }, '*');
      else location.assign(dashboard + (canAdd ? '#add/' + key : ''));
    } catch {
      failure();
    } finally {
      navigating = main.inert = tools.inert = back.disabled = false;
    }
  };
  window.addEventListener('hashchange', () => location.reload());
  window.addEventListener('beforeunload', (event) => {
    if (!closed && (pending || inflight || sending)) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  async function send(action, body = {}) {
    if (!checkSession()) throw Error();
    const path = saved ? dashboard + '/' + saved : location.pathname;
    const response = embedded
      ? await relay(action, body)
      : await fetch(path + '/' + action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify(body),
        });
    if (!checkSession()) throw Error();
    if (response.status === 403 || response.status === 410) {
      canAdd = false;
      back.textContent = embedded ? 'My profile' : 'My reviews';
      message(
        'Link unavailable',
        'This link has expired, was revoked or the round has closed. Ask the organizer for a new link.',
      );
      throw Error();
    }
    if (response.status === 409) {
      message(
        'Review changed',
        'Another tab or device saved this sheet. Reload the latest draft before continuing.',
        true,
      );
      throw Error();
    }
    if (!response.ok) throw Error();
    const data = await response.json();
    if (!checkSession()) throw Error();
    if (!saved && !embedded) {
      canAdd = true;
      back.textContent = 'Save to My reviews';
    }
    if (data.submitted) {
      received();
      return;
    }
    revision = data.revision;
    return data;
  }
  function status(label, problem = false) {
    id('sync').textContent = label;
    id('sync').classList.toggle('problem', problem);
  }
  function failure() {
    if (closed) return;
    status('Not saved', true);
    id('storage').textContent =
      'Could not reach the organizer. Keep this tab open and check your connection. ';
    const retry = document.createElement('button');
    retry.textContent = 'Retry save';
    retry.onclick = flush;
    id('storage').append(retry);
  }
  async function flush() {
    if (inflight || !pending || closed || sending) return;
    const draft = pending;
    pending = undefined;
    status('Saving…');
    inflight = send('draft', { revision, draft });
    try {
      await inflight;
      if (!closed && !pending && !sending) {
        status('Draft saved');
        id('storage').textContent = explanation;
      }
    } catch {
      pending ??= draft;
      failure();
      return;
    } finally {
      inflight = undefined;
    }
    if (pending && !sending && !navigating) void flush();
  }
  const clean = ({ current, marks }) => ({ current, marks });
  function save(draft) {
    if (closed || sending) return;
    status('Saving…');
    pending = clean(draft);
    clearTimeout(timer);
    timer = setTimeout(flush, 450);
  }
  window.addEventListener('online', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flush();
  });
  async function submit(draft) {
    if (
      sending ||
      closed ||
      !confirm('Send this review to the organizer? Your ratings and comments will be locked.')
    )
      return;
    sending = true;
    main.inert = tools.inert = true;
    clearTimeout(timer);
    try {
      if (inflight) await inflight;
      if (closed) return;
      pending = clean(draft);
      status('Submitting…');
      await send('submit', { revision, draft: pending });
    } catch {
      if (!closed) {
        status('Submission not confirmed', true);
        id('storage').textContent =
          'Keep this tab open. Check your connection and submit again. A review is counted only once.';
        alert('Submission not confirmed. Please try again. Your ratings are still here.');
      }
    } finally {
      main.inert = tools.inert = false;
      sending = false;
    }
  }
  if (!embedded && !/^[A-Za-z0-9_-]{43}$/.test(key)) {
    if (saved)
      return message(
        'Dashboard link required',
        'Open My reviews with your private dashboard link to continue.',
      );
    message(
      'Personal link required',
      'Open the complete invitation from your organizer, including the part after #.',
    );
    return;
  }
  try {
    const assignment = await send('load');
    if (closed) return;
    renderSheet(
      { packet: 'online', scenes: assignment.scenes },
      { draft: assignment.draft, resume: !!saved || embedded, save, submit },
    );
    id('storage').textContent = explanation;
    status(assignment.draft ? 'Draft restored' : 'Not started');
    main.hidden = tools.hidden = false;
    notice.hidden = true;
  } catch {
    if (!closed)
      message(
        'Could not open review',
        'Check your connection or ask the organizer whether the review server is online.',
        true,
      );
  }
})();
