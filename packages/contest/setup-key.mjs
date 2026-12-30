import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dir = join(homedir(), '.config', 'mors-creator-lab');
const file = join(dir, 'bridge.key');
function requirePrivate(path, folder) {
  const stat = lstatSync(path);
  if (
    !(folder ? stat.isDirectory() : stat.isFile()) ||
    (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
  ) {
    throw Error('Expected a private ' + (folder ? 'directory' : 'file') + ' owned by this user at ' + path);
  }
}
mkdirSync(dir, { recursive: true, mode: 0o700 });
requirePrivate(dir, true);
try {
  writeFileSync(file, randomBytes(32).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
requirePrivate(file, false);
if (!/^[A-Za-z0-9_-]{43}$/.test(readFileSync(file, 'utf8').trim()))
  throw Error('Invalid local key. Restore your original bridge.key to access existing profiles.');
console.log('Local Creator Lab connection key ready. Start or restart Creator Lab to load it.');
