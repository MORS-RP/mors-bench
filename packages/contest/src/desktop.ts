import { createHmac, timingSafeEqual } from 'node:crypto';
import { createSecret, keyPattern } from './submissions.js';
import { localKey } from './account.js';

// A desktop launch is separate from site accounts. Only the local launcher reads the OS user's key.
// The single-use fragment is removed before the browser requests any workspace data.
function proof(key: string, challenge: string, stamp: string, nonce: string) {
  return createHmac('sha256', key)
    .update(['creator-lab-desktop-v1', challenge, stamp, nonce].join('\n'))
    .digest('base64url');
}
export function desktopLaunch(challenge: unknown, key = localKey()) {
  if (typeof challenge !== 'string' || !keyPattern.test(challenge) || !keyPattern.test(key))
    throw Error('Open the organizer from the computer that owns the workspace.');
  const stamp = String(Date.now()),
    nonce = createSecret();
  return [stamp, nonce, proof(key, challenge, stamp, nonce)].join('.');
}
export function desktopAccess(key: string) {
  const challenge = key ? createSecret() : undefined;
  const seen = new Map<string, number>(),
    sessions = new Map<string, number>();
  const files = new Map<string, { url: URL; expires: number }>();
  function unlock(value: unknown) {
    if (!challenge || typeof value !== 'string' || value.length !== 101) return;
    const [stamp, nonce, signature] = value.split('.');
    if (
      !stamp ||
      !nonce ||
      !signature ||
      !/^\d{13}$/.test(stamp) ||
      !keyPattern.test(nonce) ||
      !keyPattern.test(signature)
    )
      return;
    const now = Date.now();
    if (
      Math.abs(now - Number(stamp)) > 60000 ||
      seen.has(nonce) ||
      !timingSafeEqual(Buffer.from(proof(key, challenge, stamp, nonce)), Buffer.from(signature))
    )
      return;
    for (const map of [seen, sessions])
      for (const [token, expires] of map) if (expires <= now) map.delete(token);
    seen.set(nonce, now + 120000);
    const token = createSecret();
    sessions.set(token, now + 12 * 60 * 60 * 1000);
    return token;
  }
  function allowed(header: string | undefined) {
    if (!challenge) return true;
    const token = header?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    return !!token && (sessions.get(token) ?? 0) > Date.now();
  }
  // An HTML export must open under the original file response's CSP. Give the
  // browser a short-lived URL for one file, never the tab's organizer token.
  function ticket(path: unknown) {
    if (typeof path !== 'string' || !path.startsWith('/file?') || path.length > 512) return;
    const now = Date.now();
    for (const [id, file] of files) if (file.expires <= now) files.delete(id);
    if (files.size >= 128) return;
    const token = createSecret();
    files.set(token, { url: new URL(path, 'http://127.0.0.1'), expires: now + 30000 });
    return '/export?ticket=' + token;
  }
  function consume(id: string) {
    const file = files.get(id);
    files.delete(id);
    if (file && file.expires > Date.now()) return file.url;
  }
  return { challenge, unlock, allowed, ticket, consume };
}
