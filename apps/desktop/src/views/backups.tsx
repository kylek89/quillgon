import { useEffect, useState } from 'react';
import type { RestorePoint } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { downloadBookFile, get, post, uploadArchive } from '../lib/api';

type Diagnosis = { book: string; checked: string; scenes: number; characters: number; backups: number;
  damaged: { revision: string; kind?: string; scene: string | null }[]; issues: { file: string; field: string; severity: string }[] };

export function BackupPanel({ book, series }: { book: string; series: string | null }) {
  const [kind, setKind] = useState('book'), [name, setName] = useState(''), [audio, setAudio] = useState(false);
  const [media,setMedia] = useState(true);
  const [points, setPoints] = useState<RestorePoint[]>([]), [chosen, setChosen] = useState('');
  const [version, setVersion] = useState(0), [report, setReport] = useState<Diagnosis | null>(null);
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const subject = kind === 'series' && series ? series : book;
  useEffect(() => {
    let active = true;
    setPoints([]); setChosen('');
    get<RestorePoint[]>('/library/backups/' + subject).then(items => {
      if (active) { setPoints(items); setChosen(items[0]?.id ?? ''); }
    }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [subject, version]);
  async function act(action: () => Promise<void>) {
    setError(''); setNotice(''); setBusy(true);
    try { await action(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function check() { setReport(await get<Diagnosis>('/library/integrity/' + book)); }
  return <details><summary>Backups and recovery</summary><fieldset className="stack" disabled={busy}>
    <legend>Restore points</legend>
    {series && <Field label="Back up"><select className="select" value={kind} onChange={e => setKind(e.target.value)}><option value="book">This book</option><option value="series">Entire series</option></select></Field>}
    <Field label="Restore point name"><input className="input" value={name} maxLength={200} onChange={e => setName(e.target.value)} /></Field>
    <label><input type="checkbox" checked={media} onChange={e => setMedia(e.target.checked)} /> Include artwork files</label>
    <label><input type="checkbox" checked={audio} onChange={e => setAudio(e.target.checked)} /> Include private recordings</label>
    <div><Button disabled={!name.trim()} onClick={() => act(async () => {
      await post('/library/backups', { [kind]: subject, name, audio, media }); setVersion(n => n + 1); setName(''); setNotice('Restore point saved.');
    })}>Create restore point</Button></div>
    {!!points.length && <><Field label="Saved restore point"><select className="select" value={chosen} onChange={e => setChosen(e.target.value)}>
      {points.map(p => <option key={p.id} value={p.id}>{p.name} · {new Date(p.created).toLocaleString()}</option>)}</select></Field>
      <div><Button disabled={!chosen} onClick={() => act(() => downloadBookFile('/library/archives/' + chosen + '/download', 'quillgon-' + chosen + '.qga'))}>Download portable archive</Button></div></>}
    <div><Button onClick={() => act(check)}>Check book integrity</Button></div>
    {report && <section className="card stack"><h3>Book integrity</h3><p>{report.scenes} scenes · {report.characters} characters · {report.damaged.length} damaged revisions</p>
      {report.issues.map((issue, i) => <p key={i}>{issue.severity} · {issue.file} · {issue.field}</p>)}
      {report.damaged.map(r => <div key={r.revision}><p>{r.scene ?? 'Historical passage'} · {r.revision.slice(0, 12)}</p>
        <Button disabled={!chosen} onClick={() => act(async () => { await post('/library/archives/repair', { book, point: chosen, revision: r.revision,kind:r.kind }); await check(); setNotice('Saved source repaired.'); })}>Repair from selected point</Button></div>)}
      <div><Button onClick={() => act(() => downloadBookFile('/library/integrity/' + book, 'quillgon-diagnostics.json'))}>Download diagnostics</Button></div>
    </section>}
    {error && <p role="alert">{error}</p>}<span role="status">{busy ? 'Working…' : notice}</span>
  </fieldset></details>;
}

export function RestoreArchive({ restored }: { restored: () => Promise<unknown> }) {
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  async function restore() {
    if (!file) return;
    setError(''); setNotice(''); setBusy(true);
    try { const result = await uploadArchive(file); await restored(); setNotice('Restored ' + result.books.length + (result.books.length === 1 ? ' book.' : ' books.')); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <details><summary>Restore a portable archive</summary><fieldset className="stack" disabled={busy}><legend>Import into this library</legend>
    <Field label="Quillgon archive"><input type="file" accept=".qga,application/gzip" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field>
    <div><Button disabled={!file} onClick={restore}>Restore archive</Button></div>{error && <p role="alert">{error}</p>}<span role="status">{notice}</span>
  </fieldset></details>;
}
