import { readWebAsset, stageAssets } from './stage-assets.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';
import { onlineSheet } from '@mors-rp/bench-judge';
import { ContestError } from './contest.js';
import { ReviewError } from './reviews.js';
import type { Workspace } from './workspace.js';

const page = onlineSheet();
const dashboard = new Map<string, [string, string]>([
  ...stageAssets,
  ['/me', ['reviews.html', 'text/html; charset=utf-8']],
  ['/reviews.js', ['reviews.js', 'text/javascript; charset=utf-8']],
  ['/dashboard-ui.js', ['dashboard-ui.js', 'text/javascript; charset=utf-8']],
  ['/reviews.css', ['reviews.css', 'text/css; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
  ['/lab.css', ['lab.css', 'text/css; charset=utf-8']],
  ['/participant.css', ['participant.css', 'text/css; charset=utf-8']],
  ['/dawn.svg', ['dawn.svg', 'image/svg+xml']],
]);
function dashboardAsset(res: ServerResponse, [name, mime]: [string, string]) {
  const data = readWebAsset(name);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  });
  res.end(data);
}

/** The public URL is metadata for a future reverse proxy. No outbound connection is made. */
function reviewPage(value?: string) {
  if (value === undefined) return;
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    /[?#]/.test(url.href) ||
    !/^\/(?:(?:[a-zA-Z0-9._~-]+\/)*review)?$/.test(url.pathname)
  )
    throw new ContestError(
      'Choose an HTTPS jury URL ending in /review, without credentials, query or fragment.',
    );
  if (url.pathname === '/') url.pathname = '/review';
  return url;
}

// Only the independent jury listener receives these routes, even behind a site proxy.
export function createJuryServer(workspace: Workspace, publicUrl?: string) {
  const external = reviewPage(publicUrl);
  const local = () => {
    const address = server.address() as AddressInfo | null;
    return address ? new URL('http://127.0.0.1:' + address.port + '/review') : undefined;
  };
  function access() {
    const listener = local();
    return { reviewUrl: listener ? (external ?? listener).href : '', mode: external ? 'proxy' : 'local' };
  }
  function send(res: ServerResponse, status: number, value: unknown = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
  }
  async function read(req: IncomingMessage, max: number) {
    if (req.headers['content-type'] !== 'application/json') throw new ReviewError(400);
    if (Number(req.headers['content-length']) > max) throw new ReviewError(413);
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      if ((size += chunk.length) > max) throw new ReviewError(413);
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new ReviewError(400);
    }
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const listener = local();
      if (
        !listener ||
        !req.headers.host ||
        (req.headers.host !== listener.host && req.headers.host !== external?.host)
      )
        return send(res, 403);
      const path = req.url ?? '';
      const base =
        external && (path === external.pathname || path.startsWith(external.pathname + '/'))
          ? external.pathname
          : listener.pathname;
      if (req.method === 'GET' && path === base) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(page);
        return;
      }
      if (req.url === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (!path.startsWith(base + '/')) return send(res, 404);
      const suffix = path.slice(base.length);
      const asset = dashboard.get(suffix);
      if (req.method === 'GET' && asset) return dashboardAsset(res, asset);
      const route = suffix.match(/^\/(?:me\/([a-f0-9-]{36})\/)?(load|draft|submit)$/);
      const profile = suffix.match(/^\/me\/(start|add|reviews|remove)$/)?.[1];
      if (req.method !== 'POST' || (!route && !profile)) return send(res, 404);
      const origin = req.headers.origin;
      const secret = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
      if (
        !secret ||
        !origin ||
        (origin !== listener.origin && origin !== external?.origin) ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
        (route && !(route[1] ? workspace.hasReviewer(secret) : workspace.hasLink(secret)))
      )
        return send(res, 403);
      const input = await read(req, route && route[2] !== 'load' ? 16 * 1024 * 1024 : 1024);
      if (route) {
        const [, id, action] = route;
        return send(
          res,
          200,
          id ? workspace.savedReview(secret, id, action!, input) : workspace.review(secret, action!, input),
        );
      }
      const field = profile === 'add' ? 'invitation' : profile === 'remove' ? 'id' : null;
      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        (field
          ? Object.keys(input).length !== 1 || typeof input[field] !== 'string'
          : Object.keys(input).length !== 0)
      )
        return send(res, 400);
      if (profile === 'start') return send(res, 200, workspace.saveReview(secret));
      if (profile === 'add') return send(res, 200, workspace.saveReview(input.invitation, secret));
      if (profile === 'remove') return send(res, 200, workspace.forgetReview(secret, input.id));
      send(res, 200, workspace.myReviews(secret));
    } catch (e) {
      if (!res.headersSent) send(res, e instanceof ReviewError ? e.status : 500);
      else res.end();
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  return { server, access };
}
