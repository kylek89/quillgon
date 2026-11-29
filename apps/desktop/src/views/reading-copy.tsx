import { useEffect, useState } from 'react';
import type { PublicationMetadata, ReaderCitation, ReaderPosition, readingIndex, readAtPosition } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { downloadBookFile, get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useUnsavedChanges } from '../lib/unsaved';
import { SceneVersions } from './scene-versions';
import { readAloud } from '../components/read-aloud';

type Index = ReturnType<typeof readingIndex>;
type Passage = ReturnType<typeof readAtPosition>;
interface Turn { question: string; citations: ReaderCitation[] }
function Questions({ position }: { position: ReaderPosition }) {
  const [turns, setTurns] = useState<Turn[]>([]), [question, setQuestion] = useState('');
  const [source, setSource] = useState<ReaderCitation | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function ask() {
    setBusy(true); setError(''); setSource(null);
    try {
      const answer = await post<{ citations: ReaderCitation[] }>('/reading/question', { question, position, followup: turns.at(-1)?.question ?? '' });
      setTurns(old => [...old, { question, citations: answer.citations }]); setQuestion('');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <section className="card stack" aria-label="Reader questions"><h2>Ask about what you’ve read</h2>
    {turns.map((turn, i) => <article key={i} className="stack"><h3>{turn.question}</h3>
      {!turn.citations.length && <p>No supporting passage found by this point.</p>}
      {turn.citations.map((c, j) => <div key={c.revision + c.start}><blockquote>{c.text}</blockquote><Button onClick={() =>
        post<ReaderCitation>('/reading/citation', { position, citation: c }).then(setSource, e => setError(e.message))}>Read source {j + 1} · {c.scene}</Button></div>)}</article>)}
    {source && <section className="stack"><strong>Approved source · {source.scene}</strong><mark>{source.text}</mark><small>Revision {source.revision.slice(0, 12)} · Characters {source.start + 1}–{source.end}</small></section>}
    <Field label={turns.length ? 'Follow-up question' : 'Reader question'}><textarea className="textarea" value={question} maxLength={4000} onChange={e => setQuestion(e.target.value)} /></Field>
    <div><Button disabled={busy || !question.trim()} onClick={ask}>Find supporting passages</Button></div>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function Publication({ edition }: { edition: string }) {
  const [saved, setSaved] = useState<{ metadata: PublicationMetadata; basis: string } | null>(null);
  const [draft, setDraft] = useState<PublicationMetadata | null>(null), [covers, setCovers] = useState<{ id: string; title: string; created: string }[]>([]);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const dirty = !!saved && JSON.stringify(saved.metadata) !== JSON.stringify(draft);
  useUnsavedChanges(dirty, 'publication details');
  useEffect(() => {
    let active = true;
    Promise.all([get<{ metadata: PublicationMetadata; basis: string }>('/publication'), get<{ covers: typeof covers }>('/covers')])
      .then(([form, images]) => { if (active) { setSaved(form); setDraft(form.metadata); setCovers(images.covers); } }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  async function act(fn: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <details><summary>Publish approved edition</summary>{error && <p role="alert">{error}</p>}{saved && draft && <fieldset className="card stack" disabled={busy}><legend>Publication details</legend>
    <label><input type="checkbox" checked={!!draft.passageDisclosure} onChange={e => setDraft({ ...draft,passageDisclosure: e.target.checked })} /> Include passage-by-passage authorship in the export</label>
    {([['title','Publication title'],['author','Author'],['series','Series name'],['volume','Volume number'],['front','Author’s note'],['disclosure','Authorship disclosure']] as const)
      .map(([key, label]) => <Field key={key} label={label}>{key === 'front' || key === 'disclosure'
        ? <textarea className="textarea" value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
        : <input className="input" value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />}</Field>)}
    <Field label="Publication cover"><select className="select" value={draft.cover ?? ''} onChange={e => setDraft({ ...draft, cover: e.target.value || null })}><option value="">No cover</option>
      {covers.map(c => <option key={c.id} value={c.id}>{c.title} · {c.created.slice(0, 10)} · {c.id.slice(0, 8)}</option>)}</select></Field>
    <div><Button disabled={!dirty || !draft.title.trim()} onClick={() => act(async () => {
      await put('/publication', { metadata: draft, basis: saved.basis });
      const form = await get<typeof saved>('/publication'); setSaved(form); setDraft(form.metadata); setNotice('Publication details saved.');
    })}>Save publication details</Button></div>
    <div className="btn-row">{(['md','docx','epub','pdf'] as const).map(format => <Button key={format} disabled={dirty} onClick={() => act(async () => {
      const title = draft.title.replace(/[^\p{L}\p{N} -]/gu, '').trim() || 'manuscript';
      await downloadBookFile('/publication/download/' + format + '?edition=' + edition, title + '.' + format);
      setNotice('Approved ' + format.toUpperCase() + ' downloaded.');
    })}>{format === 'md' ? 'Markdown' : format.toUpperCase()}</Button>)}</div>
    <span role="status">{notice}</span>
  </fieldset>}</details>;
}

export function ReadingCopy() {
  const { project } = useApp();
  const [index, setIndex] = useState<Index | null>(null), [sel, setSel] = useState(''), [limit, setLimit] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; passage: Passage } | null>(null), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    get<Index>('/reading').then(value => { if (active) { setIndex(value); setSel(value.chapters[0]?.scenes[0]?.id ?? ''); } }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  const key = index && sel ? '/reading/scenes/' + sel + '?edition=' + index.edition + (limit === null ? '' : '&words=' + limit) : '';
  useEffect(() => {
    if (!key) return;
    let active = true;
    get<Passage>(key).then(passage => { if (active) { setLoaded({ key, passage }); setError(''); } }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [key]);
  const passage = loaded?.key === key ? loaded.passage : null;
  const chapter = index?.chapters.find(ch => ch.scenes.some(s => s.id === sel));
  return <div className="page"><div className="page-inner stack lg"><div className="page-head"><div><h1>Approved reading copy</h1><p>{project?.book.title}</p></div></div>
    {error && <p role="alert">{error}</p>}
    {index && !index.chapters.length && <p>Approve a passage in the scene editor to begin this edition.</p>}
    {index && chapter && <><Field label="Chapter"><select className="select" value={chapter.id} onChange={e => { setSel(index.chapters.find(c => c.id === e.target.value)!.scenes[0].id); setLimit(null); }}>
      {index.chapters.map((c, i) => <option key={c.id} value={c.id}>{i + 1}. {c.title} · {c.actTitle}</option>)}</select></Field>
      <Field label="Approved scene"><select className="select" value={sel} onChange={e => { setSel(e.target.value); setLimit(null); }}>
        {chapter.scenes.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.title}</option>)}</select></Field>
      {loaded && loaded.passage.scene === sel && <Field label="Read through word"><input className="input" type="number" min={0} max={loaded.passage.total} value={limit ?? loaded.passage.total} onChange={e => setLimit(Math.min(loaded.passage.total, Math.max(0, Math.trunc(Number(e.target.value)))))} /></Field>}
      {passage && <><article className="card stack"><h2>{passage.title}</h2><div style={{ whiteSpace: 'pre-wrap' }}>{passage.passage}</div>
        <div className="row"><Button disabled={!passage.passage} onClick={() => readAloud([{title:passage.title,text:passage.passage}])}>Read approved passage aloud</Button>
          <Button onClick={() => readAloud((async function* () {
            for (const ch of index.chapters) for (const scene of ch.scenes) {
              const p=await get<Passage>('/reading/scenes/' + scene.id + '?edition=' + index.edition);yield {title:p.title,text:p.passage};
            }
          })())}>Read whole approved edition</Button></div></article>
        <Questions key={key} position={{ scene: sel, edition: index.edition, words: limit ?? passage.total }} /></>}
      <Publication edition={index.edition} /></>}
    <SceneVersions initial={sel} />
  </div></div>;
}
