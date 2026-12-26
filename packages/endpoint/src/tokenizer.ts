import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';

const files = ['tokenizer.json', 'tokenizer_config.json'];

function cache(id: string) {
  if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)?$/.test(id)) throw new Error('Invalid tokenizer id');
  return join(process.env.HF_HOME || join(homedir(), '.cache', 'huggingface'), 'mors-bench', id);
}

// Downloads are explicit so running an offline bench never contacts the Hub.
export async function fetchTokenizer(id: string) {
  const dir = cache(id);
  const data = await Promise.all(
    files.map(async (file) => {
      const response = await fetch(`https://huggingface.co/${id}/resolve/main/${file}`, {
        signal: AbortSignal.timeout(60000),
      });
      if (!response.ok) throw new Error('Cannot fetch tokenizer');
      return (await response.json()) as object;
    }),
  );
  new Tokenizer(data[0]!, data[1]!);
  mkdirSync(dir, { recursive: true });
  files.forEach((file, i) => writeFileSync(join(dir, file), JSON.stringify(data[i])));
}

export function loadTokenizer(id: string) {
  const dir = existsSync(join(id, files[0]!)) ? id : cache(id);
  if (!files.every((file) => existsSync(join(dir, file)))) {
    throw new Error('Tokenizer missing. Run fetch-tokenizer <hf-id> first or specify a local directory.');
  }
  const [model, config] = files.map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')));
  const tokenizer = new Tokenizer(model, config);
  return (value: string) => tokenizer.encode(value, { add_special_tokens: false }).ids.length;
}
