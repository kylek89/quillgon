import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Engine, GraphStore, partitionImpacts, paths, type Impact } from '@quillgon/core';
import { createSuite, suiteMode } from '@quillgon/agents';
import { diffLines, diffWords } from 'diff';
import { parseArgs } from './args.js';

const { flags, args } = parseArgs(process.argv.slice(2));
const cmd = args.shift() ?? 'help';
const yes = !!flags.yes;
/** Without a terminal there is nobody to answer: questions take their defaults, but confirmations refuse. */
const interactive = !!process.stdin.isTTY;

process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EPIPE') process.exit(0);
  throw e;
});

const tty = process.stdout.isTTY;
const c = (code: number) => (s: string | number) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = c(1);
const dim = c(2);
const red = c(31);
const green = c(32);
const yellow = c(33);
const cyan = c(36);
const say = (...s: unknown[]) => console.log(...s);

const rl = () => createInterface({ input: process.stdin, output: process.stdout });
async function ask(q: string, def = ''): Promise<string> {
  if (yes || !interactive) return def;
  const r = rl();
  const a = (await r.question(`${q}${def ? dim(` [${def}]`) : ''} `)).trim();
  r.close();
  return a || def;
}
/** A choice that changes the book: like confirm, never answered by default without a terminal. */
async function decide(q: string, def: string): Promise<string> {
  if (!yes && !interactive) throw new Error(`"${q}" needs an answer. Run this in a terminal, or pass --yes to accept the defaults.`);
  return ask(q, def);
}
async function confirm(q: string, def = true): Promise<boolean> {
  if (!yes && !interactive) {
    // A piped or scripted run must not silently accept a change (and commit it).
    throw new Error(`"${q}" needs an answer. Run this in a terminal, or pass --yes to accept the defaults.`);
  }
  const a = (await ask(`${q} ${dim(def ? '(Y/n)' : '(y/N)')}`, def ? 'y' : 'n')).toLowerCase();
  return a.startsWith('y');
}

function projectDir(): string {
  const d = (flags.dir as string) ?? process.env.QUILLGON_PROJECT ?? '.';
  if (!fs.existsSync(path.join(d, paths.book))) {
    console.error(red(`No book.yaml in ${path.resolve(d)}. Run \`quillgon init <dir>\` or pass --dir.`));
    process.exit(1);
  }
  return d;
}

function openEngine(): Engine {
  const store = GraphStore.open(projectDir());
  const agents = createSuite(store, { record: flags.record as string | undefined, replay: flags.replay as string | undefined });
  if (suiteMode(store) === 'offline' && !flags.quiet) say(dim('Offline models: placeholder output, no API calls.'));
  return new Engine(store, agents);
}

export const progress = (stage: string, detail?: string) => say(dim(`  · ${detail ?? stage}`));

function showImpact(impacts: Impact[], hopLimit: number) {
  const { conflicts, proposals, listed } = partitionImpacts(impacts, hopLimit);
  if (!impacts.length) return say(green('  No other scene is affected.'));
  for (const i of conflicts) say(`  ${red('■ conflict')} ${bold(i.scene)} hop ${i.hop} ${dim(`(${i.conflict!.lock} lock)`)}\n      ${i.reasons.join('\n      ')}`);
  for (const i of proposals) say(`  ${yellow('●')} ${bold(i.scene)} hop ${i.hop} ${dim(`${Math.round(i.confidence * 100)}%`)}\n      ${i.reasons.join('\n      ')}`);
  for (const i of listed) say(`  ${dim(`○ ${i.scene} hop ${i.hop} — ${i.reasons.join('; ')}`)}`);
}

function printDiff(a: string, b: string, words = false) {
  const parts = words ? diffWords(a, b) : diffLines(a, b);
  let out = '';
  for (const p of parts) out += p.added ? green(words ? `[+${p.value}]` : prefix(p.value, '+ ')) : p.removed ? red(words ? `[-${p.value}]` : prefix(p.value, '- ')) : words ? p.value : dim(prefix(p.value, '  '));
  say(out);
}
const prefix = (s: string, p: string) => s.replace(/\n$/, '').split('\n').map((l) => p + l).join('\n') + '\n';

export type CommandTable = Record<string, { help: string; run: () => Promise<void> | void }>;
export { args, ask, bold, cmd, confirm, cyan, decide, dim, flags, green, interactive, openEngine, printDiff, projectDir, red, say, showImpact, yellow, yes };
