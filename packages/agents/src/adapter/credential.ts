import type { RawRequest } from './types.js';

/** Pair an environment credential with the endpoint chosen on this device. */
export function credentialFor(req: RawRequest, endpoint: string, provider: 'OPENAI' | 'ANTHROPIC') {
  if (req.connection) return req.connection.key;
  const variable = req.config.api_key_env || provider + '_API_KEY';
  const value = process.env[variable];
  if (!value) return undefined;
  const official = provider === 'OPENAI' ? 'https://api.openai.com' : 'https://api.anthropic.com';
  const permitted = [process.env[variable.replace(/_API_KEY$/, '_BASE_URL')], process.env[provider + '_BASE_URL']];
  if (variable === provider + '_API_KEY') permitted.push(official);
  const target = new URL(endpoint);
  if (permitted.some(url => {
    if (!url) return false;
    const configured = new URL(url);
    return configured.origin === target.origin && (target.pathname + '/').startsWith(configured.pathname.replace(/\/$/, '') + '/');
  })) return value;
  // An unkeyed local model must not inherit a key because a different provider uses one.
  if (req.config.provider === 'openai-compatible' && !req.config.api_key_env) return undefined;
  throw new Error('Associate this endpoint with a credential in Settings → Provider connections.');
}
