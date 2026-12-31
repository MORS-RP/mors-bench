import type { Attempt } from './data.js';

// Each recommendation is tied to observable evidence. No model or external judge is called.
const advice = {
  error: [
    'Retry the unfinished request',
    'Check that the local model is available and the timeout is long enough. If a retry succeeded, use the successful reply for comparison.',
  ],
  budget: [
    'Make room for lore',
    'Shorten background entries or lower their priority. Check whether the required entry fits alongside the others.',
  ],
  placement: [
    'Check the insertion point',
    'Match the entry’s slot to an anchor in the preset. Check whether the block condition allows it to appear on this turn.',
  ],
  emptyLore: [
    'Review the entry text',
    'Inspect the text left after substitutions and conditions. An empty result can be intentional for a state-only entry.',
  ],
  missed: [
    'Check lorebook keys',
    'Compare the keys with the wording on this turn. Add a missing word form, then try a similar phrase that should leave the entry inactive.',
  ],
  extra: [
    'Narrow the activation conditions',
    'Identify the word and message that triggered the insertion. Try a more specific combination of keys or reduce the search depth.',
  ],
  carry: [
    'Check state between turns',
    'Compare the variable after the previous reply and before the next one. Check its scope, initial value and reset operations.',
  ],
  capture: [
    'Check the state capture',
    'Compare the captured value’s type with the variable type. Test the pattern and write operation on a short reply.',
  ],
  state: [
    'Find the first state mismatch',
    'Start with the first mismatch in each dialogue. Distinguish an action from a mention of that action. Clarify when the model should emit a marker and when the capture should update the variable.',
  ],
  speech: [
    'Check the spoken lines',
    'Read the marked speech together. Check the quotation marks and whether a second spoken line adds words after the answer. A bare answer counts as the whole reply.',
  ],
  text: [
    'Review the wording',
    'Check whether the reply uses different wording, adds narration or misses a requested detail. A short example in your entry can help the model follow the requested format.',
  ],
  overflow: [
    'Shorten the fixed prompt',
    'Check long mandatory blocks and repeated instructions first. Reserve enough space for the conversation and a full reply.',
  ],
  trimmed: [
    'Review trimmed messages',
    'Check whether the context still contains the key details of the scene. Move lasting facts to state or a short lore entry.',
  ],
  length: [
    'Check the ending',
    'Compare the last sentence with the stop reason. If it cuts off, simplify the requested format or allow a longer reply when context permits.',
  ],
  cap: [
    'Inspect the last sentence',
    'The model reached its token limit. Check whether the reply ends naturally before changing the settings.',
  ],
  repeat: [
    'Check for repetition',
    'Compare nearby replies. If the repetition is unintentional, remove a redundant example or give the character a specific next action.',
  ],
  empty: [
    'Check reply cleanup',
    'The stored reply was empty. Ask the organizer whether a filter removed the text before evaluation.',
  ],
  unknown: [
    'Clarify the check',
    'This check could not be evaluated. Ask the organizer to review the evidence for the model, seed and turn shown here.',
  ],
} as const;
export type Finding = keyof typeof advice;
export interface Note {
  key: Finding;
  detail: string;
}
export const recommendation = (key: Finding) => advice[key];
const errors = {
  http: 'HTTP error',
  timeout: 'Request timed out',
  interrupted: 'Request interrupted',
  transport: 'Connection error',
  invalid_response: 'Invalid server response',
};
export const checkLabel = {
  delivered: 'Expected lore delivered',
  absent: 'Unwanted lore excluded',
  state_after: 'State after reply',
  contains: 'Required phrase',
  excludes: 'Excluded phrase absent',
  exact_answer: 'Exact answer',
  no_dialogue: 'No marked dialogue',
  contains_any: 'Contains any',
  occurrence_count: 'Occurrence count',
  word_count: 'Word count',
  line_count: 'Line count',
  memory_recall: 'Memory recall',
  cross_turn_repetition: 'No cross-turn repetition',
};

export function findings(a: Attempt) {
  const notes: Note[] = [];
  const add = (key: Finding, detail: string) => notes.push({ key, detail });
  if (a.status === 'error') {
    add('error', errors[a.error]);
    return notes;
  }
  const { context: c, behaviour: b, state: s } = a;
  if (s?.capture_errors) add('capture', 'State capture errors · ' + s.capture_errors);
  for (const name of s?.carry?.changed ?? []) add('carry', 'Changed between turns · ' + name);
  const explained = new Set<string>();
  for (const e of a.lore?.entries ?? []) {
    if (e.result === 'delivered') continue;
    if (e.reason === 'budget_cut') add('budget', 'Entry over budget · ' + e.ref);
    else if (e.result === 'fired_empty') add('emptyLore', 'Empty activation · ' + e.ref);
    else if (e.activated) add('placement', 'Active entry missing from prompt · ' + e.ref);
    else continue;
    explained.add(e.ref);
  }
  for (const check of a.checks) {
    if (check.status === 'passed') continue;
    const target = check.target;
    if (check.status === 'unknown') add('unknown', 'Insufficient data · ' + target);
    else if (check.kind === 'exact_answer' && check.scope === 'speech')
      add('speech', 'The spoken reply did not match the requested answer');
    else if (check.kind === 'exact_answer') add('text', 'The full reply did not match the requested answer');
    else if (check.scope === 'speech' || check.kind === 'no_dialogue')
      add(
        'speech',
        check.kind === 'no_dialogue'
          ? 'Speech during a silent beat'
          : 'Direct speech · ' + checkLabel[check.kind] + ' mismatch',
      );
    else if (check.kind === 'delivered') {
      if (!explained.has(target)) add('missed', 'Missing entry · ' + target);
    } else if (check.kind === 'absent') add('extra', 'Unexpected insertion · ' + target);
    else if (check.kind === 'state_after') {
      const changed = s?.transition.changed.includes(target);
      add('state', 'State mismatch · ' + target + (changed ? ' · value changed' : ''));
    } else if (check.kind === 'contains' || check.kind === 'excludes')
      add(
        'text',
        (check.kind === 'contains' ? 'Required phrase missing' : 'Excluded phrase found') + ' #' + target,
      );
    else if (check.kind === 'cross_turn_repetition')
      add('repeat', 'Reused ' + target + ' from an earlier reply');
    else add('text', checkLabel[check.kind] + ' mismatch · ' + target);
  }
  if (c.engine?.overflowed) add('overflow', 'Engine estimates a context overflow');
  if (c.prompt_limit !== null && c.prompt_tokens !== null && c.prompt_tokens > c.prompt_limit)
    add('overflow', 'Prompt used space reserved for the reply');
  if (c.engine && (c.engine.history_removed || c.engine.examples_removed))
    add(
      'trimmed',
      `Messages removed · ${c.engine.history_removed}, examples removed · ${c.engine.examples_removed}`,
    );
  if (b.empty) add('empty', 'Empty reply after processing');
  if (b.finish === 'length') add('length', 'Stopped due to length');
  else if (b.at_token_cap) add('cap', 'Reply limit reached');
  if (b.repeated_reply) add('repeat', 'Repeated an earlier reply');
  if (b.repeated_phrase) add('repeat', 'Phrase repeated three times');
  return notes;
}
