import { z } from 'zod';
export const DiscoveryKind = z.enum(['character','rule','fact','place','relationship','collection']);
export type DiscoveryKind = z.infer<typeof DiscoveryKind>;
export const DiscoveryCounts = z.partialRecord(DiscoveryKind,z.number().int().min(0).max(8));
export const Discovery = z.object({
  kind: DiscoveryKind,title: z.string().trim().min(1).max(180),description: z.string().trim().min(1).max(1000),
  from: z.string().max(120).nullable(),to: z.string().max(120).nullable(),
  slot: z.number().int().positive(),quote: z.string().min(1).max(1500),
});
export type Discovery = z.infer<typeof Discovery>;
export function requestedDiscoveries(message: string) {
  const values: z.infer<typeof DiscoveryCounts> = {};
  const numbers = ['zero','one','two','three','four','five','six','seven','eight'];
  const matcher = /\b(\d+|zero|one|two|three|four|five|six|seven|eight)\s+(?:new\s+)?(character(?:\s+dossier)?s?|dossiers?|rules?|facts?|places?|locations?|relationships?|collections?|trackers?|material types?)\b/gi;
  for (const match of message.toLowerCase().matchAll(matcher)) {
    const kind: DiscoveryKind = /^(?:dossier|character)/.test(match[2]) ? 'character' : /^(?:place|location)/.test(match[2]) ? 'place' :
      match[2].startsWith('rule') ? 'rule' : match[2].startsWith('fact') ? 'fact' : match[2].startsWith('relationship') ? 'relationship' : 'collection';
    const count = numbers.includes(match[1]) ? numbers.indexOf(match[1]) : Number(match[1]);
    if (values[kind] !== undefined && values[kind] !== count) throw new Error('Give one requested quantity for each entry type.');
    values[kind] = count;
  }
  return DiscoveryCounts.parse(values);
}
