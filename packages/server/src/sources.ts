import path from 'node:path';
import { editWorld,worldCatalog,saveContext,getContext,contextHistory,assignContext,assignedContext } from '@quillgon/core';
import { unzipSync, strFromU8 } from 'fflate';
import xml from 'xml-js';
import { z } from 'zod';
import { attachmentList, attachmentSubjects, chatPins, importAttachment, linkAttachment, originalBytes, PassageCitation,
  pinCurrentSource, readCitation, saveChatPins, searchAttachments, SourceKind } from '@quillgon/core';
import { Binary, type RegisterRoute } from './routes.js';

const limit = 2_000_000;
function docxText(bytes: Uint8Array) {
  const files = unzipSync(bytes,{ filter: f => f.name === 'word/document.xml' && f.originalSize <= 12_000_000 });
  if (!files['word/document.xml']) throw new Error('The Word document has no readable document body within the import limit.');
  const document = strFromU8(files['word/document.xml']);
  if (/<!DOCTYPE/i.test(document)) throw new Error('The document contains an unsupported XML document type.');
  const nodes = xml.xml2js(document,{ compact: false,ignoreComment: true }) as xml.Element;
  function walk(el: xml.Element): string {
    const local = el.name?.split(':').at(-1);
    if (local === 'del' || local === 'instrText') return '';
    if (local === 't') return (el.elements ?? []).map(e => String(e.text ?? '')).join('');
    if (local === 'tab') return '\t';
    if (local === 'br' || local === 'cr') return '\n';
    return (el.elements ?? []).map(walk).join('') + (local === 'p' ? '\n' : '');
  }
  return walk(nodes).trimEnd();
}
export async function extractAttachment(filename: string, bytes: Buffer, description: string) {
  const format = path.extname(filename).slice(1).toLowerCase();
  if (!bytes.length || bytes.length > 12 * 1024 * 1024) throw new Error('Choose a source file of up to 12 MB.');
  if (format === 'txt' || format === 'md') return { text: new TextDecoder('utf-8',{ fatal: true }).decode(bytes),format,extraction: 'text' as const };
  if (format === 'docx') return { text: docxText(bytes),format,extraction: 'document' as const };
  if (format === 'pdf') {
    const { getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(Uint8Array.from(bytes),{ useSystemFonts: false });
    try {
      let length = 0; const pages: string[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const text = content.items.flatMap(item => 'str' in item ? [item.str + (item.hasEOL ? '\n' : ' ')] : []).join('').trim();
        pages.push(text); length += text.length;
        if (length > limit || i > 1500) throw new Error('Split this PDF into shorter source documents.');
        page.cleanup();
      }
      const text = pages.join('\n\n').trim();
      if (text) return { text,format,extraction: 'pdf' as const };
    } finally { await pdf.loadingTask.destroy(); }
  } else if (!['png','jpg','jpeg','webp'].includes(format)) throw new Error('Choose Markdown, text, Word, PDF, PNG, JPEG or WebP.');
  if (!description.trim()) throw new Error('Supply a searchable description or transcription for this image or scanned PDF.');
  return { text: description.trim(),format,extraction: 'description' as const };
}
export function registerSourceRoutes(route: RegisterRoute) {
  route('GET','/api/world',({ engine }) => worldCatalog(engine.store.dir));
  route('GET','/api/context',({ engine }) => contextHistory(engine.store));
  route('POST','/api/context',({ engine,body }) => saveContext(engine.store,body));
  route('GET','/api/context/:id',({ engine,params }) => {
    const r = getContext(engine.store,params.id);
    return { ...r,assigned:r.policy.scene ? assignedContext(engine.store,r.policy.scene).id : null };
  });
  route('PUT','/api/context/:id',({ engine,params,body }) => assignContext(engine.store,params.id,body));
  route('PUT','/api/world',({ engine,body }) => editWorld(engine.store,body));
  route('GET','/api/sources',({ engine }) => ({ attachments: attachmentList(engine.store),subjects: attachmentSubjects(engine.store) }));
  route('GET','/api/sources/search',({ engine,query }) => searchAttachments(engine.store,query.get('q') ?? ''));
  route('POST','/api/sources/import',async ({ engine,body }) => {
    const source = z.object({ id: z.string().optional(),basis: z.string().optional(),filename: z.string().min(1).max(240),
      title: z.string().trim().min(1).max(250),data: z.string().max(17_000_000),description: z.string().max(limit).default('') }).parse(body);
    const bytes = Buffer.from(source.data,'base64');
    const extracted = await extractAttachment(source.filename,bytes,source.description);
    return importAttachment(engine.store,{ ...source,bytes,...extracted });
  });
  route('PUT','/api/sources/:id/subjects',({ engine,params,body }) => linkAttachment(engine.store,params.id,body));
  route('GET','/api/sources/:id/original/:version',({ engine,params }) => new Binary('application/octet-stream',originalBytes(engine.store.dir,params.id,Number(params.version)).bytes));
  route('GET','/api/sources/pins/:chat',({ engine,params }) => chatPins(engine.store,params.chat));
  route('PUT','/api/sources/pins/:chat',({ engine,params,body }) => saveChatPins(engine.store,params.chat,body));
  route('POST','/api/sources/cite',({ engine,body }) => {
    const s = z.object({ kind: SourceKind,key: z.string(),start: z.number().int().optional(),end: z.number().int().optional() }).parse(body);
    return pinCurrentSource(engine.store,s.kind,s.key,s.start,s.end);
  });
  route('POST','/api/sources/read',({ engine,body }) => readCitation(engine.store,PassageCitation.parse(body.citation),body.live === true));
}
