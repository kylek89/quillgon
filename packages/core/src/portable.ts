import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { gzipSync, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { approvedEdition, readApprovedRevision } from './edition.js';
import { Book, ClaimLedger, Timeline } from './schemas/index.js';
import { ProfileHistory } from './character-fields.js';
import { canonical, fromYaml } from './util.js';
import { GraphStore } from './store.js';
import { recoverFileTransactions } from './file-transaction.js';
import { artworkCatalog,artworkBytes } from './artwork.js';
import { verifyAttachmentSources } from './attachments.js';
import type { BookLibrary } from './library.js';

const objectId = z.string().regex(/^[a-f0-9]{64}$/);
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const bookEntry = z.object({ id: z.uuid(), title: z.string(), files: z.record(z.string(), objectId) });
const members = z.object({ id: z.uuid(), title: z.string(), archived: z.boolean(), volumes: z.array(z.uuid()) });
const historyEntry = z.object({ at: z.string(), action: z.string(), subject: z.uuid() });
const manifestSchema = z.object({
  version: z.literal(1), name: z.string().trim().min(1).max(200), created: z.iso.datetime(),
  audio: z.boolean(), books: z.array(bookEntry).min(1), series: members.nullable(),
  history: z.array(historyEntry), media: z.boolean().optional(),
});
export type PortableManifest = z.infer<typeof manifestSchema>;
export class ArchiveConflict extends Error {}
const envelope = z.object({ checksum: objectId, manifest: manifestSchema, objects: z.record(objectId, z.string()) });
type Archive = z.infer<typeof envelope>;
const roots = new Set(['book.yaml','intent.md','structure.yaml','timeline.yaml','locations.yaml','facts.yaml','idea.yaml',
  'characters','scenes','style','threads','obligations','plot-points','stories','sessions','ghostwriter','research','prompts',
  'reports','covers','portraits','art','assets','edition','sources','materials','history','canon','series','operations','runs']);
const maximum = 512 * 1024 * 1024;
function included(rel: string, audio: boolean, media = true) {
  if (!media && (/^assets\/objects(?:\/|$)/.test(rel) || /^(?:art|portraits|covers)\/.*\.(?:png|jpg|jpeg|webp)$/i.test(rel))) return false;
  const parts = rel.split('/');
  // eslint-disable-next-line no-control-regex
  return parts.every(p => p.length > 0 && p !== '..' && !p.startsWith('.') && !/[<>:"\\|?*\x00-\x1f]/.test(p) &&
    !/[. ]$/.test(p) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)) &&
    (roots.has(parts[0]) || (audio && parts[0] === 'audio'));
}

function collectBook(dir: string, id: string, title: string, audio: boolean, media: boolean, objects: Archive['objects'], budget: { bytes: number }) {
  recoverFileTransactions(dir);
  const files: Record<string, string> = {};
  function visit(folder: string, parent: string) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const rel = parent ? parent + '/' + entry.name : entry.name;
      if (!included(rel, audio, media)) continue;
      const filename = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(filename, rel);
      else if (entry.isFile()) {
        if (fs.statSync(filename).size + budget.bytes > maximum / 2) throw new Error('Book contents exceed the portable archive limit.');
        const data = fs.readFileSync(filename), hash = digest(data);
        if (!(hash in objects)) { objects[hash] = data.toString('base64'); budget.bytes += data.length; }
        files[rel] = hash;
      }
    }
  }
  visit(dir, '');
  if(media) {
    const allowed=new Set<string>(files['assets/omitted-artwork.json'] ? JSON.parse(Buffer.from(objects[files['assets/omitted-artwork.json']],'base64').toString('utf8')) : []);
    for(const a of artworkCatalog(dir).assets)for(const v of a.versions){
      if(v.available)artworkBytes(dir,v.id);
      else if(!allowed.has(v.hash))throw new Error('The image for '+a.title+' is missing. Restore the image or choose a backup without artwork.');
    }
  }
  if (!files['book.yaml']) throw new Error('The registered book folder is missing.');
  if (fs.existsSync(path.join(dir, '.git'))) {
    const history = execFileSync('git', ['log', '--all', '--format=%H%x09%aI%x09%s'], { cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (history) {
      const priorHash = files['history/git-receipts.json'];
      const prior: { hash: string; at: string; subject: string }[] = priorHash ? JSON.parse(Buffer.from(objects[priorHash], 'base64').toString('utf8')) : [];
      const receipts = new Map(prior.map(r => [r.hash, r]));
      for (const line of history.trimEnd().split('\n')) {
        const [hash, at, ...subject] = line.split('\t');
        receipts.set(hash, { hash, at, subject: subject.join('\t') });
      }
      const body = Buffer.from(JSON.stringify([...receipts.values()]) + '\n');
      const hash = digest(body); objects[hash] = body.toString('base64'); files['history/git-receipts.json'] = hash;
    }
  }
  return { id, title, files };
}

export function createArchive(library: BookLibrary, selection: { book?: string; series?: string }, name: string, audio = false, media = true) {
  const view = library.view();
  const series = selection.series ? view.series.find(s => s.id === selection.series) : undefined;
  if (selection.series && !series) throw new Error('Unknown series.');
  const selected = series ? view.books.filter(b => b.series === series.id).sort((a, b) => a.position - b.position)
    : [library.book(selection.book ?? '')];
  if (!selected.length) throw new Error('Add a volume before archiving this series.');
  const ids = new Set(selected.map(b => b.id));
  if (series) ids.add(series.id);
  const objects: Archive['objects'] = {}, budget = { bytes: 0 };
  const manifest = manifestSchema.parse({ version: 1, name, created: new Date().toISOString(), audio, media,
    books: selected.map(b => collectBook(b.dir, b.id, b.title, audio, media, objects, budget)),
    series: series ? { id: series.id, title: series.title, archived: !!series.archived, volumes: selected.map(b => b.id) } : null,
    history: library.historyFor([...ids]),
  });
  const referenced = new Set(manifest.books.flatMap(b => Object.values(b.files)));
  for (const hash of Object.keys(objects)) if (!referenced.has(hash)) delete objects[hash];
  const bytes = gzipSync(JSON.stringify({ checksum: digest(JSON.stringify(manifest)), manifest, objects }));
  return { bytes, manifest };
}

export function verifyArchive(bytes: Buffer): Archive {
  const parsed = envelope.parse(JSON.parse(gunzipSync(bytes, { maxOutputLength: maximum }).toString('utf8')));
  if (digest(JSON.stringify(parsed.manifest)) !== parsed.checksum) throw new Error('The archive manifest failed its checksum.');
  const ids = parsed.manifest.books.map(b => b.id);
  if (new Set(ids).size !== ids.length || (parsed.manifest.series && JSON.stringify(ids) !== JSON.stringify(parsed.manifest.series.volumes))) throw new Error('Invalid book or volume identities.');
  const used = new Set<string>();
  for (const book of parsed.manifest.books) {
    const names = new Set<string>();
    for (const [file, hash] of Object.entries(book.files)) {
      if (!included(file, parsed.manifest.audio, parsed.manifest.media) || names.has(file.toLowerCase())) throw new Error('An archive file has an invalid or duplicate name.');
      names.add(file.toLowerCase()); used.add(hash);
    }
    if (!book.files['book.yaml']) throw new Error('Missing book manifest.');
  }
  for (const hash of used) {
    const encoded = parsed.objects[hash];
    if (encoded === undefined || digest(Buffer.from(encoded, 'base64')) !== hash) throw new Error('A saved file failed its checksum.');
  }
  if (used.size !== Object.keys(parsed.objects).length) throw new Error('The archive contains unreferenced objects.');
  for (const b of parsed.manifest.books) {
    const book = Book.parse(fromYaml(Buffer.from(parsed.objects[b.files['book.yaml']], 'base64').toString('utf8')));
    if (book.book_id !== b.id) throw new Error('Archived book identity does not match its files.');
  }
  return parsed;
}

export async function restoreArchive(library: BookLibrary, bytes: Buffer) {
  const { manifest, objects } = verifyArchive(bytes);
  library.checkRestore(manifest);
  const root = path.join(library.home, 'Books', 'Restored');
  fs.mkdirSync(root, { recursive: true });
  const batch = randomUUID(), stage = fs.mkdtempSync(path.join(root, '.staging-')), final = path.join(root, batch);
  try {
    for (const book of manifest.books) {
      const dir = path.join(stage, book.id);
      for (const [rel, hash] of Object.entries(book.files)) {
        const filename = path.join(dir, rel);
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename, Buffer.from(objects[hash], 'base64'), { flag: 'wx' });
      }
      const store = GraphStore.open(dir, { noIndex: true });
      try {
        const damaged = checkSavedRevisions(dir);
        if (damaged.length) throw new Error('A saved passage failed verification: ' + damaged[0].revision);
        verifyAttachmentSources(store);
        const registry=artworkCatalog(dir),marker=path.join(dir,'assets','omitted-artwork.json');
        const omitted=new Set<string>(fs.existsSync(marker) ? z.array(objectId).parse(JSON.parse(fs.readFileSync(marker,'utf8'))) : []);
        for(const asset of registry.assets)for(const v of asset.versions) {
          if(v.available)artworkBytes(dir,v.id);
          else if(manifest.media===false)omitted.add(v.hash);
          else if(!omitted.has(v.hash))throw new Error('An archived artwork image is missing for '+asset.title+'.');
        }
        if(manifest.media===false && omitted.size) {
          fs.mkdirSync(path.dirname(marker),{recursive:true});
          fs.writeFileSync(marker,JSON.stringify([...omitted])+'\n');
        }
        await store.repo.init();
        store.repo.ensureIgnored(['audio/']);
        await store.checkpoint('Restored from ' + manifest.name);
      } finally { store.close(); }
    }
    fs.writeFileSync(path.join(stage, '.pending-library.json'), JSON.stringify(manifest));
    fs.renameSync(stage, final);
    library.attachRestore(final, manifest);
    fs.rmSync(path.join(final, '.pending-library.json'), { force: true });
    return manifest.books.map(b => b.id);
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

// A complete directory appears atomically. Resume its registry transaction after an interruption.
export function resumeArchives(library: BookLibrary) {
  const root = path.join(library.home, 'Books', 'Restored');
  if (!fs.existsSync(root)) return;
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory() || !z.uuid().safeParse(d.name).success) continue;
    const folder = path.join(root, d.name), receipt = path.join(folder, '.pending-library.json');
    if (!fs.existsSync(receipt)) continue;
    try {
      const manifest = manifestSchema.parse(JSON.parse(fs.readFileSync(receipt, 'utf8')));
      library.attachRestore(folder, manifest);
      fs.rmSync(receipt, { force: true });
    } catch (error) {
      if (error instanceof ArchiveConflict) fs.renameSync(receipt, path.join(folder, '.conflicting-restore.json'));
      else throw error;
    }
  }
}

const pointInfo = z.object({ id: z.uuid(), created: z.iso.datetime(), name: z.string(), subject: z.uuid(), automatic: z.boolean(), size: z.number() });
export type RestorePoint = z.infer<typeof pointInfo>;
const backupFolder = (home: string) => path.join(home, '.quillgon', 'backups');
export function listRestorePoints(home: string, subject: string) {
  const folder = backupFolder(home);
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).filter(f => f.isDirectory() && z.uuid().safeParse(f.name).success).flatMap(f => {
    const file = path.join(folder, f.name, 'point.json');
    if (!fs.existsSync(file)) return [];
    const point = pointInfo.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    return point.id === f.name && point.subject === subject ? [point] : [];
  }).sort((a, b) => b.created.localeCompare(a.created));
}
export function pointBytes(home: string, id: string) {
  return fs.readFileSync(path.join(backupFolder(home), z.uuid().parse(id), 'book.qga'));
}
export function saveRestorePoint(library: BookLibrary, selection: { book?: string; series?: string }, name: string, audio = false, automatic = false, media = true) {
  const subject = z.uuid().parse(selection.series ?? selection.book);
  const { bytes, manifest } = createArchive(library, selection, name, audio, media);
  const folder = backupFolder(library.home), id = randomUUID();
  const point: RestorePoint = { id, subject, created: manifest.created, name, automatic, size: bytes.length };
  fs.mkdirSync(folder, { recursive: true });
  const temp = fs.mkdtempSync(path.join(folder, '.saving-'));
  try {
    fs.writeFileSync(path.join(temp, 'book.qga'), bytes);
    fs.writeFileSync(path.join(temp, 'point.json'), JSON.stringify(point));
    fs.renameSync(temp, path.join(folder, id));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  if (automatic) for (const old of listRestorePoints(library.home, subject).filter(p => p.automatic).slice(5)) {
    fs.rmSync(path.join(folder, z.uuid().parse(old.id)), { recursive: true, force: true });
  }
  return point;
}

export function checkSavedRevisions(dir: string) {
  const accepted = approvedEdition(dir).accepted;
  const timelineFile = path.join(dir, 'timeline.yaml');
  const timeline = fs.existsSync(timelineFile) ? Timeline.safeParse(fromYaml(fs.readFileSync(timelineFile, 'utf8'))) : null;
  const cited = timeline?.success ? timeline.data.events.flatMap(e => e.placement?.evidence ? [e.placement.evidence] : []) : [];
  const claimsFile = path.join(dir, 'canon', 'claims.yaml');
  if (fs.existsSync(claimsFile)) {
    const ledger = ClaimLedger.parse(fromYaml(fs.readFileSync(claimsFile, 'utf8')));
    cited.push(...ledger.claims.map(c => c.evidence));
  }
  const characters = path.join(dir, 'characters');
  for (const character of fs.existsSync(characters) ? fs.readdirSync(characters, { withFileTypes: true }) : []) {
    if (!character.isDirectory()) continue;
    const file = path.join(characters, character.name, 'development.yaml');
    if (!fs.existsSync(file)) continue;
    const history = ProfileHistory.parse(fromYaml(fs.readFileSync(file, 'utf8')));
    for (const [scene, change] of Object.entries(history))
      for (const anchor of Object.values(change.evidence ?? {})) if (anchor) cited.push({ scene, revision: anchor.revision });
  }
  const editions = path.join(dir, 'edition', 'editions');
  for (const file of fs.existsSync(editions) ? fs.readdirSync(editions) : []) {
    if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
    const historic = approvedEdition(dir, file.slice(0, -5));
    for (const [scene, receipt] of Object.entries(historic.accepted)) cited.push({ scene, revision: receipt.revision });
  }
  const folder = path.join(dir, 'edition', 'revisions');
  const hashes = new Set([...Object.values(accepted).map(r => r.revision), ...cited.map(c => c.revision),
    ...(fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => /^[a-f0-9]{64}\.json$/.test(f)).map(f => f.slice(0, -5)) : [])]);
  return [...hashes].flatMap(revision => {
    try { readApprovedRevision(dir, revision); return []; }
    catch { return [{ revision, scene: Object.keys(accepted).find(id => accepted[id].revision === revision) ?? cited.find(c => c.revision === revision)?.scene ?? null }]; }
  });
}

const repairKind = z.enum(['approved','source','original']);
type RepairKind = z.infer<typeof repairKind>;
function repairPath(revision: string, kind: RepairKind) {
  const id = objectId.parse(revision);
  switch (repairKind.parse(kind)) {
    case 'approved': return 'edition/revisions/' + id + '.json';
    case 'source': return 'sources/revisions/' + id + '.json';
    case 'original': return 'sources/objects/' + id;
  }
}
function evidenceDigest(bytes: Buffer, kind: RepairKind) {
  return digest(kind === 'original' ? bytes : canonical(JSON.parse(bytes.toString('utf8'))));
}
export function checkSavedSources(dir: string) {
  const refs = new Map<string,{ revision: string;kind: RepairKind;scene: string }>();
  const add = (kind: RepairKind, revision: string, label: string) => {
    if (objectId.safeParse(revision).success) refs.set(kind + revision,{ kind,revision,scene:label });
  };
  for (const [folder,kind] of [['sources/revisions','source'],['sources/objects','original']] as const) {
    const base = path.join(dir,folder);
    for (const name of fs.existsSync(base) ? fs.readdirSync(base) : []) add(kind,name.replace(/\.json$/,''),kind === 'source' ? 'Saved text' : 'Original source');
  }
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return;
    const obj = value as Record<string,unknown>;
    if (obj.storage === 'source' && typeof obj.revision === 'string') add('source',obj.revision,'Saved text · ' + String(obj.key));
    if (typeof obj.object === 'string' && typeof obj.filename === 'string' && obj.citation) add('original',obj.object,obj.filename);
    for (const child of Object.values(obj)) visit(child);
  }
  function scan(folder: string) {
    if (!fs.existsSync(folder)) return;
    for (const e of fs.readdirSync(folder,{withFileTypes:true})) {
      const f = path.join(folder,e.name);
      if (e.isDirectory() && !['objects','revisions','drafts','calls'].includes(e.name)) scan(f);
      else if (e.isFile() && e.name.endsWith('.json')) {
        let record: unknown;
        try { record = JSON.parse(fs.readFileSync(f,'utf8')); } catch { continue; }
        visit(record);
      }
    }
  }
  for (const folder of ['sources','canon','operations','runs','series','reports']) scan(path.join(dir,folder));
  return [...refs.values()].filter(r => {
    try { return evidenceDigest(fs.readFileSync(path.join(dir,repairPath(r.revision,r.kind))),r.kind) !== r.revision; }
    catch { return true; }
  });
}
export function repairRevision(library: BookLibrary, book: string, point: string, revision: string, kind: RepairKind = 'approved') {
  const rel = repairPath(revision,kind);
  const archive = verifyArchive(pointBytes(library.home, point));
  const archivedBook = archive.manifest.books.find(b => b.id === book);
  const hash = archivedBook?.files[rel];
  if (!hash) throw new Error('This restore point does not contain that revision of this book.');
  const dir = library.book(book).dir;
  const body = Buffer.from(archive.objects[hash], 'base64');
  if (evidenceDigest(body,kind) !== revision) throw new Error('The backup contains a damaged copy of the revision.');
  const target = path.join(dir, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = target + '.repair-' + randomUUID();
  try { fs.writeFileSync(temporary, body, { flag: 'wx' }); fs.renameSync(temporary, target); }
  finally { fs.rmSync(temporary, { force: true }); }
  if (kind === 'approved') readApprovedRevision(dir, revision);
}
