// Reference matcher for the MORS Bench Capability Manifest 0.1 draft.
// Section numbers refer to spec/capabilities/0.1/spec.md.
import { REGISTRY } from './registry.mjs';

const REGISTERED = new Set(REGISTRY);
const PRIVATE_ID = /^x\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const EVIDENCE_ID = /^[a-z][a-z0-9_-]*$/;
const STATUSES = ['available', 'partial', 'unsupported', 'unobservable', 'unknown', 'not_applicable'];
const VIA = ['native', 'translated', 'external'];
const METHODS = ['direct', 'api', 'plugin', 'library', 'file', 'endpoint', 'ui', 'manual'];
const KINDS = ['declaration', 'probe', 'review'];
const LIMITS = ['history_messages', 'lore_entries', 'context_tokens', 'participants'];
const MANIFEST_MEMBERS = ['format', 'version', 'setup_id', 'subject', 'configuration', 'adapter', 'capabilities', 'limits',
  'evidence', 'notes', 'extensions'];

/** A document that breaks a rule of §3, §4 or §6. `path` names the failing member. */
export class InvalidDocument extends Error {
  constructor(path, reason) {
    super(`${path}: ${reason}`);
    this.name = 'InvalidDocument';
    this.path = path;
    this.reason = reason;
  }
}

const fail = (path, reason) => { throw new InvalidDocument(path, reason); };
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && /\S/u.test(v);
const isInteger = (v) => Number.isSafeInteger(v) && v >= 0;
const member = (path, key) => (/^[a-z_][a-z0-9_]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`);

function closed(obj, path, allowed, required = []) {
  if (!isObject(obj)) fail(path, 'must be an object');
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) fail(member(path, key), 'unknown member');
  for (const key of required) if (!own(obj, key)) fail(member(path, key), 'required member is missing');
}

function text(value, path) {
  if (!isText(value)) fail(path, 'must be text with a non-whitespace character');
}

function set(value, path, check) {
  if (!Array.isArray(value) || value.length === 0) fail(path, 'must be a nonempty array');
  value.forEach((item, i) => check(item, `${path}[${i}]`));
  if (new Set(value).size !== value.length) fail(path, 'members must be unique');
}

function capabilityId(value, path) {
  if (typeof value !== 'string' || !(REGISTERED.has(value) || PRIVATE_ID.test(value))) {
    fail(path, 'unknown capability identifier');
  }
}

function oneOf(values) {
  return (value, path) => { if (!values.includes(value)) fail(path, `must be one of ${values.join(', ')}`); };
}

/**
 * Parse JSON text and reject duplicate member names at every depth (§3).
 * Returns the same value as JSON.parse.
 */
export function parseJson(source) {
  const STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
  const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const LITERAL = /true|false|null/y;
  let i = 0;
  const space = () => { while (i < source.length && ' \t\n\r'.includes(source[i])) i += 1; };
  const token = (re) => {
    re.lastIndex = i;
    const m = re.exec(source);
    if (!m) fail(`offset ${i}`, 'malformed JSON');
    i = re.lastIndex;
    return m[0];
  };
  const expect = (ch) => {
    space();
    if (source[i] !== ch) fail(`offset ${i}`, `expected ${JSON.stringify(ch)}`);
    i += 1;
  };
  const value = (path) => {
    space();
    const ch = source[i];
    if (ch === '{') {
      i += 1;
      space();
      if (source[i] === '}') { i += 1; return; }
      const seen = new Set();
      for (;;) {
        space();
        const key = JSON.parse(token(STRING));
        if (seen.has(key)) fail(path, `duplicate member ${JSON.stringify(key)}`);
        seen.add(key);
        expect(':');
        value(member(path, key));
        space();
        if (source[i] === '}') { i += 1; return; }
        expect(',');
      }
    }
    if (ch === '[') {
      i += 1;
      space();
      if (source[i] === ']') { i += 1; return; }
      for (let n = 0; ; n += 1) {
        value(`${path}[${n}]`);
        space();
        if (source[i] === ']') { i += 1; return; }
        expect(',');
      }
    }
    if (ch === '"') { token(STRING); return; }
    if (ch === '-' || (ch >= '0' && ch <= '9')) { token(NUMBER); return; }
    token(LITERAL);
  };
  value('$');
  space();
  if (i !== source.length) fail(`offset ${i}`, 'unexpected content after the JSON value');
  return JSON.parse(source);
}

/**
 * Validate a manifest (§3, §4, §4.1, §4.2). Returns false for another version (§3 version rule), true for a valid
 * 0.1 manifest, and throws InvalidDocument otherwise.
 */
export function validateManifest(m) {
  if (!isObject(m)) fail('$', 'must be an object');
  if (m.format !== 'mors.bench.capabilities') fail('$.format', 'must be "mors.bench.capabilities"');
  if (typeof m.version !== 'string') fail('$.version', 'must be a string');
  if (m.version !== '0.1') return false;

  closed(m, '$', MANIFEST_MEMBERS, ['format', 'version', 'setup_id', 'subject', 'configuration', 'adapter', 'capabilities']);
  text(m.setup_id, '$.setup_id');
  text(m.configuration, '$.configuration');
  closed(m.subject, '$.subject', ['name', 'build', 'components'], ['name', 'build']);
  for (const key of Object.keys(m.subject)) text(m.subject[key], `$.subject.${key}`);
  closed(m.adapter, '$.adapter', ['name', 'revision', 'methods'], ['name', 'revision', 'methods']);
  text(m.adapter.name, '$.adapter.name');
  text(m.adapter.revision, '$.adapter.revision');
  set(m.adapter.methods, '$.adapter.methods', oneOf(METHODS));

  const evidence = own(m, 'evidence') ? m.evidence : {};
  if (!isObject(evidence)) fail('$.evidence', 'must be an object');
  for (const [id, record] of Object.entries(evidence)) {
    const path = member('$.evidence', id);
    if (!EVIDENCE_ID.test(id)) fail(path, 'evidence ID must match ^[a-z][a-z0-9_-]*$');
    closed(record, path, ['kind', 'by', 'ref'], ['kind', 'by', 'ref']);
    oneOf(KINDS)(record.kind, `${path}.kind`);
    text(record.by, `${path}.by`);
    text(record.ref, `${path}.ref`);
  }

  if (!isObject(m.capabilities) || Object.keys(m.capabilities).length === 0) {
    fail('$.capabilities', 'must be a nonempty object');
  }
  for (const [id, claim] of Object.entries(m.capabilities)) {
    const path = member('$.capabilities', id);
    capabilityId(id, path);
    closed(claim, path, ['status', 'via', 'evidence', 'note'], ['status']);
    oneOf(STATUSES)(claim.status, `${path}.status`);
    if (claim.status === 'available' || claim.status === 'partial') oneOf(VIA)(claim.via, `${path}.via`);
    else if (own(claim, 'via')) fail(`${path}.via`, `must be absent for status ${claim.status}`);
    if (own(claim, 'note')) text(claim.note, `${path}.note`);
    if (own(claim, 'evidence')) {
      set(claim.evidence, `${path}.evidence`, (ref, p) => {
        if (typeof ref !== 'string' || !own(evidence, ref)) fail(p, 'refers to no record in $.evidence');
      });
    }
  }

  const limits = own(m, 'limits') ? m.limits : {};
  closed(limits, '$.limits', [...LIMITS, 'token_counter']);
  for (const key of LIMITS) {
    if (own(limits, key) && limits[key] !== null && !isInteger(limits[key])) {
      fail(`$.limits.${key}`, 'must be an integer in 0..9007199254740991 or null');
    }
  }
  if (own(limits, 'token_counter')) text(limits.token_counter, '$.limits.token_counter');
  if (isInteger(limits.context_tokens) !== own(limits, 'token_counter')) {
    fail('$.limits.token_counter', 'is required with a numeric context_tokens and absent otherwise');
  }

  if (own(m, 'notes')) text(m.notes, '$.notes');
  if (own(m, 'extensions') && !isObject(m.extensions)) fail('$.extensions', 'must be an object');
  return true;
}

/** Validate a case requirements fragment `{requires, optional?}` (§6). Throws InvalidDocument. */
export function validateRequirements(fragment) {
  closed(fragment, '$', ['requires', 'optional'], ['requires']);
  const r = fragment.requires;
  closed(r, '$.requires', ['all', 'any_of', 'paths', 'minimum']);
  if (!['all', 'any_of', 'paths'].some((key) => own(r, key))) {
    fail('$.requires', 'needs at least one of all, any_of, paths');
  }
  if (own(r, 'all')) set(r.all, '$.requires.all', capabilityId);
  for (const key of ['any_of', 'paths']) {
    if (!own(r, key)) continue;
    if (!Array.isArray(r[key]) || r[key].length === 0) fail(`$.requires.${key}`, 'must be a nonempty array');
    r[key].forEach((ids, i) => set(ids, `$.requires.${key}[${i}]`, capabilityId));
  }
  if (own(r, 'minimum')) {
    const min = r.minimum;
    closed(min, '$.requires.minimum', [...LIMITS, 'token_counter']);
    if (Object.keys(min).length === 0) fail('$.requires.minimum', 'must be a nonempty object');
    for (const key of LIMITS) {
      if (own(min, key) && !isInteger(min[key])) fail(`$.requires.minimum.${key}`, 'must be an integer');
    }
    if (own(min, 'token_counter')) text(min.token_counter, '$.requires.minimum.token_counter');
    if (own(min, 'context_tokens') !== own(min, 'token_counter')) {
      fail('$.requires.minimum.token_counter', 'is required with context_tokens and absent otherwise');
    }
  }
  if (own(fragment, 'optional')) set(fragment.optional, '$.optional', capabilityId);
}

const YES = 'yes';
const NO = 'no';
const UNKNOWN = 'unknown';
const and = (xs) => (xs.includes(NO) ? NO : xs.every((x) => x === YES) ? YES : UNKNOWN);
const or = (xs) => (xs.includes(YES) ? YES : xs.every((x) => x === NO) ? NO : UNKNOWN);

/**
 * Match a manifest against a case requirements fragment (§6.1). Both arguments may be JSON text or parsed values.
 *
 * Result members:
 * - decision: eligible | ineligible | unresolved | invalid | unsupported_version
 * - path: index of the first satisfied path (eligible, when the case has paths)
 * - any_of: first available ID of each any_of set in UTF-16 code unit order (eligible, when the case has any_of)
 * - blockers: blocking IDs, and bounds as "minimum.<key>" (ineligible, unresolved), sorted
 * - status: the §9.1 admission status (absent for eligible)
 * - error: {path, reason} (invalid)
 *
 * `privateIds` lists private identifiers whose definitions this runner knows (§6.2); others evaluate as unknown.
 */
export function match(manifest, fragment, { privateIds = [] } = {}) {
  try {
    const m = typeof manifest === 'string' ? parseJson(manifest) : manifest;
    const c = typeof fragment === 'string' ? parseJson(fragment) : fragment;
    if (!validateManifest(m)) return { decision: 'unsupported_version', status: 'NOT_RUN' };
    validateRequirements(c);
    return decide(m, c.requires, new Set(privateIds));
  } catch (err) {
    if (err instanceof InvalidDocument) {
      return { decision: 'invalid', status: 'INVALID', error: { path: err.path, reason: err.reason } };
    }
    throw err;
  }
}

function decide(m, r, knownPrivate) {
  const statusOf = (id) => (own(m.capabilities, id) ? m.capabilities[id].status : 'unknown');
  const valueOf = (id) => {
    if (PRIVATE_ID.test(id) && !knownPrivate.has(id)) return UNKNOWN;
    const status = statusOf(id);
    if (status === 'available') return YES;
    if (status === 'unsupported' || status === 'unobservable' || status === 'not_applicable') return NO;
    return UNKNOWN;
  };
  const leaves = (ids) => ids.map((id) => ({ name: id, value: valueOf(id) }));
  const group = (items, combine) => ({ items, value: combine(items.map((x) => x.value)) });

  // Each clause holds groups of leaves; `all` and `minimum` have a single group.
  const clauses = [];
  if (r.all) clauses.push({ groups: [group(leaves(r.all), and)], combine: and });
  if (r.any_of) clauses.push({ groups: r.any_of.map((ids) => group(leaves(ids), or)), combine: and });
  if (r.paths) clauses.push({ groups: r.paths.map((ids) => group(leaves(ids), and)), combine: or, paths: true });
  if (r.minimum) {
    const limits = m.limits ?? {};
    const bounds = LIMITS.filter((key) => own(r.minimum, key)).map((key) => {
      const have = limits[key] ?? null;
      let value;
      if (have === null) value = UNKNOWN;
      else if (key === 'context_tokens' && limits.token_counter !== r.minimum.token_counter) value = UNKNOWN;
      else value = have >= r.minimum[key] ? YES : NO;
      return { name: `minimum.${key}`, value };
    });
    clauses.push({ groups: [group(bounds, and)], combine: and });
  }
  for (const clause of clauses) clause.value = clause.combine(clause.groups.map((g) => g.value));
  const overall = and(clauses.map((clause) => clause.value));

  if (overall === YES) {
    const result = { decision: 'eligible' };
    const paths = clauses.find((clause) => clause.paths);
    if (paths) result.path = paths.groups.findIndex((g) => g.value === YES);
    if (r.any_of) {
      result.any_of = r.any_of.map((ids) => [...ids].sort().find((id) => valueOf(id) === YES));
    }
    return result;
  }

  // §6.1 step 5: descend only through clauses, sets and paths whose value equals the decision's.
  const blockers = new Set();
  for (const clause of clauses) {
    if (clause.value !== overall) continue;
    for (const g of clause.groups) {
      if (g.value !== overall) continue;
      for (const leaf of g.items) if (leaf.value === overall) blockers.add(leaf.name);
    }
  }
  const sorted = [...blockers].sort();
  if (overall === UNKNOWN) return { decision: 'unresolved', blockers: sorted, status: 'NOT_RUN' };

  // §9.1: unsupported or an unmet bound > unobservable > not_applicable.
  const statuses = sorted.map((name) => (name.startsWith('minimum.') ? 'unsupported' : statusOf(name)));
  let status = 'NOT_APPLICABLE';
  if (statuses.includes('unsupported')) status = 'UNSUPPORTED';
  else if (statuses.includes('unobservable')) status = 'UNOBSERVABLE';
  return { decision: 'ineligible', blockers: sorted, status };
}
