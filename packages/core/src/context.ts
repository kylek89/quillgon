import { sceneNarration } from './project.js';
import type { Project } from './project.js';
import { sceneOrder, stateBefore } from './project.js';
import type { ProjectIndex } from './index-db.js';
import type { WriterInput } from './agents/contracts.js';
import type { Intent, SceneCard } from './schemas/index.js';
import { profileSceneOrder, sceneCharacterDescriptions, sceneCharacterVoices } from './character-profiles.js';
import { approvedEdition, readApprovedRevision } from './edition.js';
import { storyLedger } from './chronology.js';
import { writerClaims } from './story-claims.js';
import { obligationsForScene } from './obligations.js';
import { styleRules } from './style-sheet.js';
import { BUDGET, clip, storySoFar, wordsPerScene } from './scope.js';
import { writerChoices } from './planning-choices.js';
import { storyStart } from './story-start.js';

export function limitedSceneIntent(intent: Intent): Intent {
  return { ...intent, premise:'', ending_type:'', notes:'', themes:[] };
}

export function sceneOpeningStates(p: Project, scene: string, order = profileSceneOrder(p)) {
  const card = p.scenes.get(scene)!.card;
  return [...new Set([card.pov,...card.characters])].map(character => {
    const entry = p.characters.get(character);
    const established = order.filter(id => id === scene || entry?.state[id]?.author_set || p.scenes.get(id)?.facts);
    return { character, name:entry?.bio.name ?? character, snapshot:stateBefore(p,character,scene,established)?.snapshot ?? null };
  });
}

export function sceneCastDirection(p: Project, scene: string, card: SceneCard, order = profileSceneOrder(p)) {
  const policy = card.start_policy ?? p.book.start_policy;
  if (policy && !policy.useCharacters) return { voices: [] };
  if (policy) order = storyStart(p,scene).order;
  const voices = sceneCharacterVoices(p, scene, [card.pov, ...card.characters], order);
  const descriptions = sceneCharacterDescriptions(p, scene, card.characters, card.pov, order);
  const claims = policy ? [] : writerClaims(p, scene, card.pov);
  return { voices, ...(descriptions.length ? { character_profiles: descriptions } : {}), ...(claims.length ? { claims } : {}) };
}

/**
 * Writer context per scene. Deliberately scoped: full-manuscript context makes the
 * writer summarise and hedge; scoped context makes it write.
 */
export function writerContext(p: Project, sceneId: string, index: ProjectIndex | null, proposed?: SceneCard): WriterInput {
  if (proposed) {
    const entry = p.scenes.get(sceneId);
    if (!entry) throw new Error('Unknown scene ' + sceneId);
    p = { ...p, scenes: new Map(p.scenes).set(sceneId, { ...entry, card: proposed }) };
  }
  const order = sceneOrder(p);
  const idx = order.indexOf(sceneId);
  const scene = p.scenes.get(sceneId);
  if (!scene) throw new Error(`unknown scene "${sceneId}"`);
  const card = scene.card;
  if (card.start_policy || p.book.start_policy) {
    const { receipt } = storyStart(p,sceneId);
    const previous = receipt.from && receipt.policy.usePassage ? readApprovedRevision(p.dir,receipt.from.revision) : null;
    return {
      intent: limitedSceneIntent(p.intent), book: { title: p.book.title,...sceneNarration(p.book,card) },card,
      ...(p.book.kind === 'novel' && p.book.encounter_planner?.enabled ? { encounter_settings: p.book.encounter_planner } : {}),
      story_so_far: receipt.policy.facts, previous_prose: previous ? previous.passage.slice(-6200) : null,
      recent_cards: [], states: [], ...sceneCastDirection(p,sceneId,card), threads: [], facts: [], similar_scenes: [],
      target_words: wordsPerScene(p), style_samples: clip(p.style.samples,BUDGET.styleSamples), style_rules: styleRules(p),
      banned_patterns: p.style.banned.map(b => b.source), obligations: { plant: [],pay: [],keep_open: [] },
      planning_choices: writerChoices(p.dir,sceneId),
    };
  }
  const storyOrder = profileSceneOrder(p);
  const priorWorld = new Set(storyOrder.slice(0, storyOrder.indexOf(sceneId)));
  const priorReading = order.slice(0, Math.max(0, idx));
  const eligible = priorReading.filter(id => priorWorld.has(id) && !!p.scenes.get(id)?.prose?.body);
  const allowed = new Set(eligible);
  const flashback = eligible.length < priorReading.length;
  const samePov = (id: string) => sceneNarration(p.book,card).pov_mode === 'third-omniscient' || p.scenes.get(id)?.card.pov === card.pov;
  const previous = flashback ? storyOrder.filter(id => allowed.has(id) && samePov(id)).at(-1) : eligible.at(-1);
  const recent = eligible.slice(-3).map(id => p.scenes.get(id)!.card);
  const edition = approvedEdition(p.dir);
  const passage = (id: string) => edition.accepted[id] ? readApprovedRevision(p.dir, edition.accepted[id].revision).passage : p.scenes.get(id)?.prose?.body;
  const states = sceneOpeningStates(p, sceneId, storyOrder);
  const timeline = p.timeline.events.some(e => e.placement) ? storyLedger(p, sceneId, card.pov).events
    .filter(e => e.placement && e.disclosed && (e.occurred || e.overlaps) && (e.known || sceneNarration(p.book,card).pov_mode === 'third-omniscient'))
    .slice(-6).map(e => ({ description: clip(e.description, 220), learns_here: e.placement?.learned_in[card.pov] === sceneId })) : [];
  const threads = card.threads_touched.map((t) => p.threads.get(t)).filter((t) => !!t);
  const factIds = new Set([...card.reveals, ...card.mentions.map((m) => m.fact), ...states.flatMap((s) => s.snapshot?.knows ?? [])]);
  const facts = p.factGlossary.facts.filter((f) => factIds.has(f.id));
  const similar = index
    ? index
        .similar(`${card.title}\n${card.purpose}\n${card.beats.join('\n')}`, { exclude: [...p.scenes.keys()].filter(id => !allowed.has(id) || id === previous || !samePov(id)), limit: 3 })
        .flatMap(({ scene: id }) => { const body = passage(id); return body ? [{ id, excerpt: excerpt(body, 900) }] : []; })
    : [];
  const choices = writerChoices(p.dir,sceneId);
  return {
    ...(choices.length ? { planning_choices: choices } : {}),
    intent: p.intent,
    book: { title: p.book.title, ...sceneNarration(p.book,card) },
    card,
    ...(p.book.kind === 'novel' && p.book.encounter_planner?.enabled
      ? { encounter_settings: p.book.encounter_planner } : {}),
    previous_prose: previous ? passage(previous) ?? null : null,
    story_so_far: storySoFar(p, sceneId, BUDGET.storySoFar, flashback ? allowed : undefined),
    recent_cards: recent,
    states,
    ...sceneCastDirection(p, sceneId, card, storyOrder),
    ...(timeline.length ? { timeline_events: timeline } : {}),
    threads,
    facts,
    style_samples: clip(p.style.samples, BUDGET.styleSamples),
    banned_patterns: p.style.banned.map((b) => b.source),
    similar_scenes: similar,
    target_words: wordsPerScene(p),
    obligations: obligationsForScene(p, sceneId, order),
    style_rules: styleRules(p),
  };
}

function excerpt(text: string, n: number): string {
  if (text.length <= n) return text;
  const cut = text.slice(0, n);
  return cut.slice(0, cut.lastIndexOf(' ')) + ' …';
}

export interface DialogueLine {
  character: string | null;
  line: string;
  paragraph: number;
}

export { quotedSpans } from './text.js';
import { quotedSpans } from './text.js';

/**
 * Pull dialogue from prose and attribute it to speakers. Heuristic: a character's name
 * or alias outside the quotes in the same paragraph; in two-hander scenes, alternate.
 */
export function dialogue(p: Project, sceneId: string, prose: string): DialogueLine[] {
  const card = p.scenes.get(sceneId)?.card;
  const cast = (card?.characters ?? []).map((id) => {
    const bio = p.characters.get(id)?.bio;
    const names = [bio?.name.split(' ')[0], bio?.name, ...(bio?.aliases ?? [])].filter((x): x is string => !!x);
    return { id, names };
  });
  const out: DialogueLine[] = [];
  let lastSpeaker: string | null = null;
  /** Set by a narrative paragraph that names exactly one character: they usually speak next. */
  let actor: string | null = null;
  const namedIn = (text: string) =>
    cast.filter((c) => c.names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)));
  const paras = prose.split(/\n\s*\n/);
  paras.forEach((para, pi) => {
    const spans = quotedSpans(para);
    const lines = spans.map((s) => s.text.trim()).filter((l) => l.length > 1);
    if (!lines.length) {
      const named = namedIn(para);
      actor = named.length === 1 ? named[0].id : null;
      return;
    }
    let outside = '';
    let cursor = 0;
    for (const s of spans) {
      outside += para.slice(cursor, s.start) + ' ';
      cursor = s.end;
    }
    outside += para.slice(cursor);
    const named = namedIn(outside);
    let speaker: string | null = null;
    if (named.length === 1) speaker = named[0].id;
    else if (named.length > 1) {
      // The name closest to the first quote ("Tom said", "said Tom").
      const firstQuote = spans[0].start;
      let best: { id: string; d: number } | null = null;
      for (const c of named) {
        for (const n of c.names) {
          const i = para.indexOf(n);
          if (i >= 0 && !spans.some((s) => i > s.start && i < s.end)) {
            const d = Math.abs(i - firstQuote);
            if (!best || d < best.d) best = { id: c.id, d };
          }
        }
      }
      speaker = best?.id ?? null;
    } else if (actor) {
      speaker = actor;
    } else if (cast.length === 2 && lastSpeaker) {
      speaker = cast.find((c) => c.id !== lastSpeaker)?.id ?? null;
    }
    for (const l of lines) out.push({ character: speaker, line: l, paragraph: pi });
    if (speaker) lastSpeaker = speaker;
    actor = null;
  });
  return out;
}
