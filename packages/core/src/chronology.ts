import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { approvedEdition, readApprovedRevision } from './edition.js';
import { paths, sceneOrder, type Project } from './project.js';
import { EventPlacement, Id, StoryRange, type TimelineEvent } from './schemas/index.js';
import type { GraphStore } from './store.js';
import { hashValue } from './util.js';

const naturalOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const periods: Record<string, string> = { midnight: '00:00', dawn: '05:00', morning: '09:00', noon: '12:00', afternoon: '15:00', evening: '18:00', dusk: '19:00', night: '22:00' };
function clockKey(value: string) {
  const text = value.trim().toLowerCase();
  const calendar = /^(\d{4}-\d{2}-\d{2})(?:[ t-](.*))?$/.exec(text);
  const day = /^(?:day|d)[\s-]*(\d+)(?:[\s-]+(.*))?$/.exec(text);
  const match = calendar ?? day;
  return match ? { clock: calendar ? 'calendar' : 'day', value: match[1] + ' ' + (periods[match[2]] ?? match[2] ?? '') } : { clock: 'custom', value: text };
}
// Authors can use ISO dates or a relative clock such as Day 2 and Day 10.
export function compareStoryTime(a: string, b: string) { return naturalOrder.compare(clockKey(a).value, clockKey(b).value); }

export function sceneTimes(p: Project) {
  const times = new Map<string, string>();
  for (const [id, scene] of p.scenes) if (clockKey(scene.card.time).clock !== 'custom') times.set(id, scene.card.time);
  const occurrence = new Map<string, string>();
  for (const e of p.timeline.events) {
    // Legacy multi-scene links can be accounts of a past event at several later dates.
    const at = e.placement ? e.placement.occurs_in : e.scenes.length === 1 ? e.scenes[0] : null;
    if (at && e.when && (e.placement || !times.has(at)) && (!occurrence.has(at) || compareStoryTime(e.when, occurrence.get(at)!) < 0)) occurrence.set(at, e.when);
  }
  for (const [id, when] of occurrence) times.set(id, when);
  for (const [id, scene] of p.scenes) if (scene.card.story_time) times.set(id, scene.card.story_time.start);
  return times;
}

export function storyChronology(p: Project) {
  const order = sceneOrder(p);
  const times = sceneTimes(p);
  const positions = new Map(order.map((id, i) => [id, i]));
  const groups = new Map<string, string[]>();
  for (const id of order) {
    const time = times.get(id);
    if (!time) continue;
    const clock = clockKey(time).clock;
    const group = groups.get(clock) ?? [];
    group.push(id); groups.set(clock, group);
  }
  for (const group of groups.values()) group.sort((a, b) => compareStoryTime(times.get(b)!, times.get(a)!) || positions.get(b)! - positions.get(a)!);
  return order.map(id => times.has(id) ? groups.get(clockKey(times.get(id)!).clock)!.pop()! : id);
}

function validateRange(start: string, end?: string) {
  if (end && clockKey(start).clock !== clockKey(end).clock) throw new Error('Use the same clock for both ends of the range.');
  if (end && compareStoryTime(start, end) > 0) throw new Error('The end must fall on or after the start.');
}

export async function setSceneTime(store: GraphStore, id: string, input: unknown) {
  const { basis, time } = z.object({ basis: z.string(), time: StoryRange.nullable() }).parse(input);
  const card = store.scene(id).card;
  if (basis !== hashValue(card.story_time ?? null)) throw new Error('This scene time changed. Reload before saving.');
  if (time) validateRange(time.start, time.end);
  const next = { ...card };
  if (time) next.story_time = time;
  else delete next.story_time;
  store.saveCard(next);
  await store.commit('Set story time for ' + id, { files: [paths.card(id)] });
}

const eventEdit = z.object({
  id: Id.optional(), basis: z.string().optional(), description: z.string().trim().min(1).max(4000),
  when: z.string().trim().min(1).max(100), placement: EventPlacement.omit({ evidence: true }),
  source: Id.nullable().optional(),
});
export async function saveStoryEvent(store: GraphStore, input: unknown) {
  const edit = eventEdit.parse(input);
  const prior = edit.id && store.project.timeline.events.find(e => e.id === edit.id);
  if (edit.id && (!prior || hashValue(prior) !== edit.basis)) throw new Error('This event changed. Reload before saving.');
  validateRange(edit.when, edit.placement.until);
  for (const scene of [edit.placement.occurs_in, edit.placement.disclosed_in, ...Object.values(edit.placement.learned_in)]) {
    if (scene && !store.project.scenes.has(scene)) throw new Error('Choose a scene in this book.');
  }
  for (const person of Object.keys(edit.placement.learned_in)) {
    if (!store.project.characters.has(person)) throw new Error('Choose a character in this book.');
  }
  let evidence = prior ? prior.placement?.evidence : undefined;
  if (edit.source === null) evidence = undefined;
  if (edit.source) {
    const accepted = approvedEdition(store.dir).accepted[edit.source];
    if (!accepted) throw new Error('Approve the source passage before citing it.');
    const record = readApprovedRevision(store.dir, accepted.revision);
    evidence = { scene: record.scene, revision: accepted.revision };
  }
  const event: TimelineEvent = {
    ...(prior || {}), id: edit.id ?? 'event-' + randomUUID(), description: edit.description, when: edit.when,
    scenes: prior ? prior.scenes : [], placement: { ...edit.placement, ...(evidence ? { evidence } : {}) },
  };
  store.saveTimeline({ events: [...store.project.timeline.events.filter(e => e.id !== event.id), event] });
  await store.commit('Record story event ' + event.description, { files: [paths.timeline] });
  return event.id;
}

export function storyLedger(p: Project, at?: string, person?: string) {
  const reading = sceneOrder(p), story = storyChronology(p), times = sceneTimes(p);
  if (at && !reading.includes(at)) throw new Error('Choose a scene in the manuscript.');
  const hasReached = (order: string[], scene?: string | null) => !!at && !!scene && order.includes(scene) && order.indexOf(scene) <= order.indexOf(at);
  const currentEnd = at && (p.scenes.get(at)?.card.story_time?.end || times.get(at));
  return {
    scenes: reading.map((id, i) => ({
      id, title: p.scenes.get(id)!.card.title || id, reading: i + 1, story: story.indexOf(id) + 1,
      time: p.scenes.get(id)!.card.story_time ?? null, effectiveTime: times.get(id),
      basis: hashValue(p.scenes.get(id)!.card.story_time ?? null),
    })),
    events: p.timeline.events.map(event => {
      const place = event.placement;
      const sceneTime = at && times.get(at);
      const date = sceneTime && clockKey(sceneTime).clock === clockKey(event.when).clock ? sceneTime : undefined;
      return { ...event, basis: hashValue(event), occurred: place?.occurs_in ? hasReached(story, place.occurs_in)
        : date && event.when ? compareStoryTime(event.when, date) <= 0 : null,
        overlaps: !!date && !!currentEnd && !!event.when && compareStoryTime(event.when, currentEnd) <= 0 && compareStoryTime(place?.until || event.when, date) >= 0,
        sourceDisclosed: hasReached(reading, place?.evidence?.scene),
        disclosed: hasReached(reading, place?.disclosed_in), known: hasReached(story, person ? place?.learned_in[person] : null) };
    }).sort((a, b) => compareStoryTime(a.when, b.when)),
  };
}
export type StoryLedger = ReturnType<typeof storyLedger>;
