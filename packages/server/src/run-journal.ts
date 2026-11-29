import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { canonical, Id, sha, sourceFile, type CallContext, type CallOutcome, type ExtractionResult } from '@quillgon/core';

const runId = z.string().max(100).regex(/^[a-z][a-z0-9-]+$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const DraftStep = z.object({
  scene: Id, chapter: Id, basis: z.string(), state: z.enum(['pending', 'running', 'done']),
  draft: z.string().optional(), extraction: hash.optional(), words: z.number().optional(), contradictions: z.number().optional(),
});
export type DraftStep = z.infer<typeof DraftStep>;
const run = z.object({
  id: runId, name: z.string(), book: z.string(), state: z.enum(['running', 'done', 'error', 'interrupted', 'paused', 'cancelled']),
  stage: z.string(), detail: z.string(), started: z.number(), updated: z.number(), result: z.unknown().optional(),
  error: z.string().optional(), requested: z.enum(['pause', 'cancel']).optional(), dismissed: z.boolean().optional(),
  history: z.array(z.object({ at: z.number(), stage: z.string(), detail: z.string() })), calls: z.number().int().nonnegative(),
  plan: z.object({ kind: z.literal('draft-scenes'), steps: z.array(DraftStep) }).optional(),
});
export type RunRecord = z.infer<typeof run>;
export class StopRun extends Error {
  constructor(readonly state: 'paused' | 'cancelled') { super(state === 'paused' ? 'Paused at a safe stopping point.' : 'Cancelled at a safe stopping point.'); }
}
function atomic(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  try { fs.writeFileSync(temp, JSON.stringify(value) + '\n', { flag: 'wx' }); fs.renameSync(temp, file); }
  finally { fs.rmSync(temp, { force: true }); }
}
function portableError(error: string) {
  let message = error.replace(/(Bearer\s+)\S+/gi, '$1[redacted]').replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, '[redacted]');
  for (const [key, value] of Object.entries(process.env))
    if (/(?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN)$/.test(key) && value && value.length >= 8) message = message.replaceAll(value, '[redacted]');
  return message.slice(0, 3000);
}
const localRuns = new Set<string>();
const read = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
export const runSummary = (record: RunRecord) => ({
  id: record.id, book: record.book, name: record.name, state: record.state, started: record.started, updated: record.updated,
  stage: record.stage, detail: record.detail, error: record.error, requested: record.requested, dismissed: record.dismissed,
  completed: record.plan?.steps.filter(s => s.state === 'done').length, total: record.plan?.steps.length,
  calls: record.calls, resumable: !!record.plan && !record.dismissed && ['paused','interrupted','error'].includes(record.state),
});
export type RunSummary = ReturnType<typeof runSummary>;

export class RunJournal {
  constructor(readonly dir: string, readonly book: string) {}
  private file(id: string, ...parts: string[]) { return path.join(this.dir, 'runs', 'jobs', runId.parse(id), ...parts); }
  private lease(id: string) { return path.join(this.dir, '.engine', 'run-owners', runId.parse(id) + '.json'); }
  claim(id: string) { atomic(this.lease(id), { host: os.hostname(), pid: process.pid }); localRuns.add(this.lease(id)); }
  release(id: string) { localRuns.delete(this.lease(id)); fs.rmSync(this.lease(id), { force: true }); }
  private owned(id: string) {
    if (localRuns.has(this.lease(id))) return true;
    if (!fs.existsSync(this.lease(id))) return false;
    const lease = z.object({ host: z.string(), pid: z.number().int().positive() }).safeParse(read(this.lease(id)));
    if (!lease.success || lease.data.host !== os.hostname() || lease.data.pid === process.pid) return false;
    try { process.kill(lease.data.pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
  }
  save(record: RunRecord) {
    record.updated = Date.now();
    if (record.error) record.error = portableError(record.error);
    atomic(this.file(record.id, 'receipt.json'), record);
  }
  event(record: RunRecord, stage: string, detail = '') {
    record.stage = stage; record.detail = detail;
    const last = record.history.at(-1);
    if (last?.stage !== stage || last.detail !== detail) record.history.push({ at: Date.now(), stage, detail });
    this.save(record);
  }
  get(id: string): RunRecord | null {
    if (!runId.safeParse(id).success || !fs.existsSync(this.file(id, 'receipt.json'))) return null;
    const record = run.parse(read(this.file(id, 'receipt.json')));
    if (record.id !== id) throw new Error('This run receipt has an inconsistent identity.');
    if (record.state === 'running' && !this.owned(id)) {
      record.state = 'interrupted'; this.event(record, 'interrupted', 'The studio closed before reporting completion.');
    }
    return record;
  }
  list() {
    const folder = path.join(this.dir, 'runs', 'jobs');
    return (fs.existsSync(folder) ? fs.readdirSync(folder) : []).flatMap(id => {
      const record = this.get(id); return record ? [runSummary(record)] : [];
    }).sort((a, b) => b.started - a.started);
  }
  calls(id: string, number?: number) {
    const folder = this.file(id, 'calls');
    const files = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter(f => /^\d+-[a-f0-9-]+\.json$/.test(f)).sort();
    return files.filter(f => number === undefined || Number(f.split('-')[0]) === number).map(f => {
      const receipt = read(path.join(folder, f)) as Record<string, unknown>;
      if (number === undefined) delete receipt.request;
      else {
        const key = id + ':' + number;
        receipt.citation = { kind: 'call',key,file: sourceFile('call',key),revision: receipt.requestHash,storage: 'call',start: 0,end: JSON.stringify(receipt.request ?? null,null,2).length };
      }
      return receipt;
    });
  }
  call(record: RunRecord, context: CallContext) {
    const seq = String(++record.calls).padStart(6, '0');
    const file = this.file(record.id, 'calls', seq + '-' + randomUUID() + '.json');
    const receipt = { ...context, seq: record.calls, started: Date.now(), requestHash: sha(canonical(context.request ?? null), 64) };
    atomic(file, receipt); this.save(record);
    return (outcome: CallOutcome) => atomic(file, { ...receipt, ...outcome, ...(outcome.error ? { error: portableError(outcome.error) } : {}), finished: Date.now() });
  }
  saveExtraction(record: RunRecord, step: DraftStep, extraction: ExtractionResult) {
    const receipt = JSON.stringify(extraction);
    const value = sha(receipt, 64);
    atomic(this.file(record.id, 'extractions', value + '.json'), extraction); step.extraction = value; this.save(record);
  }
  readExtraction(record: RunRecord, step: DraftStep) {
    const result = read(this.file(record.id, 'extractions', hash.parse(step.extraction) + '.json')) as ExtractionResult;
    if (sha(JSON.stringify(result), 64) !== step.extraction || result.scene !== step.scene) throw new Error('The saved extraction does not match this draft.');
    return result;
  }
}
