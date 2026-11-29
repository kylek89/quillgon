import { useEffect, useState } from 'react';
import { BookOpen, FolderOpen, Feather, ArrowRight, Clock } from 'lucide-react';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { ago } from '../lib/util';
import type { BookKind } from '@quillgon/core';
import { NewBookForm } from './new-book-form';
import { Badge, Button } from '../components/ui';

import { WelcomeLibrary } from './library';

export function Welcome() {
  const { refresh, toast, go, fail } = useApp();
  const [recent, setRecent] = useState<{ dir: string; title: string; opened: string; kind?: BookKind }[]>([]);
  const [openPath, setOpenPath] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get('/health').then((h) => setRecent(h.recent ?? []), fail('Could not reach the Quillgon server'));
  }, [fail]);

  const open = async (d: string) => {
    setBusy(true);
    try {
      await post('/open', { dir: d });
      go('dashboard');
      await refresh();
    } catch (e) {
      toast({ kind: 'error', message: 'Could not open that folder', detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const sample = async () => {
    setBusy(true);
    try {
      await post('/open-sample');
      go('dashboard');
      await refresh();
    } catch (e) {
      toast({ kind: 'error', message: 'Could not open the sample', detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const choose = async () => {
    const d = await window.quillgon?.chooseFolder?.().catch(fail('Could not choose a folder'));
    if (d) open(d);
  };

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <div style={{ display: 'grid', placeItems: 'center', marginBottom: 20 }}>
          <span className="brand-mark" style={{ width: 52, height: 52, borderRadius: 14 }}>
            <Feather size={36} strokeWidth={1.4} />
          </span>
        </div>
        <h1>Quillgon</h1>
        <p className="tag">A considered space for your next book. From the first idea to the final page.</p>
        <WelcomeLibrary />
        <div className="welcome-grid">
          <div className="card">
            <h3>Start a new book</h3>
            <NewBookForm busy={busy} setBusy={setBusy} />
          </div>
          <div className="stack">
            <div className="card">
              <h3>Open a book</h3>
              {recent.length > 0 && (
                <div className="list" style={{ marginBottom: 12 }}>
                  {recent.slice(0, 5).map((r) => (
                    <button key={r.dir} className="list-item" onClick={() => open(r.dir)} disabled={busy}>
                      <Clock size={15} className="faint" />
                      <span className="grow">
                        <div className="primary-text serif">{r.title}</div>
                        <div className="secondary-text">{r.dir}</div>
                      </span>
                      {r.kind && r.kind !== 'novel' && <Badge kind="accent">{r.kind === 'memoir' ? 'Memoir' : r.kind === 'guide' ? 'Guide' : 'Life story'}</Badge>}
                      <span className="end faint">{ago(r.opened)}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="row">
                <input className="input grow" value={openPath} onChange={(e) => setOpenPath(e.target.value)} placeholder="/path/to/book" onKeyDown={(e) => e.key === 'Enter' && openPath && open(openPath)} />
                {window.quillgon?.chooseFolder ? (
                  <Button icon={<FolderOpen />} onClick={choose}>
                    Browse
                  </Button>
                ) : (
                  <Button icon={<ArrowRight />} disabled={!openPath} onClick={() => open(openPath)}>
                    Open
                  </Button>
                )}
              </div>
            </div>
            <div className="card">
              <h3>Explore the sample</h3>
              <p className="muted" style={{ lineHeight: 1.55, marginBottom: 12 }}>
                <span className="serif" style={{ color: 'var(--text)' }}>The Tidekeeper’s Ledger</span> is a 12-scene Cornish mystery, already written. Change a fact and watch the ripple.
              </p>
              <Button onClick={sample} disabled={busy} icon={<BookOpen />}>
                Open the sample novella
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
