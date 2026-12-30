import { readFileSync } from 'node:fs';

// Shared by the three loopback origins. Only explicitly listed public artwork and fonts are served.
export const stageAssets: [string, [string, string]][] = [
  ['/stage.css', ['stage.css', 'text/css; charset=utf-8']],
  ['/coast.svg', ['coast.svg', 'image/svg+xml']],
  ['/mark.svg', ['mors-rp.svg', 'image/svg+xml']],
  ['/wordmark.svg', ['mors-wordmark.svg', 'image/svg+xml']],
  ['/nunito.ttf', ['Nunito.ttf', 'font/ttf']],
  ['/OFL.txt', ['OFL.txt', 'text/plain; charset=utf-8']],
];
const shared = new Set(stageAssets.map(([, [file]]) => file));

/** Call only after looking up a file in the corresponding server's route map. */
export function readWebAsset(name: string) {
  const file = shared.has(name)
    ? new URL(import.meta.resolve('@mors-rp/bench-report/assets/' + name))
    : new URL('../organizer/' + name, import.meta.url);
  const bytes = readFileSync(file);
  return name === 'mors-wordmark.svg' ? bytes.toString().replace('#000000', '#0011aa') : bytes;
}
