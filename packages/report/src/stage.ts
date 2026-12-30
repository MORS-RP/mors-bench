import { readFileSync } from 'node:fs';

const asset = (name: string) => readFileSync(new URL('../assets/' + name, import.meta.url));

// The same fixed asset map works on disk and in a sandbox without network access.
const files: Record<string, string> = {
  'nunito.ttf': 'Nunito.ttf',
  'mark.svg': 'mors-rp.svg',
  'coast.svg': 'coast.svg',
};
export const stageStyle = asset('stage.css').toString().replace(/url\('([^']+)'\)/g, (_, key: string) => {
  const name = files[key];
  if (!name) throw Error('Unknown theme asset.');
  const mime = name.endsWith('.ttf') ? 'font/ttf' : 'image/svg+xml';
  return `url(data:${mime};base64,${asset(name).toString('base64')})`;
});
export const license = asset('OFL.txt').toString();
// Optional hosts can substitute just these two regions without touching scripts, CSP or user data.
export const themeHead = `<style data-creator-lab-theme="1">${stageStyle}\n/* ${license} */</style>`;
export const logo = '<!--lab:mark--><i aria-hidden="true"></i>MORS<!--/lab:mark-->';
export const illustration = '<i class="illustration"></i>';
