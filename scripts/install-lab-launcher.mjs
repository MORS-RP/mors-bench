import { accessSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') throw Error('This shortcut requires a Linux desktop.');
const repo = fileURLToPath(new URL('../', import.meta.url));
const script = join(repo, 'packages/contest/dist/lab.js');
const icon = join(repo, 'packages/report/assets/mors-rp.svg');
accessSync(script);
accessSync(icon);
const menu = resolve(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'applications');
const dest = join(menu, 'mors-creator-lab.desktop');
function quote(value) {
  if (/[\r\n"`$\\%]/.test(value)) throw Error('This path cannot be used in the launcher.');
  return '"' + value + '"';
}
const command = [process.execPath, script, '--open', '--dir', join(repo, 'runs/organizer')]
  .map(quote)
  .join(' ');
mkdirSync(menu, { recursive: true });
writeFileSync(
  dest,
  [
    '[Desktop Entry]',
    'Type=Application',
    'Name=MORS Creator Lab',
    'Comment=Organize local roleplay contests and review reports',
    'Icon=' + icon,
    'Exec=' + command,
    'Terminal=false',
    'Categories=Utility;',
    '',
  ].join('\n'),
  { flag: 'wx', mode: 0o755 },
);
console.log('Added ' + dest);
