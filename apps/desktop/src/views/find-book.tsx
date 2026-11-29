import { useEffect,useState } from 'react';
import type { BookSearchHit } from '@quillgon/core';
import { get } from '../lib/api';
import { useApp,type View } from '../lib/app';
import { Button,Field } from '../components/ui';
import { SavedSource } from '../components/saved-source';
import { useNavigationValue } from '../lib/navigation-state';

export function FindBook({ initial }: { initial?: string }) {
  const { project,go } = useApp(), prefix = 'find/' + (project?.book.book_id ?? project?.dir) + '/';
  const [query,setQuery] = useNavigationValue(prefix+'query',initial ?? ''), [group,setGroup] = useNavigationValue(prefix+'group','all');
  const [opened,setOpened] = useNavigationValue(prefix+'source',''), [hits,setHits] = useState<BookSearchHit[]>([]),[error,setError] = useState('');
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => get<BookSearchHit[]>('/find?q=' + encodeURIComponent(query) + '&group=' + group)
      .then(v => { if (live) { setHits(v);setError(''); } },e => { if (live) setError(e.message); }),160);
    return () => { live = false;clearTimeout(timer); };
  },[query,group]);
  return <div className="page"><div className="page-inner stack lg"><h1>Find anything</h1>
    <Field label="Search this book"><input type="search" className="input" value={query} onChange={e => setQuery(e.target.value)} /></Field>
    <Field label="Result type"><select value={group} onChange={e => setGroup(e.target.value)}>
      {['all','scene','chapter','character','story','material','report','history','setting','command','series'].map(k => <option key={k} value={k}>{k === 'all' ? 'All results' : k[0].toUpperCase()+k.slice(1)}</option>)}</select></Field>
    {error && <p role="alert">{error}</p>}{query && <p role="status">{hits.length} results</p>}
    {hits.map(h => <section key={h.key} className="card stack" aria-label={h.title}><h3>{h.title}</h3><small>{h.detail}</small><p>{h.excerpt}</p>
      <div className="btn-row">{h.route && <Button data-return-focus={'find-' + h.key} onClick={() => go(h.route!.view as View,h.route!.id)}>Open {h.group}</Button>}
        {h.citation && <Button onClick={() => setOpened(opened === h.key ? '' : h.key)}>{opened === h.key ? 'Hide citation' : 'Inspect citation'}</Button>}</div>
      {opened === h.key && h.citation && <SavedSource citation={h.citation} label="Read matched words" />}</section>)}
  </div></div>;
}
