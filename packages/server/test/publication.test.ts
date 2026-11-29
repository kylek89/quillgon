import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { strFromU8, unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { approvedEdition, BookLibrary, boundedCitation, createArchive, GraphStore, readerEvidence, readingIndex, readAtPosition, restoreArchive } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { exportApproved, publicationForm, savePublicationSettings } from '../src/publication.js';

it('pins all publication formats and constrains questions, citations and follow-ups to the exact reading position', async () => {
  const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-publication-'));
  const source = new BookLibrary(temp()), dest = new BookLibrary(temp());
  const store = GraphStore.open(copyFixture(), { noIndex: true }), book = source.register(store);
  const [a, b] = store.order();
  const first = 'Mara carried a silver key. The cruel verdict was sealed.';
  store.saveProse(a, first, 'author'); store.saveProse(b, 'The second passage disclosed the verdict.', 'author');
  store.setSceneStatus(b, { status: 'approved' }); store.setSceneStatus(a, { status: 'approved' });
  const original = readingIndex(store.dir), position = { edition: original.edition, scene: a, words: 5 };
  expect(readAtPosition(store.dir, original.edition, a, 5).passage).toBe('Mara carried a silver key');
  expect(readerEvidence(store.dir, position, 'What verdict?')).toEqual([]);
  const [citation] = readerEvidence(store.dir, position, 'Where was the silver key?');
  expect(boundedCitation(store.dir, position, citation).text).toBe('Mara carried a silver key');
  expect(boundedCitation(store.dir, position, citation)).toEqual(citation);
  expect(() => boundedCitation(store.dir, position, { ...citation, end: first.length })).toThrow('position');
  expect(() => boundedCitation(store.dir, position, { ...citation, scene: b })).toThrow('position');
  expect(readerEvidence(store.dir, position, 'What about it?', 'silver key').every(c => c.end <= citation.end)).toBe(true);
  const cover = randomUUID();
  fs.mkdirSync(path.join(store.dir, 'covers'), { recursive: true });
  fs.writeFileSync(path.join(store.dir, 'covers', cover + '.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQFcAAAAASUVORK5CYII=', 'base64'));
  const form = publicationForm(store);
  await savePublicationSettings(store, { basis: form.basis, metadata: { ...form.metadata, title: 'Harbour edition', author: 'An Author', disclosure: 'Reviewed by the author.', front: 'For our readers.', series: 'The harbour', volume: '2', cover } });
  store.saveProse(a, 'A later working rewrite.', 'author');
  const published = new Map<string, Buffer>();
  for (const type of ['md', 'epub', 'docx', 'pdf'] as const) {
    const { file, bytes } = await exportApproved(store, type, original.edition); published.set(type, bytes);
    let text = '';
    if (type === 'md') { text = bytes.toString('utf8'); expect(text).toContain('data:image/png;base64,'); }
    if (type === 'epub' || type === 'docx') {
      const files = unzipSync(bytes);
      if (type === 'epub') {
        expect(strFromU8(files.mimetype)).toBe('application/epub+zip'); expect(files['EPUB/cover.png']).toBeDefined();
        const chapters = original.chapters.map(ch => strFromU8(files['EPUB/chapter-' + ch.id + '.xhtml']));
        text = [...chapters, strFromU8(files['EPUB/disclosure.xhtml'])].join('\n');
        expect(strFromU8(files['EPUB/book.opf'])).toContain('belongs-to-collection');
      } else {
        expect(Object.keys(files).some(f => f.startsWith('word/media/') && f.endsWith('.png'))).toBe(true);
        text = strFromU8(files['word/document.xml']);
      }
    }
    if (type === 'pdf') {
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      const result = spawnSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
      if (result.error && (result.error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      expect(result.status).toBe(0); text = result.stdout.replace(/\s+/g, ' ');
    }
    expect(text).toContain('Mara carried a silver key.'); expect(text).toContain('Reviewed by the author.');
    expect(text.indexOf('Mara carried')).toBeLessThan(text.indexOf('The second passage')); expect(text).not.toContain('later working rewrite');
  }
  store.setSceneStatus(a, { status: 'approved' });
  expect(approvedEdition(store.dir, original.edition).accepted[a].revision).toBe(citation.revision);
  expect(readAtPosition(store.dir, original.edition, a).passage).toBe(first);
  await restoreArchive(dest, createArchive(source, { book }, 'First edition').bytes);
  const restored = GraphStore.open(dest.book(book).dir, { noIndex: true });
  for (const type of ['md', 'epub', 'docx', 'pdf'] as const) expect((await exportApproved(restored, type, original.edition)).bytes.equals(published.get(type)!)).toBe(true);
  restored.close(); dest.close(); store.close(); source.close();
}, 60_000);
