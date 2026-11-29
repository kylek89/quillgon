import { useEffect, useState } from 'react';
import { Button, Field } from '../components/ui';
import { get, post, subscribe } from '../lib/api';
import { useApp } from '../lib/app';
import type { Job } from '../lib/types';
import type { PassageCitation } from '@quillgon/core';
import { SavedSource } from '../components/saved-source';

interface Run extends Job {
  book: string; started: number; updated: number; calls: number; completed?: number; total?: number;
  resumable: boolean; dismissed?: boolean; requested?: string;
}
interface Call {
  citation?: PassageCitation;
  profile?: string; task?: string; fallback?: boolean;
  seq: number; agent: string; provider: string; model: string; started: number; finished?: number;
  requestHash: string; inputTokens?: number; outputTokens?: number; error?: string; request?: unknown;
}
interface Detail {
  id: string; state: string; history: { at: number; stage: string; detail: string }[];
  calls: Call[]; plan?: { steps: { scene: string; state: string; words?: number }[] };
}
const date = (at: number) => new Date(at).toLocaleString();
export function BookActivity({ id }: { id?: string }) {
  const { project, go } = useApp();
  const [runs, setRuns] = useState<Run[]>([]), [detail, setDetail] = useState<Detail | null>(null), [call, setCall] = useState<Call | null>(null);
  const [filter, setFilter] = useState('current'), [error, setError] = useState(''), [busy, setBusy] = useState(false), [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true, timer: number | undefined;
    let sequence = 0;
    const load = async () => {
      const current = ++sequence;
      try {
        const [items, selected] = await Promise.all([get<Run[]>('/activity'), id ? get<Detail>('/activity/' + id) : null]);
        if (live && current === sequence) { setRuns(items); setDetail(selected); }
      } catch (e) { if (live && current === sequence) setError((e as Error).message); }
    };
    void load();
    const off = subscribe(type => {
      if ((type === 'job' || type === 'reconnected') && timer === undefined) timer = window.setTimeout(() => { timer = undefined; void load(); }, 250);
    });
    return () => { live = false; off(); clearTimeout(timer); };
  }, [id, version]);
  useEffect(() => { setError(''); setCall(null); }, [id]);
  async function control(action: string) {
    if (!id) return; setBusy(true); setError('');
    try { await post('/activity/' + id + '/control', { action }); setVersion(v => v + 1); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const selected = runs.find(r => r.id === id);
  const visible = runs.filter(r => filter === 'all' || (filter === 'dismissed' ? r.dismissed : !r.dismissed));
  return <div className="page"><div className="page-inner stack lg"><h1>Book activity</h1>
    {error && <p role="alert">{error}</p>}
    {selected && detail && detail.id === id ? <section className="card stack" aria-label="Run details">
      <div className="card-head"><h2 className="grow">{selected.name}</h2><Button onClick={() => go('activity')}>All runs</Button></div>
      <p>{selected.state} · Started {date(selected.started)}{selected.requested && ' · ' + selected.requested + ' requested'}</p>
      {selected.total !== undefined && <p>Saved scenes · {selected.completed} of {selected.total}</p>}
      {selected.error && <p>{selected.error}</p>}
      <div className="btn-row">
        {selected.book === project?.book.book_id && selected.state === 'running' && <>
          {selected.total !== undefined && <Button disabled={busy || !!selected.requested} onClick={() => control('pause')}>Pause run</Button>}
          <Button disabled={busy || !!selected.requested} onClick={() => control('cancel')}>Cancel run</Button>
        </>}
        {selected.book === project?.book.book_id && selected.resumable && <Button variant="primary" disabled={busy} onClick={() => control('resume')}>Resume remaining work</Button>}
        {selected.state !== 'running' && !selected.dismissed && <Button disabled={busy} onClick={() => control('dismiss')}>Dismiss run</Button>}
      </div>
      {detail.plan && <details><summary>Scene checkpoints</summary><ul>{detail.plan.steps.map(s => <li key={s.scene}>{s.scene} · {s.state}{s.words !== undefined && ' · ' + s.words + ' words'}</li>)}</ul></details>}
      <details><summary>Progress history</summary><ol>{detail.history.map((e, i) => <li key={i}>{date(e.at)} · {e.stage} {e.detail}</li>)}</ol></details>
      <h3>Model calls</h3>{detail.calls.length ? <ul>{detail.calls.map(c => <li key={c.seq}>
        <Button onClick={() => get<Call>('/activity/' + id + '/calls/' + c.seq).then(setCall, e => setError(e.message))}>Call {c.seq} · {c.agent}</Button>
        {' · ' + c.provider + ' / ' + c.model}{c.error && ' · failed'}</li>)}</ul> : <p>No model calls recorded.</p>}
      {call && <section className="stack" aria-label="Call receipt"><h4>Call {call.seq} · {call.agent}</h4><p>{call.provider} / {call.model}{call.inputTokens !== undefined && ' · ' + call.inputTokens + ' input tokens · ' + call.outputTokens + ' output tokens'}</p>
        {call.profile && <p>{call.fallback ? 'Fallback connection' : 'Primary connection'} · {call.profile} · {call.task}</p>}
        {call.citation && <SavedSource key={call.seq} citation={call.citation} label="Read recorded call context" />}
        {call.error && <p>{call.error}</p>}<details><summary>Exact request</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(call.request, null, 2)}</pre></details></section>}
    </section> : <>
      <Field label="Show runs"><select className="select" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="current">Current activity</option><option value="dismissed">Dismissed</option><option value="all">All runs</option></select></Field>
      {visible.length ? <ul className="stack">{visible.map(r => <li key={r.id}><Button onClick={() => go('activity', r.id)}>{r.name} · {date(r.started)}</Button>
        {' · ' + r.state}{r.total !== undefined && ' · ' + r.completed + ' of ' + r.total + ' scenes'}</li>)}</ul> : <p>No runs in this view.</p>}
    </>}
  </div></div>;
}
