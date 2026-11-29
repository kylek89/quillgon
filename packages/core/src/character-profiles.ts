import { z } from 'zod';
import { castStarterVoices, characterFields, CharacterChange, TraitValues, type Trait } from './character-fields.js';
import { paths, sceneNarration, type CharacterEntry, type Project } from './project.js';
import { storyStart } from './story-start.js';
import { assignedProfileScope } from './retrieval.js';
import { storyChronology } from './chronology.js';
import { approvedEdition, readApprovedRevision } from './edition.js';
import type { CharacterVoice } from './schemas/index.js';
import type { GraphStore } from './store.js';
import { hashValue } from './util.js';

const arcFields = ['want', 'need', 'wound', 'lie', 'arc'] as const;
const lineFields = ['speech_patterns', 'sample_lines', 'avoid'] as const;
const list = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
const voiceKeys = new Set<Trait>(characterFields.filter(f => f.group === 'Voice').map(f => f.key));

function assignedVoice(p: Project,id: string) {
  const blank: string[] = [], reserved: TraitValues[] = [];
  for (const c of p.characters.values()) {
    const v = c.voice;
    if (v.style) reserved.push(v.style);
    else if (!v.notes && !v.speech_patterns.length && !v.sample_lines.length) blank.push(c.id);
  }
  return castStarterVoices(blank,reserved).get(id) ?? {};
}
function baseline(character: CharacterEntry, p: Project): TraitValues {
  const { bio, voice } = character;
  const traits: TraitValues = { ...bio.profile };
  for (const key of arcFields) if (bio[key]) traits[key] = bio[key];
  for (const key of lineFields) if (voice[key].length) traits[key] = voice[key].join('\n');
  if (voice.notes) traits.voice_notes = voice.notes;
  const hasVoice = voice.speech_patterns.length || voice.sample_lines.length || voice.notes || Object.keys(voice.style ?? {}).length;
  return { ...(!hasVoice && p.book.kind === 'novel' ? assignedVoice(p,character.id) : {}), ...traits, ...voice.style };
}

export function profileSceneOrder(p: Project) {
  return storyChronology(p);
}

function effective(character: CharacterEntry, initial: TraitValues, order: string[], scene: string) {
  const end = order.indexOf(scene);
  const result = { ...initial };
  const positions = new Map(order.map((id, i) => [id, i]));
  for (let i = 0; i < end; i++) {
    const change = character.development?.[order[i]];
    if (!change) continue;
    for (const key of Object.keys(change.traits) as Trait[]) {
      const until = change.until?.[key];
      if (!until || end < (positions.get(until) ?? -1)) result[key] = change.traits[key];
    }
  }
  return result;
}

export function enteringCharacterTraits(p: Project, id: string, scene: string, order: string[]) {
  const character = p.characters.get(id)!;
  return effective(character,baseline(character,p),order,scene);
}

export function characterProfile(p: Project, id: string, scene?: string) {
  const character = p.characters.get(id);
  if (!character) throw new Error('Unknown character ' + id);
  const order = profileSceneOrder(p);
  if (scene && !order.includes(scene)) throw new Error('Choose a scene in manuscript order.');
  const initial = baseline(character, p);
  const entering = scene ? effective(character, initial, order, scene) : initial;
  const current = scene ? character.development?.[scene] : undefined;
  const leaving = { ...entering, ...current?.traits };
  const changes = Object.entries(character.development ?? {}).map(([at, change]) => ({
    scene: at, title: p.scenes.get(at)?.card.title || at, reason: change.reason, traits: change.traits, until: change.until, evidence: change.evidence,
  })).sort((a, b) => order.indexOf(a.scene) - order.indexOf(b.scene));
  const basis = hashValue([id, scene, entering, current, character.bio.profile, character.voice.style]);
  return { initial, entering, leaving, changes, current, basis, later: scene ? order.slice(order.indexOf(scene) + 1) : [] };
}
export type CharacterProfileView = ReturnType<typeof characterProfile>;

export async function saveCharacterProfile(store: GraphStore, id: string, scene: string | undefined, raw: unknown) {
  const { basis, traits, reason, until, quotes } = CharacterChange.omit({ evidence: true }).extend({
    basis: z.string(), quotes: TraitValues.optional(),
  }).parse(raw);
  const view = characterProfile(store.project, id, scene);
  if (basis !== view.basis) throw new Error('The character profile changed. Reopen it before saving.');
  const character = store.project.characters.get(id)!;
  if (scene) {
    const history = { ...character.development };
    const expiry = { ...(until ?? view.current?.until) };
    const evidence = { ...view.current?.evidence };
    for (const { key } of characterFields) {
      if (traits[key] === undefined) { delete expiry[key]; delete evidence[key]; continue; }
      if (expiry[key] && !view.later.includes(expiry[key]!)) throw new Error('Choose an expiry after the change in story time.');
      const quote = quotes?.[key]?.trim();
      if (quote === undefined || quote === evidence[key]?.quote) continue;
      if (!quote) { delete evidence[key]; continue; }
      const revision = approvedEdition(store.dir).accepted[scene]?.revision;
      if (!revision) throw new Error('Approve this scene before citing it as evidence.');
      const passage = readApprovedRevision(store.dir, revision).passage;
      const start = passage.indexOf(quote);
      if (start < 0 || passage.indexOf(quote, start + 1) >= 0) throw new Error('Choose a quote that occurs exactly once in the approved passage.');
      evidence[key] = { revision, quote, start, end: start + quote.length };
    }
    if (Object.keys(traits).length) history[scene] = { traits, reason,
      ...(Object.keys(expiry).length ? { until: expiry } : {}), ...(Object.keys(evidence).length ? { evidence } : {}) };
    else delete history[scene];
    store.saveCharacterDevelopment(id, history);
    await store.commit('Character development for ' + character.bio.name + ' at ' + scene, { files: [paths.development(id), ...store.profileReviewFiles(id)] });
  } else {
    const bio = structuredClone(character.bio);
    const voice = structuredClone(character.voice);
    if (Object.keys(traits).some(key => voiceKeys.has(key as Trait)) && !voice.style &&
        !voice.notes && !voice.speech_patterns.length && !voice.sample_lines.length && store.book.kind === 'novel') {
      voice.style = assignedVoice(store.project,id);
    }
    for (const key of arcFields) if (traits[key] !== undefined) bio[key] = traits[key]!;
    for (const key of lineFields) if (traits[key] !== undefined) voice[key] = list(traits[key]!);
    if (traits.voice_notes !== undefined) voice.notes = traits.voice_notes;
    for (const { key } of characterFields) {
      const value = traits[key];
      if (value === undefined || arcFields.some(k => k === key) || lineFields.some(k => k === key) || key === 'voice_notes') continue;
      const map = voiceKeys.has(key) ? (voice.style ??= {}) : (bio.profile ??= {});
      if (value) map[key] = value;
      else delete map[key];
    }
    store.saveCharacter({ bio, voice });
    await store.commit('Edit starting character profile for ' + bio.name, { files: [paths.bio(id), paths.voice(id), ...store.profileReviewFiles(id)] });
  }
}

export function sceneCharacterVoices(p: Project, scene: string, cast: string[], order = profileSceneOrder(p)) {
  return [...new Set(cast)].flatMap(id => {
    const c = p.characters.get(id);
    if (!c) return [];
    const values = effective(c, baseline(c, p), order, scene);
    const style: TraitValues = {};
    for (const { key } of characterFields) if (voiceKeys.has(key) && !lineFields.some(k => k === key) && key !== 'voice_notes' && values[key]) style[key] = values[key];
    const voice: CharacterVoice = {
      speech_patterns: list(values.speech_patterns ?? ''), sample_lines: list(values.sample_lines ?? ''), avoid: list(values.avoid ?? ''),
      notes: values.voice_notes ?? '', ...(Object.keys(style).length ? { style } : {}),
    };
    const change = c.development?.[scene]?.traits;
    if (change) {
      const direction = characterFields.filter(f => f.group === 'Voice' && change[f.key] !== undefined)
        .map(f => f.label + ' becomes ' + (change[f.key] || 'unspecified'));
      if (direction.length) voice.notes = [voice.notes, 'By the end of this scene: ' + direction.join('; ')].filter(Boolean).join('\n');
    }
    return [{ character: id, name: c.bio.name, voice }];
  });
}

export function sceneCharacterDescriptions(p: Project, scene: string, cast: string[], pov: string, order = profileSceneOrder(p)) {
  const card = p.scenes.get(scene)?.card;
  const omniscient = (card ? sceneNarration(p.book,card).pov_mode : p.book.pov_mode) === 'third-omniscient';
  const descriptions: { character: string; name: string; details: string }[] = [];
  const selected = [...new Set([pov, ...cast])];
  const perCharacter = Math.min(1400, Math.floor(3200 / selected.length));
  for (const id of selected) {
    const c = p.characters.get(id);
    if (!c) continue;
    const traits = effective(c, baseline(c, p), order, scene);
    const visible = characterFields.filter(f => f.group !== 'Voice' && traits[f.key] &&
      (f.group !== 'Psychology' || id === pov || omniscient));
    const allowance = Math.max(24, Math.floor(perCharacter / Math.max(1, visible.length)));
    const changes = c.development?.[scene]?.traits ?? {};
    const turns = characterFields.filter(f => changes[f.key] !== undefined &&
      (f.group !== 'Psychology' || id === pov || omniscient))
      .map(f => f.label + ' becomes ' + (changes[f.key] || 'unspecified')).join('; ');
    const starting = visible.map(f => f.label + ': ' + traits[f.key]!.slice(0, allowance)).join('\n');
    const transition = turns ? 'Change during this scene: ' + turns.slice(0, Math.floor(perCharacter / 2)) + '\n' : '';
    const details = (transition + starting).slice(0, perCharacter);
    if (details) descriptions.push({ character: id, name: c.bio.name, details });
  }
  return descriptions;
}

/** Compare the effective direction before and after one edit, including turns inside the scene. */
export function changedProfileReviews(p: Project, next: CharacterEntry) {
  const previous = p.characters.get(next.id);
  const reviews = { ...previous?.reviews };
  if (!previous || p.book.kind !== 'novel') return reviews;
  const after = { ...p, characters: new Map(p.characters).set(next.id, next) };
  const order = profileSceneOrder(p);
  const beforeBase = baseline(previous, p), afterBase = baseline(next, after);
  for (const id of order) {
    const scene = p.scenes.get(id)!;
    const {card} = scene;
    if (!scene.prose?.body || ![card.pov,...card.characters].includes(next.id)) continue;
    const policy = card.start_policy ?? p.book.start_policy;
    const source = assignedProfileScope(p.dir,id,next.id,!!policy);
    if ((policy && !policy.useCharacters) || source === 'excluded' ||
      (source === 'entering' && (next.bio.sensitive || next.bio.consent === 'objected'))) continue;
    const scope = policy ? storyStart(p,id).order : order;
    const fields = characterFields.filter(f => f.group !== 'Psychology' || next.id === card.pov || (source === 'default' && sceneNarration(p.book, card).pov_mode === 'third-omniscient'));
    const fingerprint = (entry: CharacterEntry, initial: TraitValues) => {
      const entering = effective(entry,initial,scope,id);
      const changes = source === 'entering' ? {} : entry.development?.[id]?.traits ?? {};
      return hashValue([entry.bio.name, fields.map(({key}) => [key,entering[key] || '',changes[key] ?? null])]);
    };
    const before = fingerprint(previous,beforeBase), current = fingerprint(next,afterBase);
    if (before === current) continue;
    const original = reviews[id]?.original ?? before;
    if (original === current) delete reviews[id];
    else reviews[id] = { original, current };
  }
  return reviews;
}
