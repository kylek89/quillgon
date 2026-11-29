import { useEffect, useRef, useState } from 'react';
import type { PassageCitation, readCitation } from '@quillgon/core';
import { post } from '../lib/api';
import { Button } from './ui';

export function SavedSource({ citation, label = 'Read saved source' }: { citation: PassageCitation; label?: string }) {
  const [source,setSource] = useState<ReturnType<typeof readCitation> | null>(null), [error,setError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const highlight = useRef<HTMLElement>(null);
  useEffect(() => { if (source && !source.live) highlight.current?.scrollIntoView({ block: 'nearest' }); },[source]);
  async function open(live = false) {
    setError('');
    try { setSource(await post('/sources/read',{ citation,live })); }
    catch (e) { setError((e as Error).message); }
  }
  return <div className="stack"><button ref={trigger} className="link" onClick={() => open()}>{label}</button>
    {error && <p role="alert">{error}</p>}
    {source && <section className="card stack" aria-label="Saved source"><h4>{source.title}</h4>
      <small>{source.live ? 'Current text' : 'Saved revision ' + source.revision.slice(0,12)} · {citation.kind}</small>
      {source.state === 'changed' && <p>The working text has changed. <Button onClick={() => open(!source.live)}>{source.live ? 'Return to cited revision' : 'Read current text'}</Button></p>}
      {source.state === 'removed' && <p>The original entry has been removed from the working book.</p>}
      <div tabIndex={0} style={{ whiteSpace: 'pre-wrap',overflowWrap: 'anywhere',maxHeight: '22rem',overflow: 'auto' }}>
        {source.passage.slice(0,source.start)}{source.end > source.start && <mark ref={highlight}>{source.passage.slice(source.start,source.end)}</mark>}{source.passage.slice(source.end)}</div>
      <div><Button onClick={() => { setSource(null); trigger.current?.focus(); }}>Close source</Button></div>
    </section>}
  </div>;
}
