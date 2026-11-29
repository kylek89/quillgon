import { z } from 'zod';
import { characterFields, CharacterChange, starterVoice, TraitValues, type Trait } from './character-fields.js';
import { paths, sceneOrder, type CharacterEntry, type Project } from './project.js';
import type { CharacterVoice } from './schemas/index.js';
import type { GraphStore } from './store.js';
import { hashValue } from './util.js';

const arcFields = ['want', 'need', 'wound', 'lie', 'arc'] as const;
const lineFields = ['speech_patterns', 'sample_lines', 'avoid'] as const;
const list = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
const voiceKeys = new Set<Trait>(characterFields.filter(f => f.group === 'Voice').map(f => f.key));

function baseline(character: CharacterEntry, fiction: boolean): TraitValues {
  const { bio, voice } = character;
  const traits: TraitValues = { ...bio.profile };
  for (const key of arcFields) if (bio[key]) traits[key] = bio[key];
  for (const key of lineFields) if (voice[key].length) traits[key] = voice[key].join('\n');
  if (voice.notes) traits.voice_notes = voice.notes;
  const hasVoice = voice.speech_patterns.length || voice.sample_lines.length || voice.notes || Object.keys(voice.style ?? {}).length;
  return { ...(!hasVoice && fiction ? starterVoice(character.id) : {}), ...traits, ...voice.style };
}

export function profileSceneOrder(p: Project) {
  const order = sceneOrder(p);
  const when = new Map<string, string>();
  for (const event of p.timeline.events) for (const id of event.scenes) {
    if (event.when && (!when.has(id) || event.when < when.get(id)!)) when.set(id, event.when);
  }
  // Preserve the slots of undated scenes. Sort linked scenes by explicit story time,
  // retaining manuscript order for ties so flashbacks recover the entering character.
  const dated = order.filter(id => when.has(id)).sort((a, b) => when.get(a)!.localeCompare(when.get(b)!));
  let index = 0;
  return order.map(id => when.has(id) ? dated[index++] : id);
}

function effective(character: CharacterEntry, initial: TraitValues, order: string[], scene: string) {
  const end = order.indexOf(scene);
  const result = { ...initial };
  for (let i = 0; i < end; i++) Object.assign(result, character.development?.[order[i]]?.traits);
  return result;
}

export function characterProfile(p: Project, id: string, scene?: string) {
  const character = p.characters.get(id);
  if (!character) throw new Error('Unknown character ' + id);
  const order = profileSceneOrder(p);
  if (scene && !order.includes(scene)) throw new Error('Choose a scene in manuscript order.');
  const initial = baseline(character, p.book.kind === 'novel');
  const entering = scene ? effective(character, initial, order, scene) : initial;
  const current = scene ? character.development?.[scene] : undefined;
  const leaving = { ...entering, ...current?.traits };
  const changes = Object.entries(character.development ?? {}).map(([at, change]) => ({
    scene: at, title: p.scenes.get(at)?.card.title || at, reason: change.reason, traits: change.traits,
  })).sort((a, b) => order.indexOf(a.scene) - order.indexOf(b.scene));
  const basis = hashValue([id, scene, entering, current, character.bio.profile, character.voice.style]);
  return { initial, entering, leaving, changes, current, basis };
}
export type CharacterProfileView = ReturnType<typeof characterProfile>;

export async function saveCharacterProfile(store: GraphStore, id: string, scene: string | undefined, raw: unknown) {
  const { basis, traits, reason } = CharacterChange.extend({ basis: z.string() }).parse(raw);
  const view = characterProfile(store.project, id, scene);
  if (basis !== view.basis) throw new Error('The character profile changed. Reopen it before saving.');
  const character = store.project.characters.get(id)!;
  if (scene) {
    const history = { ...character.development };
    if (Object.keys(traits).length) history[scene] = { traits, reason };
    else delete history[scene];
    store.saveCharacterDevelopment(id, history);
    await store.commit('Character development for ' + character.bio.name + ' at ' + scene, { files: [paths.development(id)] });
  } else {
    const bio = structuredClone(character.bio);
    const voice = structuredClone(character.voice);
    if (Object.keys(traits).some(key => voiceKeys.has(key as Trait)) && !voice.style &&
        !voice.notes && !voice.speech_patterns.length && !voice.sample_lines.length && store.book.kind === 'novel') {
      voice.style = starterVoice(id);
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
    await store.commit('Edit starting character profile for ' + bio.name, { files: [paths.bio(id), paths.voice(id)] });
  }
}

export function sceneCharacterVoices(p: Project, scene: string, cast: string[], order = profileSceneOrder(p)) {
  return [...new Set(cast)].flatMap(id => {
    const c = p.characters.get(id);
    if (!c) return [];
    const values = effective(c, baseline(c, p.book.kind === 'novel'), order, scene);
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
  const descriptions: { character: string; name: string; details: string }[] = [];
  const selected = [...new Set([pov, ...cast])];
  const perCharacter = Math.min(1400, Math.floor(3200 / selected.length));
  for (const id of selected) {
    const c = p.characters.get(id);
    if (!c) continue;
    const traits = effective(c, baseline(c, p.book.kind === 'novel'), order, scene);
    const visible = characterFields.filter(f => f.group !== 'Voice' && traits[f.key] &&
      (f.group !== 'Psychology' || id === pov || p.book.pov_mode === 'third-omniscient'));
    const allowance = Math.max(24, Math.floor(perCharacter / Math.max(1, visible.length)));
    const changes = c.development?.[scene]?.traits ?? {};
    const turns = characterFields.filter(f => changes[f.key] !== undefined &&
      (f.group !== 'Psychology' || id === pov || p.book.pov_mode === 'third-omniscient'))
      .map(f => f.label + ' becomes ' + (changes[f.key] || 'unspecified')).join('; ');
    const starting = visible.map(f => f.label + ': ' + traits[f.key]!.slice(0, allowance)).join('\n');
    const transition = turns ? 'Change during this scene: ' + turns.slice(0, Math.floor(perCharacter / 2)) + '\n' : '';
    const details = (transition + starting).slice(0, perCharacter);
    if (details) descriptions.push({ character: id, name: c.bio.name, details });
  }
  return descriptions;
}
