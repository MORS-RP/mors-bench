#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { createLab } from './server.js';
import { desktopLaunch } from './desktop.js';

function openBrowser(url: string) {
  const [bin, ...args] =
    process.platform === 'darwin'
      ? ['open']
      : process.platform === 'win32'
        ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
        : ['xdg-open'];
  const child = spawn(bin!, [...args, url], { detached: true, stdio: 'ignore' });
  child.on('error', () => console.error('Cannot open a browser. Try the Creator Lab desktop launcher.'));
  child.unref();
}
async function openOrganizer(url: string) {
  const res = await fetch(url + 'health', { redirect: 'error', signal: AbortSignal.timeout(1500) });
  if (!res.ok) throw Error('Creator Lab is unavailable.');
  const info = (await res.json()) as { app: string; challenge?: string };
  if (info.app !== 'mors-creator-lab') throw Error('Another app is using this port.');
  openBrowser(info.challenge ? url + '#launch=' + desktopLaunch(info.challenge) : url);
}
async function main() {
  const { values: v } = parseArgs({
    options: {
      port: { type: 'string', default: '8754' },
      'jury-port': { type: 'string' },
      'participant-port': { type: 'string' },
      'jury-url': { type: 'string' },
      dir: { type: 'string', default: 'runs/organizer' },
      open: { type: 'boolean' },
      'setup-key': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (v.help) {
    console.log(
      'Usage: mors-creator-lab [--setup-key] [--open] [--port 8754] [--jury-port 8755] [--participant-port 8756] [--jury-url https://jury.example/review] [--dir runs/organizer]',
    );
    return;
  }
  if (v['setup-key']) {
    await import(new URL('../setup-key.mjs', import.meta.url).href);
    return;
  }
  const port = Number(v.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535 || !v.dir)
    throw Error('Choose a valid local port and workspace.');
  let url = 'http://127.0.0.1:' + port + '/';
  const juryPort = Number(v['jury-port'] ?? (port === 8754 ? 8755 : 0));
  if (!Number.isInteger(juryPort) || juryPort < 0 || juryPort > 65535 || (port !== 0 && juryPort === port))
    throw Error('Choose a separate port for the jury.');
  const participantPort = Number(v['participant-port'] ?? (port === 8754 ? 8756 : 0));
  if (
    !Number.isInteger(participantPort) ||
    participantPort < 0 ||
    participantPort > 65535 ||
    (participantPort !== 0 && [port, juryPort].includes(participantPort))
  )
    throw Error('Choose a separate port for participants.');
  const { server, workspace, jury, participants } = createLab(resolve(v.dir), v['jury-url']);
  try {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  } catch (e) {
    if (v.open && (e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      return openOrganizer(url);
    }
    throw Error('Cannot start Creator Lab on this port.');
  }
  try {
    jury.server.listen(juryPort, '127.0.0.1');
    await once(jury.server, 'listening');
  } catch {
    server.close();
    throw Error('Cannot start the jury server. Choose a free --jury-port.');
  }
  try {
    participants.server.listen(participantPort, '127.0.0.1');
    await once(participants.server, 'listening');
  } catch {
    server.close();
    jury.server.close();
    throw Error('Cannot start the participant server. Choose a free --participant-port.');
  }
  const addr = server.address();
  if (addr && typeof addr !== 'string') url = 'http://127.0.0.1:' + addr.port + '/';
  console.log('Creator Lab is running at ' + url);
  console.log('Blind jury server at ' + jury.access().reviewUrl);
  console.log('Participant server at ' + participants.origin());
  if (v.open) await openOrganizer(url);
  const close = () => {
    server.close();
    jury.server.close();
    participants.server.close();
    void workspace.close();
  };
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
