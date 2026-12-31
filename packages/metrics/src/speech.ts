// Read explicit dialogue without trying to infer who spoke or what a sentence means.
// Scan once. In particular, never search the rest of the reply again for every opener.
const pairs = new Map([
  ['"', '"'],
  ['“', '”'],
  ['„', '“'],
  ['«', '»'],
  ['‹', '›'],
  ['‘', '’'],
  ["'", "'"],
  ['「', '」'],
  ['『', '』'],
]);
const word = /[\p{L}\p{M}\p{N}]/u;

export function dialogue(text: string) {
  const parts: string[] = [];
  let close = '',
    start = 0;
  let marked = false;
  const push = (value: string) => {
    if (value.trim()) parts.push(value.trim());
  };
  const lines = text.split(/\r\n?|[\n\u2028\u2029]/u);
  for (const line of lines) {
    let quoted = !!close,
      escaped = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (c === '\\') {
        escaped = true;
        continue;
      }
      const left = word.test(line[i - 1] ?? ''),
        right = word.test(line[i + 1] ?? '');
      if ((c === "'" || c === '’') && left && right) continue;
      if (close) {
        // Some models mix straight and curly marks within the same pair.
        if (c === close || (close === '”' && c === '"') || (close === '"' && c === '”')) {
          push(line.slice(start, i));
          close = '';
        }
      } else {
        const end = pairs.get(c);
        if (!end || (c === "'" && (left || !right))) continue;
        close = end;
        quoted = marked = true;
        start = i + 1;
      }
    }
    if (close) {
      push(line.slice(start));
      start = 0;
    } else if (!quoted) {
      // A dialogue dash must lead the line. Spaced dashes alternate between speech and direction.
      const dash = /^\s*[—–]\s+(.+)$/u.exec(line);
      if (dash) {
        marked = true;
        const spans = dash[1]!.split(/(?<=\s)[—–](?=\s)/u);
        for (let i = 0; i < spans.length; i += 2) push(spans[i]!);
      }
    }
  }
  // An unmatched opener is ambiguous. Do not silently pass a silence or absence check.
  if (close) return null;
  return { speech: marked ? parts.join('\n') : text, silent: !parts.length };
}
