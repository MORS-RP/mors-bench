// Unicode words match the existing repetition metric. Keep literal contains/excludes unchanged.
export function normalize(text: string) {
  return text.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

export function words(text: string) {
  return normalize(text).match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];
}

export function answer(text: string) {
  const value = normalize(text);
  const punctuation = /[\s"'“”‘’«»„‹›.,!?…:;¡¿。！？*]/u;
  let start = 0,
    end = value.length;
  while (start < end && punctuation.test(value[start]!)) start++;
  while (end > start && punctuation.test(value[end - 1]!)) end--;
  return value.slice(start, end);
}

export function occurrences(tokens: string[], phrase: string[]) {
  let total = 0;
  if (!phrase.length) return 0;
  for (let i = 0; i <= tokens.length - phrase.length; i++) {
    if (phrase.every((word, n) => tokens[i + n] === word)) {
      total++;
      i += phrase.length - 1;
    }
  }
  return total;
}

const small =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const tens = 'zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
function cardinal(n: number): string[] {
  if (n < 20) return [small[n]!];
  const unit = n < 100 ? 10 : n < 1000 ? 100 : 1000;
  const high = Math.floor(n / unit);
  const start = unit === 10 ? [tens[high]!] : [...cardinal(high), unit === 100 ? 'hundred' : 'thousand'];
  return n % unit ? [...start, ...cardinal(n % unit)] : start;
}

// Also recognize a spoken identifier (C14, C-14, C fourteen) and separate digits.
// Never coerce a longer token, or drop significant leading zeroes.
export function recalled(tokens: string[], target: string) {
  const expected = words(target);
  if (occurrences(tokens, expected)) return true;
  const match = /^(\p{L}*)\s*([0-9]+)(\p{L}*)$/u.exec(expected.join(' '));
  if (!match) return false;
  const [, prefix, digits, suffix] = match;
  const forms = [[digits!], [...digits!].map((d) => small[Number(d)]!), [...digits!]];
  if (digits!.length <= 6 && !digits!.startsWith('0')) forms.push(cardinal(Number(digits)));
  return forms.some(
    (form) => occurrences(tokens, [...(prefix ? [prefix] : []), ...form, ...(suffix ? [suffix] : [])]) > 0,
  );
}

// Compare only complete runs within one earlier reply. Never join separate turns.
export function repeatedAcross(tokens: string[], previous: ReadonlySet<string>, size: number) {
  if (tokens.length < size || !previous.size) return false;
  const current = new Set<string>();
  for (let i = 0; i <= tokens.length - size; i++) current.add(tokens.slice(i, i + size).join(' '));
  for (const text of previous) {
    const earlier = words(text);
    for (let i = 0; i <= earlier.length - size; i++)
      if (current.has(earlier.slice(i, i + size).join(' '))) return true;
  }
  return false;
}
