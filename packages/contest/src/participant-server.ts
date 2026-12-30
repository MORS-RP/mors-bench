import { readWebAsset, stageAssets } from './stage-assets.js';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { keyPattern, SubmissionError } from './submissions.js';
import type { Workspace } from './workspace.js';
import type { OrganizerRequest } from './site-organizer.js';
import { accountBridge } from './account.js';

// A sandboxed report inherits the embedding page's CSP as well as its own.
const reportHash = createHash('sha256')
  .update(readFileSync(new URL(import.meta.resolve('@mors-rp/bench-report/assets/report.js'))))
  .digest('base64');
const files = new Map<string, [string, string]>([
  ...stageAssets,
  ['/profile', ['account.html', 'text/html; charset=utf-8']],
  ['/me', ['dashboard.html', 'text/html; charset=utf-8']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript; charset=utf-8']],
  ['/dashboard-ui.js', ['dashboard-ui.js', 'text/javascript; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
  ['/private-ui.js', ['private-ui.js', 'text/javascript; charset=utf-8']],
  ['/contests', ['contests.html', 'text/html; charset=utf-8']],
  ['/contests.js', ['contests.js', 'text/javascript; charset=utf-8']],
  ['/contests.css', ['contests.css', 'text/css; charset=utf-8']],
  ['/public-ui.js', ['public-ui.js', 'text/javascript; charset=utf-8']],
  ['/regatta.svg', ['regatta.svg', 'image/svg+xml']],
  ['/dawn.svg', ['dawn.svg', 'image/svg+xml']],
  ['/night.svg', ['night.svg', 'image/svg+xml']],
  ['/submit', ['participant.html', 'text/html; charset=utf-8']],
  ['/entry', ['participant.html', 'text/html; charset=utf-8']],
  ['/participant.js', ['participant.js', 'text/javascript; charset=utf-8']],
  ['/participant.css', ['participant.css', 'text/css; charset=utf-8']],
  ['/contest.js', ['contest.js', 'text/javascript; charset=utf-8']],
  ['/contest.css', ['contest.css', 'text/css; charset=utf-8']],
  ['/lab.css', ['lab.css', 'text/css; charset=utf-8']],
]);

async function read(req: IncomingMessage, limit: number) {
  const large = new SubmissionError(413, 'Your files exceed the upload limit.');
  if (Number(req.headers['content-length']) > limit) throw large;
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) throw large;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new SubmissionError(400, 'Invalid submission. Please try again.');
  }
}

// Dedicated loopback origin. No organizer assets, file selectors, user paths or jury API.
export function createParticipantServer(
  ws: Workspace,
  bridgeKey?: string,
  organizer?: OrganizerRequest,
  reviewUrl?: () => string,
) {
  const account = accountBridge(ws, bridgeKey, organizer);
  function origin() {
    const a = server.address() as AddressInfo | null;
    return a ? 'http://127.0.0.1:' + a.port : '';
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'self' 'sha256-${reportHash}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    );
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      const base = origin(),
        path = req.url ?? '';
      if (!base || req.headers.host !== new URL(base).host) return send(403, {});
      if (path === '/api/profile' && req.method === 'POST') return send(200, await account(req));
      if (req.method === 'GET') {
        if (path === '/' || path === '/contests/') {
          res.writeHead(302, { Location: '/contests' });
          return res.end();
        }
        if (path === '/api/contests') return send(200, { contests: ws.publicContests() });
      }
      const route = path.match(
        /^\/contest\/([a-f0-9-]{36})(\/(?:info|cover|submit|api\/(?:contest|submit)))?(?:\?v=[0-9a-f]{12})?$/,
      );
      const handle = route?.[1],
        action = route?.[2] ?? path;
      if (req.method === 'GET' && handle) {
        if (action === '/info') return send(200, ws.publicContest(handle));
        if (action === '/cover') {
          const bytes = ws.publicArtwork(handle);
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Security-Policy': "default-src 'none'; sandbox",
          });
          res.end(bytes);
          return;
        }
      }
      const file =
        handle && !route?.[2] ? (['contest.html', 'text/html; charset=utf-8'] as const) : files.get(action);
      if (req.method === 'GET' && file) {
        const [name, mime] = file;
        const data = readWebAsset(name);
        res.writeHead(200, { 'Content-Type': mime });
        if (name === 'account.html') {
          // The jury server validates its configured URL, including its path prefix.
          const review = reviewUrl?.();
          res.end(data.toString().replace('{{reviews}}', review ? review + '/me' : '/me'));
        } else res.end(data);
        return;
      }
      if (
        req.method !== 'POST' ||
        ![
          '/api/contest',
          '/api/submit',
          '/api/status',
          '/api/report',
          '/api/me/start',
          '/api/me/add',
          '/api/me/contains',
          '/api/me/entries',
          '/api/me/remove',
          '/api/me/report',
        ].includes(action)
      )
        return send(404, {});
      const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      if (
        (!handle && (!bearer || !keyPattern.test(bearer))) ||
        req.headers.origin !== base ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
        req.headers['content-type'] !== 'application/json'
      )
        return send(403, { error: 'Use the complete link provided by Creator Lab.' });
      const upload = action === '/api/submit';
      // Public forms use the page handle. Never send the organizer's direct form link to visitors.
      const credential = () => (handle ? ws.pageFormKey(handle) : bearer!);
      if (upload) ws.submissionForm(credential());
      const data = await read(req, upload ? 44 * 1024 * 1024 : 1024);
      const secret = credential();
      if (upload) return send(200, await ws.submitEntry(secret, data));
      const field =
        action === '/api/me/add' || action === '/api/me/contains'
          ? 'receipt'
          : action === '/api/me/remove' || action === '/api/me/report'
            ? 'id'
            : null;
      if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data) ||
        (field
          ? Object.keys(data).length !== 1 || typeof data[field] !== 'string'
          : Object.keys(data).length !== 0)
      )
        return send(400, { error: 'Unexpected parameters.' });
      if (action === '/api/me/start') return send(200, ws.saveToDashboard(secret));
      if (action === '/api/me/add') return send(200, ws.saveToDashboard(data.receipt, secret));
      if (action === '/api/me/contains') return send(200, ws.dashboardContains(secret, data.receipt));
      if (action === '/api/me/entries') return send(200, ws.dashboardEntries(secret));
      if (action === '/api/me/remove') return send(200, ws.forgetEntry(secret, data.id));
      if (action === '/api/contest') return send(200, ws.submissionForm(secret));
      if (action === '/api/status') return send(200, ws.entryStatus(secret));
      const report =
        action === '/api/me/report' ? ws.dashboardReport(secret, data.id) : ws.entryReport(secret);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': 'attachment; filename="creator-lab.report.html"',
      });
      res.end(report.data);
    } catch (error) {
      if (res.headersSent) return res.end();
      if (error instanceof SubmissionError) return send(error.status, { error: error.message });
      send(500, { error: 'Creator Lab could not complete this request. Please contact the organizer.' });
    }
  });
  server.requestTimeout = 60000;
  server.headersTimeout = 15000;
  return { server, origin };
}
