'use strict';
const byId = (id) => document.getElementById(id);
const contestPath = location.pathname.match(/^(\/contest\/[a-f0-9-]{36})\/submit$/)?.[1];

function issue(id, text) {
  byId(id).textContent = text;
  byId(id).hidden = !text;
}

async function request(action, token, body = {}) {
  const prefix = contestPath && (action === 'contest' || action === 'submit') ? contestPath : '';
  const res = await fetch(prefix + '/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(!prefix && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    const e = Error((await res.json()).error || 'Please try again.');
    e.status = res.status;
    throw e;
  }
  return action.endsWith('report') ? res.blob() : res.json();
}

const stages = {
  draft: [
    0,
    'Entry received',
    'Your files passed validation. Model runs will begin when the organizer starts the contest.',
  ],
  running: [1, 'Model runs', 'The organizer is generating replies for the competition.'],
  paused: [1, 'Run paused', 'The organizer has paused the run. Your entry is saved.'],
  review: [
    2,
    'Blind review',
    'The jury is reviewing the replies. Your report will appear here when the results are final.',
  ],
  final: [3, 'Report ready', 'Your personal report is ready to view and download.'],
};

const profileStorage = 'mors.creator-lab.dashboard.v1';
const isKey = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
function dashboardKey() {
  try {
    const key = localStorage.getItem(profileStorage);
    return isKey(key) ? key : null;
  } catch {
    return null;
  }
}
function rememberDashboard(value) {
  try {
    if (value) localStorage.setItem(profileStorage, value);
    else localStorage.removeItem(profileStorage);
  } catch {
    throw Error(
      'Browser storage is unavailable. Keep your private entry link and allow site storage to use My entries.',
    );
  }
}
async function saveReceipt(receipt, expected) {
  if (expected !== dashboardKey())
    throw Error('The active dashboard changed. Check My entries before adding this link.');
  if (expected) return request('me/add', expected, { receipt });
  try {
    const probe = profileStorage + '.check';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
  } catch {
    throw Error('Storage is unavailable. Save your entry link and allow site storage to use My entries.');
  }
  const result = await request('me/start', receipt);
  if (dashboardKey()) throw Error('Another dashboard is open. Check My entries before adding this link.');
  rememberDashboard(result.key);
  return result;
}
const viewer = byId('viewer');
let reportURL;
function clearReport() {
  if (viewer.open) viewer.close();
  viewer.querySelector('iframe').removeAttribute('src');
  if (reportURL) URL.revokeObjectURL(reportURL);
  reportURL = undefined;
}
async function presentReport(token, open, item) {
  const blob = item ? await request('me/report', token, { id: item.id }) : await request('report', token);
  if (item && token !== dashboardKey()) return;
  const url = URL.createObjectURL(blob);
  if (open) {
    reportURL = url;
    viewer.querySelector('iframe').src = url;
    viewer.showModal();
  } else {
    const link = document.createElement('a');
    link.href = url;
    const stem = item?.title
      ?.replace(/[^\p{L}\p{N} _-]/gu, '')
      .trim()
      .slice(0, 65);
    link.download = (stem || 'creator-lab') + '.report.html';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
viewer.onclose = clearReport;
byId('close').onclick = () => viewer.close();
