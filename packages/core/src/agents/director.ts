import { z } from 'zod';
import { EncounterSettings, EncounterPlan, Id } from '../schemas/index.js';
import { Discovery,DiscoveryCounts } from '../discovery-fields.js';
export const DirectorMode = z.enum(['discuss','revise','continue','compare','discover']);
export const DirectorWorkspace = z.object({
  view: z.string().max(40), id: z.string().max(250).optional(), title: z.string().max(250),
  focus: z.string().max(800), work: z.string().max(7200), next: z.string().max(250),
  question: z.string().max(1200).optional(),
});
export type DirectorWorkspace = z.infer<typeof DirectorWorkspace>;
export const DirectorInput = z.object({
  limited_sources: z.boolean().optional(),
  workspace: DirectorWorkspace.optional(),
  procedures:z.array(z.object({id:z.uuid(),instruction:z.string().max(400)})).max(8).optional(),
  mode: DirectorMode, message: z.string().min(1).max(5000), history: z.array(z.string().max(700)).max(6),
  sources: z.array(z.object({ slot: z.number().int().positive(),title: z.string(),text: z.string().max(8500) })).max(12),
  target: z.object({ scene: Id,pov: Id,povMode: z.string(),tense: z.string(),cast: z.array(Id),direction: z.string().max(3000),
    encounter: z.object({ settings: EncounterSettings, plan: EncounterPlan.optional() }).optional(),
    hard_rules: z.array(z.string()).optional(),
    character_direction: z.string(),before: z.string().max(1200),after: z.string().max(600),
    passage: z.string().max(8500),words: z.number().int().nonnegative().nullable(),sceneLimit: z.number().int().positive().nullable() }).nullable(),
  options: z.number().int().min(1).max(8),
  quantities: DiscoveryCounts.optional(),
});
export type DirectorInput = z.infer<typeof DirectorInput>;
export const DirectorOutput = z.object({
  discoveries: z.array(Discovery).max(30).optional(),
  answer: z.string().trim().min(1).max(12000),
  evidence: z.array(z.object({ slot: z.number().int().positive(),quote: z.string().min(1).max(1500) })).max(16),
  replacement: z.string().max(20000).nullable(),
  narration: z.object({ pov: Id,tense: z.string(),cast: z.array(Id) }).nullable(),
  options: z.array(z.object({ label: z.string().min(1).max(200), approach: z.string().min(1).max(1600),tradeoff: z.string().max(800) })).max(8),
});
export type DirectorOutput = z.infer<typeof DirectorOutput>;
