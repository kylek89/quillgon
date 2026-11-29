import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Id } from './schemas/index.js';
import { canonical, sha } from './util.js';
import { recordedAuthorship,recordAuthorship,sceneAuthorship,transferAttribution,type AuthorshipKind } from './authorship.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const origin = z.object({ file: z.uuid(), revision: hash });
const identity = z.object({
  file: z.uuid(), folder: Id, role: z.enum(['original', 'import', 'copy']),
  original: hash, working: hash, history: z.array(hash), parent: origin.optional(), importName: z.string().optional(), sourceHash: hash.optional(),
});
export type SceneIdentity = z.infer<typeof identity>;
const snapshot = z.object({ version: z.literal(1), file: z.uuid(), title: z.string(), passage: z.string() });
type Write = (rel: string, text: string) => void;
const metadata = (folder: string) => 'scenes/' + Id.parse(folder) + '/identity.json';
const versionPath = (file: string, revision: string) => 'edition/drafts/' + z.uuid().parse(file) + '/' + hash.parse(revision) + '.json';
const normalized = (s: string) => s.replace(/\r\n/g, '\n');
export function sceneIdentity(dir: string, folder: string) {
  const name = path.join(dir, metadata(folder));
  return fs.existsSync(name) ? identity.parse(JSON.parse(fs.readFileSync(name, 'utf8'))) : null;
}
export function draftRevision(dir: string, file: string, revision: string) {
  const record: unknown = JSON.parse(fs.readFileSync(path.join(dir, versionPath(file, revision)), 'utf8'));
  if (sha(canonical(record), 64) !== revision) throw new Error('This saved draft failed its integrity check.');
  const result = snapshot.parse(record);
  if (result.file !== file) throw new Error('This revision belongs to another file.');
  return result;
}
export function recordSceneVersion(dir: string, folder: string, prior: { title: string; passage: string } | null,
  current: { title: string; passage: string }, write: Write, creation?: { role: 'copy' | 'import'; parent?: z.infer<typeof origin>; importName?: string; sourceHash?: string }, by?: AuthorshipKind) {
  const old = creation ? null : sceneIdentity(dir, folder);
  if (old && old.folder !== folder) throw new Error('Separate this copied scene before changing its contents.');
  const file = old?.file ?? randomUUID();
  const keep = (value: { title: string; passage: string }) => {
    const record = { version: 1, file, title: value.title, passage: normalized(value.passage) };
    const revision = sha(canonical(record), 64), rel = versionPath(file, revision);
    if (fs.existsSync(path.join(dir, rel))) draftRevision(dir, file, revision);
    else write(rel, JSON.stringify(record, null, 2) + '\n');
    return revision;
  };
  const original = old?.original ?? keep(prior ?? current);
  const previous = prior ? keep(prior) : original, working = keep(current);
  if (by || creation || (old && working !== old.working)) {
    const body = normalized(current.passage), origin = creation?.parent;
    const parentBody = origin ? draftRevision(dir,origin.file,origin.revision).passage : '';
    const attribution = origin ? transferAttribution(parentBody,body,recordedAuthorship(dir,origin.file,origin.revision,parentBody),'author')
      : old ? sceneAuthorship(dir,folder,body,by ?? 'unrecorded')
      : transferAttribution(normalized(prior?.passage ?? ''),body,prior?.passage ? [{ start: 0,end: normalized(prior.passage).length,by: 'unrecorded' }] : [],creation?.role === 'import' ? 'imported' : by ?? 'unrecorded');
    recordAuthorship(dir,file,working,body,attribution,write);
  }
  const history = [...(old?.history ?? [original])];
  for (const ref of prior ? [previous, working] : [working]) if (history.at(-1) !== ref) history.push(ref);
  const next: SceneIdentity = { ...old, file, folder, role: creation?.role ?? old?.role ?? 'original', original, working, history, ...creation };
  if (!old || canonical(old) !== canonical(next)) write(metadata(folder), JSON.stringify(next, null, 2) + '\n');
  return next;
}
