import fs from 'node:fs';
import path from 'node:path';
import { AgentName, assertRef, approvedEdition,historyRippleChange } from '@quillgon/core';
import { builtinPrompt, loadPrompt } from '@quillgon/agents';
import { exportManuscript } from './export.js';
import { writeApprovedExport, PublicationFormat } from './publication.js';
import { type RegisterRoute, HttpError } from './routes.js';

const EXPORT_FORMATS = new Set(['md', 'docx', 'epub']);

export function registerHistoryRoutes(r: RegisterRoute) {
  // --- history & branches
  r('GET', '/api/history', async ({ engine, query }) => engine.store.repo.log(Number(query.get('limit')) || 100));
  r('GET', '/api/history/:hash', async ({ engine, params }) => engine.store.repo.show(params.hash));
  r('POST', '/api/history/revert', ({ engine, body, server }) => server.job('revert', async () => {
    const hash = assertRef(body.hash, 'commit');
    const subject = (await engine.store.repo.git.raw(['log', '-1', '--format=%s', hash])).trim();
    const undo=await engine.store.revertCommits([hash], `Revert "${subject}"`);
    engine.store.reload();
    historyRippleChange(engine.store.project,hash,undo);
    return { ok: true };
  }));
  r('GET', '/api/branches', async ({ engine }) => engine.store.repo.branches());
  r('POST', '/api/branches', async ({ engine, body, server }) => (server.assertIdle('start a what-if'), await engine.store.repo.createBranch(body.name), engine.store.reload(), { ok: true }));
  r('POST', '/api/branches/switch', async ({ engine, body, server }) => (server.assertIdle('switch what-ifs'), await engine.store.repo.switchBranch(body.name), engine.store.reload(), { ok: true }));
  r('POST', '/api/branches/merge', async ({ engine, body, server }) => {
    server.assertIdle('merge a what-if');
    const out = await engine.store.repo.merge(body.from);
    engine.store.reload();
    return out;
  });
  r('DELETE', '/api/branches/:name', async ({ engine, params, server }) => {
    server.assertIdle('delete a what-if');
    await engine.store.repo.deleteBranch(params.name);
    return { ok: true };
  });
  r('GET', '/api/branches/compare', async ({ engine, query }) => {
    const a = query.get('a') ?? 'main';
    const b = query.get('b') ?? (await engine.store.repo.currentBranch());
    const files = await engine.store.repo.changedBetween(a, b);
    const scenes = [...new Set(files.filter((f) => f.startsWith('scenes/')).map((f) => f.split('/')[1]))];
    return {
      a,
      b,
      files,
      scenes: await Promise.all(
        scenes.map(async (id) => ({
          id,
          card: { a: await engine.store.repo.readAt(a, `scenes/${id}/card.yaml`), b: await engine.store.repo.readAt(b, `scenes/${id}/card.yaml`) },
          prose: { a: await engine.store.repo.readAt(a, `scenes/${id}/prose.md`), b: await engine.store.repo.readAt(b, `scenes/${id}/prose.md`) },
        })),
      ),
    };
  });

  // --- prompts (editable in the app)
  r('GET', '/api/prompts', ({ engine }) =>
    AgentName.options.map((name) => {
      const override = path.join(engine.store.dir, 'prompts', `${name}.md`);
      return { name, text: loadPrompt(name, engine.store.dir), builtin: builtinPrompt(name), overridden: fs.existsSync(override) };
    }),
  );
  r('PUT', '/api/prompts/:name', async ({ engine, params, body }) => {
    if (!AgentName.safeParse(params.name).success) throw new HttpError(404, `no agent "${params.name}"`);
    engine.store.savePrompt(params.name, body.reset ? null : String(body.text));
    await engine.store.commit(`${body.reset ? 'Reset' : 'Edit'} ${params.name} prompt`);
    return { ok: true };
  });

  // --- export
  r('GET', '/api/export', async ({ engine, query }) => {
    const format = query.get('format') ?? 'md';
    const edition = query.get('edition');
    if (edition === 'approved' || (!edition && Object.keys(approvedEdition(engine.store.dir).accepted).length)) {
      return writeApprovedExport(engine.store, PublicationFormat.parse(format));
    }
    if (edition && edition !== 'working') throw new HttpError(400, 'Choose the approved or working edition.');
    if (!EXPORT_FORMATS.has(format)) throw new HttpError(400, `unknown export format "${format}"`);
    return exportManuscript(engine.store, format as 'md' | 'docx' | 'epub');
  });
}
