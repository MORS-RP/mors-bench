import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import type { Key, Ballot } from '@mors-rp/bench-judge';
import { scoreSchema, commentSchema, criteria, type Scores } from '@mors-rp/bench-report/jury';
import { json, ContestError } from './plan.js';

type Packet = Key['packets'][number];
export type Invitation = { secret: string; packet: string; expires: number };
export type Invitations = Record<string, Invitation>;
type Draft = { current: number; marks: { scores: Partial<Scores>; comment: string; skipped: boolean }[] };
type Saved = { revision: number; draft: Draft; reviewed: number };
const check = new Ajv({ ownProperties: true }).compile<Draft>({
  type: 'object',
  additionalProperties: false,
  required: ['current', 'marks'],
  properties: {
    current: { type: 'integer', minimum: 0 },
    marks: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['scores', 'comment', 'skipped'],
        properties: {
          scores: { ...scoreSchema, required: [] },
          comment: commentSchema,
          skipped: { type: 'boolean' },
        },
      },
    },
  },
});
export class ReviewError extends Error {
  constructor(readonly status: number) {
    super('Review unavailable');
  }
}
export const newInvitation = (packet: Packet): Invitation => ({
  secret: randomBytes(32).toString('base64url'),
  packet: packet.id,
  expires: Date.now() + 30 * 86400000,
});
export const draftPath = (dir: string, invite: Invitation) =>
  join(dir, 'round', invite.packet + '.draft.json');
export function clearDraft(dir: string, invite: Invitation) {
  const path = draftPath(dir, invite);
  if (existsSync(path)) unlinkSync(path);
}
export function readDraft(dir: string, invite: Invitation): Saved | undefined {
  const path = draftPath(dir, invite);
  return existsSync(path) ? (json(path) as Saved) : undefined;
}
export function validateDraft(input: unknown, packet: Packet, previous?: Saved): Saved {
  const value = input as { revision?: unknown; draft?: unknown };
  if (!value || typeof value !== 'object') throw new ReviewError(400);
  const revision = previous?.revision ?? 0;
  if (value.revision !== revision) throw new ReviewError(409);
  const d = value.draft;
  if (
    !check(d) ||
    d.marks.length !== packet.items.length ||
    d.current >= d.marks.length ||
    d.marks.some((m) => m.comment.length > 1500)
  )
    throw new ReviewError(400);
  const reviewed = d.marks.filter(
    (m) => m.skipped || criteria.every((k) => m.scores[k] !== undefined),
  ).length;
  return { revision: revision + 1, reviewed, draft: d };
}
export function toBallot(saved: Saved, packet: Packet): Ballot {
  if (saved.reviewed !== packet.items.length) throw new ReviewError(400);
  return {
    format: 'mors.bench.ballot',
    version: '0.1',
    packet: packet.id,
    items: packet.items.map(({ token }, i) => {
      const m = saved.draft.marks[i]!;
      if (m.skipped) return { token, scores: null, comment: '' as const };
      return { token, scores: m.scores as Scores, comment: m.comment.trim() };
    }),
  };
}
// Reuse the issued order, including for rounds created before online reviews.
// Project only dialogue text. Packet IDs, line numbers and response tokens stay on the server.
export function readPassages(dir: string, number: number, packet: Packet) {
  const name = 'sheet-' + String(number).padStart(3, '0') + '.judge.html';
  const html = readFileSync(join(dir, 'round/review/sheets', name), 'utf8');
  const data = html.match(/<script type="application\/json" id="data">([\s\S]+?)<\/script>/)?.[1];
  if (!data) throw new ContestError('Unable to read blind sheet.');
  const sheet = JSON.parse(data) as {
    packet: string;
    scenes: { token: string; user: string; reply: string }[][];
  };
  let index = 0;
  const scenes = sheet.scenes.map((s) =>
    s.map(({ token, user, reply }) => {
      if (packet.items[index++]?.token !== token || typeof user !== 'string' || typeof reply !== 'string')
        throw new ReviewError(410);
      return { user, reply };
    }),
  );
  if (index !== packet.items.length || sheet.packet !== packet.id) throw new ReviewError(410);
  return scenes;
}
