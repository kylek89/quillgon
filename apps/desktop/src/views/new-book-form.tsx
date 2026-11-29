import { useEffect, useState } from 'react';
import { Feather } from 'lucide-react';
import type { BookKind } from '@quillgon/core';
import { Button, Field, Segmented } from '../components/ui';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';

const KINDS: { value: BookKind; label: string; desc: string }[] = [
  { value: 'novel', label: 'A novel', desc: 'Plan, draft and revise fiction' },
  { value: 'life-story', label: 'A life story', desc: 'A whole life, gathered by interview' },
  { value: 'memoir', label: 'A memoir', desc: 'One part of a life, told with hindsight' },
  { value: 'guide', label: 'A guide', desc: 'Teach what you know: coaching, money, self-help' },
];
type Preset = 'general' | 'coaching' | 'finance' | 'self-help';
const PRESETS: { value: Preset; label: string }[] = [
  { value: 'coaching', label: 'Coaching or sales' },
  { value: 'finance', label: 'Money' },
  { value: 'self-help', label: 'Self-help' },
  { value: 'general', label: 'Something else' },
];

const PROVIDER_HINTS: Record<string, string> = {
  shared: 'Uses your shared settings from Models and cost.',
  offline: 'Explore the workflow with placeholder output. This sets the default for all your books.',
  codex: 'Uses your Codex subscription for all books. Sign in with codex login on this computer.',
  openai: 'Uses the OpenAI API for all books. Set OPENAI_API_KEY before launching Quillgon.',
};

interface ModelChoices {
  profiles: { id: string; name: string; model: string }[];
  suggested: string;
  sharedLabel?: string;
}

interface NewBookFormProps {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onCancel?: () => void;
}

export function NewBookForm({ busy, setBusy, onCancel }: NewBookFormProps) {
  const { refresh, go } = useApp();
  const [error, setError] = useState('');
  const [kind, setKind] = useState<BookKind>('novel');
  const [subject, setSubject] = useState<'self' | 'other'>('self');
  const [subjectName, setSubjectName] = useState('');
  const [audience, setAudience] = useState<'family' | 'public'>('family');
  const [born, setBorn] = useState('');
  const [preset, setPreset] = useState<Preset>('coaching');
  const [reader, setReader] = useState('');
  const [promise, setPromise] = useState('');
  const [where, setWhere] = useState('UK');
  const [authorName, setAuthorName] = useState('');
  const [title, setTitle] = useState('');
  const [dir, setDir] = useState('');
  const [words, setWords] = useState(12000);
  const [lifeWords, setLifeWords] = useState(50000);
  const [choices, setChoices] = useState<ModelChoices | null>(null);
  const [choiceError, setChoiceError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<string | null>(null);
  const provider = selection ?? choices?.suggested ?? '';
  const savedConnection = choices?.profiles.find(p => p.id === provider);

  useEffect(() => {
    let current = true;
    get<ModelChoices>('/providers/new-book').then(
      result => { if (current) setChoices(result); },
      e => { if (current) setChoiceError(e.message); },
    );
    return () => { current = false; };
  }, [attempt]);

  const create = async () => {
    if (busy || !title.trim() || !provider) return;
    setError('');
    setBusy(true);
    try {
      const life = kind !== 'novel';
      await post('/init', {
        title,
        dir: dir || `~/${life ? 'Books' : 'Novels'}/${title.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')}`,
        target_words: life ? lifeWords : words,
        initialize_models: provider !== 'shared',
        ...(savedConnection ? { connection: savedConnection.id } : {}),
        offline: provider === 'offline',
        codex: provider === 'codex',
        kind,
        ...(kind === 'guide'
          ? { subject_name: authorName.trim(), guide: { preset, reader: reader.trim(), promise: promise.trim(), ...(preset === 'finance' ? { jurisdiction: where.trim() } : {}) } }
          : life
            ? { subject, subject_name: subject === 'other' ? subjectName.trim() : '', audience, born: born.trim() }
            : {}),
      });
      await refresh();
      go(life ? 'sessions' : 'build');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <Field label="What are you writing?">
        <div className="kinds" role="radiogroup" aria-label="Kind of book">
          {KINDS.map((k) => (
            <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} className="kind" onClick={() => setKind(k.value)}>
              <span className="kind-name">{k.label}</span>
              <span className="kind-desc">{k.desc}</span>
            </button>
          ))}
        </div>
      </Field>
      {kind === 'guide' && (
        <>
          <Field label="What kind of guide?" hint={preset === 'finance' ? 'Adds checks for figures that date, advice wording and the sums in worked examples.' : 'Every guide checks that its figures have a source and its examples add up.'}>
            <Segmented value={preset} options={PRESETS} onChange={setPreset} />
          </Field>
          <Field label="Who is it for?" hint="One real kind of person, and where they are stuck.">
            <input className="input" value={reader} onChange={(e) => setReader(e.target.value)} placeholder="New B2B sales reps who freeze on the follow-up call" />
          </Field>
          <Field label="What will they be able to do after reading it?">
            <input className="input" value={promise} onChange={(e) => setPromise(e.target.value)} placeholder="Book twice as many second meetings" />
          </Field>
          <div className="grid-2">
            <Field label="Your name" hint="Optional; the book is in your voice.">
              <input className="input" value={authorName} onChange={(e) => setAuthorName(e.target.value)} placeholder="Sam Reed" />
            </Field>
            {preset === 'finance' && (
              <Field label="Where must the figures hold?">
                <input className="input" value={where} onChange={(e) => setWhere(e.target.value)} placeholder="UK" />
              </Field>
            )}
          </div>
        </>
      )}
      {kind !== 'novel' && kind !== 'guide' && (
        <>
          <Field label="Whose story is it?" hint={subject === 'other' ? 'The ghostwriter will interview them, and write in their voice.' : 'The ghostwriter will interview you, and write in your voice.'}>
            <Segmented value={subject} options={[{ value: 'self', label: 'Mine' }, { value: 'other', label: 'Someone else’s' }]} onChange={setSubject} />
          </Field>
          {subject === 'other' && (
            <Field label="Their name">
              <input className="input" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} placeholder="Margaret Ellis" />
            </Field>
          )}
          <div className="grid-2">
            <Field label="Who is it for?">
              <Segmented value={audience} options={[{ value: 'family', label: 'Family' }, { value: 'public', label: 'Publishing it' }]} onChange={setAudience} />
            </Field>
            <Field label="Year of birth" hint="Optional; for ages on the timeline.">
              <input className="input" value={born} onChange={(e) => setBorn(e.target.value)} placeholder="1948" inputMode="numeric" />
            </Field>
          </div>
        </>
      )}
      <Field label="Title">
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Your title" autoFocus={!onCancel} onKeyDown={(e) => e.key === 'Enter' && create()} />
      </Field>
      <div className="grid-2">
        {kind === 'novel' ? (
          <Field label="Target length">
            <select className="select" value={words} onChange={(e) => setWords(Number(e.target.value))}>
              <option value={12000}>Novella · 12k words</option>
              <option value={40000}>Short novel · 40k</option>
              <option value={80000}>Novel · 80k</option>
              <option value={110000}>Long novel · 110k</option>
            </select>
          </Field>
        ) : kind === 'guide' ? (
          <Field label="Length">
            <select className="select" value={lifeWords} onChange={(e) => setLifeWords(Number(e.target.value))}>
              <option value={25000}>A short guide · 25k words</option>
              <option value={50000}>A full book · 50k</option>
              <option value={70000}>A big book · 70k</option>
            </select>
          </Field>
        ) : (
          <Field label="Length">
            <select className="select" value={lifeWords} onChange={(e) => setLifeWords(Number(e.target.value))}>
              <option value={25000}>A family book · 25k words</option>
              <option value={50000}>A memoir · 50k</option>
              <option value={80000}>A full autobiography · 80k</option>
            </select>
          </Field>
        )}
        <Field label="Models" hint={savedConnection ? 'Use this connection as the default for all books.' : PROVIDER_HINTS[provider]}>
          {choices?.sharedLabel ? <span>{choices.sharedLabel}</span> : (
            <select className="select" value={provider} disabled={!choices} onChange={(e) => setSelection(e.target.value)}>
              <option value="" disabled>{choices ? 'Choose a connection' : choiceError ? 'Connections unavailable' : 'Loading connections…'}</option>
              {!!choices?.profiles.length && <optgroup label="Saved connections">
                {choices.profiles.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model || 'Account default'}</option>)}
              </optgroup>}
              <option value="openai">OpenAI (API key)</option>
              <option value="codex">Codex subscription</option>
              <option value="offline">Offline (try it out)</option>
            </select>
          )}
        </Field>
      </div>
      {choiceError && <div role="alert">Couldn’t load saved connections. {choiceError}{' '}
        <Button onClick={() => { setChoiceError(''); setAttempt(n => n + 1); }}>Retry</Button>
      </div>}
      <Field label="Folder" hint="Choose where your manuscript is saved on this computer.">
        <input className="input" value={dir} onChange={(e) => setDir(e.target.value)} placeholder={`~/${kind === 'novel' ? 'Novels' : 'Books'}/${title.replace(/\s+/g, '-') || 'my-book'}`} />
      </Field>
      {error && <p role="alert">{error}</p>}
      <div className="btn-row">
        <Button variant="primary" size="lg" disabled={!title.trim() || !provider || busy} onClick={create} icon={<Feather aria-hidden="true" />}>
          {busy ? 'Creating…' : 'Create book'}
        </Button>
        {onCancel && <Button onClick={onCancel} disabled={busy}>Cancel</Button>}
      </div>
    </div>
  );
}
