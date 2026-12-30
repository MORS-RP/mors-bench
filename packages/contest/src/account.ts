import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { OrganizerRequest } from './site-organizer.js';
import { onlineSheet } from '@mors-rp/bench-judge';
import { keyPattern, SubmissionError } from './submissions.js';
import { ReviewError } from './reviews.js';
import { userError, type Workspace } from './workspace.js';

export function localKey() {
  let key = process.env.CREATOR_LAB_BRIDGE_KEY;
  try {
    key ??= readFileSync(join(homedir(), '.config', 'mors-creator-lab', 'bridge.key'), 'utf8').trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw Error('Could not read the Creator Lab connection key.');
  }
  if (!keyPattern.test(key)) throw Error('Invalid Creator Lab connection key.');
  return key;
}

// Only the local site backend signs requests. No browser cookie or site token is accepted here.
export function accountBridge(ws: Workspace, secret = localKey(), organizer?: OrganizerRequest) {
  const seen = new Map<string, number>();
  const denied = () => new SubmissionError(403, 'Sign in through your connected site.');
  const sheet = onlineSheet(true);
  return async (req: IncomingMessage) => {
    if (
      !keyPattern.test(secret) ||
      req.headers.origin ||
      req.headers.cookie ||
      req.headers['sec-fetch-site'] ||
      req.headers['content-type'] !== 'application/json'
    )
      throw denied();
    const actor = req.headers['x-lab-account'];
    const stamp = req.headers['x-lab-time'];
    const nonce = req.headers['x-lab-nonce'];
    const mac = req.headers['x-lab-signature'];
    if (
      typeof actor !== 'string' ||
      !keyPattern.test(actor) ||
      typeof stamp !== 'string' ||
      !/^\d{13}$/.test(stamp) ||
      typeof nonce !== 'string' ||
      !keyPattern.test(nonce) ||
      typeof mac !== 'string' ||
      !keyPattern.test(mac)
    )
      throw denied();
    const scope = req.headers['x-lab-scope'];
    if (scope !== undefined && scope !== 'contest-editor' && scope !== 'organizer') throw denied();
    const full = scope === 'organizer';
    const max = full ? 24 * 1024 * 1024 : 16 * 1024 * 1024 + 1024;
    if (Number(req.headers['content-length']) > max) throw new SubmissionError(413, 'Request too large.');
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      if ((size += chunk.length) > max) throw new SubmissionError(413, 'Request too large.');
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks).toString('utf8');
    const editor = scope === 'contest-editor';
    const purpose = full ? 'creator-lab-organizer-v1' : editor ? 'creator-lab-editor-v1' : 'creator-lab-v1';
    const signature = createHmac('sha256', secret)
      .update([purpose, actor, stamp, nonce, body].join('\n'))
      .digest('base64url');
    const now = Date.now();
    if (
      !timingSafeEqual(Buffer.from(signature), Buffer.from(mac)) ||
      Math.abs(now - Number(stamp)) > 30000 ||
      seen.has(nonce)
    )
      throw denied();
    for (const [id, expiry] of seen) if (expiry < now) seen.delete(id);
    seen.set(nonce, now + 60000);
    const invalid = new SubmissionError(400, 'Invalid profile request.');
    let value;
    try {
      value = JSON.parse(body);
    } catch {
      throw invalid;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid;
    const { action, id, source, kind, input } = value;
    if (editor !== (action === 'admin') || full !== (action === 'organizer')) throw denied();
    if (full) {
      if (!organizer) throw denied();
      try {
        return await organizer(value);
      } catch (error) {
        if (error instanceof SubmissionError) throw error;
        throw new SubmissionError(400, userError(error));
      }
    }
    if (editor) {
      // Reconstruct a small allowlist. Never dispatch an arbitrary organizer command.
      try {
        if (value.operation === 'list') return { contests: ws.list(true) };
        if (value.operation === 'create') {
          const created = await ws.command({ action: 'create', title: value.title, sample: false });
          if (!('id' in created)) throw invalid;
          return ws.contestEditor(created.id);
        }
        if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw invalid;
        if (value.operation === 'read') return ws.contestEditor(id);
        if (value.operation === 'save') {
          const { version, title, page, intakeEnabled, cover } = value;
          if (typeof title !== 'string' || !Number.isInteger(version)) throw invalid;
          await ws.command({ action: 'save-page', id, version, title, page, intakeEnabled, cover });
          return { saved: true };
        }
        throw invalid;
      } catch (error) {
        if (error instanceof SubmissionError) throw error;
        throw new SubmissionError(400, userError(error));
      }
    }
    if (action === 'view') return ws.profileOverview(actor);
    if (
      action === 'add' &&
      typeof source === 'string' &&
      keyPattern.test(source) &&
      (kind === 'entry' || kind === 'entries' || kind === 'review' || kind === 'reviews')
    )
      return ws.addProfileLink(kind, source, actor);
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw invalid;
    if (action === 'remove') return ws.removeProfileItem(actor, id);
    if (action === 'report') return { html: ws.profileReport(actor, id).data.toString('utf8') };
    if (action === 'sheet' || action === 'load' || action === 'draft' || action === 'submit') {
      try {
        if (action === 'sheet') {
          const row = ws.profileOverview(actor).reviews.find((item) => item.id === id);
          if (!row || !['new', 'ready', 'progress'].includes(row.stage)) throw new ReviewError(410);
          return { html: sheet };
        }
        return ws.profileReview(actor, id, action, input);
      } catch (error) {
        if (error instanceof ReviewError)
          throw new SubmissionError(error.status, 'Review unavailable. Refresh your profile.');
        throw error;
      }
    }
    throw invalid;
  };
}
