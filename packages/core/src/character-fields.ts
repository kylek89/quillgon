import { z } from 'zod';

export const characterFields = [
  { group: 'Physical', key: 'age', label: 'Age' },
  { group: 'Physical', key: 'height', label: 'Height' },
  { group: 'Physical', key: 'weight', label: 'Weight' },
  { group: 'Physical', key: 'build', label: 'Build' },
  { group: 'Physical', key: 'appearance', label: 'Appearance and distinguishing features' },
  { group: 'Physical', key: 'complexion', label: 'Complexion' },
  { group: 'Physical', key: 'hair', label: 'Hair' },
  { group: 'Physical', key: 'eyes', label: 'Eyes' },
  { group: 'Physical', key: 'movement', label: 'Posture, movement and mannerisms' },
  { group: 'Physical', key: 'health', label: 'Abilities, limitations and injuries' },
  { group: 'Physical', key: 'dress', label: 'Dress and presentation' },
  { group: 'Personality', key: 'temperament', label: 'Temperament' },
  { group: 'Personality', key: 'persona', label: 'Public persona' },
  { group: 'Personality', key: 'values', label: 'Values and convictions' },
  { group: 'Personality', key: 'habits', label: 'Habits and social behavior' },
  { group: 'Personality', key: 'contradictions', label: 'Contradictions' },
  { group: 'Psychology', key: 'want', label: 'Conscious motivation' },
  { group: 'Psychology', key: 'need', label: 'Underlying need' },
  { group: 'Psychology', key: 'wound', label: 'Formative experience' },
  { group: 'Psychology', key: 'lie', label: 'Private belief' },
  { group: 'Psychology', key: 'arc', label: 'Character arc' },
  { group: 'Psychology', key: 'fears', label: 'Fears and insecurities' },
  { group: 'Psychology', key: 'self_image', label: 'Self-image' },
  { group: 'Psychology', key: 'trust', label: 'Attachment and trust' },
  { group: 'Psychology', key: 'coping', label: 'Coping responses' },
  { group: 'Psychology', key: 'pressure', label: 'Behavior under pressure' },
  { group: 'Voice', key: 'rhythm', label: 'Rhythm and sentence length' },
  { group: 'Voice', key: 'diction', label: 'Diction and register' },
  { group: 'Voice', key: 'tactic', label: 'Conversational habits' },
  { group: 'Voice', key: 'subtext', label: 'What they leave unsaid' },
  { group: 'Voice', key: 'stress_voice', label: 'Voice under pressure' },
  { group: 'Voice', key: 'speech_patterns', label: 'Speech patterns' },
  { group: 'Voice', key: 'sample_lines', label: 'Example dialogue' },
  { group: 'Voice', key: 'avoid', label: 'Words or patterns they avoid' },
  { group: 'Voice', key: 'voice_notes', label: 'Voice notes' },
] as const;
export type Trait = (typeof characterFields)[number]['key'];
export const TraitKey = z.enum(characterFields.map(f => f.key));
export const TraitValues = z.partialRecord(TraitKey, z.string().max(16000));
export type TraitValues = z.infer<typeof TraitValues>;
const sceneId = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
export const CharacterChange = z.object({
  traits: TraitValues, reason: z.string().max(2000).default(''),
  until: z.partialRecord(TraitKey, sceneId).optional(),
  evidence: z.partialRecord(TraitKey, z.object({ revision: z.string().regex(/^[0-9a-f]{64}$/), quote: z.string(), start: z.number().int().nonnegative(), end: z.number().int().positive() })).optional(),
});
export type CharacterChange = z.infer<typeof CharacterChange>;
export const ProfileHistory = z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/), CharacterChange);
export type ProfileHistory = z.infer<typeof ProfileHistory>;

// These are editable starting directions for fictional dialogue with no authored voice.
// The stable ID selects independently from each aspect, without using demographics.
export function starterVoice(id: string): TraitValues {
  let seed = 2166136261;
  for (const ch of id) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
  const pick = (options: string[]) => {
    const result = options[seed % options.length];
    seed = Math.floor(seed / options.length);
    return result;
  };
  return {
    rhythm: pick(['One short sentence, then a pause.', 'Start with a qualification and finish crisply.', 'Let a sentence gather detail before its point.', 'Speak in pairs of balanced clauses.', 'Interrupt a long thought with a short correction.', 'Lead with a question, then an observation.', 'Finish the thought in a quiet afterthought.']),
    diction: pick(['Plain, concrete nouns.', 'Precise verbs and few modifiers.', 'Comparisons drawn from everyday objects.', 'Careful, formal phrasing.', 'Conversational contractions and understatement.', 'Specific details in place of generalizations.']),
    tactic: pick(['Name the practical consequence first.', 'Test an assumption with a question.', 'Offer a partial answer and invite the other person in.', 'Notice what the other speaker avoided.', 'Turn an accusation into a request.', 'Concede one point before pressing another.', 'Restate the bargain in their own words.']),
    stress_voice: pick(['Drop qualifiers and ask directly.', 'Become more formal.', 'Use shorter clauses and leave longer silences.', 'Repeat the crucial word once.', 'Ask for one concrete detail.', 'Abandon the joke and speak plainly.']),
  };
}

const voiceSignature = (v: TraitValues) => [v.rhythm,v.diction,v.tactic,v.stress_voice,v.subtext].join('\n');
export function castStarterVoices(ids: string[], reserved: TraitValues[] = []) {
  const used = new Set(reserved.map(voiceSignature)), voices = new Map<string,TraitValues>();
  for (const id of [...new Set(ids)].sort()) {
    let style = starterVoice(id), attempt = 0;
    while (used.has(voiceSignature(style))) {
      style = starterVoice(id + '/' + ++attempt);
      style.subtext = ['Hide doubt behind a specific question.','Name the cost before admitting a preference.',
        'Let agreement arrive indirectly.','Change the subject when a promise becomes personal.'][attempt % 4];
      // After exhausting the shared directions, give this speaker a personal example to vary.
      if (attempt > 100) { style.subtext += ' Shape evasions around ' + id.replaceAll('-',' ') + '’s own preoccupations.'; break; }
    }
    used.add(voiceSignature(style)); voices.set(id,style);
  }
  return voices;
}

export function voiceAuditions(id: string,scene: string) {
  const first = starterVoice(id + '/' + scene + '/measured'), second = starterVoice(id + '/' + scene + '/unguarded');
  let choice = 0;
  for (const ch of id + scene) choice = (choice * 31 + ch.charCodeAt(0)) >>> 0;
  const subject = ['the lamp','the key','the envelope','the spare cup','the last ticket','the old ledger'][choice % 6];
  const opener = ['You kept ','I see you found ','Someone moved ','I nearly forgot about '][Math.floor(choice/6) % 4];
  return [
    { label: 'Measured', traits: { ...first,rhythm: 'Let a whole beat pass before the last short clause.',
      subtext: 'Offer a practical detail when asked about a feeling.',sample_lines: opener + subject + '. Good. We can start there.' } },
    { label: 'Unguarded', traits: { ...second,rhythm: 'Rush the opening thought and correct it aloud.',
      subtext: 'Ask a question while admitting what is at stake.',sample_lines: 'I came for ' + subject + '—well, I wanted to see if you remembered.' } },
  ];
}

export const ProfileReviews = z.record(z.string(), z.object({ original: z.string(), current: z.string() }));
export type ProfileReviews = z.infer<typeof ProfileReviews>;
