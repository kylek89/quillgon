import { sceneLimitsPrompt } from '../scene-limits.js';
import { ExtractInput, ExtractOutput } from '@quillgon/core';
import { defineAgent, json } from '../define.js';

export const extractor = defineAgent({
  name: 'extractor',
  task: 'extract',
  input: ExtractInput,
  output: ExtractOutput,
  render: (i) =>
    [
      `# Extract scene ${i.card.id}`,
      'Record only changes supported by this passage. A forecast, starting fact, or character direction is context and cannot establish that an event occurred. Report a disagreement if the passage crosses an author boundary.',
      sceneLimitsPrompt(i),
      json('Characters', i.characters),
      json('Fact glossary', i.facts),
      json('Locations', i.locations),
      json('State of each character as the scene opens', i.states_before),
      json('Scene card (report any disagreement with the prose)', i.card),
      i.obligations.length ? json('Obligations (setups and payoffs) in play', i.obligations.map((o) => ({ id: o.id, kind: o.kind, description: o.description }))) : '',
      `## Prose\n${i.prose}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
});
