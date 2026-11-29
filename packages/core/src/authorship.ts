import fs from 'node:fs';
import path from 'node:path';
import { diffWordsWithSpace } from 'diff';
import { z } from 'zod';
import { draftRevision, sceneIdentity } from './scene-versions.js';
import { canonical, sha } from './util.js';

export const AuthorshipKind = z.enum(['imported','author','generated','revised','unrecorded']);
export type AuthorshipKind = z.infer<typeof AuthorshipKind>;
export const AuthorshipSpans = z.array(z.object({ start: z.number().int().nonnegative(),end: z.number().int().positive(),by: AuthorshipKind }));
type Spans = z.infer<typeof AuthorshipSpans>;
const all = (passage: string,by: AuthorshipKind): Spans => passage ? [{ start: 0,end: passage.length,by }] : [];
const location = (file: string,revision: string) => 'edition/authorship/' + z.uuid().parse(file) + '/' + z.string().regex(/^[a-f0-9]{64}$/).parse(revision) + '.json';
export function recordedAuthorship(dir: string,file: string,revision: string,body: string): Spans {
  const filename = path.join(dir,location(file,revision));
  if (!fs.existsSync(filename)) return all(body,'unrecorded');
  const record = JSON.parse(fs.readFileSync(filename,'utf8'));
  const spans = AuthorshipSpans.parse(record.spans);
  if (record.checksum !== sha(canonical([file,revision,body,spans]),64) || (spans.at(-1)?.end ?? 0) !== body.length ||
    spans.some((v,i) => v.start !== (spans[i-1]?.end ?? 0) || v.end <= v.start)) throw new Error('The authorship record failed verification.');
  return spans;
}
export function transferAttribution(before: string,after: string,prior: Spans,by: AuthorshipKind): Spans {
  if (before === after) return prior;
  if (!before || !after) return all(after,by);
  const changes = diffWordsWithSpace(before,after,{ maxEditLength: 1500 });
  const spans: Spans = [];
  let old = 0, at = 0, index = 0;
  function append(length: number,kind: AuthorshipKind) {
    if (!length) return;
    if (spans.at(-1)?.by === kind) spans[spans.length-1].end += length;
    else spans.push({ start: at,end: at+length,by: kind });
    at += length;
  }
  if (!changes) {
    // Large unrelated rewrites still retain provenance for the exact common ends.
    let start = 0,end = 0;
    while (start < Math.min(before.length,after.length) && before[start] === after[start]) start++;
    while (end < Math.min(before.length,after.length)-start && before[before.length-1-end] === after[after.length-1-end]) end++;
    for (const s of prior) append(Math.max(0,Math.min(start,s.end)-s.start),s.by);
    append(after.length-start-end,by);
    for (const s of prior) append(Math.max(0,s.end-Math.max(before.length-end,s.start)),s.by);
    return spans;
  }
  for (const c of changes) {
    const n = c.value.length;
    if (c.added) append(n,by);
    else if (c.removed) old += n;
    else {
      const stop = old+n;
      while (old < stop) {
        while (prior[index] && prior[index].end <= old) index++;
        const take = Math.min(stop,prior[index]?.end ?? stop)-old;
        append(take,prior[index]?.by ?? 'unrecorded'); old += take;
      }
    }
  }
  return spans;
}
export function sceneAuthorship(dir: string,scene: string,body: string,change: AuthorshipKind = 'author'): Spans {
  const identity = sceneIdentity(dir,scene);
  if (!identity) return all(body,'unrecorded');
  const prior = draftRevision(dir,identity.file,identity.working).passage;
  return transferAttribution(prior,body,recordedAuthorship(dir,identity.file,identity.working,prior),change);
}
export function recordAuthorship(dir: string,file: string,revision: string,body: string,spans: Spans,write: (file: string,text: string) => void) {
  const name = location(file,revision);
  if (fs.existsSync(path.join(dir,name))) { recordedAuthorship(dir,file,revision,body); return; }
  write(name,JSON.stringify({ spans,checksum: sha(canonical([file,revision,body,spans]),64) }) + '\n');
}
