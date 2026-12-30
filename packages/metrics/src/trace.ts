import { isDeepStrictEqual } from 'node:util';
import type { MorsTurn } from '@mors-rp/bench-runner';

export type Variables = Map<string, unknown>;

function requireField(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid Trace field');
}
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function units(n: unknown): number {
  requireField(typeof n === 'number' && Number.isSafeInteger(n) && n >= 0);
  return n;
}
function variables(snapshot: unknown) {
  requireField(object(snapshot) && object(snapshot.chat));
  const result: Variables = new Map();
  function add(scope: string, values: unknown) {
    requireField(object(values));
    for (const [key, value] of Object.entries(values)) result.set(scope + '.' + key, value);
  }
  add('chat', snapshot.chat);
  if (snapshot.namespaces !== undefined) {
    requireField(object(snapshot.namespaces));
    for (const [ns, values] of Object.entries(snapshot.namespaces)) add('state.' + ns, values);
  }
  return result;
}

export function hidden(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hidden);
  return object(value) && (Object.hasOwn(value, '$redacted') || Object.values(value).some(hidden));
}

// Snapshot already includes the current user message. A capture can legitimately change a carried variable.
function compare(before: Variables, after: Variables, user?: MorsTurn['user']) {
  const keys = new Set([...before.keys(), ...after.keys()]);
  const writes = user?.commit?.captures?.flatMap((c) => c.ops.map((o) => o.var)) ?? [];
  const result = { equal: 0, changed: [] as string[], unknown: 0, user_updated: [] as string[] };
  for (const name of keys) {
    if (writes.some((p) => p === name || p.startsWith(name + '.') || p.startsWith(name + '['))) {
      result.user_updated.push(name);
    } else if (hidden(before.get(name)) || hidden(after.get(name))) {
      result.unknown++;
    } else if (isDeepStrictEqual(before.get(name), after.get(name))) result.equal++;
    else result.changed.push(name);
  }
  return result;
}

export interface Decision {
  ref: string;
  activated: boolean;
  result: 'delivered' | 'stopped' | 'fired_empty';
  reason: string | null;
}

function reference(ref: unknown) {
  requireField(object(ref) && typeof ref.binding === 'string' && typeof ref.entry === 'string');
  return ref.binding + '/' + ref.entry;
}
function loreData(mors: MorsTurn) {
  const t = mors.trace.turns[0];
  const active = new Set(mors.assistant!.activated);
  if (!mors.trace.producer.records.includes('lore')) {
    requireField(!active.size && t.entries === undefined && t.deliveries === undefined);
    return null;
  }
  requireField(Array.isArray(t.entries) && Array.isArray(t.deliveries));
  // An entry may appear at several placements, and several entries may share a delivery.
  const delivered = new Set<string>();
  let delivery_units = 0;
  for (const d of t.deliveries) {
    requireField(Array.isArray(d.entries));
    for (const ref of d.entries) delivered.add(reference(ref));
    delivery_units += units(d.units);
  }
  const seen = new Set<string>();
  const entries: Decision[] = [];
  for (const e of t.entries) {
    const ref = reference(e.ref);
    requireField(!seen.has(ref) && ['delivered', 'stopped', 'fired_empty'].includes(e.result));
    requireField((e.result === 'delivered') === delivered.has(ref));
    requireField(e.result === 'stopped' ? typeof e.reason === 'string' : active.has(ref));
    seen.add(ref);
    entries.push({
      ref,
      activated: active.has(ref),
      result: e.result,
      reason: e.result === 'stopped' ? e.reason : null,
    });
  }
  for (const ref of [...active, ...delivered]) requireField(seen.has(ref));
  return {
    entries,
    deliveries: t.deliveries.length,
    delivery_units,
    budget_used: units(t.budget.used),
    budget_limit: t.budget.limit === null ? null : units(t.budget.limit),
  };
}
export type Lore = NonNullable<ReturnType<typeof loreData>>;

// Charge a message once. Lore placed through a block also carries that block's id.
function sourceUnits(messages: unknown) {
  requireField(Array.isArray(messages));
  const cost = { lore: 0, history: 0, examples: 0, blocks: 0, other: 0 };
  for (const { origin, units: n } of messages) {
    requireField(object(origin));
    if ('lore' in origin) cost.lore += units(n);
    else if ('history' in origin) cost.history += units(n);
    else if ('examples' in origin) cost.examples += units(n);
    else if ('block' in origin) cost.blocks += units(n);
    else cost.other += units(n);
  }
  return cost;
}

export function measureTrace(mors: MorsTurn, previous: Variables | null) {
  const { assembly: a, commit } = mors.trace.turns[0];
  const b = a.budget;
  requireField(
    commit.status === 'committed' && typeof b.overflowed === 'boolean' && Array.isArray(a.removed),
  );
  requireField(
    Array.isArray(mors.trace.producer.records) && mors.trace.run.cost.tokenizer === 'codepoints/4',
  );
  const snapshot = variables(a.snapshot);
  const after = variables(commit.state_after);
  let history_removed = 0,
    examples_removed = 0,
    units_removed = 0;
  for (const item of a.removed) {
    requireField(item.kind === 'history' || item.kind === 'examples');
    if (item.kind === 'history') history_removed += units(item.count);
    else examples_removed++;
    units_removed += units(item.units);
  }
  const state = {
    carry: previous ? compare(previous, snapshot, mors.user) : null,
    transition: compare(snapshot, after),
    capture_errors:
      (mors.assistant!.commit?.capture_errors ?? []).length + (mors.user.commit?.capture_errors ?? []).length,
  };
  const engine = {
    used: units(b.used),
    by_source: sourceUnits(a.messages),
    limit: b.limit === null ? null : units(b.limit),
    overflowed: b.overflowed,
    history_removed,
    examples_removed,
    units_removed,
  };
  return { state, engine, lore: loreData(mors), after };
}
