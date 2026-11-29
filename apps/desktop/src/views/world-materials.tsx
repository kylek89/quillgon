import { useEffect,useState } from 'react';
import type { WorldType, WorldEntry, worldCatalog, PassageCitation } from '@quillgon/core';
import { Button,Field } from '../components/ui';
import { SavedSource } from '../components/saved-source';
import { get,post,put } from '../lib/api';
import { useApp } from '../lib/app';

type Catalog = ReturnType<typeof worldCatalog>;
const emptyField = (): WorldType['fields'][number] => ({ key: '',label: '',kind: 'text',required: false,choices: [] });
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60);
const fresh = (type: string): WorldEntry => ({ id: 'world-' + crypto.randomUUID(),type,title: '',aliases: [],relations: [],values: {},effective: null,disclosed: null });

export function WorldMaterials({ initial }: { initial?: string }) {
  const { project,refresh } = useApp();
  const [data,setData] = useState<Catalog | null>(null),[type,setType] = useState(''),[record,setRecord] = useState<WorldEntry | null>(null);
  const [typeName,setTypeName] = useState(''),[editType,setEditType] = useState(''),[fields,setFields] = useState([emptyField()]);
  const [query,setQuery] = useState(''),[reason,setReason] = useState(''),[error,setError] = useState(''),[notice,setNotice] = useState(''),[busy,setBusy] = useState(false);
  const [link,setLink] = useState(''),[relationship,setRelationship] = useState(''),[citation,setCitation] = useState<PassageCitation | null>(null);
  const [sources,setSources] = useState<{ id: string;kind: string;title: string }[]>([]);
  useEffect(() => { let live = true;
    Promise.all([get<Catalog>('/world'),get<{ subjects: typeof sources;attachments: { id: string;versions: { filename: string }[] }[] }>('/sources')]).then(([c,s]) => {
      if (!live) return;
      const selected = c.entries.find(v => v.id === initial); setType(selected?.type ?? initial ?? c.types[0]?.id ?? ''); setRecord(selected ?? null);setData(c);
      setSources([...s.subjects.filter(v => ['character','scene','location','thread'].includes(v.kind)),...s.attachments.map(a => ({ id: a.id,kind: 'material',title: a.versions.at(-1)?.filename ?? a.id }))]);
    },e => { if (live) setError(e.message); });return () => { live = false; };
  },[initial]);
  async function save(payload: object,message: string) {
    if (!data) return false; setBusy(true);setError('');setNotice('');
    try { const c = await put<Catalog>('/world',{ ...payload,basis: data.basis }); setData(c);setNotice(message);await refresh();return true; }
    catch (e) { setError((e as Error).message);return false; } finally { setBusy(false); }
  }
  const selected = data?.types.find(t => t.id === type);
  const links = [...sources,...(data?.entries ?? []).map(e => ({ id: e.id,kind: 'world',title: e.title }))].filter(v => v.id !== record?.id);
  const patchField = (i: number,patch: Partial<WorldType['fields'][number]>) => setFields(old => old.map((f,n) => n === i ? { ...f,...patch } : f));
  return <div className="page"><div className="page-inner stack lg"><h1>Book materials</h1>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {data && <><details><summary>Define a material type</summary><fieldset className="card stack" disabled={busy}>
      <Field label="Type to edit"><select value={editType} onChange={e => { const t = data.types.find(t => t.id === e.target.value);
        setEditType(t?.id ?? '');setTypeName(t?.title ?? '');setFields(t?.fields ?? [emptyField()]); }}><option value="">New type</option>{data.types.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
      <Field label="Material type name"><input value={typeName} onChange={e => setTypeName(e.target.value)} /></Field>
      {fields.map((f,i) => <fieldset key={i} className="stack"><legend>Field {i+1}</legend><Field label="Field name"><input value={f.label} onChange={e => patchField(i,{ label: e.target.value })} /></Field>
        <Field label="Value type"><select value={f.kind} onChange={e => patchField(i,{ kind: e.target.value as typeof f.kind })}>
          {(['text','number','boolean','choice'] as const).map(k => <option key={k}>{k}</option>)}</select></Field>
        {f.kind === 'choice' && <Field label="Choices, one per line"><textarea value={f.choices.join('\n')} onChange={e => patchField(i,{ choices: e.target.value.split('\n') })} /></Field>}
        <label><input type="checkbox" checked={f.required} onChange={e => patchField(i,{ required: e.target.checked })} /> Required</label>
        <Button onClick={() => setFields(old => old.filter((_,n) => n !== i))}>Remove field</Button></fieldset>)}
      <div className="btn-row"><Button onClick={() => setFields(old => [...old,emptyField()])}>Add field</Button><Button disabled={!typeName.trim()} onClick={async () => {
        const id = editType || slug(typeName);const ok = await save({ action: 'type',type: { id,title: typeName,fields: fields.map(f => ({ ...f,key: f.key || slug(f.label),choices: f.choices.filter(Boolean) })) } },'Material type saved.');
        if (ok) { setType(id);setEditType(id);setRecord(null); }
      }}>Save material type</Button></div></fieldset></details>
      <Field label="Collection"><select value={type} onChange={e => { setType(e.target.value);setRecord(null);setCitation(null); }}>
        <option value="">Choose a collection</option>{data.types.map(t => <option value={t.id} key={t.id}>{t.title}</option>)}</select></Field>
      {selected && <><Field label="Find in this collection"><input type="search" value={query} onChange={e => setQuery(e.target.value)} /></Field>
        {data.entries.filter(e => e.type === type && JSON.stringify([e.title,e.aliases,e.values]).toLowerCase().includes(query.toLowerCase())).map(e =>
          <button className="link" key={e.id} onClick={() => { setRecord(structuredClone(e));setCitation(null); }}>{e.title}</button>)}
        <div><Button onClick={() => { setRecord(fresh(type));setCitation(null); }}>New material entry</Button></div>
        {record && <fieldset className="card stack" disabled={busy}><legend>{selected.title} entry</legend>
          <Field label="Entry title"><input value={record.title} onChange={e => setRecord({ ...record,title: e.target.value })} /></Field>
          <Field label="Aliases, one per line"><textarea value={record.aliases.join('\n')} onChange={e => setRecord({ ...record,aliases: e.target.value.split('\n') })} /></Field>
          {selected.fields.map(f => { const current = record.values[f.key];const set = (v: string|number|boolean|undefined) => {
            const values = { ...record.values };if (v === undefined) delete values[f.key];else values[f.key] = v;setRecord({ ...record,values });
          };
          return <Field key={f.key} label={f.label}>{f.kind === 'choice' || f.kind === 'boolean' ? <select value={String(current ?? '')} onChange={e => set(e.target.value === '' ? undefined : f.kind === 'boolean' ? e.target.value === 'true' : e.target.value)}>
            <option value="">Choose</option>{(f.kind === 'choice' ? f.choices : ['true','false']).map(v => <option key={v}>{v}</option>)}</select> :
            f.kind === 'number' ? <input type="number" value={Number.isFinite(current) ? Number(current) : ''} onChange={e => set(e.target.value ? Number(e.target.value) : undefined)} /> :
              <textarea value={String(current ?? '')} onChange={e => set(e.target.value)} />}</Field>; })}
          {(['effective','disclosed'] as const).map(k => <Field key={k} label={k === 'effective' ? 'First true in story time' : 'First disclosed to readers'}><select value={record[k] ?? ''} onChange={e => setRecord({ ...record,[k]: e.target.value || null })}>
            <option value="">Story start</option>{project?.scenes.map((s,i) => <option key={s.id} value={s.id}>{i+1}. {s.card.title} · {s.id}</option>)}</select></Field>)}
          <Field label="Relationship label"><input value={relationship} onChange={e => setRelationship(e.target.value)} /></Field>
          <Field label="Related entry"><select value={link} onChange={e => setLink(e.target.value)}><option value="">Choose an entry</option>
            {links.map(v => <option key={v.kind+v.id} value={v.kind + '/' + v.id}>{v.kind} · {v.title} · {v.id}</option>)}</select></Field>
          <div><Button disabled={!relationship.trim() || !link} onClick={() => { const [kind,id] = link.split('/');setRecord({ ...record,relations: [...record.relations,{ kind: kind as WorldEntry['relations'][number]['kind'],id,label: relationship }] });setLink('');setRelationship(''); }}>Add relationship</Button></div>
          {record.relations.map((r,i) => <div key={i}>{r.label} · {r.id} <Button onClick={() => setRecord({ ...record,relations: record.relations.filter((_,n) => n !== i) })}>Remove relationship</Button></div>)}
          <div className="btn-row"><Button disabled={!record.title.trim()} onClick={() => save({ action: 'entry',entry: { ...record,aliases: record.aliases.filter(Boolean) } },'Material entry saved.')}>Save material entry</Button>
            {data.entries.some(e => e.id === record.id) && <Button onClick={async () => { try { setCitation(await post('/sources/cite',{ kind: 'world',key: record.id })); } catch(e) { setError((e as Error).message); } }}>Cite saved entry</Button>}</div>
          {citation && <SavedSource citation={citation} label="Read cited material" />}</fieldset>}
        <details><summary>Sidebar placement</summary><Field label="Reason for changing the sidebar"><input value={reason} onChange={e => setReason(e.target.value)} /></Field>
          <Button disabled={busy || !reason.trim()} onClick={() => save({ action: 'propose-navigation',type,sidebar: !selected.sidebar,reason },'Sidebar change ready for review.')}>{selected.sidebar ? 'Propose removing sidebar link' : 'Propose sidebar link'}</Button></details>
      </>}
      {data.navigation.filter(n => n.state === 'pending').map(n => <section key={n.id} className="card stack"><h3>Review sidebar change</h3>
        <p>{n.sidebar ? 'Add ' : 'Remove '}{data.types.find(t => t.id === n.type)?.title} · {n.reason}</p><div className="btn-row">{[true,false].map(accept =>
          <Button key={String(accept)} disabled={busy} onClick={() => save({ action: 'decide-navigation',id: n.id,accept },accept ? 'Sidebar updated.' : 'Sidebar proposal declined.')}>{accept ? 'Accept sidebar change' : 'Decline'}</Button>)}</div></section>)}
    </>}</div></div>;
}
