import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { Book, TierRoutes } from './schemas/index.js';
import { hashValue } from './util.js';

export const ConnectionKind = z.enum(['openai', 'anthropic', 'openai-compatible', 'codex']);
export type ConnectionKind = z.infer<typeof ConnectionKind>;
const rate = z.number().finite().nonnegative().max(100000).nullable().default(null);
const connection = z.object({ name: z.string().trim().min(1).max(120), provider: ConnectionKind,
  endpoint: z.string().trim().max(1600), model: z.string().trim().max(250), price_in: rate, price_out: rate });
const save = connection.extend({ id: z.uuid().optional(), basis: z.string().optional(), key: z.string().max(5000).optional() });
type Profile = z.infer<typeof connection> & { id: string; sealed: string };
type Storage = 'local' | 'windows' | 'mounted';
export const SharedModels = Book.pick({ models: true, agents: true, provider_routes: true }).extend({ tier_routes: TierRoutes.optional() });
export type SharedModels = z.infer<typeof SharedModels>;

export function deviceProfiles<T>(work: (profiles: ProviderProfiles) => T): T {
  const profiles = new ProviderProfiles();
  try { return work(profiles); } finally { profiles.close(); }
}

/** Prefer this installation's model choices. Older manuscripts supply the initial settings. */
export function effectiveModels(book: Book): SharedModels {
  if (fs.existsSync(path.join(deviceHome(), '.quillgon', 'providers.sqlite'))) {
    const shared = deviceProfiles(profiles => profiles.sharedModels());
    if (shared) return shared;
  }
  return { models: book.models, agents: book.agents, provider_routes: book.provider_routes };
}

const mountedKeyFile = '/run/secrets/quillgon_vault_key';
function encrypt(key: Buffer, value: string) {
  const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64');
}
function decrypt(key: Buffer, value: string) {
  const bytes = Buffer.from(value, 'base64'), cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
}
function windowsProtect(value: string, seal: boolean) {
  const method = seal ? 'Protect' : 'Unprotect';
  const script = 'Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());' +
    '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::' + method + '($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))';
  const result = spawnSync('powershell.exe', ['-NoLogo','-NoProfile','-NonInteractive','-Command',script],
    { input: seal ? Buffer.from(value, 'utf8').toString('base64') : value, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (result.status !== 0 || !result.stdout.trim()) throw new Error('Windows could not access the saved API key for this Windows account.');
  return seal ? result.stdout.trim() : Buffer.from(result.stdout.trim(), 'base64').toString('utf8');
}
const publicProfile = (p: Profile, needsKey: boolean) => ({ id: p.id, name: p.name, provider: p.provider, endpoint: p.endpoint, model: p.model,
  hasKey: !!p.sealed && !needsKey, needsKey, price_in: p.price_in, price_out: p.price_out, basis: hashValue(p) });
export type PublicProfile = ReturnType<typeof publicProfile>;
export const deviceHome = () => process.env.QUILLGON_BOOK_HOME || os.homedir();
export function normalizedEndpoint(kind: ConnectionKind, value: string) {
  if (kind === 'codex') return '';
  const fallback = kind === 'openai' ? 'https://api.openai.com/v1' : kind === 'anthropic' ? 'https://api.anthropic.com' : '';
  const url = new URL(value || fallback);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('Enter a provider base URL without credentials, query parameters or a fragment.');
  return url.toString().replace(/\/$/, '');
}

/** Connections, credentials and shared model settings belong to the installation. */
export class ProviderProfiles {
  private db: Database.Database;
  private folder: string;
  private storage: Storage;
  constructor(home = deviceHome(), storage?: Storage) {
    this.folder = path.resolve(home, '.quillgon');
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    this.db = new Database(path.join(this.folder, 'providers.sqlite'));
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, endpoint TEXT NOT NULL, model TEXT NOT NULL, sealed TEXT NOT NULL, price_in REAL, price_out REAL);
      CREATE TABLE IF NOT EXISTS favorite_models (profile TEXT NOT NULL, model TEXT NOT NULL, PRIMARY KEY (profile, model));
      CREATE TABLE IF NOT EXISTS model_settings (id INTEGER PRIMARY KEY CHECK (id=1), settings TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS probes (seq INTEGER PRIMARY KEY, profile TEXT NOT NULL, at TEXT NOT NULL, outcome TEXT NOT NULL, models TEXT NOT NULL, endpoint TEXT, model TEXT);`);
    this.db.transaction(() => {
      const fields = (table: string) => new Set((this.db.pragma('table_info(' + table + ')') as { name: string }[]).map(f => f.name));
      const profileFields = fields('profiles'), probeFields = fields('probes');
      for (const name of ['price_in','price_out']) if (!profileFields.has(name)) this.db.exec('ALTER TABLE profiles ADD COLUMN ' + name + ' REAL');
      for (const name of ['endpoint','model']) if (!probeFields.has(name)) this.db.exec('ALTER TABLE probes ADD COLUMN ' + name + ' TEXT');
    })();
    this.storage = storage ?? (process.platform === 'win32' ? 'windows' : fs.existsSync(mountedKeyFile) ? 'mounted' : 'local');
  }
  close() { this.db.close(); }

  sharedModels(): SharedModels | null {
    const row = this.db.prepare('SELECT settings FROM model_settings WHERE id=1').get() as { settings: string } | undefined;
    return row ? SharedModels.parse(JSON.parse(row.settings)) : null;
  }

  saveSharedModels(value: SharedModels, basis: string): boolean {
    const settings = SharedModels.parse(value);
    return this.db.transaction(() => {
      if (hashValue(this.sharedModels()) !== basis) return false;
      this.db.prepare('INSERT OR REPLACE INTO model_settings VALUES (1, ?)').run(JSON.stringify(settings));
      return true;
    }).immediate();
  }

  private localKey(create: boolean) {
    const file = path.join(this.folder,'provider-key');
    if (create && !fs.existsSync(file)) {
      const temp = file + '.' + randomUUID();
      try {
        fs.writeFileSync(temp,randomBytes(32),{flag:'wx',mode:0o600,flush:true});
        // Publish only a complete key. A concurrent first save may have published its own.
        try { fs.linkSync(temp,file); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      } finally { fs.rmSync(temp,{force:true}); }
    }
    return fs.readFileSync(file);
  }
  private seal(value: string) {
    if (this.storage === 'windows') return 'windows:' + windowsProtect(value,true);
    const key = this.storage === 'mounted' ? Buffer.from(fs.readFileSync(mountedKeyFile,'utf8').trim(),'base64') : this.localKey(true);
    return this.storage + ':' + encrypt(key,value);
  }
  private format(sealed: string): string {
    const end = sealed.indexOf(':');
    // Unmarked keys from earlier releases used DPAPI, a mounted secret, or a passphrase.
    return end >= 0 ? sealed.slice(0,end) : this.storage === 'local' ? 'legacy' : this.storage;
  }
  private visible(p: Profile) {
    const format = this.format(p.sealed);
    const usable = format === 'windows' ? process.platform === 'win32' : format === 'mounted' ? fs.existsSync(mountedKeyFile)
      : format === 'local' && fs.existsSync(path.join(this.folder,'provider-key'));
    return publicProfile(p,!!p.sealed && !usable);
  }
  private readKey(p: Profile) {
    if (!p.sealed) return '';
    const data = p.sealed.slice(p.sealed.indexOf(':') + 1);
    try {
      switch (this.format(p.sealed)) {
        case 'local': return decrypt(this.localKey(false),data);
        case 'windows': return windowsProtect(data,false);
        case 'mounted': return decrypt(Buffer.from(fs.readFileSync(mountedKeyFile,'utf8').trim(),'base64'),data);
      }
    } catch { /* A restored connection can have a different device key. */ }
    throw new Error('Re-enter the API key for ' + p.name + ' in Settings → Models and cost, then save the connection.');
  }
  private profile(id: string) {
    const p = this.db.prepare('SELECT * FROM profiles WHERE id=?').get(z.uuid().parse(id)) as Profile | undefined;
    if (!p) throw new Error('This book references a connection unavailable on this device. Select a local connection in Settings.');
    return p;
  }
  list() { return (this.db.prepare('SELECT * FROM profiles ORDER BY name,id').all() as Profile[]).map(p => this.visible(p)); }
  save(raw: unknown) {
    const edit = save.parse(raw);
    return this.db.transaction(() => {
      const old = edit.id ? this.profile(edit.id) : undefined;
      if (old && edit.basis !== hashValue(old)) throw new Error('This connection changed. Reopen it before saving.');
      const endpoint = normalizedEndpoint(edit.provider, edit.endpoint);
      if (edit.provider !== 'codex' && !edit.model) throw new Error('Enter a model name.');
      if (old?.sealed && edit.key === undefined && (endpoint !== old.endpoint || edit.provider !== old.provider))
        throw new Error('Enter a credential for the new endpoint or clear the previous credential.');
      let sealed = old?.sealed ?? '';
      if (edit.key !== undefined) sealed = edit.key ? this.seal(edit.key) : '';
      if (edit.provider === 'codex') sealed = '';
      const id = old?.id ?? randomUUID();
      this.db.prepare('INSERT OR REPLACE INTO profiles VALUES (?,?,?,?,?,?,?,?)').run(id, edit.name, edit.provider, endpoint, edit.model, sealed, edit.price_in, edit.price_out);
      return this.visible(this.profile(id));
    })();
  }
  resolve(id: string) {
    const p = this.profile(id);
    if (!p.sealed && (p.provider === 'openai' || p.provider === 'anthropic')) throw new Error('Save a credential for ' + p.name + ' on this device.');
    const key = this.readKey(p);
    return { id: p.id, provider: p.provider, model: p.model, endpoint: p.endpoint, key, price_in: p.price_in ?? undefined, price_out: p.price_out ?? undefined };
  }
  favoriteModels(id: string): string[] {
    const rows = this.db.prepare('SELECT model FROM favorite_models WHERE profile=? ORDER BY model').all(id) as { model: string }[];
    return rows.map(row => row.model);
  }
  setFavorite(id: string, model: string, favorite: boolean) {
    this.profile(id);
    const statement = favorite ? 'INSERT OR IGNORE INTO favorite_models (profile, model) VALUES (?, ?)' : 'DELETE FROM favorite_models WHERE profile=? AND model=?';
    this.db.prepare(statement).run(id, model);
  }
  probes(id: string) {
    const rows = this.db.prepare('SELECT at,outcome,models,endpoint,model FROM probes WHERE profile=? ORDER BY seq DESC LIMIT 20').all(z.uuid().parse(id)) as { at: string; outcome: string; models: string; endpoint: string | null; model: string | null }[];
    return rows.map(r => ({ ...r, models: JSON.parse(r.models) as string[] }));
  }
  recordProbe(profile: { id: string; endpoint: string; model: string }, outcome: string, models: string[]) {
    this.db.prepare('INSERT INTO probes(profile,at,outcome,models,endpoint,model) VALUES(?,?,?,?,?,?)').run(z.uuid().parse(profile.id), new Date().toISOString(), outcome, JSON.stringify(models.slice(0, 500)), profile.endpoint, profile.model);
  }
}
