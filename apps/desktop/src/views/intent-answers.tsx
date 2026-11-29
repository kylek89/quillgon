import { useEffect, useId } from 'react';
import { Sparkles } from 'lucide-react';
import { Button, Field } from '../components/ui';
import { useBookForm } from '../hooks/use-book-form';
import { useApp } from '../lib/app';
import type { InterviewState } from '../lib/types';

interface Answer {
  selection: string | null;
  custom: string;
}

interface Props {
  book: string;
  interview: InterviewState;
  busy: boolean;
  suggest: () => void;
  draft: (answers: InterviewState['answers']) => void;
}

export function IntentAnswers({ book, interview, busy, suggest, draft }: Props) {
  const id = useId();
  const {go} = useApp();
  const key = JSON.stringify([book, interview.premise, interview.questions]);
  const [saved, save] = useBookForm<{ key: string; answers: (Answer | undefined)[] }>('quillgon-intent-answers:'+book, { key, answers: [] });
  const answers = saved.key === key ? saved.answers : [];
  function change(index: number, selection: string | null, custom = answers[index]?.custom ?? '') {
    const next = answers.slice();
    next[index] = { selection, custom };
    save({ key, answers: next });
  }
  function submit() {
    draft(interview.questions.map((question, i) => {
      const entry = answers[i];
      return { question, answer: entry?.selection ?? entry?.custom ?? '' };
    }));
  }
  useEffect(() => {
    const receive = (event: Event) => {
      const {question,text} = (event as CustomEvent<{question:string;text:string}>).detail;
      const index=interview.questions.indexOf(question);
      if (!busy && index>=0 && text) change(index,null,text);
    };
    window.addEventListener('quillgon:use-intent-answer',receive);
    return () => window.removeEventListener('quillgon:use-intent-answer',receive);
  });
  return <section className="card stack" aria-label="Intent interview">
    <div className="card-head"><h3>A few questions</h3></div>
    {interview.usingStartingAnswers && <div><Button onClick={suggest} disabled={busy}>Suggest answers from my premise</Button></div>}
    {interview.questions.map((question, i) => {
      const entry = answers[i];
      const options = interview.answerOptions?.[i]?.options ?? [];
      const previousChoice = entry?.selection && !options.includes(entry.selection) ? entry.selection : '';
      const own = entry?.selection === null || !!previousChoice || !options.length;
      return <fieldset className="intent-question" key={question + i} disabled={busy} data-director-question={question}
        data-director-pending={!(entry?.selection || entry?.custom?.trim())}>
        <legend>{question}</legend>
        {options.map(option => <label className="intent-answer" key={option}>
          <input type="radio" name={id + i} checked={entry?.selection === option} onChange={() => change(i, option)} />
          <span>{option}</span>
        </label>)}
        <label className="intent-answer">
          <input type="radio" name={id + i} checked={own} onChange={() => change(i, null)} />
          <span>Write my own</span>
        </label>
        {own && <Field label="Your answer"><textarea className="textarea" rows={2} value={previousChoice || entry?.custom || ''} onChange={e => change(i, null, e.target.value)} /></Field>}
        <button className="link intent-discuss" type="button" onClick={() => {
          go('director');
          window.dispatchEvent(new Event('quillgon:discuss-intent'));
        }}>Discuss this question</button>
      </fieldset>;
    })}
    <div className="btn-row"><Button data-director-next="Draft the intent" variant="primary" icon={<Sparkles />} onClick={submit} disabled={busy}>Draft the intent</Button></div>
  </section>;
}
