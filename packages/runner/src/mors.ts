import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  init,
  loadPreset,
  loadLorebooks,
  cardSeeds,
  stateStep,
  processMessage,
  assemble,
  commit,
  type Input,
  type HistoryMessage,
  type Commit,
  type HostEvent,
  type Diagnostic,
  type Binding,
} from '@mors-rp/engine';
import { greeting, object, projectCard, readCard } from './card.js';
import { RunnerError, type Model, type Scenario, type Suite } from './suite.js';
import type { Failure, Reply } from './chat.js';

export interface AssetRecord {
  scenario_id: string;
  digest: string;
  greeting?: string;
}

export interface MorsTurn {
  trace: NonNullable<Awaited<ReturnType<typeof commit>>['trace']>;
  user: { content: string; commit?: Commit };
  assistant?: { content: string; commit: Commit | null; activated: string[] };
}

interface Scene {
  input: Input;
  initial: HistoryMessage[];
  events: HostEvent[];
  assets: AssetRecord;
  full: boolean;
}

function check(ds: Diagnostic[]) {
  const errors = ds.filter((d) => d.level === 'error').map((d) => d.code);
  if (errors.length) throw new RunnerError('MORS validation failed: ' + [...new Set(errors)].join(', '));
}

async function compile(scenario: Scenario, base: string): Promise<Scene> {
  const config = scenario.mors!;
  const digest = createHash('sha256');
  function bytes(path: string) {
    const file = resolve(base, path);
    if (!statSync(file).isFile()) throw new RunnerError('Expected a local MORS file');
    const data = readFileSync(file);
    digest.update(String(data.length) + ':').update(data);
    return data;
  }
  const json = (path: string) =>
    JSON.parse(
      bytes(path)
        .toString('utf8')
        .replace(/^\uFEFF/, ''),
    );
  const loaded = loadPreset(json(config.preset));
  const preset = loaded.preset;
  try {
    check(loaded.diagnostics);
    if (!preset || !loaded.ok) throw new RunnerError('Invalid MORS preset');
    const data = config.card ? readCard(bytes(config.card)) : undefined;
    const persona = { name: 'User', ...config.persona };
    const bindings: Binding[] = (config.lorebooks ?? []).map(({ path, ...binding }) => ({
      ...binding,
      json: json(path),
    }));
    const embedded = data?.character_book;
    if (embedded && config.include_card_book !== false) {
      if (object(embedded) && embedded.format === 'mors.lore') {
        if (bindings.some((b) => b.binding === 'embedded'))
          throw new RunnerError('Duplicate embedded lore binding');
        bindings.push({ binding: 'embedded', kind: 'character', json: embedded });
      } else if (object(embedded) && Object.keys(embedded.entries ?? {}).length === 0 && !embedded.spec) {
        // Empty character books are common in V2 exports.
      } else {
        throw new RunnerError(
          'Convert the embedded book to mors.lore or explicitly set include_card_book to false',
        );
      }
    }
    const books = loadLorebooks(bindings);
    check(books.diagnostics);
    if (!books.ok) throw new RunnerError('Invalid MORS lorebook');
    const start = { seeds: cardSeeds(data ? [data] : []) };
    const input: Input = {
      preset,
      persona,
      start,
      stateLevel: 'S2',
      selections: config.selections ?? {},
      ...(data && { card: projectCard(data, persona.name) }),
      ...(bindings.length && { books }),
    };
    const assets: AssetRecord = { scenario_id: scenario.id, digest: digest.digest('hex') };
    const initial: HistoryMessage[] = [];
    const events: HostEvent[] = [];
    const choice = config.greeting ?? (scenario.initial_messages?.length ? false : 0);
    if (data && choice !== false) {
      const content = greeting(data, choice, persona.name);
      if (!content.trim() && config.greeting !== undefined)
        throw new RunnerError('Missing selected card greeting');
      if (content.trim()) {
        const opening = await stateStep(
          {
            preset: preset.json,
            books: bindings,
            options: input.selections!,
            card: data,
            start,
            stateLevel: 'S2',
          },
          { kind: 'greeting', id: 'g0', text: content, card_greeting: choice },
        );
        check(opening.diagnostics);
        initial.push(...opening.chat.history!);
        if (opening.event) events.push(opening.event);
        input.loreSettings = { greeting: choice };
        assets.greeting = opening.stored!;
      }
    }
    for (const [i, message] of (scenario.initial_messages ?? []).entries())
      initial.push({ ...message, id: 'i' + i });
    return { input, initial, events, assets, full: config.trace === 'full' };
  } catch (error) {
    preset?.free();
    throw error;
  }
}

// Load and validate every referenced file before opening a journal or contacting a model.
export async function withScenes<T>(
  suite: Suite,
  base: string,
  use: (scenes: Map<string, Scene>) => Promise<T>,
) {
  const scenes = new Map<string, Scene>();
  try {
    if (suite.scenarios.some((s) => s.mors)) await init();
    for (const scenario of suite.scenarios) {
      if (!scenario.mors) continue;
      try {
        scenes.set(scenario.id, await compile(scenario, base));
      } catch (error) {
        const reason = error instanceof RunnerError ? error.message : 'Check preset, card and lorebook files';
        throw new RunnerError('Scenario ' + scenario.id + ': ' + reason);
      }
    }
    return await use(scenes);
  } finally {
    for (const scene of scenes.values()) scene.input.preset.free();
  }
}

export async function prepareTurn(
  scene: Scene,
  model: Model,
  seed: number,
  history: HistoryMessage[],
  user: string,
  n: number,
) {
  const base: Input = {
    ...scene.input,
    history: [...scene.initial, ...history],
    model: { id: model.model, context: model.context_tokens ?? null, prefill: false, system_role: true },
    budget: { limitTokens: model.context_tokens ? model.context_tokens - model.max_tokens : null },
    seed: String(seed),
    gen: { type: 'normal' },
  };
  const id = 'u' + n;
  const sent = await processMessage(base, { id, role: 'user', content: user });
  const stored = { content: sent.stored, ...(sent.commit && { commit: sent.commit }) };
  const turn = await assemble({
    ...base,
    history: [...base.history!, { id, role: 'user', ...stored }],
    trace: {
      mode: 'recorded',
      includeText: scene.full,
      includeKeys: scene.full,
      events: [...(n === 1 ? scene.events : []), sent.event],
    },
  });
  const { messages } = turn.toChatMessages({ api: 'openai' });
  return {
    messages,
    async finish(result: Reply | Failure): Promise<MorsTurn> {
      // A discarded attempt still gets a real trace, but never becomes part of the chat.
      const done = await commit(
        turn,
        result.status === 'ok'
          ? { id: 'a' + n, text: result.assistant, status: 'completed' }
          : { id: 'a' + n, text: '', status: 'failed' },
      );
      if (!done.trace) throw new RunnerError('Engine did not return a trace');
      const record: MorsTurn = { trace: done.trace, user: stored };
      if (result.status === 'ok') {
        if (done.stored === null) throw new RunnerError('Engine discarded a completed message');
        record.assistant = { content: done.stored, commit: done.commit, activated: done.activated ?? [] };
      }
      return record;
    },
  };
}
