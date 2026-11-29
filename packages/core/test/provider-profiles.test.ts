import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { expect,it } from 'vitest';
import { ProviderProfiles } from '../src/provider-profiles.js';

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
