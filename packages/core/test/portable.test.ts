import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { approvedEdition, BookLibrary, checkSavedRevisions, createArchive, GraphStore, listRestorePoints, pointBytes, readApprovedRevision,
  repairRevision, restoreArchive, saveRestorePoint, verifyArchive } from '../src/index.js';
import { copyFixture } from './helpers.js';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-archive-'));
it('recovers both volumes after interruption and repairs an approved citation without reverting the working draft', async () => {
  const source = new BookLibrary(temp()), targetHome = temp();
  const a = GraphStore.open(copyFixture(), { noIndex: true }), b = GraphStore.open(copyFixture(), { noIndex: true });
  const first = source.register(a), second = source.register(b), series = source.createSeries('The harbour');
  source.apply(source.preview(first, series, 0)); source.apply(source.preview(second, series, 1));
  await a.repo.init(); await a.checkpoint('Source history');
  const passage = a.scene('s01').prose!.body.replace(/\r\n/g, '\n');
  a.setSceneStatus('s01', { status: 'approved' }); const revision = approvedEdition(a.dir).accepted.s01.revision;
  a.saveProse('s01', 'A later working version.', 'author');
  for (const [file, body] of [['covers/selection.json', 'jacket-a'], ['research/uploads/notes.txt', 'field notes'], ['audio/memo.wav', 'private'],
    ['.env', 'device-private'], ['.engine/machine-settings.json', 'device-private']]) {
    const dest = path.join(a.dir, file); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, body);
  }
  const point = saveRestorePoint(source, { series }, 'Immediately before the rewrite');
  const bytes = pointBytes(source.home, point.id), archive = verifyArchive(bytes);
  expect(archive.manifest.series?.volumes).toEqual([first, second]);
  expect(Object.keys(archive.manifest.books[0].files)).toEqual(expect.arrayContaining(['research/uploads/notes.txt', 'covers/selection.json', 'history/git-receipts.json']));
  expect(Object.keys(archive.manifest.books[0].files)).not.toEqual(expect.arrayContaining(['.env']));
  expect(archive.manifest.books[0].files['audio/memo.wav']).toBeUndefined();
  expect(verifyArchive(createArchive(source, { book: first }, 'Including recordings', true).bytes).manifest.books[0].files['audio/memo.wav']).toBeTruthy();
  const damaged = JSON.parse(gunzipSync(bytes).toString('utf8'));
  damaged.objects[archive.manifest.books[0].files['book.yaml']] = Buffer.from('edited').toString('base64');
  expect(() => verifyArchive(gzipSync(JSON.stringify(damaged)))).toThrow('checksum');
  const target = new BookLibrary(targetHome);
  const cut = vi.spyOn(target, 'attachRestore').mockImplementationOnce(() => { throw new Error('Simulated interruption after directory installation'); });
  await expect(restoreArchive(target, bytes)).rejects.toThrow('interruption');
  expect(target.view().books).toHaveLength(0); cut.mockRestore(); target.close();
  const resumed = new BookLibrary(targetHome);
  expect(resumed.view().books.map(book => [book.id, book.position, book.series])).toEqual([[first, 0, series], [second, 1, series]]);
  const recovered = GraphStore.open(resumed.book(first).dir, { noIndex: true });
  expect(recovered.scene('s01').prose?.body).toBe('A later working version.');
  expect(readApprovedRevision(recovered.dir, revision).passage).toBe(passage);
  expect(fs.readFileSync(path.join(recovered.dir, 'covers/selection.json'), 'utf8')).toBe('jacket-a');
  expect(fs.readFileSync(path.join(recovered.dir, 'history/git-receipts.json'), 'utf8')).toContain('Source history');
  await expect(restoreArchive(resumed, bytes)).rejects.toThrow('already has');
  const rel = path.join(a.dir, 'edition', 'revisions', revision + '.json');
  fs.writeFileSync(rel, '{}'); expect(checkSavedRevisions(a.dir)).toEqual([{ revision, scene: 's01' }]);
  repairRevision(source, first, point.id, revision);
  expect(checkSavedRevisions(a.dir)).toEqual([]); expect(readApprovedRevision(a.dir, revision).passage).toBe(passage);
  a.reload(); expect(a.scene('s01').prose?.body).toBe('A later working version.');
  for (let i = 0; i < 6; i++) saveRestorePoint(source, { series }, 'Automatic ' + i, false, true);
  const points = listRestorePoints(source.home, series);
  expect(points.filter(p => p.automatic)).toHaveLength(5); expect(points.some(p => p.id === point.id)).toBe(true);
  recovered.close(); resumed.close(); a.close(); b.close(); source.close();
}, 60_000);
