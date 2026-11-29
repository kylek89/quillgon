import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { EncounterInput, EncounterOptions } from './agents/contracts.js';
import type { Engine } from './engine/engine.js';
import { paths, type Project } from './project.js';
import { chapterForecast, EncounterKind, EncounterPlan, EncounterSettings, Id, SceneCard } from './schemas/index.js';
import { hashValue } from './util.js';
import { cardHash, proseHash } from './sync.js';
import { approvalCandidate, approvedEdition } from './edition.js';

const Request = z.object({
  kind: EncounterKind.optional(),
  chapter: Id, direction: z.string().trim().max(2000),
  goals: EncounterPlan.shape.goals.min(1),
});
export type EncounterRequest = z.infer<typeof Request>;

function rollingCoverage(chapters: { id: string; scenes: string[] }[], interval: number, marked: (id: string) => boolean) {
  const width = Math.min(interval, chapters.length);
  return chapters.slice(0, chapters.length - width + 1).map((chapter, i) => {
    const group = chapters.slice(i, i + width);
    return { first: chapter.id, last: group[group.length - 1].id, start: i + 1, end: i + width, scenes: group.flatMap(c => c.scenes.filter(marked)) };
  });
}

export function encounterCoverage(p: Project) {
  const chapters = p.structure.acts.flatMap(a => a.chapters);
  const placed = new Set(chapters.flatMap(c => c.scenes));
  const interval = p.book.encounter_planner?.interval ?? 2;
  const windows = rollingCoverage(chapters, interval, id => {
    const plan = p.scenes.get(id)?.card.encounter;
    return !!plan && plan.kind !== 'tension';
  });
  const edition = approvedEdition(p.dir);
  const approvedWindows = rollingCoverage(edition.chapters, interval, id => !!edition.accepted[id]?.encounterPurpose && edition.accepted[id]?.encounterKind !== 'tension');
  const forecasts = chapters.flatMap((c,i) => {
    const kind = chapterForecast(p.book.encounter_planner,i + 1,c.intimacy_forecast);
    const scene = c.scenes.includes(c.forecast_scene ?? '') ? c.forecast_scene : c.scenes.at(-1);
    return kind !== 'none' ? [{chapter:c.id,kind,scene}] : [];
  });
  const cards = [...p.scenes.values()].map(({ id, card }) => ({ id, title: card.title, plan: card.encounter, base: cardHash(card), characters: card.characters, pov: card.pov }));
  return { forecasts, windows, cards, approvedWindows, approved: edition.accepted, unplaced: cards.filter(c => !placed.has(c.id)).map(c => c.id) };
}
export type EncounterCoverage = ReturnType<typeof encounterCoverage>;

function enabled(p: Project) {
  if (p.book.kind !== 'novel' || !p.book.encounter_planner?.enabled) throw new Error('Enable the erotic scene planner for this novel first.');
  return p.book.encounter_planner;
}

export async function configureEncounters(engine: Engine, value: unknown) {
  if (engine.store.book.kind !== 'novel') throw new Error('The erotic planner is available for novels.');
  const settings = EncounterSettings.parse(value);
  engine.store.updateBook({ encounter_planner: settings });
  await engine.store.commit('Configure erotic scene planner', { files: [paths.book] });
}

function planningContext(p: Project, request: EncounterRequest) {
  const settings = enabled(p);
  const chapters = p.structure.acts.flatMap(a => a.chapters);
  const index = chapters.findIndex(c => c.id === request.chapter);
  const chapter = chapters[index];
  if (!chapter) throw new Error('This chapter is no longer in the outline.');
  if (new Set(request.goals.map(g => g.character)).size !== request.goals.length) throw new Error('Choose each participant once.');
  const participants = request.goals.map(({ character, goal }) => {
    const bio = p.characters.get(character)?.bio;
    if (!bio) throw new Error('A selected participant is no longer in the cast.');
    return { id: character, name: bio.name, goal };
  });
  const previousId = chapters.slice(0, index).flatMap(c => c.scenes).at(-1);
  const context = EncounterInput.parse({
    kind:request.kind, chapter, settings, participants, direction: request.direction,
    previous: previousId ? p.scenes.get(previousId)?.card.outcome ?? '' : '',
    existing_scenes: chapter.scenes.slice(-8).map(id => {
      const card = p.scenes.get(id)?.card;
      return { title: card?.title ?? id, outcome: card?.outcome ?? '' };
    }),
  });
  return { context, base: hashValue([p.book.title, p.intent, context, index, chapter.scenes]) };
}

export interface EncounterProposal {
  id: string; base: string; request: EncounterRequest; options: EncounterOptions;
}

export async function proposeEncounter(engine: Engine, value: unknown) {
  const request = Request.parse(value);
  const { context, base } = planningContext(engine.store.project, request);
  const options = EncounterOptions.parse(await engine.agents.encounters(context));
  if (planningContext(engine.store.project, request).base !== base) throw new Error('The chapter changed while planning. Compare fresh options.');
  const proposal: EncounterProposal = { id: randomUUID(), base, request, options };
  engine.pipeline.proposals.set('encounter-' + request.chapter, proposal);
  return proposal;
}

export async function adoptEncounter(engine: Engine, value: unknown) {
  const { chapter, proposal, choice, reason } = z.object({
    chapter: Id, proposal: z.uuid(), choice: z.number().int().min(0).max(1), reason: z.string().trim().min(1).max(2000),
  }).parse(value);
  const { store } = engine;
  const key = 'encounter-' + chapter;
  const saved = engine.pipeline.proposals.get<EncounterProposal>(key);
  if (saved?.id !== proposal) throw new Error('This comparison has been replaced or already adopted.');
  if (planningContext(store.project, saved.request).base !== saved.base) throw new Error('The chapter or its planning context changed. Request new options.');
  const option = saved.options.alternatives[choice];
  const goals = saved.request.goals;
  const maxNumber = Math.max(0, ...[...store.project.scenes.keys()].map(id => Number(/^s(\d+)/.exec(id)?.[1]) || 0));
  const id = 's' + String(maxNumber + 1).padStart(2, '0');
  const card = SceneCard.parse({
    id, title: option.title, pov: goals[0].character, characters: goals.map(g => g.character),
    location: store.project.locations.locations[0]?.id ?? 'somewhere',
    purpose: option.goal, outcome: option.outcome, beats: option.beats,
    encounter: { kind:saved.request.kind, purpose: option.purpose, turn: option.turn, goals, reason },
  });
  const structure = structuredClone(store.project.structure);
  const target = structure.acts.flatMap(a => a.chapters).find(c => c.id === chapter)!;
  target.scenes.push(id);
  store.saveCard(card);
  store.saveStructure(structure);
  await store.commit('Plan encounter in ' + target.title, { files: [paths.card(id), paths.structure] });
  engine.pipeline.proposals.delete(key);
  return { id };
}

export function encounterDraft(engine: Engine, id: string) {
  const settings = enabled(engine.store.project);
  const { card, prose } = engine.store.scene(id);
  if (!card.encounter || !prose) return null;
  const basis = hashValue([card.encounter, proseHash(prose.body), settings.explicitness, settings.boundaries]);
  const review = prose.meta.encounter_review;
  const approval = engine.store.places().has(id) ? approvalCandidate(engine.store.project, id).revision : null;
  return { plan: card.encounter, passage: prose.body, basis, approval, observation: review?.observation ?? '', current: review?.basis === basis };
}

export async function reviewEncounterDraft(engine: Engine, id: string, value: unknown) {
  const { basis, observation } = z.object({ basis: z.string(), observation: z.string().trim().min(1).max(2000) }).parse(value);
  const draft = encounterDraft(engine, id);
  if (draft?.basis !== basis) throw new Error('This draft or its plan changed. Reopen the passage before saving the review.');
  engine.store.saveProse(id, draft.passage, 'author', { encounter_review: { observation, basis } });
  await engine.store.commit('Review encounter outcome in ' + id, { files: [paths.prose(id)] });
}

export async function designateEncounter(engine: Engine, id: string, value: unknown) {
  const { store } = engine;
  enabled(store.project);
  const { plan, base } = z.object({ plan: EncounterPlan.nullable(), base: z.string() }).parse(value);
  const card = store.scene(id).card;
  if (base !== cardHash(card)) throw new Error('This card changed. Reopen it before saving.');
  if (card.lock === 'card' || card.lock === 'both') throw new Error('Unlock the scene card before changing it.');
  if (plan?.goals.some(g => ![card.pov, ...card.characters].includes(g.character))) throw new Error('Choose participants already on this card.');
  const next = { ...card };
  if (plan) next.encounter = plan;
  else delete next.encounter;
  store.saveCard(next);
  await store.commit('Change encounter designation for ' + id, { files: [paths.card(id)] });
}
