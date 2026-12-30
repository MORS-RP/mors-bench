import { randomUUID } from 'node:crypto';
import { SubmissionError } from './submissions.js';

export interface SavedEntry {
  id: string;
  contest: string;
  entry: string;
  digest: string;
}
export interface SavedReview {
  id: string;
  contest: string;
  number: number;
  digest: string;
}
export interface Profile {
  entries: SavedEntry[];
  reviews: SavedReview[];
  // A removed shortcut must not let the same profile switch sides in a contest.
  roles: Record<string, 'author' | number>;
}
export type LinkKind = 'entry' | 'review' | 'entries' | 'reviews';

// Callers validate the source first and persist the entire update with a single rename.
// Never give an old dashboard link access to the profile or its other role.
export function mergeLinks(profile: Profile, rows: (SavedEntry | SavedReview)[]) {
  let added = 0;
  for (const row of rows) {
    const role = 'number' in row ? row.number : 'author';
    const current = profile.roles[row.contest];
    if (current !== undefined && current !== role) {
      throw new SubmissionError(
        409,
        typeof current === 'number' && typeof role === 'number'
          ? 'You already have a different jury seat in this contest. Each judge can use only one seat.'
          : 'You cannot enter and judge the same contest in one profile. No links were added.',
      );
    }
    profile.roles[row.contest] = role;
    if ('entry' in row) {
      const index = profile.entries.findIndex(
        (item) => item.contest === row.contest && item.entry === row.entry,
      );
      if (profile.entries[index]?.digest === row.digest) continue;
      profile.entries[index < 0 ? profile.entries.length : index] = { ...row, id: randomUUID() };
    } else {
      const index = profile.reviews.findIndex((item) => item.contest === row.contest);
      if (profile.reviews[index]?.digest === row.digest) continue;
      profile.reviews[index < 0 ? profile.reviews.length : index] = { ...row, id: randomUUID() };
    }
    added++;
  }
  return added;
}
