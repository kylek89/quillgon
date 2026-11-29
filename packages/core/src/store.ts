import { narrationImpact } from './editorial.js';
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { pinApprovedPassage } from './edition.js';
import { applyFileTransaction, currentFile, recoverFileTransactions, type FileChange } from './file-transaction.js';
import { draftRevision, recordSceneVersion, sceneIdentity, type SceneIdentity } from './scene-versions.js';
import { changedProfileReviews } from './character-profiles.js';
import { ProfileHistory } from './character-fields.js';
import type { AuthorshipKind } from './authorship.js';
import path from 'node:path';
import {
  Book,
  FactGlossary,
  Locations,
  Obligation,
  StyleSheet,
  IdeaBoard,
  Notebook,
  Questions,
  ResearchLibrary,
  ResearchRun,
  SceneNotes,
  Session,
  Story,
  CharacterBio,
  CharacterState,
  CharacterVoice,
  ClaimLedger,
  Intent,
  PlotPoint,
  ProseMeta,
  SceneCard,
  SceneFacts,
  Structure,
  Thread,
  Timeline,
} from './schemas/index.js';
import {
  type CharacterEntry,
  loadProject,
  parsers,
  parseOrThrow,
  paths,
  sceneOrder,
  scenePlaces,
  serialise,
  stateAt,
  stateBefore,
  validateReferences,
  type Issue,
  type Project,
  type ProseFile,
} from './project.js';
import { ProjectIndex } from './index-db.js';
import { DirtyTreeError, Repo } from './git.js';
import { cardHash, proseHash, projectSync, sceneSync } from './sync.js';
import { parseBannedPatterns } from './style.js';
import { fromYaml, hashValue, timestamp, toYaml, wordCount } from './util.js';

const UPLOAD_NAME = /^[a-z0-9][a-z0-9-]{0,80}\.(md|txt)$/;
const MAX_UPLOAD = 2_000_000;

export interface OpenOptions {
  /** Use an in-memory index instead of .engine/index.sqlite (tests). */
  memoryIndex?: boolean;
  /** Skip the index entirely (validation-only commands). */
  noIndex?: boolean;
}

/**
 * The graph store is the only thing that writes to the manuscript repo.
 * Agents return structured results; the store validates and writes them,
 * keeps the derived index current, and commits.
 */
export class GraphStore {
  project!: Project;
  issues: Issue[] = [];
  private fileIssues: Issue[] = [];
  index: ProjectIndex | null = null;
  readonly repo: Repo;
  /** Files written since they were last committed, with the write sequence of the latest write. */
  private dirty = new Map<string, number>();
  private writeSeq = 0;
  private listeners = new Set<(e: StoreEvent) => void>();

  private constructor(readonly dir: string, private opts: OpenOptions) {
    this.repo = new Repo(dir);
  }

  static open(dir: string, opts: OpenOptions = {}): GraphStore {
    const s = new GraphStore(path.resolve(dir), opts);
    recoverFileTransactions(s.dir);
    s.reload();
    // Checkpoints stage the whole tree, so the index (and a life story's recordings) must be
    // ignored even in an older repo.
    if (s.repo.isRepo()) s.repo.ensureIgnored(s.ignoredExtra());
    return s;
  }

  /** What else this book keeps out of git: a life story's recordings. */
  ignoredExtra(): string[] {
    return this.project.book.kind === 'novel' ? [] : ['audio/'];
  }

  /** Re-read every file from disk and rebuild the index. */
  reload() {
    const { project, issues } = loadProject(this.dir);
    this.project = project;
    this.issues = issues;
    const refIssues = new Set(validateReferences(project).map((i) => `${i.file}|${i.path}|${i.message}`));
    this.fileIssues = issues.filter((i) => !refIssues.has(`${i.file}|${i.path}|${i.message}`));
    if (!this.opts.noIndex) {
      if (!this.index) this.index = this.opts.memoryIndex ? new ProjectIndex(':memory:') : ProjectIndex.forProject(this.dir);
      this.index.rebuild(project);
    }
    this.emit({ type: 'reloaded' });
  }

  close() {
    this.index?.close();
    this.index = null;
  }

  on(fn: (e: StoreEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: StoreEvent) {
    for (const fn of this.listeners) fn(e);
  }

  // --------------------------------------------------------------- reads

  get book() {
    return this.project.book;
  }
  order(): string[] {
    return sceneOrder(this.project);
  }
  places() {
    return scenePlaces(this.project);
  }
  scene(id: string) {
    const s = this.project.scenes.get(id);
    if (!s) throw new Error(`unknown scene "${id}"`);
    return s;
  }
  stateAt(character: string, scene: string) {
    return stateAt(this.project, character, scene);
  }
  stateBefore(character: string, scene: string) {
    return stateBefore(this.project, character, scene);
  }
  sync() {
    return projectSync(this.project);
  }
  sceneSync(id: string) {
    return sceneSync(this.scene(id));
  }
  errors() {
    return this.issues.filter((i) => i.severity === 'error');
  }

  // --------------------------------------------------------------- low-level write

  private write(rel: string, text: string, atomic = false) {
    const abs = path.join(this.dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    if (atomic) {
      const temporary = abs + '.' + randomUUID() + '.tmp';
      try {
        fs.writeFileSync(temporary, text, { flag: 'wx' });
        fs.renameSync(temporary, abs);
      } finally {
        fs.rmSync(temporary, { force: true });
      }
    } else fs.writeFileSync(abs, text);
    this.dirty.set(rel, ++this.writeSeq);
  }

  private remove(rel: string) {
    const abs = path.join(this.dir, rel);
    if (fs.existsSync(abs)) fs.rmSync(abs, { recursive: true, force: true });
    this.dirty.set(rel, ++this.writeSeq);
  }

  private after(entity: string) {
    // File-level problems persist until that file is rewritten; reference problems are recomputed.
    for (const rel of this.dirty.keys()) this.fileIssues = this.fileIssues.filter((i) => i.file !== rel);
    this.issues = [...this.fileIssues, ...validateReferences(this.project)];
    this.index?.update(this.project);
    this.emit({ type: 'changed', entity });
  }

  // --------------------------------------------------------------- entity writes

  saveBook(value: unknown, options: { newFork?: boolean } = {}) {
    const book = parseOrThrow(Book, value, paths.book);
    const existing = this.project.book;
    if (existing.book_id && !options.newFork) {
      if (book.book_id && book.book_id !== existing.book_id) throw new Error('Book identity can only change when creating a fork.');
      book.book_id = existing.book_id;
      if (existing.forked_from) book.forked_from = existing.forked_from;
    }
    const impact=narrationImpact(this,existing,book);
    if (impact) {
      applyFileTransaction(this.dir,[{file:paths.book,before:currentFile(this.dir,paths.book),after:toYaml(book)},impact]);
      this.dirty.set(paths.book,++this.writeSeq);this.dirty.set(impact.file,++this.writeSeq);
    } else this.write(paths.book, toYaml(book));
    this.project.book = book;
    this.after('book');
    return book;
  }

  updateBook(patch: Partial<Book>) {
    return this.saveBook({ ...this.project.book, ...patch });
  }

  saveIntent(value: unknown) {
    const intent = parseOrThrow(Intent, value, paths.intent);
    this.write(paths.intent, serialise.intent(intent));
    this.project.intent = intent;
    this.after('intent');
    return intent;
  }

  savePlotPoint(value: unknown) {
    const pp = parseOrThrow(PlotPoint, value, 'plot-points/?.yaml');
    this.write(paths.plotPoint(pp.id), toYaml(pp));
    this.project.plotPoints.set(pp.id, pp);
    this.after(`plot:${pp.id}`);
    return pp;
  }

  deletePlotPoint(id: string) {
    this.remove(paths.plotPoint(id));
    this.project.plotPoints.delete(id);
    this.after(`plot:${id}`);
  }

  saveThread(value: unknown) {
    const t = parseOrThrow(Thread, value, 'threads/?.yaml');
    this.write(paths.thread(t.id), toYaml(t));
    this.project.threads.set(t.id, t);
    this.after(`thread:${t.id}`);
    return t;
  }

  deleteThread(id: string) {
    this.remove(paths.thread(id));
    this.project.threads.delete(id);
    this.after(`thread:${id}`);
  }

  saveObligation(value: unknown) {
    const o = parseOrThrow(Obligation, value, 'obligations/?.yaml');
    this.write(paths.obligation(o.id), toYaml(o));
    this.project.obligations.set(o.id, o);
    this.after(`obligation:${o.id}`);
    return o;
  }

  deleteObligation(id: string) {
    this.remove(paths.obligation(id));
    this.project.obligations.delete(id);
    for (const s of this.project.scenes.values()) {
      if (s.card.sets_up.includes(id) || s.card.pays_off.includes(id))
        this.saveCard({ ...s.card, sets_up: s.card.sets_up.filter((x) => x !== id), pays_off: s.card.pays_off.filter((x) => x !== id) });
    }
    this.after(`obligation:${id}`);
  }

  saveCharacter(value: { bio: unknown; voice?: unknown; state?: unknown }) {
    const bio = parseOrThrow(CharacterBio, value.bio, 'characters/?/bio.md');
    const prev = this.project.characters.get(bio.id);
    const voice = parseOrThrow(CharacterVoice, value.voice ?? prev?.voice ?? {}, paths.voice(bio.id));
    const state = parseOrThrow(CharacterState, value.state ?? prev?.state ?? {}, paths.state(bio.id));
    const next = { id:bio.id, bio, voice, state, development:prev?.development ?? {}, reviews:prev?.reviews };
    this.saveProfileChange(next, [[paths.bio(bio.id), serialise.bio(bio)], [paths.voice(bio.id), serialise.voice(voice)], [paths.state(bio.id), toYaml(state)]]);
    return next;
  }

  saveCharacterDevelopment(id: string, input: unknown) {
    const character = this.project.characters.get(id);
    if (!character) throw new Error('Unknown character ' + id);
    const development = ProfileHistory.parse(input);
    this.saveProfileChange({ ...character, development }, [[paths.development(id), toYaml(development)]]);
  }

  private saveProfileChange(next: CharacterEntry, entries: [string,string][]) {
    const reviews = changedProfileReviews(this.project, next);
    if (hashValue(reviews) !== hashValue(next.reviews ?? {})) entries.push([paths.profileReviews(next.id),toYaml(reviews)]);
    const files = entries.map(([file,after]) => ({ file, before:currentFile(this.dir,file), after })).filter(f => f.before !== f.after);
    if (files.length) applyFileTransaction(this.dir,files);
    for (const {file} of files) this.dirty.set(file,++this.writeSeq);
    next.reviews = reviews;
    this.project.characters.set(next.id,next);
    this.after('character:' + next.id);
  }

  profileReviewFiles(id: string) {
    const file = paths.profileReviews(id);
    return this.dirty.has(file) ? [file] : [];
  }

  sceneProfileReview(id: string) {
    const entry = this.scene(id);
    if (!entry.prose?.body) return null;
    const cast = [...new Set([entry.card.pov,...entry.card.characters])];
    const pending = cast.flatMap(person => {
      const character = this.project.characters.get(person), review = character?.reviews?.[id];
      return character && review ? [{id:person,name:character.bio.name,review}] : [];
    });
    return pending.length ? {
      characters:pending.map(({id,name}) => ({id,name})),
      basis:hashValue([pending,cardHash(entry.card),proseHash(entry.prose.body)]),
    } : null;
  }

  async acknowledgeProfileReview(scene: string, basis: string) {
    const review = this.sceneProfileReview(scene);
    if (!review || review.basis !== basis) throw new Error('The passage or character changed. Reopen the review.');
    const changes = review.characters.map(({id}) => {
      const character = this.project.characters.get(id)!;
      const reviews = { ...character.reviews };
      delete reviews[scene];
      const file = paths.profileReviews(id);
      return { character, reviews, change:{file, before:currentFile(this.dir,file), after:toYaml(reviews)} };
    });
    applyFileTransaction(this.dir, changes.map(c => c.change));
    for (const {character,reviews,change} of changes) {
      character.reviews = reviews;
      this.dirty.set(change.file,++this.writeSeq);
    }
    this.after('scene:' + scene);
    await this.commit('Reviewed character direction in ' + scene,{files:changes.map(c => c.change.file)});
  }

  saveCharacterState(id: string, value: unknown) {
    const ch = this.project.characters.get(id);
    if (!ch) throw new Error(`unknown character "${id}"`);
    const state = parseOrThrow(CharacterState, value, paths.state(id));
    this.write(paths.state(id), toYaml(state));
    ch.state = state;
    this.after(`character:${id}`);
    return state;
  }

  saveStructure(value: unknown) {
    const st = parseOrThrow(Structure, value, paths.structure);
    this.write(paths.structure, toYaml(st));
    this.project.structure = st;
    this.after('structure');
    return st;
  }

  saveTimeline(value: unknown) {
    const tl = parseOrThrow(Timeline, value, paths.timeline);
    tl.events.sort((a, b) => a.when.localeCompare(b.when));
    this.write(paths.timeline, toYaml(tl));
    this.project.timeline = tl;
    this.after('timeline');
    return tl;
  }

  saveFactGlossary(value: unknown) {
    const g = parseOrThrow(FactGlossary, value, paths.factGlossary);
    this.write(paths.factGlossary, toYaml(g));
    this.project.factGlossary = g;
    this.after('facts');
    return g;
  }

  saveClaims(value: unknown) {
    const ledger = parseOrThrow(ClaimLedger, value, paths.claims);
    this.write(paths.claims, toYaml(ledger), true);
    this.project.claims = ledger.claims;
    this.after('claims');
  }

  /** Add facts that don't exist yet; existing ids are left alone. */
  addFacts(facts: { id: string; statement: string }[]) {
    const g = structuredClone(this.project.factGlossary);
    let added = 0;
    for (const f of facts) if (!g.facts.some((x) => x.id === f.id)) (g.facts.push(f), added++);
    if (added) this.saveFactGlossary(g);
  }

  saveLocations(value: unknown) {
    const l = parseOrThrow(Locations, value, paths.locations);
    this.write(paths.locations, toYaml(l));
    this.project.locations = l;
    this.after('locations');
    return l;
  }

  addLocations(locs: { id: string; name: string; description?: string }[]) {
    const l = structuredClone(this.project.locations);
    let added = 0;
    for (const x of locs)
      if (!l.locations.some((y) => y.id === x.id)) (l.locations.push({ id: x.id, name: x.name, description: x.description ?? '', near: [] }), added++);
    if (added) this.saveLocations(l);
  }

  saveIdea(value: unknown) {
    const idea = parseOrThrow(IdeaBoard, value, paths.idea);
    this.write(paths.idea, toYaml(idea));
    this.project.idea = idea;
    this.after('idea');
    return idea;
  }

  saveStyleSheet(value: unknown) {
    const sheet = parseOrThrow(StyleSheet, value, paths.styleSheet);
    this.write(paths.styleSheet, toYaml(sheet));
    this.project.style.sheet = sheet;
    this.after('style');
    return sheet;
  }

  saveStyle(value: { samples?: string; banned?: string }) {
    if (value.banned !== undefined) {
      const banned = parseBannedPatterns(value.banned);
      this.write(paths.banned, value.banned);
      this.project.style.banned = banned;
      this.project.style.bannedRaw = value.banned;
    }
    if (value.samples !== undefined) {
      this.write(paths.samples, value.samples);
      this.project.style.samples = value.samples;
    }
    this.after('style');
  }

  /**
   * Save a scene card. If the prose was in sync and `adoptIntoProse` is set (the card was
   * changed to match the prose, e.g. by extraction), the prose is re-stamped as generated
   * from the new card; otherwise the scene becomes card_ahead.
   */
  saveCard(value: unknown, opts: { adoptIntoProse?: boolean } = {}) {
    const card = parseOrThrow(SceneCard, value, 'scenes/?/card.yaml');
    const existing = this.project.scenes.get(card.id);
    if (existing && existing.card.id !== existing.id) throw new Error('Separate this copied scene before editing its card.');
    if (existing?.prose && existing.card.title !== card.title && this.book.book_id) {
      this.keepVersion(card.id, { title: existing.card.title, passage: existing.prose.body }, { title: card.title, passage: existing.prose.body });
    }
    this.write(paths.card(card.id), toYaml(card));
    const entry = existing ?? { id: card.id, card, prose: null, facts: null };
    entry.card = card;
    this.project.scenes.set(card.id, entry);
    if (opts.adoptIntoProse && entry.prose) {
      entry.prose.meta.generated_from = cardHash(card);
      this.write(paths.prose(card.id), serialise.prose(entry.prose));
    }
    this.after(`scene:${card.id}`);
    return entry;
  }

  /**
   * Save prose. `source` decides how hashes move:
   *  - 'generated': written from the current card; generated_from = card hash.
   *  - 'author': hand edit; hashes untouched so the scene shows prose_ahead until extracted.
   */
  saveProse(id: string, body: string, source: 'generated' | 'author', meta: Partial<ProseMeta> = {}) {
    const entry = this.scene(id);
    if (entry.card.id !== id) throw new Error('Separate this copied scene before editing its prose.');
    const prev = entry.prose?.meta ?? ProseMeta.parse({});
    const next: ProseFile = {
      meta: parseOrThrow(ProseMeta, { ...prev, ...meta, word_count: wordCount(body) }, paths.prose(id)),
      body: body.trim(),
    };
    if (source === 'generated') next.meta.generated_from = cardHash(entry.card);
    if (this.book.book_id) this.keepVersion(id, entry.prose ? { title: entry.card.title, passage: entry.prose.body } : null, { title: entry.card.title, passage: next.body },
      undefined,source === 'generated' && entry.prose?.body ? 'revised' : source);
    entry.prose = next;
    this.write(paths.prose(id), serialise.prose(next));
    this.after(`scene:${id}`);
    return entry;
  }

  /** Prepare the same working draft and immutable versions as an author edit for a grouped decision. */
  planProseEdit(id: string, body: string, by: AuthorshipKind = 'author'): FileChange[] {
    const entry = this.scene(id);
    if (entry.card.id !== id || !entry.prose) throw new Error('Choose an independently identified working passage.');
    const files: FileChange[] = [];
    const write = (file: string, after: string) => {
      const before = currentFile(this.dir, file);
      if (before !== after && !files.some(c => c.file === file)) files.push({ file, before, after });
    };
    const next = { meta: ProseMeta.parse({ ...entry.prose.meta, status: 'draft', word_count: wordCount(body) }), body: body.trim() };
    const raw = currentFile(this.dir, paths.prose(id));
    if (raw === null || parsers.prose(raw).body !== entry.prose.body) throw new Error('The source changed before preparing the reviewed passage.');
    recordSceneVersion(this.dir, id, { title: entry.card.title, passage: entry.prose.body }, { title: entry.card.title, passage: next.body }, write,undefined,by);
    files.push({ file: paths.prose(id), before: raw, after: serialise.prose(next) });
    return files;
  }

  /** Record that the prose has been read back into the graph. */
  markExtracted(id: string, facts: unknown) {
    const entry = this.scene(id);
    if (!entry.prose) throw new Error(`scene "${id}" has no prose to extract from`);
    const ph = proseHash(entry.prose.body);
    const f = parseOrThrow(SceneFacts, { ...(facts as object), extracted_from: ph }, paths.facts(id));
    entry.facts = f;
    entry.prose.meta.last_extracted = ph;
    this.write(paths.facts(id), toYaml(f));
    this.write(paths.prose(id), serialise.prose(entry.prose));
    this.after(`scene:${id}`);
    return f;
  }

  /** Accept the current card+prose pair as reconciled (author says: these agree). */
  markInSync(id: string) {
    const entry = this.scene(id);
    if (!entry.prose) return;
    entry.prose.meta.generated_from = cardHash(entry.card);
    entry.prose.meta.last_extracted = proseHash(entry.prose.body);
    this.write(paths.prose(id), serialise.prose(entry.prose));
    this.after(`scene:${id}`);
  }

  setSceneStatus(id: string, patch: { status?: SceneCard['status']; lock?: SceneCard['lock'] }) {
    const entry = this.scene(id);
    if (entry.card.id !== id) throw new Error('Separate this copied scene before changing its status.');
    const card = { ...entry.card, ...patch };
    if (patch.status === 'approved' && entry.prose?.body.trim() && this.places().has(id)) {
      if (this.book.book_id) this.ensureSceneVersion(id);
      pinApprovedPassage(this.project, id, (file, body) => this.write(file, body, true));
    }
    this.saveCard(card);
    if (entry.prose && patch.status) {
      entry.prose.meta.status = patch.status;
      this.write(paths.prose(id), serialise.prose(entry.prose));
    }
  }

  private keepVersion(id: string, prior: { title: string; passage: string } | null, current: { title: string; passage: string },
    creation?: { role: 'copy' | 'import'; parent?: SceneIdentity['parent']; importName?: string; sourceHash?: string }, by?: AuthorshipKind) {
    return recordSceneVersion(this.dir, id, prior, current, (rel, text) => this.write(rel, text, true), creation,by);
  }

  ensureSceneVersion(id: string) {
    const entry = this.scene(id);
    if (entry.card.id !== id) throw new Error('Separate this copy to assign it an independent identity.');
    return this.keepVersion(id, null, { title: entry.card.title, passage: entry.prose?.body ?? '' });
  }

  copyScene(id: string, title: string, place: boolean) {
    if (!title.trim() || title.length > 300) throw new Error('Give the independent scene a title of 1 to 300 characters.');
    const selected = this.scene(id), metadata = sceneIdentity(this.dir, id);
    const originalId = metadata?.folder ?? selected.card.id;
    const legacy = selected.card.id !== id || (metadata !== null && metadata.folder !== id);
    const original = legacy && metadata ? metadata : this.project.scenes.has(originalId) ? this.ensureSceneVersion(originalId) : null;
    const target = legacy ? id : 'copy-' + randomUUID();
    const body = selected.prose?.body ?? '';
    const parentRevision = original && (legacy && !metadata
      ? original.history.findLast(rev => draftRevision(this.dir, original.file, rev).passage === body.replace(/\r\n/g, '\n'))
      : original.working);
    const parent = original && parentRevision ? { file: original.file, revision: parentRevision } : undefined;
    const card = { ...structuredClone(selected.card), id: target, title: title.trim(), status: 'draft' as const, lock: 'none' as const };
    // A byte-copied folder can contain notes and other author files. Retain the folder and give only its copy a new identity.
    if (legacy) {
      this.write(paths.card(target), toYaml(card), true);
      selected.card = card;
    }
    this.keepVersion(target, null, { title: card.title, passage: body }, { role: 'copy', parent });
    this.saveCard(card);
    if (selected.prose) this.saveProse(target, body, 'author', { status: 'draft' });
    if (place && !this.places().has(target)) {
      const structure = structuredClone(this.project.structure);
      const chapter = structure.acts.flatMap(a => a.chapters).find(c => c.scenes.includes(originalId));
      if (chapter) { chapter.scenes.splice(chapter.scenes.indexOf(originalId) + 1, 0, target); this.saveStructure(structure); }
    }
    this.fileIssues = this.fileIssues.filter(i => i.file !== paths.card(target) || i.path !== 'id');
    this.after('scene:' + target);
    return target;
  }

  importScene(id: string, filename: string, bytes: Buffer) {
    const scene = this.scene(id);
    if (scene.card.id !== id || scene.prose?.body.trim() || sceneIdentity(this.dir, id)) throw new Error('Choose an empty scene to receive an original import.');
    if (!/\.(txt|md|markdown)$/i.test(filename) || bytes.length > 8 * 1024 * 1024) throw new Error('Choose a text or Markdown file of up to 8 MiB.');
    const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!body.trim()) throw new Error('Choose a nonempty passage.');
    const sourceHash = createHash('sha256').update(bytes).digest('hex');
    const rel = 'sources/objects/' + sourceHash;
    fs.mkdirSync(path.join(this.dir, 'sources', 'objects'), { recursive: true });
    const object = path.join(this.dir, rel);
    if (!fs.existsSync(object)) { fs.writeFileSync(object, bytes, { flag: 'wx' }); this.dirty.set(rel, ++this.writeSeq); }
    this.keepVersion(id, null, { title: scene.card.title, passage: body }, { role: 'import', importName: path.basename(filename), sourceHash });
    this.saveProse(id, body, 'author');
  }

  /** Delete a scene. Returns the characters whose state had an entry for it. */
  deleteScene(id: string): string[] {
    const states: string[] = [];
    this.remove(`scenes/${id}`);
    this.project.scenes.delete(id);
    const st = structuredClone(this.project.structure);
    for (const a of st.acts) for (const c of a.chapters) c.scenes = c.scenes.filter((s) => s !== id);
    this.saveStructure(st);
    for (const ch of this.project.characters.values()) {
      if (ch.state[id]) {
        const { [id]: _gone, ...rest } = ch.state;
        this.saveCharacterState(ch.id, rest);
        states.push(ch.id);
      }
    }
    this.after(`scene:${id}`);
    return states;
  }

  // --------------------------------------------------------------- life stories

  saveStory(value: unknown) {
    const st = parseOrThrow(Story, value, 'stories/?.yaml');
    this.write(paths.story(st.id), toYaml(st));
    this.project.stories.set(st.id, st);
    this.after(`story:${st.id}`);
    return st;
  }

  deleteStory(id: string) {
    this.remove(paths.story(id));
    this.project.stories.delete(id);
    this.after(`story:${id}`);
  }

  saveSession(value: unknown) {
    const se = parseOrThrow(Session, value, 'sessions/?.yaml');
    this.write(paths.session(se.id), toYaml(se));
    this.project.sessions.set(se.id, se);
    this.after(`session:${se.id}`);
    return se;
  }

  saveQuestions(value: unknown) {
    const q = parseOrThrow(Questions, value, paths.questions);
    this.write(paths.questions, toYaml(q));
    this.project.questions = q;
    this.after('questions');
    return q;
  }

  saveNotebook(value: unknown) {
    const n = parseOrThrow(Notebook, value, paths.notebook);
    this.write(paths.notebook, toYaml(n));
    this.project.notebook = n;
    this.after('notebook');
    return n;
  }

  saveNotes(sceneId: string, value: unknown) {
    const entry = this.scene(sceneId);
    const notes = parseOrThrow(SceneNotes, value, paths.notes(sceneId));
    this.write(paths.notes(sceneId), toYaml(notes));
    entry.notes = notes;
    this.after(`scene:${sceneId}`);
    return notes;
  }

  /** The author's house rules for the line editor (style/humaniser.md). */
  readHumaniser(): string {
    const abs = path.join(this.dir, paths.humaniser);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
  }

  saveHumaniser(text: string) {
    this.write(paths.humaniser, text.trim() ? `${text.trim()}\n` : '');
    this.after('style');
  }

  saveResearch(value: unknown) {
    const lib = parseOrThrow(ResearchLibrary, value, paths.research);
    this.write(paths.research, toYaml(lib));
    this.project.research = lib;
    this.after('research');
    return lib;
  }

  saveResearchRun(value: unknown) {
    const run = parseOrThrow(ResearchRun, value, 'research/runs/?.yaml');
    this.write(paths.researchRun(run.id), toYaml(run));
    return run;
  }

  readResearchRun(id: string): ResearchRun | null {
    if (!/^[a-z0-9-]+$/.test(id)) return null;
    const abs = path.join(this.dir, paths.researchRun(id));
    if (!fs.existsSync(abs)) return null;
    const r = ResearchRun.safeParse(fromYaml(fs.readFileSync(abs, 'utf8')));
    return r.success ? r.data : null;
  }

  listResearchRuns(): ResearchRun[] {
    const dir = path.join(this.dir, 'research', 'runs');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.yaml'))
      .map((f) => this.readResearchRun(f.replace(/\.yaml$/, '')))
      .filter((r): r is ResearchRun => !!r)
      .sort((a, b) => b.started.localeCompare(a.started));
  }

  /** The author's own material, kept as text with the book (and committed: it is theirs). */
  saveUpload(file: string, text: string) {
    if (!UPLOAD_NAME.test(file)) throw new Error('Name the file with letters, numbers and hyphens, ending .md or .txt');
    if (Buffer.byteLength(text) > MAX_UPLOAD) throw new Error(`That file is over ${MAX_UPLOAD / 1_000_000} MB of text; split it into parts.`);
    this.write(paths.upload(file), text);
    return paths.upload(file);
  }

  readUpload(file: string): string | null {
    if (!UPLOAD_NAME.test(file)) return null;
    const abs = path.join(this.dir, paths.upload(file));
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  }

  deleteUpload(file: string) {
    if (!UPLOAD_NAME.test(file)) throw new Error('invalid file name');
    this.remove(paths.upload(file));
  }

  /** Keep a recording next to its session. Never committed (audio/ is git-ignored). */
  saveAudio(session: string, file: string, data: Uint8Array) {
    if (!/^[a-z0-9-]+$/.test(session) || !/^[a-z0-9-]+\.wav$/.test(file)) throw new Error('invalid recording name');
    const abs = path.join(this.dir, paths.audio(session, file));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data, { mode: 0o600 });
    return paths.audio(session, file);
  }

  readAudio(session: string, file: string): Buffer | null {
    if (!/^[a-z0-9-]+$/.test(session) || !/^[a-z0-9-]+\.wav$/.test(file)) return null;
    const abs = path.join(this.dir, paths.audio(session, file));
    return fs.existsSync(abs) ? fs.readFileSync(abs) : null;
  }

  // --------------------------------------------------------------- reports

  writeReport(name: string, content: string) {
    const rel = `${paths.reports}/${name}`;
    this.write(rel, content);
    return rel;
  }

  readReport(name: string): string | null {
    const abs = path.join(this.dir, paths.reports, name);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  }

  listReports(prefix = ''): string[] {
    const dir = path.join(this.dir, paths.reports);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.startsWith(prefix))
      .sort();
  }

  appendReport(name: string, line: string) {
    const abs = path.join(this.dir, paths.reports, name);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.appendFileSync(abs, line.endsWith('\n') ? line : line + '\n');
    this.dirty.set(`${paths.reports}/${name}`, ++this.writeSeq);
  }

  // --------------------------------------------------------------- git

  /**
   * Commit what the store has written (or just `files`), and nothing else. Edits made in
   * another editor, or files the author is still working on elsewhere, never ride along
   * in an unrelated commit, so reverting that commit cannot undo them.
   */
  async commit(message: string, opts: { files?: string[] } = {}): Promise<string | null> {
    if (!this.repo.isRepo()) return null;
    const files = new Set(opts.files ?? this.dirty.keys());
    if (opts.files) for (const rel of opts.files) {
      const match = /^scenes\/([a-z0-9-]+)(?:\/(?:card\.yaml|prose\.md))?$/.exec(rel);
      if (!match) continue;
      const identity = sceneIdentity(this.dir, match[1]);
      if (identity) for (const candidate of this.dirty.keys()) {
        if (candidate === 'scenes/' + match[1] + '/identity.json' || candidate.startsWith('edition/drafts/' + identity.file + '/')) files.add(candidate);
      }
    }
    const seq = this.writeSeq;
    const hash = await this.repo.commit(message, { files: [...files] });
    this.settle([...files], seq);
    if (hash) this.emit({ type: 'committed', hash, message });
    return hash;
  }

  /**
   * Commit everything in the working tree, including edits made outside the app (or
   * everything except `exclude`). For explicit checkpoints: a new book, before a revert.
   */
  async checkpoint(message: string, opts: { exclude?: string[] } = {}): Promise<string | null> {
    if (!this.repo.isRepo()) return null;
    const seq = this.writeSeq;
    const exclude = opts.exclude ?? [];
    const hash = await this.repo.commit(message, exclude.length ? { exclude } : {});
    const ex = new Set(exclude);
    this.settle([...this.dirty.keys()].filter((f) => !ex.has(f)), seq);
    if (hash) this.emit({ type: 'committed', hash, message });
    return hash;
  }

  /**
   * Revert commits (newest first) as one commit, after checkpointing pending work. An
   * autosave can land between the checkpoint and the revert; then checkpoint again.
   */
  async revertCommits(hashes: string[], message: string): Promise<string | null> {
    for (let attempt = 1; ; attempt++) {
      await this.checkpoint('Checkpoint before revert');
      try {
        return await this.repo.revertAll(hashes, message);
      } catch (e) {
        if (!(e instanceof DirtyTreeError) || attempt >= 3) throw e;
      }
    }
  }

  /** Forget files that are now committed, unless they were written again while committing. */
  private settle(files: string[], seq: number) {
    for (const f of files) if ((this.dirty.get(f) ?? Infinity) <= seq) this.dirty.delete(f);
  }

  hasUncommitted() {
    return this.dirty.size > 0;
  }

  /** A point in the write history; see writtenSince. */
  writeMark(): number {
    return this.writeSeq;
  }

  /** Uncommitted files written after a writeMark. */
  writtenSince(mark: number): string[] {
    return [...this.dirty].filter(([, seq]) => seq > mark).map(([f]) => f);
  }

  /** Files written and not yet committed. */
  uncommitted(): string[] {
    return [...this.dirty.keys()];
  }

  // --------------------------------------------------------------- prompts

  /** Save (or with null, remove) the book's override of an agent's prompt. */
  savePrompt(agent: string, text: string | null) {
    if (!/^[a-z][a-z-]*$/.test(agent)) throw new Error(`invalid agent name "${agent}"`);
    const rel = `prompts/${agent}.md`;
    if (text === null) this.remove(rel);
    else this.write(rel, text);
    this.emit({ type: 'changed', entity: `prompt:${agent}` });
  }

  stamp() {
    return timestamp();
  }
}

export type StoreEvent =
  | { type: 'reloaded' }
  | { type: 'changed'; entity: string }
  | { type: 'committed'; hash: string; message: string };
