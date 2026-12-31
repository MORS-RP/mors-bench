import { readWebAsset, stageAssets } from './stage-assets.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AddressInfo } from 'node:net';
import { ContestError } from './contest.js';
import { Workspace, userError } from './workspace.js';
import { createJuryServer } from './jury-server.js';
import { createParticipantServer } from './participant-server.js';
import { localKey } from './account.js';
import { siteOrganizer } from './site-organizer.js';
import { desktopAccess } from './desktop.js';

const staticFiles = new Map<string, [string, string]>([
  ...stageAssets,
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/checks.js', ['checks.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/lab.css', ['lab.css', 'text/css; charset=utf-8']],
]);
async function body(req: IncomingMessage) {
  if (req.headers['content-type'] !== 'application/json') throw new ContestError('Expected JSON.');
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const part of req) {
    if ((size += part.length) > 24 * 1024 * 1024)
      throw new ContestError('Upload too large. Try a smaller batch.');
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function models() {
  try {
    const response = await fetch('http://127.0.0.1:11434/api/tags', {
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw Error();
    const data = (await response.json()) as {
      models: { name: string; size?: number; remote_model?: string; remote_host?: string }[];
    };
    return {
      online: true,
      models: data.models
        .filter(
          (m) =>
            typeof m.name === 'string' && !m.remote_model && !m.remote_host && !/[:\-]cloud$/i.test(m.name),
        )
        .map((m) => ({ name: m.name, size: typeof m.size === 'number' ? m.size : 0 })),
    };
  } catch {
    return { online: false, models: [] };
  }
}
export function createLab(root: string, juryUrl?: string, bridgeKey = localKey()) {
  const protectedWorkspace = join(root, '.site-access');
  if (!bridgeKey && (existsSync(protectedWorkspace) || existsSync(join(root, 'profiles'))))
    throw new ContestError('Restore the original Creator Lab connection key before opening this workspace.');
  const desktop = desktopAccess(bridgeKey);
  const ws = new Workspace(root);
  const jury = createJuryServer(ws, juryUrl);
  const organizer = siteOrganizer(
    ws,
    () => ({ access: jury.access(), participantOrigin: participants.origin() }),
    models,
  );
  const participants = createParticipantServer(ws, bridgeKey, organizer, () => jury.access().reviewUrl);
  if (bridgeKey && !existsSync(protectedWorkspace))
    writeFileSync(protectedWorkspace, 'Site accounts enabled\n', { flag: 'wx', mode: 0o600 });
  function send(res: ServerResponse, data: unknown, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    const address = server.address() as AddressInfo | null;
    const host = '127.0.0.1:' + address?.port;
    const site = req.headers['sec-fetch-site'];
    // Let links open the empty application shell. Its data requests must originate here.
    const openShell = req.method === 'GET' && req.url === '/' && req.headers['sec-fetch-mode'] === 'navigate';
    if (
      !address ||
      req.headers.host !== host ||
      (req.headers.origin !== undefined && req.headers.origin !== 'http://' + host) ||
      (!openShell && site && site !== 'same-origin' && site !== 'none')
    )
      return send(res, { error: 'Use the local Creator Lab address.' }, 403);
    try {
      let url = new URL(req.url ?? '/', 'http://' + host);
      const pathname = url.pathname;
      const asset = staticFiles.get(pathname);
      if (req.method === 'GET' && asset) {
        const [name, mime] = asset;
        const data = readWebAsset(name);
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
        );
        res.writeHead(200, { 'Content-Type': mime });
        res.end(data);
        return;
      }
      if (req.method === 'GET' && pathname === '/health')
        return send(res, { app: 'mors-creator-lab', version: 1, challenge: desktop.challenge });
      const localUI = req.headers['x-creator-lab'] === '1';
      const deny = () =>
        send(
          res,
          { error: 'Open MORS Creator Lab from the desktop launcher or use My profile on the local site.' },
          403,
        );
      if (req.method === 'POST' && pathname === '/api/desktop' && localUI) {
        const token = desktop.unlock((await body(req))?.launch);
        return token ? send(res, { token }) : deny();
      }
      if (req.method === 'GET' && pathname === '/export') {
        const file = desktop.consume(url.searchParams.get('ticket') ?? '');
        if (!file) return deny();
        url = file;
      } else if (!desktop.allowed(req.headers.authorization)) return deny();
      if (req.method === 'POST' && pathname === '/api/export' && localUI) {
        const path = desktop.ticket((await body(req))?.path);
        return path ? send(res, { path }) : deny();
      }
      if (
        req.method === 'GET' &&
        pathname === '/cover' &&
        (site === 'same-origin' || req.headers['x-creator-lab'] === '1')
      ) {
        const image = ws.cover(url.searchParams.get('id') ?? '');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        res.end(image);
        return;
      }
      if (
        req.method === 'GET' &&
        url.pathname === '/file' &&
        (pathname === '/export' || site === 'same-origin' || localUI)
      ) {
        const param = (name: string) => url.searchParams.get(name) ?? '';
        const { name, data } = ws.download(param('id'), param('kind'), param('n'));
        const inline = param('open') === '1' && name.endsWith('.html');
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        );
        res.setHeader(
          'Content-Disposition',
          (inline ? 'inline' : 'attachment') + '; filename="' + name + '"',
        );
        res.writeHead(200, {
          'Content-Type': name.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/json',
        });
        res.end(data);
        return;
      }
      // Cross-origin form posts cannot set this header. No CORS routes or client-provided filesystem paths.
      if (req.headers['x-creator-lab'] !== '1')
        return send(res, { error: 'Open Creator Lab in this browser.' }, 403);
      if (req.method === 'GET' && pathname === '/api/models') return send(res, await models());
      if (req.method === 'GET' && pathname === '/api/state') {
        const id = url.searchParams.get('id') || ws.list()[0]!.id;
        return send(res, {
          ...(await ws.state(id)),
          access: jury.access(),
          participantOrigin: participants.origin(),
        });
      }
      if (req.method === 'POST' && pathname === '/api/action') {
        const command = await body(req);
        if (['open-intake', 'reset-receipt'].includes(command?.action) && !participants.origin())
          throw new ContestError('Participant server unavailable.');
        if (command?.action === 'invite' && !jury.access().reviewUrl)
          throw new ContestError('Jury server unavailable.');
        return send(res, {
          ...(await ws.command(command)),
          access: jury.access(),
          participantOrigin: participants.origin(),
        });
      }
      send(res, { error: 'Unknown action' }, 404);
    } catch (e) {
      if (!res.headersSent) send(res, { error: userError(e) }, 400);
      else res.end();
    }
  });
  return { server, workspace: ws, jury, participants };
}
