import { z } from 'zod';
import { TraitValues } from './character-fields.js';

const sceneKey = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
export const StoryStartPolicy = z.object({
  mode: z.enum(['opening','previous','named']),
  entering: sceneKey.nullable().default(null),
  facts: z.string().max(4000).default(''),
  usePassage: z.boolean().default(true),
  useCharacters: z.boolean().default(true),
}).refine(p => p.mode !== 'named' || !!p.entering, 'Choose the entering scene.');
export type StoryStartPolicy = z.infer<typeof StoryStartPolicy>;
export const StoryStartReceipt = z.object({
  scope: z.enum(['automatic','book','scene']),
  policy: StoryStartPolicy,
  from: z.object({ scene: sceneKey, title: z.string(), revision: z.string().regex(/^[a-f0-9]{64}$/) }).nullable(),
  enteringCast: z.array(z.object({ id: sceneKey, name: z.string(), traits: TraitValues })),
  position: z.number().int().positive(), storyPosition: z.number().int().positive(), pov: sceneKey,
});
