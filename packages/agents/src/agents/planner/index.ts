import { CardsInput, CardsOutput, PlotPointsInput, PlotPointsOutput, StructureInput, StructureOutput } from '@quillgon/core';
import { EncounterInput, EncounterOptions } from '@quillgon/core';
import { defineAgent, json } from '../define.js';

export const plannerEncounters = defineAgent({
  name: 'planner', task: 'encounters', input: EncounterInput, output: EncounterOptions,
  render: (input) => [
    input.kind === 'tension' ? 'Plan erotic tension only. Keep the encounter at anticipation and leave sex for another scene.' : 'Plan a possible sex scene at the selected level of detail.',
    'Plan two distinct consensual adult encounter scenes for this chapter. Stay within the author’s boundaries and level of detail. Use only the chosen participants. Respect each participant’s goal.',
    'For each option give its dramatic purpose, the goal, turning point, outcome, two to four beats, and the editorial tradeoff. Recommend one and explain how it fits the chapter.',
    json('Chapter and author direction', input),
  ].join('\n\n'),
});

export const plannerPlotPoints = defineAgent({
  name: 'planner',
  task: 'plot-points',
  input: PlotPointsInput,
  output: PlotPointsOutput,
  render: (i) =>
    [
      '# Task: plot points',
      `Target length: about ${i.target_words.toLocaleString('en')} words.`,
      json('Pinned plot points (fixed; keep ids, build around them)', i.pinned),
      json('Cast so far', i.cast),
      'Propose the turning points that connect these into a whole story.',
    ].join('\n\n'),
});

export const plannerStructures = defineAgent({
  name: 'planner',
  task: 'structures',
  input: StructureInput,
  output: StructureOutput,
  maxTokens: 64000,
  render: (i) =>
    [
      '# Task: act and chapter structure — three alternatives (obvious, unexpected, wildcard)',
      ...(i.encounter_settings ? [json('Adult novel pacing and author boundaries',i.encounter_settings),
        'Leave room for one possible sex scene every indicated number of chapters, counting across acts. Erotic tension can build separately. Describe the relationship turn in the chapter summary.'] : []),
      'Give each fictional character an individual dialogue voice. Differentiate syntax, diction and conversational habits, with an original sample line for each speaker.',
      `Target length: about ${i.target_words.toLocaleString('en')} words.`,
      json('Plot points', i.plot_points),
      json('Cast', i.cast),
      i.avoid.length ? `## Already offered (do not repeat these shapes)\n${i.avoid.map((a) => `- ${a}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
});

export const plannerCards = defineAgent({
  name: 'planner',
  task: 'cards',
  input: CardsInput,
  output: CardsOutput,
  maxTokens: 48000,
  render: (i) =>
    [
      `# Task: scene cards for chapter ${i.chapter.id} — two alternatives (obvious, unexpected)`,
      `## Chapter\n**${i.chapter.title}** (${i.chapter.scene_count} scenes, about ${i.words_per_scene} words each)\n\n${i.chapter.summary}`,
      'Forecast each scene’s purpose, likely turn, and outcome. These are plans until the passage establishes them.',
      ...(i.intimacy ? [json('Chapter intimacy forecast',i.intimacy),
        'For a sex or tension forecast, return the best existing candidate card id in forecast_scene. Give it a dramatic purpose that also works if the encounter is skipped. Keep the potential encounter out of mandatory beats and state deltas. Tension alone does not count as a sex scene.'] : []),
      `First scene id: s${String(i.first_scene_number).padStart(3, '0')}`,
      json('Plot points', i.plot_points),
      json('Threads', i.threads),
      json('Characters (projected knowledge at chapter opening, including earlier forecasts)', i.characters),
      json('Known locations', i.locations),
      json('Known facts', i.facts),
      i.obligations.length ? json('Open setups awaiting payoff (pay these off; do not drop them)', i.obligations.map((o) => ({ id: o.id, kind: o.kind, description: o.description, set_up_in: o.setup_scene }))) : '',
      json('The last scene cards before this chapter', i.previous_cards),
    ]
      .filter(Boolean)
      .join('\n\n'),
});
