import { themeHead } from '@mors-rp/bench-report/stage';
import { createHash } from 'node:crypto';
import { readWebAsset } from './stage-assets.js';
import { SubmissionError } from './submissions.js';
import type { Workspace } from './workspace.js';

// Compile only installed, static files. No contest data, credentials or user
// markup enter the document. Its sole transport is a private MessagePort.
let documentHTML: string | undefined;
function organizerDocument() {
  if (documentHTML) return documentHTML;
  const text = (name: string) => readWebAsset(name).toString().replace(/\r\n?/g, '\n');
  const data = (name: string, mime: string) =>
    'data:' + mime + ';base64,' + Buffer.from(readWebAsset(name)).toString('base64');
  const css = text('lab.css');
  const script = [text('site.js'), text('checks.js'), text('app.js')].join('\n');
  const hash = createHash('sha256').update(script).digest('base64');
  documentHTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src blob: data:; form-action 'none'; base-uri 'none'">
<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Contest organizer</title>
${themeHead}<style>${css}
#tools {justify-content:flex-end;margin-top:18px}
#tools select {min-width:0;max-width:min(420px,60%)}
#tools::before {content:'Contest workspace';margin-right:auto;font-size:15px;font-weight:700}
.hero {margin-top:16px}
@media(max-width:680px){#tools::before{display:none}#tools select{flex:1}}
</style></head>
<body><main class="wrap"><div class="tools" id="tools"></div><div id="main"><p class="loading">Opening your workspace…</p></div></main>
<footer class="wrap"><span>Creator Lab · Organizer</span><span id="local">Stored on this computer</span></footer>
<dialog id="modal" aria-labelledby="modal-title"></dialog><div id="toast" role="status" hidden></div>
<template id="artwork">${data('coast.svg', 'image/svg+xml')}</template>
<script>${script}</script></body></html>`;
  return documentHTML;
}

const commands = new Set([
  'create',
  'copy',
  'save',
  'save-page',
  'cover',
  'upload',
  'open-intake',
  'close-intake',
  'reset-receipt',
  'plan',
  'run',
  'stop',
  'invite',
  'revoke',
  'ballots',
  'finish',
]);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
type Links = { access: { reviewUrl: string; mode: string }; participantOrigin: string };
export type OrganizerRequest = (value: Record<string, unknown>) => Promise<unknown>;

// Only reachable after verifying the separate organizer signature.
// This cannot issue desktop sessions or export tickets or select a local path.
export function siteOrganizer(
  ws: Workspace,
  links: () => Links,
  models: () => Promise<unknown>,
): OrganizerRequest {
  return async ({ operation, id, command, kind, n }) => {
    const invalid = new SubmissionError(400, 'Invalid organizer request.');
    if (operation === 'surface') return { html: organizerDocument() };
    if (operation === 'check') return { ready: true };
    if (operation === 'models') return models();
    if (operation === 'command') {
      if (!command || typeof command !== 'object' || Array.isArray(command)) throw invalid;
      const c = command as Record<string, unknown>;
      if (typeof c.action !== 'string' || !commands.has(c.action)) throw invalid;
      if (
        c.action !== 'create' &&
        (typeof c.id !== 'string' || !uuid.test(c.id) || !Number.isSafeInteger(c.version))
      )
        throw invalid;
      const addresses = links();
      if (c.action === 'invite' && !addresses.access.reviewUrl)
        throw new SubmissionError(409, 'Jury server unavailable.');
      if ((c.action === 'open-intake' || c.action === 'reset-receipt') && !addresses.participantOrigin)
        throw new SubmissionError(409, 'Participant server unavailable.');
      return { ...(await ws.command(c)), ...addresses };
    }
    const selected = operation === 'state' && !id ? ws.list()[0]?.id : id;
    if (typeof selected !== 'string' || !uuid.test(selected)) throw invalid;
    if (operation === 'state') return { ...(await ws.state(selected)), ...links() };
    if (operation === 'cover') return { data: ws.cover(selected).toString('base64') };
    if (operation === 'file') {
      if (
        typeof n !== 'number' ||
        !Number.isSafeInteger(n) ||
        n < 0 ||
        typeof kind !== 'string' ||
        !['sheet', 'report', 'table', 'json', 'checks'].includes(kind)
      )
        throw invalid;
      const file = ws.download(selected, kind, String(n));
      return { name: file.name, content: file.data.toString('utf8') };
    }
    throw invalid;
  };
}
