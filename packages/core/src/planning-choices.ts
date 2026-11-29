import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { applyFileTransaction, currentFile } from './file-transaction.js';
import type { GraphStore } from './store.js';
import { hashValue } from './util.js';
import { Id } from './schemas/index.js';

const option = z.object({ label: z.string(),approach: z.string(),tradeoff: z.string() });
const choice = z.object({ turn: z.uuid(),reply: z.number().int().nonnegative(),indices: z.array(z.number().int().nonnegative()).min(1).max(8),
  options: z.array(option).min(1),reason: z.string().trim().min(1).max(2000),scene: Id.nullable(),share: z.boolean(),active: z.boolean(),at: z.iso.datetime() });
export type PlanningChoice = z.infer<typeof choice>;
const rel = (turn: string,reply: number) => 'canon/planning/' + z.uuid().parse(turn) + '-' + z.number().int().nonnegative().parse(reply) + '.json';
export function planningChoices(dir: string) {
  const folder = path.join(dir,'canon','planning');
  return (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter(f => /^[a-f0-9-]+-\d+\.json$/.test(f)).map(f => {
    const history = z.array(choice).min(1).parse(JSON.parse(fs.readFileSync(path.join(folder,f),'utf8')));
    return { history,current: history.at(-1)!,basis: hashValue(history) };
  });
}
export function writerChoices(dir: string,scene: string) {
  return planningChoices(dir).map(c => c.current).filter(c => c.active && c.share && c.scene === scene).slice(-4)
    .map(c => (c.options.map(o => o.approach).join(' / ') + ' · ' + c.reason).slice(0,500));
}
export async function recordPlanningChoice(store: GraphStore, turn: string, reply: number, offered: z.infer<typeof option>[], raw: unknown) {
  const input = choice.pick({ indices: true,reason: true,scene: true,share: true,active: true }).extend({ basis: z.string().nullable() }).parse(raw);
  const file = rel(turn,reply),before = currentFile(store.dir,file);
  const history = before ? z.array(choice).parse(JSON.parse(before)) : [];
  if (input.basis !== (history.length ? hashValue(history) : null)) throw new Error('This planning choice changed. Reopen the comparison.');
  if (input.scene) store.scene(input.scene);
  if (input.share && !input.scene) throw new Error('Select a scene before sharing its writing direction.');
  const indices = [...new Set(input.indices)];
  if (indices.some(i => !offered[i])) throw new Error('Select the original comparison options.');
  const value = choice.parse({ ...input,turn,reply,indices,options: indices.map(i => offered[i]),at: new Date().toISOString() });
  const prior = history.at(-1);
  if (prior && hashValue({ ...value,at: '' }) === hashValue({ ...prior,at: '' })) return prior;
  applyFileTransaction(store.dir,[{ file,before,after: JSON.stringify([...history,value],null,2)+'\n' }]);
  await store.commit('Record planning choice',{ files: [file] }); return value;
}
