import type { HumaniseInput } from '@quillgon/core';

export function sceneLimitsPrompt(input: HumaniseInput['limits']) {
  if (!input) return '';
  const { encounter_settings, encounter_plan, timeline_events, claims, context_sources, character_profiles,
    starting_facts, starting_passage, hard_rules, voices, states } = input;
  return 'Scene boundaries. Preserve the viewpoint, author limits, and stated level of detail. A belief belongs to its holder.\n' +
    JSON.stringify({ encounter_settings, encounter_plan, starting_facts, starting_passage, hard_rules,
      states, timeline_events, claims, character_profiles, voices, context_sources });
}
