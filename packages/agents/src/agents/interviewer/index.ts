import { InterviewInput, InterviewOutput } from '@quillgon/core';
import { defineAgent, json } from '../define.js';

export const interviewer = defineAgent({
  name: 'interviewer',
  task: 'interview',
  input: InterviewInput,
  output: InterviewOutput,
  render: (i) =>
    [
      `## Premise\n${i.premise}`,
      settled(i.known),
      i.trope_preferences?.length ? json('Author’s settled trope choices', i.trope_preferences) : '',
      i.answers.length ? `## Answers so far\n${i.answers.map((a) => `**${a.question}**\n${a.answer}`).join('\n\n')}` : '## Answers so far\n(none yet)',
      i.existing_questions
        ? 'Return these exact questions in this order, each with three distinct possible answers grounded in the premise. Set done to false.\n'+JSON.stringify(i.existing_questions)
        : i.answers.length ? 'You have one round of answers. Write the intent now (done: true).' : 'Ask your questions with three possible answers each, or write the intent if the premise already answers them.',
    ]
      .filter(Boolean)
      .join('\n\n'),
});

function settled(k: InterviewInput['known']): string {
  const lines = [
    k.themes?.length ? `Themes: ${k.themes.join('; ')}` : '',
    k.tone ? `Tone: ${k.tone}` : '',
    k.ending_type ? `Ending: ${k.ending_type}` : '',
    k.hard_rules?.length ? `Must never: ${k.hard_rules.join('; ')}` : '',
  ].filter(Boolean);
  return lines.length ? `## Already settled (do not ask about these)\n${lines.join('\n')}` : '';
}
