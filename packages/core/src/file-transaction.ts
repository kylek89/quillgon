import fs from 'node:fs';
import Database from 'better-sqlite3';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { canonical, sha } from './util.js';

const relative = z.string().max(500).regex(/^(?:(?:style\/style|book|structure|timeline|facts|locations)\.yaml|scenes\/[a-z0-9-]+\/(?:card\.yaml|prose\.md|identity\.json)|characters\/[a-z0-9-]+\/(?:bio\.md|voice\.md|development\.yaml|reviews\.yaml|state\.yaml)|research\/(?:library\.yaml|uploads\/[a-z0-9-]+\.(?:md|txt))|(?:edition|canon|operations|sources)\/(?:[a-zA-Z0-9-]+\/)*[a-zA-Z0-9-]+\.(?:json|yaml))$/);
const change = z.object({ file: relative, before: z.string().nullable(), after: z.string().nullable() });
export type FileChange = z.infer<typeof change>;
const batch = z.object({ id: z.uuid(), files: z.array(change).min(1) });
type Batch = z.infer<typeof batch>;
const journalFolder = (dir: string) => path.join(dir, '.engine', 'transactions');

function localFile(dir: string, rel: string) {
  let current = dir;
  for (const part of relative.parse(rel).split('/')) {
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('The edited file must be inside this book.');
  }
  return current;
}
export const currentFile = (dir: string, rel: string) => {
  const file = localFile(dir, rel); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
};
export function atomicText(file: string, text: string | Uint8Array) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  try {
    const fd = fs.openSync(temp, 'wx');
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}
function install(dir: string, change: FileChange, value: string | null) {
  const file = localFile(dir, change.file);
  if (value === null) fs.rmSync(file, { force: true }); else atomicText(file, value);
}
function complete(dir: string, work: Batch, journal: string, partial?: (count: number) => void) {
  const unexpected = (c: FileChange, value: string | null) => value !== c.before && value !== c.after;
  let conflict = work.files.some(c => unexpected(c, currentFile(dir, c.file)));
  if (!conflict) for (const [i, c] of work.files.entries()) {
    const actual = currentFile(dir, c.file);
    if (unexpected(c, actual)) { conflict = true; break; }
    if (actual !== c.after) install(dir, c, c.after);
    partial?.(i + 1);
  }
  if (conflict) for (const c of work.files) {
    if (c.before !== c.after && currentFile(dir, c.file) === c.after) install(dir, c, c.before);
  }
  if (conflict) atomicText(path.join(dir, 'operations','recoveries', work.id + '.json'),
    JSON.stringify({ transaction: work.id, at: new Date().toISOString(), outcome: 'rolled-back', files: work.files.map(c => c.file) }) + '\n');
  fs.unlinkSync(journal);
  return conflict;
}
function withLock<T>(dir: string, run: () => T) {
  const folder = journalFolder(dir);
  fs.mkdirSync(folder, { recursive: true });
  // SQLite's process lock vanishes on exit, including an ungraceful Windows shutdown.
  const database = new Database(path.join(folder, 'lock.sqlite'), { timeout: 5000 });
  try {
    database.exec('BEGIN IMMEDIATE');
    return run();
  } finally { database.close(); }
}
function recover(dir: string) {
  const folder = journalFolder(dir);
  for (const file of fs.readdirSync(folder).filter(f => /^[a-f0-9-]{36}\.json$/.test(f))) {
    const name = path.join(folder, file);
    const { body, checksum } = JSON.parse(fs.readFileSync(name, 'utf8')) as { body: Batch; checksum: string };
    if (sha(canonical(body), 64) !== checksum || body.id + '.json' !== file) throw new Error('An edit recovery receipt failed verification.');
    complete(dir, batch.parse(body), name);
  }
}
export function recoverFileTransactions(dir: string) {
  const folder = journalFolder(dir);
  if (fs.existsSync(folder) && fs.readdirSync(folder).some(f => f.endsWith('.json'))) withLock(dir, () => recover(dir));
}
export function applyFileTransaction(dir: string, files: FileChange[], partial?: (count: number) => void) {
  return withLock(dir, () => {
    recover(dir);
    const body = batch.parse({ id: randomUUID(), files });
    if (new Set(files.map(c => c.file)).size !== files.length) throw new Error('A transaction contains duplicate target files.');
    for (const c of files) if (currentFile(dir, c.file) !== c.before) throw new Error('The source changed before applying the edit: ' + c.file);
    const journal = path.join(journalFolder(dir), body.id + '.json');
    atomicText(journal, JSON.stringify({ body, checksum: sha(canonical(body), 64) }));
    if (complete(dir, body, journal, partial)) throw new Error('A concurrent change interrupted the edit; the author’s version was preserved.');
    return body.id;
  });
}
