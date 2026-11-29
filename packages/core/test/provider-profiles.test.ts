import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { expect,it,vi } from 'vitest';
import { Book, taskRouteFor } from '../src/schemas/index.js';
import { hashValue } from '../src/util.js';
import { effectiveModels, ProviderProfiles } from '../src/provider-profiles.js';

const connection = { name:'Recipe editor',provider:'openai-compatible',endpoint:'http://localhost:1234/v1',model:'local' };

it('can use a saved API key immediately after reopening, without a passphrase', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'quillgon-connection-'));
  const first = new ProviderProfiles(home,'local');
  const key = 'fixture-key-never-stored-as-plain-text';
  const saved = first.save({...connection,key});
  first.close();
  const reopened = new ProviderProfiles(home,'local');
  try {
    expect(reopened.resolve(saved.id).key).toBe(key);
    expect(reopened.list()[0]).toMatchObject({id:saved.id,hasKey:true,needsKey:false});
    const folder = path.join(home,'.quillgon');
    for (const file of fs.readdirSync(folder)) expect(fs.readFileSync(path.join(folder,file)).includes(Buffer.from(key))).toBe(false);
    if (process.platform !== 'win32') expect(fs.statSync(path.join(folder,'provider-key')).mode & 0o777).toBe(0o600);
  } finally { reopened.close(); }
});

it('reconnects a legacy passphrase profile in place by saving its provider key once', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'quillgon-older-connection-'));
  const original = new ProviderProfiles(home,'local');
  const {id} = original.save(connection);
  original.close();
  const db = new Database(path.join(home,'.quillgon','providers.sqlite'));
  db.prepare('UPDATE profiles SET sealed=? WHERE id=?').run('unmarkedLegacyCiphertext',id);
  db.close();
  const profiles = new ProviderProfiles(home,'local');
  try {
    const [old] = profiles.list();
    expect(old).toMatchObject({id,hasKey:false,needsKey:true});
    expect(() => profiles.resolve(id)).toThrow('Re-enter the API key');
    const edited = profiles.save({...old,name:'The same connection'});
    expect(edited.needsKey).toBe(true);
    const fixed = profiles.save({...edited,key:'replacement-fixture'});
    expect(fixed).toMatchObject({id,model:connection.model,hasKey:true,needsKey:false});
    expect(profiles.resolve(id).key).toBe('replacement-fixture');
  } finally { profiles.close(); }
});

it('applies saved tiers and task routes to older and new books without changing either manuscript', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-model-defaults-'));
  vi.stubEnv('QUILLGON_BOOK_HOME', home);
  const device = new ProviderProfiles(home, 'local');
  try {
    const profile = device.save(connection);
    const older = Book.parse({ title: 'First book', models: { frontier: { provider: 'offline', model: 'offline' } } });
    const newer = Book.parse({ title: 'Second book' });
    expect(effectiveModels(older).models).toEqual(older.models);
    const defaults = {
      models: { mid: { provider: 'codex' as const, model: 'editor' } },
      agents: { reader: 'mid' as const },
      provider_routes: { default: { primary: profile.id }, extract: { primary: profile.id, model: 'task-model' } },
      tier_routes: { small: { primary: profile.id, model: 'tier-model' }, reader: null },
    };
    expect(device.saveSharedModels(defaults, hashValue(null))).toBe(true);
    for (const book of [older, newer]) expect(effectiveModels(book)).toEqual(defaults);
    expect(device.saveSharedModels({ models: {}, agents: {} }, hashValue(null))).toBe(false);
    expect(device.sharedModels()).toEqual(defaults);
    const shared = effectiveModels(older);
    expect(taskRouteFor(shared, 'read', 'reader')).toBeUndefined();
    expect(taskRouteFor(shared, 'direct', 'frontier')).toEqual(defaults.provider_routes.default);
    expect(taskRouteFor(shared, 'voice', 'small')).toEqual(defaults.tier_routes.small);
    expect(taskRouteFor(shared, 'extract', 'small')).toEqual(defaults.provider_routes.extract);
    expect(older.models.frontier?.provider).toBe('offline');
    expect(newer.provider_routes).toBeUndefined();
  } finally { device.close(); vi.unstubAllEnvs(); }
});
