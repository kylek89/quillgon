import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { zipSync, unzipSync, strFromU8, strToU8, type Zippable } from 'fflate';
import { z } from 'zod';
import { approvedEdition, canonical, saveArtworkPublication, PublicationMetadata, readApprovedRevision, readingIndex, type GraphStore } from '@quillgon/core';
import { coverImage } from './covers.js';

export const PublicationFormat = z.enum(['md', 'docx', 'epub', 'pdf']);
export type PublicationFormat = z.infer<typeof PublicationFormat>;
export const publicationTypes = { md: 'text/markdown; charset=utf-8', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', epub: 'application/epub+zip', pdf: 'application/pdf' };
const settings = 'edition/publication.json';
const hash = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export function savedPublication(dir: string) {
  const filename = path.join(dir, settings);
  return fs.existsSync(filename) ? PublicationMetadata.parse(JSON.parse(fs.readFileSync(filename, 'utf8'))) : null;
}
export function publicationSettings(store: GraphStore) {
  return savedPublication(store.dir) ?? PublicationMetadata.parse({ title: store.book.title, front: store.book.kind === 'novel' ? '' : store.readReport('authors-note.md')?.trim() ?? '' });
}
export function selectedCoverChange(store: GraphStore, version: string) {
  const filename = path.join(store.dir,settings);
  return {file:settings,before:fs.existsSync(filename) ? fs.readFileSync(filename,'utf8') : null,
    after:JSON.stringify({...publicationSettings(store),cover:version},null,2)+'\n'};
}
export async function savePublicationSettings(store: GraphStore, input: unknown) {
  const { metadata, basis } = z.object({ metadata: PublicationMetadata, basis: z.string() }).parse(input);
  if (hash(canonical(publicationSettings(store))) !== basis) throw new Error('Publication settings changed. Reopen them before saving.');
  if (metadata.cover) coverImage(store.dir, metadata.cover);
  const filename = path.join(store.dir, settings);
  const files = saveArtworkPublication(store.dir,{file:settings,before:fs.existsSync(filename) ? fs.readFileSync(filename,'utf8') : null,
    after:JSON.stringify(metadata,null,2)+'\n'},metadata.cover ?? null);
  await store.commit('Save publication details', { files });
}
export function publicationForm(store: GraphStore) {
  const metadata = publicationSettings(store);
  return { metadata, basis: hash(canonical(metadata)) };
}
interface Section { id: string; title: string; paragraphs: string[] }
interface Copy { meta: PublicationMetadata; sections: Section[]; cover: Buffer | null; fingerprint: string; date: string }
const xml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' })[c]!);
const split = (s: string) => s.trim().split(/\r?\n\s*\r?\n/).filter(Boolean);
const line = (m: PublicationMetadata) => [m.series, m.volume && 'Volume ' + m.volume].filter(Boolean).join(' · ');
function approvedCopy(store: GraphStore, edition?: string): Copy {
  const index = readingIndex(store.dir, edition), meta = publicationSettings(store);
  if (!index.chapters.length) throw new Error('Approve a scene before publishing the reading copy.');
  const cover = meta.cover ? coverImage(store.dir, meta.cover) : null;
  const sections: Section[] = [];
  if (meta.front) sections.push({ id: 'front', title: 'A note from the author', paragraphs: split(meta.front) });
  const multiAct = new Set(index.chapters.map(c => c.act)).size > 1;
  let lastAct = '';
  for (const ch of index.chapters) {
    if (multiAct && lastAct !== ch.act) { sections.push({ id: 'act-' + ch.act, title: ch.actTitle || ch.act, paragraphs: [] }); lastAct = ch.act; }
    const paragraphs = ch.scenes.flatMap((s, i) => [...(i ? ['* * *'] : []), ...split(readApprovedRevision(store.dir, s.revision).passage)]);
    sections.push({ id: 'chapter-' + ch.id, title: ch.title || ch.id, paragraphs });
  }
  if (meta.disclosure) sections.push({ id: 'disclosure', title: 'Authorship disclosure', paragraphs: split(meta.disclosure) });
  if (meta.passageDisclosure) {
    const paragraphs = index.chapters.flatMap(ch => ch.scenes.flatMap(s => {
      const record = readApprovedRevision(store.dir,s.revision);
      const ranges = record.authorship ?? [{ start: 0,end: record.passage.length,by: 'unrecorded' }];
      return [ch.title + ' · ' + record.card.title,...ranges.map(r => r.by + ' · ' + r.start + '–' + r.end + ' · ' + record.passage.slice(r.start,r.end))];
    }));
    sections.push({ id: 'passage-authorship',title: 'Passage authorship',paragraphs });
  }
  const accepted = Object.values(approvedEdition(store.dir, index.edition).accepted);
  const fingerprint = hash(canonical([1, index.edition, meta, cover && hash(cover)]));
  let date = accepted.flatMap(r => r.approvedAt ? [r.approvedAt] : []).sort().at(-1);
  if (!date) {
    // Older receipts predate approval timestamps. Keep the first publication date portable.
    const folder = path.join(store.dir, 'edition', 'publications', fingerprint), saved = path.join(folder, 'published.json');
    fs.mkdirSync(folder, { recursive: true });
    if (!fs.existsSync(saved)) {
      try { fs.writeFileSync(saved, JSON.stringify(new Date().toISOString()), { flag: 'wx' }); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    }
    date = z.iso.datetime().parse(JSON.parse(fs.readFileSync(saved, 'utf8')));
  }
  return { meta, sections, cover, fingerprint, date };
}
const epubNs = 'http://www.w3.org/1999/xhtml';
const xhtml = (title: string, body: string) => '<?xml version="1.0" encoding="utf-8"?><html xmlns="' + epubNs + '" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en"><head><title>' + xml(title) + '</title></head><body>' + body + '</body></html>';
function markdown({ meta, sections, cover }: Copy) {
  return Buffer.from([...(cover ? ['![Book cover](data:image/png;base64,' + cover.toString('base64') + ')'] : []),
    '# ' + meta.title, meta.author, line(meta),
    ...sections.flatMap(s => ['## ' + s.title, ...s.paragraphs])].filter(Boolean).join('\n\n') + '\n');
}
const fixedDate = () => new Date(2000, 0, 1);
function epub({ meta, sections, cover, fingerprint, date }: Copy) {
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  };
  const page = (id: string, title: string, body: string) => { files['EPUB/' + id + '.xhtml'] = strToU8(xhtml(title, body)); };
  page('title', meta.title, '<h1>' + xml(meta.title) + '</h1><p>' + xml(meta.author) + '</p><p>' + xml(line(meta)) + '</p>');
  if (cover) { files['EPUB/cover.png'] = cover; page('jacket', 'Cover', '<img src="cover.png" alt="Book cover" style="max-width:100%;height:auto"/>'); }
  for (const s of sections) page(s.id, s.title, '<h1>' + xml(s.title) + '</h1>' + s.paragraphs.map(p => '<p>' + xml(p).replace(/\n/g, '<br/>') + '</p>').join(''));
  page('nav', 'Contents', '<nav epub:type="toc"><h1>Contents</h1><ol>' + sections.map(s => '<li><a href="' + s.id + '.xhtml">' + xml(s.title) + '</a></li>').join('') + '</ol></nav>');
  const ids = [...(cover ? ['jacket'] : []), 'title', ...sections.map(s => s.id)];
  const metaSeries = meta.series ? '<meta property="belongs-to-collection" id="collection">' + xml(meta.series) + '</meta><meta refines="#collection" property="collection-type">series</meta>' + (meta.volume ? '<meta refines="#collection" property="group-position">' + xml(meta.volume) + '</meta>' : '') : '';
  files['EPUB/book.opf'] = strToU8('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">urn:sha256:' + fingerprint + '</dc:identifier><dc:title>' + xml(meta.title) + '</dc:title><dc:language>en</dc:language>' + (meta.author ? '<dc:creator>' + xml(meta.author) + '</dc:creator>' : '') + '<meta property="dcterms:modified">' + date.slice(0, 19) + 'Z</meta>' + metaSeries + '</metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>' + (cover ? '<item id="cover" href="cover.png" properties="cover-image" media-type="image/png"/>' : '') + ids.map(id => '<item id="' + id + '" href="' + id + '.xhtml" media-type="application/xhtml+xml"/>').join('') + '</manifest><spine>' + ids.map(id => '<itemref idref="' + id + '"/>').join('') + '</spine></package>');
  return Buffer.from(zipSync(files, { mtime: fixedDate() }));
}

async function docx({ meta, sections, cover, date }: Copy) {
  const { Document, HeadingLevel, ImageRun, Packer, Paragraph } = await import('docx');
  const content: InstanceType<typeof Paragraph>[] = [];
  if (cover) {
    const scale = Math.min(480 / cover.readUInt32BE(16), 680 / cover.readUInt32BE(20));
    const image = new ImageRun({ type: 'png', data: cover, transformation: { width: Math.round(cover.readUInt32BE(16) * scale), height: Math.round(cover.readUInt32BE(20) * scale) },
      altText: { name: 'Book cover', description: meta.title, title: 'Book cover' } });
    content.push(new Paragraph({ children: [image] }));
  }
  content.push(new Paragraph({ text: meta.title, heading: HeadingLevel.TITLE }));
  for (const text of [meta.author, line(meta)]) if (text) content.push(new Paragraph(text));
  for (const section of sections) {
    content.push(new Paragraph({ text: section.title, heading: HeadingLevel.HEADING_1 }));
    for (const paragraph of section.paragraphs) content.push(new Paragraph({ text: paragraph, spacing: { after: 120 } }));
  }
  const publication = new Document({ title: meta.title, creator: meta.author, sections: [{ children: content }] });
  const entries = unzipSync(await Packer.toBuffer(publication));
  // Word adds a wall-clock creation and modification date to otherwise stable output.
  const properties = 'docProps/core.xml';
  entries[properties] = strToU8(strFromU8(entries[properties]).replace(/(<dcterms:(?:created|modified)[^>]*>)[^<]+/g, (_, tag: string) => tag + date));
  return Buffer.from(zipSync(entries, { mtime: fixedDate() }));
}
async function pdf({ meta, sections, cover, date }: Copy) {
  const [{ default: pdfMake }, { default: fonts }] = await Promise.all([import('pdfmake/build/pdfmake.js'), import('pdfmake/build/vfs_fonts.js')]);
  const doc = pdfMake.createPdf({
    info: { title: meta.title, author: meta.author, creationDate: new Date(date), modDate: new Date(date) },
    pageSize: 'A5', pageMargins: [44, 48, 44, 48], defaultStyle: { fontSize: 11, lineHeight: 1.25 },
    content: [...(cover ? [{ image: 'data:image/png;base64,' + cover.toString('base64'), fit: [332, 492], pageBreak: 'after' }] : []),
      { text: meta.title, fontSize: 23, bold: true }, meta.author, line(meta),
      ...sections.flatMap(s => [{ text: s.title, fontSize: 16, bold: true, margin: [0, 16, 0, 9] }, ...s.paragraphs.map(text => ({ text, margin: [0, 0, 0, 7] }))])],
  }, {}, { Roboto: { normal: 'Roboto-Regular.ttf', bold: 'Roboto-Medium.ttf', italics: 'Roboto-Italic.ttf', bolditalics: 'Roboto-MediumItalic.ttf' } }, fonts);
  const stream = doc.getStream();
  const chunks: Buffer[] = [];
  return new Promise<Buffer>((resolve, reject) => {
    stream.on('data', (part: Uint8Array) => chunks.push(Buffer.from(part)));
    stream.on('end', () => resolve(Buffer.concat(chunks))); stream.on('error', reject); stream.end();
  });
}

export async function exportApproved(store: GraphStore, kind: PublicationFormat, edition?: string) {
  const copy = approvedCopy(store, edition), format = PublicationFormat.parse(kind);
  const folder = path.join(store.dir, 'edition', 'publications', copy.fingerprint);
  const file = path.join(folder, 'manuscript.' + format);
  if (fs.existsSync(file)) return { file, bytes: fs.readFileSync(file), fingerprint: copy.fingerprint };
  const render = { md: markdown, docx, epub, pdf };
  const bytes = await render[format](copy);
  fs.mkdirSync(folder, { recursive: true });
  const temp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(temp, bytes);
    try { fs.linkSync(temp, file); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  } finally { fs.rmSync(temp, { force: true }); }
  return { file, bytes: fs.readFileSync(file), fingerprint: copy.fingerprint };
}

export async function writeApprovedExport(store: GraphStore, format: PublicationFormat) {
  const result = await exportApproved(store, format);
  const folder = path.join(store.dir, 'export');
  fs.mkdirSync(folder, { recursive: true });
  const name = publicationSettings(store).title.replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-') || 'manuscript';
  const file = path.join(folder, name + '.' + format), temp = file + '.' + randomUUID();
  try { fs.writeFileSync(temp, result.bytes); fs.renameSync(temp, file); }
  finally { fs.rmSync(temp, { force: true }); }
  return { file, fingerprint: result.fingerprint };
}
