import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Ajv } from 'ajv';

export const keyPattern = /^[A-Za-z0-9_-]{43}$/;
export const createSecret = () => randomBytes(32).toString('base64url');
export const digestSecret = (key: string) => createHash('sha256').update(key).digest('hex');
export type Submission = { entry: string; digest: string; received: number };
export class SubmissionError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type FileInput = { name: string; data: string };
type SubmissionInput = {
  key: string;
  title: string;
  author?: string;
  card?: FileInput;
  preset?: FileInput;
  lorebooks?: (FileInput & { binding: string; kind: 'character' | 'chat' | 'persona' | 'global' })[];
};
const label = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' };
const file = {
  name: { type: 'string', minLength: 1, maxLength: 255, pattern: '^[^/\\\\\\u0000-\\u001f]+$' },
  data: { type: 'string', minLength: 1 },
};
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});
const check = new Ajv({ ownProperties: true }).compile<SubmissionInput>(
  object(
    {
      key: { type: 'string', pattern: keyPattern.source },
      title: label,
      author: label,
      card: object(file),
      preset: object(file),
      lorebooks: {
        type: 'array',
        maxItems: 100,
        items: object({
          ...file,
          binding: { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$' },
          kind: { enum: ['character', 'persona', 'chat', 'global'] },
        }),
      },
    },
    ['key', 'title'],
  ),
);

export function readSubmission(input: unknown) {
  if (!check(input)) throw new SubmissionError(400, 'Check the title, file names and lorebook settings.');
  if (!input.card && !input.preset && !input.lorebooks?.length)
    throw new SubmissionError(400, 'Attach at least one character card, preset or lorebook.');
  const bindings = input.lorebooks?.map((b) => b.binding) ?? [];
  if (new Set(bindings).size !== bindings.length)
    throw new SubmissionError(400, 'Give each lorebook a different binding.');
  return input;
}

// The client can supply file bytes, never workspace references, paths, public IDs or run settings.
export function storeEntry(
  input: SubmissionInput,
  store: (kind: 'card' | 'preset' | 'lore', name: string, bytes: Buffer) => string,
) {
  let total = 0;
  function one(kind: 'card' | 'preset' | 'lore', { name, data }: FileInput) {
    const bytes = Buffer.from(data, 'base64');
    total += bytes.length;
    if (bytes.length > 16 * 1024 * 1024 || total > 32 * 1024 * 1024)
      throw new SubmissionError(413, 'Use up to 16 MiB per file and 32 MiB in total.');
    if (!bytes.length || bytes.toString('base64') !== data)
      throw new SubmissionError(400, 'Choose a valid, non-empty file.');
    try {
      return store(kind, name, bytes);
    } catch {
      throw new SubmissionError(
        400,
        'Check ' +
          name +
          '. Expected ' +
          {
            card: 'a character card in JSON or PNG format',
            preset: 'a MORS preset in JSON format',
            lore: 'a MORS lorebook in JSON format',
          }[kind] +
          '.',
      );
    }
  }
  return {
    id: 'entry-' + randomUUID(),
    title: input.title.trim(),
    ...(input.author?.trim() && { author: input.author.trim() }),
    ...(input.card && { card: one('card', input.card) }),
    ...(input.preset && { preset: one('preset', input.preset) }),
    ...(input.lorebooks?.length && {
      lorebooks: input.lorebooks.map((b) => ({ file: one('lore', b), binding: b.binding, kind: b.kind })),
    }),
  };
}
