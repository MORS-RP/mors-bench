import { illustration, logo, themeHead } from '@mors-rp/bench-report/stage';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { criteria, rubric } from '@mors-rp/bench-report/jury';
import type { Standings } from './standings.js';

const local = (name: string) => readFileSync(new URL('../assets/' + name, import.meta.url), 'utf8');
const css = local('standings.css');
const client = local('standings.js');
const hash = createHash('sha256').update(client).digest('base64');
const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const score = (s: number | null) => (s === null ? '—' : s.toFixed(2));
export function renderStandings(result: Standings) {
  const { entries, models } = result;
  const preview = result.stage === 'preview';
  const all = entries.reduce((n, r) => n + r.replies, 0);
  const reviewed = entries.reduce((n, r) => n + r.reviewed, 0);
  const missing = entries.reduce((n, r) => n + r.below_minimum, 0);
  const hasChecks = entries.some((e) => e.technical.planned);
  const hasDiagnostics = entries.some((e) => e.technical.diagnostics?.planned);
  const stat = (n: string, k: string) => `<div><strong>${n}</strong>${k}</div>`;
  const tables = ['All models', ...models]
    .map((model, index) => {
      const rows = entries
        .map((e) => {
          const r = index ? e.models[index - 1]! : e;
          const label = esc(e.title);
          return `<tr><td class="rank"><span>${e.rank ?? '—'}</span></td>
       <th scope="row"><strong>${label}</strong><small>${esc(e.id)}</small></th>
       <td class="score"><b>${score(r.score)}</b><span><i style="width:${(r.score ?? 0) * 20}%"></i></span></td>
       ${criteria.map((k) => `<td data-label="${rubric[k][0]}">${score(r.scores?.[k] ?? null)}</td>`).join('')}
       <td data-label="Rated replies" class="${r.below_minimum ? 'gap' : ''}">${r.reviewed} / ${r.replies}</td>
       ${hasChecks ? `<td data-label="Checks">${r.technical.known ? r.technical.passed + ' / ' + r.technical.known : '—'}</td>` : ''}
       ${hasDiagnostics ? `<td data-label="Warnings">${r.technical.diagnostics?.known ? r.technical.diagnostics.warnings + ' / ' + r.technical.diagnostics.known : '—'}</td>` : ''}</tr>`;
        })
        .join('');
      return `<div class="view" ${index ? 'hidden' : ''}><table aria-label="${esc(model)}"><thead><tr><th>Place</th><th>Entry</th><th>Score / 5</th>${criteria.map((k) => `<th>${rubric[k][0]}</th>`).join('')}<th>Rated replies</th>${hasChecks ? '<th>Checks</th>' : ''}${hasDiagnostics ? '<th>Warnings</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>`;
    })
    .join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<title>${esc(result.title)} · ${preview ? 'Preview' : 'Final standings'} · MORS Creator Lab</title>${themeHead}<style>${css}</style></head>
<body><header><div class="wrap bar"><div class="brand">${logo}<span>Creator Lab</span></div>
<button id="print">Print / PDF</button></div></header>
<main class="wrap">
<section class="hero"><div><div class="tag">${preview ? 'Provisional results' : 'Final standings'}</div><h1>${esc(result.title)}</h1>
<div class="stats">${stat(String(entries.length), 'Entries')}${stat(String(models.length), 'Models')}${stat(result.received + ' / ' + result.judges, 'Ballots')}${stat(reviewed + ' / ' + all, 'Rated replies')}</div></div><div class="art" aria-hidden="true">${illustration}</div></section>
${preview ? `<aside><b>Preview · No places awarded.</b> Ballots outstanding · ${result.judges - result.received}. Replies below the review minimum · ${missing}. Scores may change.</aside>` : ''}
<section class="card"><div class="tools">
<h2>${preview ? 'Entry review' : 'Leaderboard'}</h2><div class="filters">
<input id="search" aria-label="Find an entry" placeholder="Find an entry" type="search">
<select id="model" aria-label="View scores by model"><option>All models</option>${models.map((m) => `<option>${esc(m)}</option>`).join('')}</select>
</div></div>
<p class="hint" id="hint" hidden><strong id="active"></strong> · Places reflect the full contest.</p>
${tables}<p id="empty" role="status" hidden>No matching entries.</p>
<p class="note">Rated replies count each reply once, even when several jurors scored it.${hasChecks ? ' Checks show technical passes out of known outcomes.' : ''}${hasDiagnostics ? ' Warnings show flagged diagnostics out of known diagnostics. They do not affect scores.' : ''}</p></section>
<section class="method"><h2>How scoring works</h2>
<p>Each reply gets a mean rating for character voice, prose, continuity and player agency. All four criteria and all replies carry equal weight. Skips are excluded. Technical checks are separate.</p>
<p>Every ballot must be returned and each reply needs at least ${result.min_reviews} ${result.min_reviews === 1 ? 'rating' : 'ratings'} before places are awarded. Scores tied at two decimal places share the same place. The next place accounts for all tied entries.</p></section>
<footer>MORS Bench · Creator Lab <span>Contest results</span></footer>
</main><script>${client}</script></body></html>`;
}
