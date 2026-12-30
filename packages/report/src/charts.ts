import { color, dot, esc, fmt, mean, percent, type View, type Reply } from './data.js';

const metrics = [
  ['Prompt tokens', (r: Reply) => r.context.prompt_tokens],
  ['Reply tokens', (r: Reply) => r.context.completion_tokens],
  ['Response time, ms', (r: Reply) => r.duration_ms],
] as const;

function line(view: View, metric: number) {
  const [name, read] = metrics[metric]!;
  const steps = [...new Set(view.replies.map((r) => r.turn))].sort((a, b) => a - b);
  const series = view.models.map((m) => {
    const groups = Map.groupBy(m.rows, (r) => r.turn);
    return steps.map((t) => mean((groups.get(t) ?? []).map(read)));
  });
  let max = -1;
  for (const values of series) for (const v of values) if (v !== null) max = Math.max(max, v);
  if (max < 0) return '<p class="unmeasured">No measurements are available for this chart.</p>';
  const power = Math.pow(10, Math.floor(Math.log10(max || 1)));
  const tick = Math.max(1, Math.ceil(max / 4 / (power / 10)) * (power / 10));
  const pad = Math.max(40, fmt(tick * 4).length * 11);
  const w = 630 - pad,
    h = 166;
  const x = (i: number) => pad + (steps.length === 1 ? w / 2 : (w * i) / (steps.length - 1));
  const y = (n: number) => h + 12 - (h * n) / (tick * 4);
  const grid = Array.from(
    { length: 5 },
    (_, i) =>
      `<path d="M${pad} ${y(tick * i)}h${w}" class="gridline"/><text x="${pad - 9}" y="${y(tick * i) + 4}" text-anchor="end">${fmt(tick * i)}</text>`,
  ).join('');
  const marks = series
    .map((values, j) => {
      const shade = color(j),
        grad = 'fade-' + metric + '-' + j;
      let d = '',
        fill = '',
        circles = '';
      for (const [i, n] of values.entries()) {
        if (n === null) continue;
        const start = values[i - 1] == null;
        const point = `${x(i)} ${y(n)}`;
        d += (start ? 'M' : 'L') + point;
        fill += (start ? `M${x(i)} ${y(0)}` : '') + 'L' + point;
        if (values[i + 1] == null) fill += `L${x(i)} ${y(0)}Z`;
        if (steps.length <= 48 || start || values[i + 1] == null)
          circles += `<circle cx="${x(i)}" cy="${y(n)}" r="4.3" fill="${shade}" stroke="var(--panel)" stroke-width="2"/>`;
      }
      return `<defs><linearGradient id="${grad}" x2="0" y2="1"><stop stop-color="${shade}" stop-opacity=".16"/><stop offset="1" stop-color="${shade}" stop-opacity=".015"/></linearGradient></defs>
      <path d="${fill}" fill="url(#${grad})"/><path d="${d}" stroke="${shade}" stroke-linejoin="round" stroke-width="3" fill="none"/>${circles}`;
    })
    .join('');
  const labels = steps
    .map((t, i) =>
      i % Math.ceil(steps.length / 8) === 0
        ? `<text x="${x(i)}" y="205" text-anchor="middle">${t}</text>`
        : '',
    )
    .join('');
  const hover = steps
    .map((t, i) => {
      const tooltip = view.models.map((m, j) => m.id + ' · ' + fmt(series[j]![i]!)).join('\n');
      const edge = steps.length > 1 && (i === 0 || i === steps.length - 1);
      return `<button type="button" class="point" aria-label="${esc('Turn ' + t + ' · ' + tooltip)}" style="left:${(100 * x(i)) / 652}%;width:${steps.length === 1 ? 20 : 90 / (steps.length - 1) / (edge ? 2 : 1)}%">
    <span class="tip ${i < steps.length / 3 ? 'start' : i >= (steps.length * 2) / 3 ? 'end' : ''}"><b>Turn ${t}</b>${esc(tooltip)}</span></button>`;
    })
    .join('');
  return `<div class="plot"><svg aria-label="${name} by turn" role="img" viewBox="0 0 652 216">${grid}${marks}${labels}</svg>${hover}</div>`;
}

function donut(view: View) {
  const engine = view.replies.map((r) => r.context.engine).filter((e) => e !== null);
  const samples = view.replies.filter(
    (r) => r.context.prompt_tokens !== null && r.context.completion_tokens !== null,
  );
  const parts: [string, number, string][] = [];
  if (engine.length) {
    const labels = {
      history: 'History',
      blocks: 'Blocks',
      examples: 'Examples',
      lore: 'Lorebook',
      other: 'Other',
    };
    const palette = ['#b69afa', '#6ee7b7', '#fb7185', '#fcd34d', '#7dd3fc'];
    for (const [i, key] of (Object.keys(labels) as (keyof typeof labels)[]).entries()) {
      const units = engine.reduce((n, e) => n + e.by_source[key], 0);
      if (units) parts.push([labels[key], units, palette[i]!]);
    }
  } else if (samples.length) {
    parts.push(
      ['Prompts', samples.reduce((n, r) => n + r.context.prompt_tokens!, 0), color(0)],
      ['Replies', samples.reduce((n, r) => n + r.context.completion_tokens!, 0), color(1)],
    );
  }
  const total = parts.reduce((n, p) => n + p[1], 0);
  let offset = 0;
  const sectors = parts
    .map(([label, value, shade]) => {
      const share = total ? (value / total) * 100 : 0;
      const ring = `<circle cx="60" cy="60" r="49" pathLength="100" stroke="${shade}" stroke-dasharray="${Math.max(share - Math.min(share * 0.12, 0.7), 0)} 100" stroke-dashoffset="-${offset}"><title>${label} · ${fmt(value)}</title></circle>`;
      offset += share;
      return ring;
    })
    .join('');
  const split = parts
    .map(([label, n, shade]) => `<li>${dot(shade)}<span>${label}</span><b>${percent(n, total)}</b></li>`)
    .join('');
  return `<article class="card distribution"><h2>${engine.length ? 'Context breakdown' : 'Token usage'}</h2>
  ${parts.length ? `<div class="composition"><div class="ring"><svg viewBox="0 0 120 120" aria-hidden="true"><g fill="none" stroke-width="15" transform="rotate(-90 60 60)">${sectors}</g></svg><strong>${fmt(total)}<small>${engine.length ? 'Engine units' : 'tokens'}</small></strong></div><ul>${split}</ul></div>` : '<p class="unmeasured">The server did not report token usage.</p>'}
  <p class="caption">${engine.length ? `Engine estimates for ${engine.length} of ${view.replies.length} replies. Blocks can include character card text.` : `Server counts for ${samples.length} of ${view.replies.length} replies with both token counts available.`}</p></article>`;
}

export function charts(view: View) {
  return `<section class="charts"><article class="card trend"><div class="line-header"><h2>Trends by turn</h2>
    <select aria-label="Chart metric" id="metric">${metrics.map(([name], i) => `<option value="${i}">${name}</option>`).join('')}</select></div>
    <div class="legend">${view.models.map((m, i) => `<span>${dot(color(i))}${esc(m.id)}</span>`).join('')}</div>
    ${metrics.map((_, i) => `<div data-plot="${i}"${i ? ' hidden' : ''}>${line(view, i)}</div>`).join('')}
    <p class="caption">Turn number · Average across available replies for each model</p>
  </article>${donut(view)}</section>`;
}
