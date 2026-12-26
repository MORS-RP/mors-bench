import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';

export interface Reply {
  text: string;
  reasoning?: string;
  finish?: 'stop' | 'length';
  usage?: Record<string, number>;
  stream?: { chunk_size?: number; delay_ms?: number; ttft_ms?: number };
}

interface Rule {
  match: { lane?: string; call?: number; contains?: string; regex?: string };
  reply: Reply;
  repeat?: boolean;
}

export type Script = string | unknown[];
export type Selected = { rule: number; reply: Reply };

const schema = JSON.parse(readFileSync(new URL('../schemas/script.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv().addSchema(schema);
const isHeader = ajv.compile<{ on_exhausted?: string }>({ $ref: schema.$id + '#/definitions/header' });
const isRule = ajv.compile<Rule>({ $ref: schema.$id + '#/definitions/rule' });

function parse(script: Script) {
  const lines = typeof script === 'string' ? script.trim().split(/\r?\n/) : script;
  const records = lines.map((item, index) => {
    if (typeof item !== 'string') return item;
    try {
      return JSON.parse(item) as unknown;
    } catch {
      throw new Error(`Invalid script JSON at line ${index + 1}`);
    }
  });
  const [header, ...rules] = records;
  if (!isHeader(header)) throw new Error('Expected a mors.bench.script 0.1 header on line 1');
  return {
    repeatLast: header.on_exhausted === 'repeat_last',
    rules: rules.map((rule, index) => {
      if (!isRule(rule)) {
        const err = isRule.errors?.[0];
        throw new Error(`Invalid rule on line ${index + 2} ${err?.instancePath} ${err?.message}`);
      }
      try {
        const regex = rule.match.regex === undefined ? undefined : new RegExp(rule.match.regex, 'u');
        return { ...rule, regex, rule: index + 1 };
      } catch {
        throw new Error(`Invalid regex on line ${index + 2}`);
      }
    }),
  };
}

export class Session {
  private calls = new Map<string, number>();
  private used = new Set<number>();
  private last = new Map<string, Selected>();
  private program;

  constructor(
    readonly name: string,
    readonly script?: Script,
  ) {
    this.program = script === undefined ? undefined : parse(script);
  }

  next(lane: string, text: string) {
    const call = (this.calls.get(lane) ?? 0) + 1;
    this.calls.set(lane, call);
    const winner = this.program?.rules.find(
      ({ match, regex, rule }) =>
        !this.used.has(rule) &&
        (match.lane === undefined || match.lane === lane) &&
        (match.call === undefined || match.call === call) &&
        (match.contains === undefined || text.includes(match.contains)) &&
        (!regex || regex.test(text)),
    );
    let selected: Selected | undefined;
    if (winner) {
      if (!winner.repeat) this.used.add(winner.rule);
      selected = { rule: winner.rule, reply: winner.reply };
      this.last.set(lane, selected);
    } else if (this.program?.repeatLast) {
      selected = this.last.get(lane);
    }
    return { call, selected };
  }
}
