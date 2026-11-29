export const INTERVIEW = [
  { key: 'themes', question: 'What is this book really about, underneath the plot?', options: ['The difference between loving someone and owing them.', 'What we choose to keep from the people who raised us.', 'The price of belonging when telling the truth might cost you your place.'] },
  { key: 'ending_type', question: 'How should it end, and what does the ending cost?', options: ['Bittersweet. The protagonist gets an answer and loses a relationship.', 'Hopeful. They give up what they wanted to protect someone else.', 'Unresolved. They make a clear choice and have to live with the uncertainty.'] },
  { key: 'hard_rules', question: 'What must this book never do?', options: ['Never solve the central conflict by coincidence.', 'Never excuse a betrayal simply because the betrayer meant well.', 'Never explain a feeling the reader can already see in an action.'] },
  { key: 'tone', question: 'In one line, how should it feel to read?', options: ['Intimate and restrained, like a confidence shared late at night.', 'Restless and sharp, with each answer raising the stakes.', 'Warm and wry, even when the characters get things badly wrong.'] },
] as const;

/** Starting choices for interviews saved before answer suggestions were recorded. */
export function startingAnswers(question: string): string[] {
  const entry = INTERVIEW.find(row => row.question === question);
  if (entry) return [...entry.options];
  const topics = [/really about|underneath|theme/i, /ending|should it end/i, /never do|hard rule/i, /tone|feel to read/i];
  const topic = topics.findIndex(pattern => pattern.test(question));
  if (topic >= 0) return [...INTERVIEW[topic].options];
  return [
    'Let the protagonist make a deliberate choice about this early in the story.',
    'Let this change over the course of the story as the protagonist learns what it costs.',
    'Leave this question open for now. I want to discover the answer while drafting.',
  ];
}
