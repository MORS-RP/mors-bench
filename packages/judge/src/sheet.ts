import { illustration, logo, themeHead } from '@mors-rp/bench-report/stage';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { criteria, rubric } from '@mors-rp/bench-report/jury';

export interface Passage {
  token: string;
  user: string;
  reply: string;
}
const local = (name: string) => readFileSync(new URL('../assets/' + name, import.meta.url), 'utf8');
const css = local('sheet.css');
const render = local('sheet.js').trim();
const offlineClient = render + "\nrenderSheet(JSON.parse(document.getElementById('data').textContent));";
const webClient = render + '\n' + local('online.js');
const paths = {
  save: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  draft: 'M6 3h9l4 4v14H5V3zm8 0v5h5M9 12h6m-6 4h5',
  prev: 'M20 12H4m7-7-7 7 7 7',
  next: 'M4 12h16m-7-7 7 7-7 7',
  eye: 'M2 12Q12-3 22 12 12 27 2 12zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0M3 3l18 18',
  pen: 'M4 15 16 3l5 5L9 20l-6 1zm10-9 5 5',
  skip: 'M5 5l11 7-11 7zM20 5v14',
  chat: 'M3 4h18v13H9l-6 4zM8 9h8m-8 4h5',
};
const icon = (name: keyof typeof paths) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
const ratings = ['Disrupts the scene', 'Noticeable issues', 'Convincing in places', 'Strong', 'Exceptional'];
const form = criteria
  .map((key) => {
    const [title, description] = rubric[key];
    return `<fieldset data-key="${key}"><legend>${title}</legend><p>${description}</p><div class="numbers">
    ${ratings.map((label, i) => `<label title="${label}"><input type="radio" name="${key}" value="${i + 1}" aria-label="${i + 1} · ${label}"><span>${i + 1}</span></label>`).join('')}</div></fieldset>`;
  })
  .join('');

export function sheet(packet: string, scenes: Passage[][], online = false, embedded = false) {
  const client = online ? webClient : offlineClient;
  const hash = createHash('sha256').update(client).digest('base64');
  const payload = JSON.stringify({ packet, scenes })
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${online ? "connect-src 'self'; " : ''}script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<title>Blind review · MORS Creator Lab</title>${themeHead}<style>${css}</style></head>
<body${embedded ? ' data-profile' : ''}><header><div class="wrap bar">
<div class="brand">${logo}<span>Creator Lab</span></div>
${online ? '<button id="my-reviews">My reviews</button>' : ''}
<div class="tools" ${online ? 'hidden' : ''}>${
    online
      ? `<span id="sync" role="status">Draft saved</span><button id="export" class="primary" disabled>${icon('next')}Submit review</button>`
      : `<button id="backup">${icon('draft')}Save draft</button>
<button id="resume">Load draft</button><input id="file" type="file" accept=".json,application/json" hidden>
<button id="export" class="primary" disabled>${icon('save')}Download ballot</button>`
  }</div>
</div></header>
<noscript>Open this sheet in a browser with JavaScript enabled to review the replies.</noscript>
${online ? '<section class="wrap card message" id="message" role="status"><h1>Opening blind review…</h1><p></p><button id="retry" hidden>Try again</button></section>' : ''}
<main class="wrap" ${online ? 'hidden' : ''}>
<div class="intro"><div><div class="eyebrow">${icon('eye')}Jury sheet</div><h1>Blind review</h1></div>
<div class="progress"><div><strong id="counter"></strong><span id="counts"></span></div>
<progress id="progress" aria-label="Review progress"></progress></div></div>
<div class="columns">
<section class="reading">
<div class="card scene">
<div class="cover"><div><h2 id="scene" tabindex="-1"></h2><p id="step"></p></div><div class="art" aria-hidden="true">${illustration}</div></div>
<div class="story">
<details id="context" hidden><summary>Earlier turns</summary><div id="history"></div></details>
<div class="speaker">${icon('chat')}Player</div><p class="passage" id="player" dir="auto"></p>
<div class="reply"><div class="speaker">Character reply</div><p class="passage" dir="auto" id="answer"></p></div>
</div>
<div class="navigation"><button id="back" aria-label="Previous reply">${icon('prev')}</button>
<select id="choose" aria-label="Jump to reply"></select>
<button id="forward" aria-label="Next reply">${icon('next')}</button></div>
</div>
<div class="guide"><b>Rate only the current reply.</b> Use earlier turns for context. If you recognize an entry or cannot judge a reply, skip it. Skips do not lower the score.</div>
<p class="notice" id="storage" role="status"></p></section>
<section class="card form" aria-label="Rate this reply">
<div class="form-title"><h2>Rate this reply</h2><span id="status"></span></div>
<details class="scale"><summary>How to use the scale</summary><ol>${ratings.map((r) => `<li>${r}</li>`).join('')}</ol><p>Rate each criterion independently. A brief reply can work beautifully. Give credit for how well it fits the scene.</p></details>
<div id="ratings">${form}</div>
<div class="comment"><label for="comment">${icon('pen')}Feedback for the author</label><span id="length"></span></div>
<textarea id="comment" rows="3" maxlength="1500" placeholder="What worked well here? Which detail could the author strengthen?"></textarea>
<p class="hint">Optional. The author will see your comment. Leave out names and personal details.</p>
<div class="actions"><button id="skip">${icon('skip')}<span>Skip</span></button>
<button class="primary" id="next"><span>Next</span>${icon('next')}</button></div>
</section>
</div>
<div id="finish" class="card" hidden><div><h2>${online ? 'Ready to submit' : 'Review complete'}</h2><p>${online ? 'Check your ratings and skips. Submitting locks this review and sends it to the organizer.' : 'Download your ballot and return it to the organizer. It contains your scores and comments only.'}</p></div><button id="download" class="primary">${online ? icon('next') + 'Submit review' : icon('save') + 'Download ballot'}</button></div>
<footer>Jury review · MORS Bench <span>${online ? 'Keep your personal review link private.' : 'Works offline. Save a draft before switching browsers.'}</span></footer>
</main><script type="application/json" id="data">${payload}</script><script>${client}</script></body></html>`;
}
