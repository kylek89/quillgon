import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { GraphStore } from './store.js';
import { PassageCitation } from './source-fields.js';
import { pinCurrentSource,readCitation } from './citations.js';
import { applyFileTransaction,currentFile } from './file-transaction.js';
import { sceneAuthorship } from './authorship.js';
import { hashValue } from './util.js';

const mark = z.object({ state: z.enum(['open','resolved']),at: z.iso.datetime() });
const note = z.object({ id: z.uuid(),text: z.string().trim().min(1).max(5000),anchor: PassageCitation,history: z.array(mark).min(1) });
const noteFile = (file: string,id: string) => 'canon/annotations/' + z.uuid().parse(file) + '/' + z.uuid().parse(id) + '.json';
export function passageNotes(store: GraphStore,scene: string) {
  const source = pinCurrentSource(store,'scene',scene), text = readCitation(store,source).passage;
  const dir = path.join(store.dir,'canon','annotations',source.file);
  const notes = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => /^[a-f0-9-]{36}\.json$/.test(f)).map(f => {
    const v = note.parse(JSON.parse(currentFile(store.dir,noteFile(source.file,f.slice(0,-5)))!));
    return { ...v,basis: hashValue(v),stale: v.anchor.revision !== source.revision,quote: readCitation(store,v.anchor).quote };
  }).sort((a,b) => a.history[0].at.localeCompare(b.history[0].at));
  return { source,text,notes,authorship: sceneAuthorship(store.dir,scene,text) };
}
export async function writePassageNote(store: GraphStore,scene: string,raw: unknown) {
  store.reload();
  const form = z.object({ revision: z.string(),start: z.number().int().nonnegative(),end: z.number().int().positive(),text: note.shape.text }).parse(raw);
  const anchor = pinCurrentSource(store,'scene',scene,form.start,form.end);
  if (anchor.start >= anchor.end || anchor.revision !== form.revision) throw new Error('The selected passage changed. Select the words again.');
  const id = randomUUID(), value = note.parse({ id,text: form.text,anchor,history: [{ at: new Date().toISOString(),state: 'open' }] });
  const files = [{ file: noteFile(anchor.file,id),before: null,after: JSON.stringify(value,null,2) + '\n' }];
  applyFileTransaction(store.dir,files);
  await store.commit('Annotate passage in ' + scene,{ files: [files[0].file,'scenes/' + scene + '/identity.json','edition/drafts/' + anchor.file + '/' + anchor.revision + '.json'] });
  return passageNotes(store,scene);
}
export async function updatePassageNote(store: GraphStore,scene: string,id: string,raw: unknown) {
  const edit = z.object({ basis: z.string(),state: mark.shape.state }).parse(raw), source = pinCurrentSource(store,'scene',scene);
  const file = noteFile(source.file,id),before = currentFile(store.dir,file), v = note.parse(JSON.parse(before ?? 'null'));
  if (hashValue(v) !== edit.basis) throw new Error('This note changed in another review.');
  if (v.history.at(-1)?.state !== edit.state) {
    v.history.push({ at: new Date().toISOString(),state: edit.state });
    const files = [{ file,before,after: JSON.stringify(v,null,2) + '\n' }];
    applyFileTransaction(store.dir,files); await store.repo.commitReviewed('Mark passage note ' + edit.state,files);
  }
  return passageNotes(store,scene);
}
