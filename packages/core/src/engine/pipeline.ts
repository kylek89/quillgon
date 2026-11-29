import fs from 'node:fs';
import path from 'node:path';
import { startingAnswers } from '../agents/intent-questions.js';
import { atomicText } from '../file-transaction.js';
import { InterviewQuestion } from '../agents/contracts.js';
import type {
  AgentSuite,
  CardsInput,
  CardsOutput,
  InterviewOutput,
  StructureAlternative,
  StructureOutput,
} from '../agents/contracts.js';
import { chapterForecast, IntimacyForecast, Intent, isLifeBook, SceneCard, type PipelineStage } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { paths, sceneOrder } from '../project.js';
import { canGenerate, cardHash, sceneSync } from '../sync.js';
import { writingContext, revisionContext } from '../retrieval.js';
import { useProcedures } from '../procedures.js';
import { relevantFacts, unrevealedFacts, wordsPerScene } from '../scope.js';
import { fromYaml, hashValue, slugify } from '../util.js';
import { runStylePasses, type Progress, type StylePassReport } from './style-passes.js';
import { truthGuard } from './truth.js';
import { resolveObligationScenes } from '../obligations.js';
import { recordStyleReport } from '../style-report.js';
import { applyExtraction, runExtraction, type ExtractionResult } from './extraction.js';

/** Transient planner output awaiting the author's choice. Lives in .engine/ (not committed). */
export class Proposals {
  constructor(private dir: string) {}
  private file(name: string) {
    return path.join(this.dir, paths.engine, 'proposals', `${name}.json`);
  }
  get<T>(name: string): T | null {
    const f = this.file(name);
    return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as T) : null;
  }
  set(name: string, value: unknown) {
    const f = this.file(name);
    atomicText(f, JSON.stringify(value, null, 2));
  }
  delete(name: string) {
    fs.rmSync(this.file(name), { force: true });
  }
  list(): string[] {
    const d = path.join(this.dir, paths.engine, 'proposals');
    return fs.existsSync(d) ? fs.readdirSync(d).map((f) => f.replace(/\.json$/, '')) : [];
  }
}

export interface InterviewState {
  premise: string;
  answers: { question: string; answer: string }[];
  questions: string[];
  /** Older proposals store only the question text. */
  answerOptions?: InterviewQuestion[];
  usingStartingAnswers?: boolean;
  intent: InterviewOutput['intent'] | null;
  needs_decision: string[];
}

export interface WriteResult {
  scene: string;
  words: number;
  style: StylePassReport | null;
  extraction: ExtractionResult;
  needs_decision: string[];
}

const STAGES: PipelineStage[] = ['idea', 'intent', 'plot-points', 'structure', 'cards', 'prose', 'complete'];

/**
 * The generation pipeline. Five layers, top-down, each a gate the author passes:
 * intent → plot points → structure (3 alternatives) → scene cards (2 per chapter) → prose.
 * Nothing below a gate is generated until the gate is passed.
 */
export class Pipeline {
  readonly proposals: Proposals;
  constructor(
    readonly store: GraphStore,
    readonly agents: AgentSuite,
  ) {
    this.proposals = new Proposals(store.dir);
  }

  private get p() {
    return this.store.project;
  }

  private advance(stage: PipelineStage) {
    if (STAGES.indexOf(stage) > STAGES.indexOf(this.p.book.stage)) this.store.updateBook({ stage });
  }

  // ---------------------------------------------------------------- 1. intent

  private knownIntent() {
    // What the author already settled (talking the idea through, or an earlier intent) is
    // not asked again, and survives into the drafted intent if the interviewer leaves it out.
    const i = this.p.intent;
    return {
      ...(i.themes.length ? { themes: i.themes } : {}),
      ...(i.tone ? { tone: i.tone } : {}),
      ...(i.ending_type ? { ending_type: i.ending_type } : {}),
      ...(i.hard_rules.length ? { hard_rules: i.hard_rules } : {}),
    };
  }

  currentInterview(): InterviewState | null {
    const current = this.proposals.get<InterviewState>('interview');
    if (!current?.questions.length || current.answerOptions?.length) return current;
    return { ...current, usingStartingAnswers: true, answerOptions: current.questions.map(question => ({question, options:startingAnswers(question)})) };
  }

  async suggestInterviewAnswers(): Promise<InterviewState> {
    const current = this.proposals.get<InterviewState>('interview');
    if (!current?.questions.length || current.intent) throw new Error('Open an interview with unanswered questions.');
    if (current.answerOptions?.length) return current;
    const out = await this.agents.interview({ trope_preferences: this.p.idea.trope_preferences, premise: current.premise, answers: [], known: this.knownIntent(), existing_questions: current.questions });
    return this.saveInterviewOptions(current, out.questions);
  }

  saveInterviewOptions(expected: InterviewState, suggestions: InterviewQuestion[]): InterviewState {
    const current = this.proposals.get<InterviewState>('interview');
    if (!current || hashValue(current) !== hashValue(expected)) throw new Error('The interview changed. Reopen its questions before adding suggestions.');
    const options = suggestions.map(s => InterviewQuestion.parse(s));
    if (options.length !== current.questions.length || options.some((s,i) => s.question !== current.questions[i])) {
      throw new Error('The suggestions did not match the saved questions. Your interview is still available.');
    }
    const updated = { ...current, answerOptions: options };
    this.proposals.set('interview', updated);
    return updated;
  }

  async interview(premise: string, answers: { question: string; answer: string }[] = []): Promise<InterviewState> {
    const i = this.p.intent, known = this.knownIntent();
    const out = await this.agents.interview({ premise, answers, known, trope_preferences: this.p.idea.trope_preferences });
    const drafted = out.done && out.intent ? { ...out.intent } : null;
    if (drafted) for (const k of Object.keys(known) as (keyof typeof known)[]) if (!drafted[k]?.length) Object.assign(drafted, { [k]: known[k] });
    // The notes carry the synopsis, kept ideas and open questions from the idea stage.
    if (drafted && i.notes && !drafted.notes?.includes(i.notes)) drafted.notes = [i.notes, drafted.notes].filter(Boolean).join('\n\n');
    const state: InterviewState = {
      premise,
      answers,
      questions: out.done ? [] : out.questions.map(q => q.question),
      answerOptions: out.done ? [] : out.questions,
      intent: drafted,
      needs_decision: out.needs_decision,
    };
    this.proposals.set('interview', state);
    return state;
  }

  async approveIntent(intent: Partial<Intent>) {
    const saved = this.store.saveIntent({ ...Intent.parse({}), ...this.p.intent, ...intent, approved: true });
    this.proposals.delete('interview');
    this.advance('plot-points');
    await this.store.commit('Intent approved');
    return saved;
  }

  // ---------------------------------------------------------------- 2. plot points

  pinPlotPoint(pp: { id?: string; title?: string; description: string; position?: object; involves?: string[]; threads?: string[] }) {
    const id = pp.id ?? this.freeId('pp-' + slugify(pp.title || pp.description).slice(0, 30), (x) => this.p.plotPoints.has(x));
    return this.store.savePlotPoint({ ...pp, id, locked: true, proposed: false });
  }

  async proposePlotPoints(): Promise<{ created: string[]; needs_decision: string[] }> {
    const pinned = [...this.p.plotPoints.values()].filter((x) => !x.proposed);
    const cast = [...this.p.characters.values()].map((c) => ({ id: c.id, name: c.bio.name, role: c.bio.role }));
    const out = await this.agents.plotPoints({ intent: this.p.intent, pinned, cast, target_words: this.p.book.target_words });
    const created: string[] = [];
    for (const pp of out.plot_points) {
      if (pinned.some((x) => x.id === pp.id)) continue;
      const id = this.p.plotPoints.has(pp.id) ? this.freeId(pp.id, (x) => this.p.plotPoints.has(x)) : pp.id;
      // Planner may reference cast members that do not exist yet; keep only known or proposed ids.
      this.store.savePlotPoint({ ...pp, id, threads: [], involves: pp.involves, locked: false, proposed: true });
      created.push(id);
    }
    const existingCast = this.proposals.get<typeof out.cast>('cast') ?? [];
    this.proposals.set('cast', uniqBy([...existingCast, ...out.cast], (c) => c.id));
    return { created, needs_decision: out.needs_decision };
  }

  acceptPlotPoint(id: string, edits: object = {}) {
    const pp = this.p.plotPoints.get(id);
    if (!pp) throw new Error(`unknown plot point "${id}"`);
    return this.store.savePlotPoint({ ...pp, ...edits, proposed: false });
  }

  rejectPlotPoint(id: string) {
    this.store.deletePlotPoint(id);
  }

  async finishPlotPoints() {
    const pending = [...this.p.plotPoints.values()].filter((x) => x.proposed);
    if (pending.length) throw new Error(`accept or reject the ${pending.length} proposed plot point(s) first`);
    this.advance('structure');
    await this.store.commit('Plot points settled');
  }

  // ---------------------------------------------------------------- 3. structure

  async proposeStructures(opts: { more?: boolean } = {}): Promise<StructureOutput> {
    const previous = opts.more ? (this.proposals.get<StructureOutput>('structures')?.alternatives ?? []) : [];
    const cast = uniqBy(
      [...[...this.p.characters.values()].map((c) => ({ id: c.id, name: c.bio.name, role: c.bio.role })), ...(this.proposals.get<{ id: string; name: string; role: string }[]>('cast') ?? [])],
      (c) => c.id,
    );
    const out = await this.agents.structures({
      intent: this.p.intent,
      plot_points: [...this.p.plotPoints.values()],
      cast,
      encounter_settings: this.p.book.encounter_planner?.enabled ? this.p.book.encounter_planner : undefined,
      target_words: this.p.book.target_words,
      avoid: previous.map((a) => `${a.label}: ${a.rationale}`),
    });
    const merged: StructureOutput = { alternatives: [...previous, ...out.alternatives], needs_decision: out.needs_decision };
    this.proposals.set('structures', merged);
    this.proposals.delete('structure-critiques');
    return merged;
  }

  async pickStructure(index: number, overrides: Record<string, IntimacyForecast> = {}): Promise<StructureAlternative> {
    const alts = this.proposals.get<StructureOutput>('structures');
    const alt = alts?.alternatives[index];
    if (!alt) throw new Error(`no structure alternative #${index}`);
    const chapters = alt.acts.flatMap(a => a.chapters);
    for (const [id,value] of Object.entries(overrides)) {
      if (!chapters.some(c => c.id === id)) throw new Error('Unknown chapter forecast.');
      IntimacyForecast.parse(value);
    }
    for (const c of alt.characters) {
      const prev = this.p.characters.get(c.bio.id);
      const authored = Object.entries(prev?.bio ?? {}).filter(([, value]) =>
        Array.isArray(value) ? value.length > 0 : value !== undefined && value !== '');
      const bio = { ...c.bio, ...Object.fromEntries(authored) };
      const oldVoice = prev?.voice;
      const hasVoice = oldVoice && (oldVoice.speech_patterns.length || oldVoice.sample_lines.length || oldVoice.avoid.length || oldVoice.notes || oldVoice.style);
      this.store.saveCharacter({ bio, voice: hasVoice ? oldVoice : c.voice, state: prev?.state ?? {} });
    }
    for (const t of alt.threads) {
      this.store.saveThread({ ...t, setup_scene: null, payoff_scene: null, beats: [], status: 'planned' });
    }
    this.store.saveStructure({
      acts: alt.acts.map((a) => ({
        id: a.id,
        title: a.title,
        chapters: a.chapters.map((c) => ({ id: c.id, title: c.title, summary: c.summary, planned_scenes: c.scene_count, scenes: [], intimacy_forecast: overrides[c.id] })),
      })),
    });
    // Plot points may name cast members that only now exist; drop dangling ids.
    for (const pp of this.p.plotPoints.values()) {
      const involves = pp.involves.filter((c) => this.p.characters.has(c));
      const threads = pp.threads.filter((t) => this.p.threads.has(t));
      if (involves.length !== pp.involves.length || threads.length !== pp.threads.length) this.store.savePlotPoint({ ...pp, involves, threads });
    }
    this.proposals.delete('structures');
    this.proposals.delete('structure-critiques');
    this.proposals.delete('cast');
    this.advance('cards');
    await this.store.commit(`Structure: ${alt.label}`);
    return alt;
  }

  // ---------------------------------------------------------------- 4. scene cards

  chapters() {
    return this.p.structure.acts.flatMap((a) => a.chapters.map((c) => ({ ...c, act: a.id })));
  }

  async setChapterForecast(chapterId: string, value: IntimacyForecast | null, scene?: string) {
    if (!this.p.book.encounter_planner?.enabled) throw new Error('Enable the encounter planner first.');
    const structure = structuredClone(this.p.structure);
    const chapter = structure.acts.flatMap(a => a.chapters).find(c => c.id === chapterId);
    if (!chapter || (scene && !chapter.scenes.includes(scene))) throw new Error('Choose a scene in this chapter.');
    if (value === null) delete chapter.intimacy_forecast;
    else chapter.intimacy_forecast = IntimacyForecast.parse(value);
    if (scene !== undefined) {
      if (scene) chapter.forecast_scene = scene;
      else delete chapter.forecast_scene;
    }
    this.store.saveStructure(structure);
    await this.store.commit('Edit intimacy forecast for ' + chapterId, {files:[paths.structure]});
  }

  cardsInput(chapterId: string): CardsInput {
    const chapters = this.chapters();
    const ci = chapters.findIndex((c) => c.id === chapterId);
    if (ci < 0) throw new Error(`unknown chapter "${chapterId}"`);
    const ch = chapters[ci];
    const before = chapters.slice(0, ci).flatMap((c) => c.scenes);
    // Prior cards may forecast knowledge for later planning without publishing snapshots.
    const plannedKnowledge = (character: string) => {
      let knows = new Set<string>();
      for (const id of before) {
        const scene = this.store.scene(id);
        const state = this.p.characters.get(character)?.state[id];
        if (state && (scene.facts || state.author_set)) { knows = new Set(state.knows); continue; }
        if (scene.prose || ![scene.card.pov,...scene.card.characters].includes(character)) continue;
        const delta = scene.card.deltas.find(d => d.character === character);
        for (const fact of delta?.learns ?? []) knows.add(fact);
        for (const fact of delta?.forgets ?? []) knows.delete(fact);
      }
      return [...knows];
    };
    // Scene ids are s<number>, possibly with a suffix ("s04-2"): only the leading number counts.
    const maxNum = Math.max(0, ...[...this.p.scenes.keys()].map((id) => Number(/^s(\d+)/.exec(id)?.[1]) || 0));
    const previous = before.slice(-3).map((id) => this.store.scene(id).card);
    const plotPoints = [...this.p.plotPoints.values()];
    return {
      intent: this.p.intent,
      ...(this.p.book.encounter_planner?.enabled ? { intimacy: {
        forecast:chapterForecast(this.p.book.encounter_planner, ci + 1, ch.intimacy_forecast), settings:this.p.book.encounter_planner,
      } } : {}),
      chapter: { id: ch.id, title: ch.title, summary: ch.summary, scene_count: ch.planned_scenes || 2 },
      first_scene_number: maxNum + 1,
      plot_points: [...this.p.plotPoints.values()],
      threads: [...this.p.threads.values()],
      characters: [...this.p.characters.values()]
        .sort((a, b) => Number(/protagonist/i.test(b.bio.role)) - Number(/protagonist/i.test(a.bio.role)))
        .map((c) => ({
        id: c.id,
        name: c.bio.name,
        role: c.bio.role,
        knows: plannedKnowledge(c.id),
      })),
      locations: this.p.locations.locations.map((l) => ({ id: l.id, name: l.name })),
      facts: relevantFacts(this.p, {
        must: previous.flatMap((c) => [...c.reveals, ...c.mentions.map((m) => m.fact)]),
        query: `${ch.title} ${ch.summary} ${plotPoints.map((pp) => pp.description).join(' ')} ${previous.map((c) => c.outcome).join(' ')}`,
        prefer: unrevealedFacts(this.p),
      }),
      obligations: [...this.p.obligations.values()].filter((o) => o.status !== 'paid' && o.status !== 'dropped'),
      previous_cards: previous,
      words_per_scene: wordsPerScene(this.p),
    };
  }

  async proposeCards(chapterId: string): Promise<CardsOutput> {
    const input = this.cardsInput(chapterId);
    const out = await this.agents.cards(input);
    for (const alt of out.alternatives) {
      if (!input.intimacy || input.intimacy.forecast === 'none') delete alt.forecast_scene;
      else if (!alt.cards.some(c => c.id === alt.forecast_scene)) alt.forecast_scene = alt.cards.at(-1)!.id;
    }
    this.proposals.set(`cards-${chapterId}`, out);
    return out;
  }

  async pickCards(chapterId: string, index: number): Promise<string[]> {
    const out = this.proposals.get<CardsOutput>(`cards-${chapterId}`);
    const alt = out?.alternatives[index];
    if (!alt) throw new Error(`no card alternative #${index} for ${chapterId}`);
    this.store.addFacts(alt.new_facts);
    this.store.addLocations(alt.new_locations);
    for (const o of alt.new_obligations ?? []) {
      if (this.p.obligations.has(o.id)) continue;
      this.store.saveObligation({ id: o.id, kind: o.kind, description: o.description, notes: o.payoff_hint, status: 'planned' });
    }
    const ids: string[] = [];
    for (const card of alt.cards) {
      const id = this.p.scenes.has(card.id) ? this.freeId(card.id, (x) => this.p.scenes.has(x) || ids.includes(x)) : card.id;
      const clean = {
        ...card,
        id,
        characters: card.characters.filter((c) => this.p.characters.has(c)),
        threads_touched: card.threads_touched.filter((t) => this.p.threads.has(t)),
        plot_points: card.plot_points.filter((t) => this.p.plotPoints.has(t)),
        mentions: card.mentions.filter((m) => this.p.characters.has(m.character)),
        sets_up: (card.sets_up ?? []).filter((o) => this.p.obligations.has(o)),
        pays_off: (card.pays_off ?? []).filter((o) => this.p.obligations.has(o)),
        deltas: card.deltas.filter((d) => this.p.characters.has(d.character)),
        status: 'draft',
        lock: 'none',
      };
      if (!this.p.characters.has(clean.pov)) clean.pov = clean.characters[0] ?? [...this.p.characters.keys()][0];
      this.store.saveCard(clean);
      ids.push(id);
    }
    const st = structuredClone(this.p.structure);
    for (const a of st.acts) for (const c of a.chapters) if (c.id === chapterId) {
      c.scenes = ids;
      const at = alt.cards.findIndex(card => card.id === alt.forecast_scene);
      if (at >= 0) c.forecast_scene = ids[at];
      else delete c.forecast_scene;
    }
    this.store.saveStructure(st);
    this.resolveThreadEnds(chapterId, ids);
    for (const o of resolveObligationScenes(this.p)) this.store.saveObligation(o);
    this.proposals.delete(`cards-${chapterId}`);
    if (this.chapters().every((c) => c.scenes.length > 0)) this.advance('prose');
    await this.store.commit(`Scene cards for ${chapterId}: ${alt.label}`);
    return ids;
  }

  /** "Skip ahead with a default": propose and take the first alternative for every chapter without cards. */
  async defaultCards(progress: Progress = () => undefined): Promise<string[]> {
    const done: string[] = [];
    for (const ch of this.chapters()) {
      if (ch.scenes.length) continue;
      progress('cards', `Planning ${ch.title || ch.id}`);
      await this.proposeCards(ch.id);
      done.push(...(await this.pickCards(ch.id, 0)));
    }
    return done;
  }

  private resolveThreadEnds(chapterId: string, sceneIds: string[]) {
    for (const t of this.p.threads.values()) {
      const touching = sceneIds.filter((s) => this.store.scene(s).card.threads_touched.includes(t.id));
      let changed = false;
      const next = { ...t };
      if (t.setup_chapter === chapterId && !t.setup_scene) {
        next.setup_scene = touching[0] ?? sceneIds[0];
        next.status = 'open';
        changed = true;
      }
      if (t.payoff_chapter === chapterId && !t.payoff_scene) {
        next.payoff_scene = touching[touching.length - 1] ?? sceneIds[sceneIds.length - 1];
        changed = true;
      }
      const beats = touching.filter((s) => s !== next.setup_scene && s !== next.payoff_scene && !t.beats.some((b) => b.scene === s));
      if (beats.length) {
        next.beats = [...t.beats, ...beats.map((s) => ({ scene: s, note: this.store.scene(s).card.title }))];
        changed = true;
      }
      if (changed) this.store.saveThread(next);
    }
  }

  // ---------------------------------------------------------------- 5. prose

  async writeScene(sceneId: string, opts: { style?: boolean; progress?: Progress; commit?: boolean;
    beforeSave?: () => void; beforeApply?: (extraction: ExtractionResult) => void } = {}): Promise<WriteResult> {
    const progress = opts.progress ?? (() => undefined);
    const scene = this.store.scene(sceneId);
    const ok = canGenerate(scene);
    if (!ok.ok) throw new Error(`cannot write ${sceneId}: ${ok.reason}`);
    progress('write', `Writing ${scene.card.title || sceneId}`);
    const scopedInput = await writingContext(this.store, sceneId);
    const instructions=useProcedures(this.store,'draft');
    const out = await this.agents.write(instructions.length ? {...scopedInput,procedures:instructions} : scopedInput);
    let prose = out.prose;
    let style: StylePassReport | null = null;
    if (opts.style !== false) {
      const r = await runStylePasses(this.store, this.agents, sceneId, prose, progress,{ context: scopedInput, voice: !scopedInput.context_sources });
      prose = r.prose;
      style = r.report;
      recordStyleReport(this.store, sceneId, r.report);
    }
    opts.beforeSave?.();
    this.store.saveProse(sceneId, prose, 'generated', { status: 'draft' });
    progress('extract', 'Reading the prose back into the graph');
    const extraction = await runExtraction(this.store, this.agents, sceneId, undefined, scopedInput);
    opts.beforeApply?.(extraction);
    applyExtraction(this.store, extraction);
    if (opts.commit !== false) await this.store.commit(`Write ${sceneId} "${scene.card.title}"`);
    return { scene: sceneId, words: this.store.scene(sceneId).prose!.meta.word_count, style, extraction, needs_decision: out.needs_decision };
  }

  async writeChapter(chapterId: string, opts: { progress?: Progress } = {}): Promise<WriteResult[]> {
    const ch = this.chapters().find((c) => c.id === chapterId);
    if (!ch) throw new Error(`unknown chapter "${chapterId}"`);
    const results: WriteResult[] = [];
    for (const sid of ch.scenes) {
      if (this.store.scene(sid).prose) continue;
      results.push(await this.writeScene(sid, { ...opts, commit: false }));
    }
    await this.store.commit(`Write chapter ${ch.title || chapterId}`);
    this.finishDraft();
    return results;
  }

  finishDraft() {
    if (sceneOrder(this.p).every((s) => this.store.scene(s).prose)) this.advance('complete');
  }

  /** Regenerate prose: 'fresh' rewrites from the card; 'minimal' changes only what the card change needs. */
  async regenerate(sceneId: string, mode: 'fresh' | 'minimal', change = 'The scene card was edited.'): Promise<{ before: string; after: string }> {
    const s = this.store.scene(sceneId);
    const before = s.prose?.body ?? '';
    if (mode === 'fresh' || !s.prose) {
      await this.writeScene(sceneId);
      return { before, after: this.store.scene(sceneId).prose!.body };
    }
    const ok = canGenerate(s);
    if (!ok.ok && sceneSync(s).state !== 'conflict') throw new Error(ok.reason);
    const oldCard = (await this.committedCard(sceneId)) ?? s.card;
    const context = await writingContext(this.store, sceneId);
    const out = await this.agents.reviseProse({ procedures:useProcedures(this.store,'revision'),...revisionContext(context, this.p.book.start_policy), change, old_card: oldCard, new_card: s.card,
      old_prose: before });
    const styled = await runStylePasses(this.store, this.agents, sceneId, out.prose, () => undefined, { context, voice: false, ...(isLifeBook(this.p.book) ? { truth: truthGuard(this.p, s.card.stories ?? []) } : {}) });
    return { before, after: styled.prose };
  }

  /**
   * The card the current prose was written against: the version in history whose hash is
   * the prose's `generated_from`. HEAD is not reliable, because the edited card may already
   * have been committed (by a checkpoint, or any later commit) before regenerating.
   */
  private async committedCard(sceneId: string): Promise<SceneCard | null> {
    const rel = paths.card(sceneId);
    const want = this.store.scene(sceneId).prose?.meta.generated_from ?? null;
    let head: SceneCard | null = null;
    for (const hash of await this.store.repo.history(rel, 50)) {
      const text = await this.store.repo.readAt(hash, rel).catch(() => null);
      if (!text) continue;
      const r = SceneCard.safeParse(fromYaml(text));
      if (!r.success) continue;
      head ??= r.data;
      if (!want || cardHash(r.data) === want) return r.data;
    }
    return head;
  }

  async acceptProse(sceneId: string, prose: string) {
    this.store.saveProse(sceneId, prose, 'generated');
    const ex = await runExtraction(this.store, this.agents, sceneId);
    applyExtraction(this.store, ex);
    await this.store.commit(`Revise prose of ${sceneId}`);
    return ex;
  }

  approve(sceneIds: string[]) {
    for (const id of sceneIds) this.store.setSceneStatus(id, { status: 'approved' });
  }

  // ---------------------------------------------------------------- prose edits flowing back

  /**
   * After the author edits prose: extract, and report whether the edit changed graph-level
   * facts. Presentation-only edits are reconciled immediately. Graph-level ones are held
   * for the author ("your edit changed these facts") before a ripple runs.
   */
  async reconcileProseEdit(sceneId: string): Promise<{ presentationOnly: boolean; extraction: ExtractionResult }> {
    const ex = await runExtraction(this.store, this.agents, sceneId);
    if (!ex.diff.graphLevel) {
      applyExtraction(this.store, ex);
      // Only the prose side is reconciled. If the card had moved too, the scene stays
      // card_ahead: the prose still needs to follow the card.
      const s = this.store.scene(sceneId);
      if (sceneSync(s).state === 'prose_ahead') this.store.markInSync(sceneId);
      await this.store.commit(`Edit prose of ${sceneId} (wording only)`);
      return { presentationOnly: true, extraction: ex };
    }
    this.proposals.set(`extract-${sceneId}`, ex);
    return { presentationOnly: false, extraction: ex };
  }

  /** Accept the facts an edit established: the card is updated to match, and the card change is returned for a ripple. */
  acceptProseFacts(sceneId: string) {
    const ex = this.proposals.get<ExtractionResult>(`extract-${sceneId}`);
    if (!ex) throw new Error(`no pending extraction for ${sceneId}`);
    const before = structuredClone(this.store.scene(sceneId).card);
    applyExtraction(this.store, ex, { adoptCard: true });
    this.proposals.delete(`extract-${sceneId}`);
    return { kind: 'card' as const, scene: sceneId, before, after: this.store.scene(sceneId).card };
  }

  // ---------------------------------------------------------------- helpers

  private freeId(base: string, taken: (id: string) => boolean): string {
    if (!taken(base)) return base;
    for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
  }
}

function uniqBy<T>(xs: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)));
}
