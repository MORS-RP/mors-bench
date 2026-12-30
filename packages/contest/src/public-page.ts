import { Ajv } from 'ajv';
import { ContestError } from './plan.js';
import type { Standings } from './standings.js';

export interface PageSettings {
  visible: boolean;
  listed?: boolean;
  showCover: boolean;
  description: string;
  rules: string;
  opens?: number;
  closes?: number;
  results?: number;
}

const time = { type: 'integer', minimum: 0, maximum: 253402300799999 };
const valid = new Ajv({ ownProperties: true }).compile<PageSettings>({
  type: 'object',
  additionalProperties: false,
  required: ['visible', 'description', 'rules', 'showCover'],
  properties: {
    visible: { type: 'boolean' },
    listed: { type: 'boolean' },
    showCover: { type: 'boolean' },
    description: { type: 'string', maxLength: 6000 },
    rules: { type: 'string', maxLength: 12000 },
    opens: time,
    closes: time,
    results: time,
  },
});

export function readPage(input: unknown): PageSettings {
  if (!valid(input)) throw new ContestError('Check the page fields and dates.');
  const { opens, closes, results } = input;
  if (opens !== undefined && closes !== undefined && closes <= opens)
    throw new ContestError('The deadline must be later than the opening time.');
  if (results !== undefined && results < (closes ?? opens ?? 0))
    throw new ContestError('The expected results date cannot precede the submission window.');
  const description = input.description.trim(),
    rules = input.rules.trim();
  if (input.visible && (!description || !rules))
    throw new ContestError('Add a description and rules before making the page visible.');
  return { ...input, description, rules };
}

// One server clock controls both the public button and every form, including old direct links.
export function intakePhase(enabled: boolean, page?: PageSettings, now = Date.now()) {
  if (!enabled) return 'closed';
  if (page?.opens !== undefined && now < page.opens) return 'upcoming';
  if (page?.closes !== undefined && now >= page.closes) return 'closed';
  return 'open';
}

export function publicStandings(table: Standings) {
  if (table.stage !== 'final') throw new ContestError('Results are not final.');
  return table.entries.map(({ rank, title, score, scores }) => {
    if (!rank || !scores || score === null) throw new ContestError('Incomplete standings.');
    const { voice, prose, continuity, agency } = scores;
    return { rank, title, score, voice, prose, continuity, agency };
  });
}
