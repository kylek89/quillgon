import { z } from 'zod';
export const SourceKind = z.enum(['scene','approved','card','character','fact','event','report','material','call','planning','world','series']);
export const SourceKey = z.string().max(240).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);
export const PassageCitation = z.object({ kind: SourceKind, key: SourceKey, file: z.uuid(), revision: z.string().regex(/^[a-f0-9]{64}$/),
  storage: z.enum(['source','draft','approved','call']), start: z.number().int().nonnegative(), end: z.number().int().nonnegative() });
export type PassageCitation = z.infer<typeof PassageCitation>;
