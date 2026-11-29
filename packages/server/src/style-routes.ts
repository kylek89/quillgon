import {
  analyseImpact,
  Engine,
  checkStyle,
  styleCheckOptions,
  fingerprint,
  obligationIssues,
  readEdits,
  runStyleCheck,
  suggestRules,
  suggestSheet,
  type Change,
} from '@quillgon/core';
import { type RegisterRoute, HttpError } from './routes.js';

export function registerStyleRoutes(r: RegisterRoute) {
  // --- obligations ledger
  r('GET', '/api/obligations', ({ engine }) => ({ obligations: [...engine.store.project.obligations.values()], issues: obligationIssues(engine.store.project) }));
  r('PUT', '/api/obligations/:id', async ({ engine, params, body }) => {
    const before = engine.store.project.obligations.get(params.id) ?? null;
    const o = engine.store.saveObligation({ ...body.obligation, id: params.id });
    // Keep the cards that plant and pay it in step with the ledger.
    for (const s of engine.store.project.scenes.values()) {
      const c = s.card;
      const sets = (c.id === o.setup_scene) !== c.sets_up.includes(o.id);
      const pays = (c.id === o.payoff_scene) !== c.pays_off.includes(o.id);
      if (sets || pays)
        engine.store.saveCard({
          ...c,
          sets_up: c.id === o.setup_scene ? [...new Set([...c.sets_up, o.id])] : c.sets_up.filter((x) => x !== o.id),
          pays_off: c.id === o.payoff_scene ? [...new Set([...c.pays_off, o.id])] : c.pays_off.filter((x) => x !== o.id),
        });
    }
    await engine.store.commit(`Ledger: ${o.description}`);
    const change: Change = { kind: 'obligation', before, after: o };
    return { obligation: o, change, impact: before ? analyseImpact(engine.store.project, change, engine.store.index) : null };
  });
  r('DELETE', '/api/obligations/:id', async ({ engine, params }) => (engine.store.deleteObligation(params.id), await engine.store.commit(`Ledger: remove ${params.id}`), { ok: true }));

  // --- style sheet: dials, live checking, learning from edits
  r('GET', '/api/style/sheet', ({ engine }) => engine.store.project.style.sheet);
  r('PUT', '/api/style/sheet', async ({ engine, body }) => {
    const sheet = engine.store.saveStyleSheet({ ...engine.store.project.style.sheet, ...body.sheet });
    await engine.store.commit('Edit style sheet');
    return sheet;
  });
  r('POST', '/api/style/check', ({ engine, body }) => {
    const p = engine.store.project;
    return checkStyle(String(body.text ?? ''), p.style.sheet, styleCheckOptions(p));
  });
  r('POST', '/api/style/check-all', ({ engine }) => runStyleCheck(engine.store));
  r('POST', '/api/style/fingerprint', ({ engine, body }) => {
    const text = String(body.text ?? engine.store.project.style.samples);
    const fp = fingerprint(text);
    return { fingerprint: fp, suggested: suggestSheet(fp, engine.store.project.style.sheet) };
  });
  const dismissed = (e: Engine): string[] => JSON.parse(e.store.readReport('style-dismissed.json') ?? '[]');
  const suggestions = (e: Engine) => suggestRules(readEdits(e.store), e.store.project.style.sheet, dismissed(e));
  r('GET', '/api/style/suggestions', ({ engine }) => ({ edits: readEdits(engine.store).length, suggestions: suggestions(engine) }));
  r('POST', '/api/style/suggestions/accept', async ({ engine, body }) => {
    const s = suggestions(engine).find((x) => x.id === body.id);
    if (!s) throw new HttpError(404, `no suggestion ${body.id}`);
    engine.store.saveStyleSheet({ ...engine.store.project.style.sheet, ...s.patch });
    await engine.store.commit(`Style: ${s.title}`);
    return { suggestions: suggestions(engine) };
  });
  r('POST', '/api/style/suggestions/dismiss', ({ engine, body }) => {
    engine.store.writeReport('style-dismissed.json', JSON.stringify([...new Set([...dismissed(engine), String(body.id)])]));
    return { suggestions: suggestions(engine) };
  });
}
