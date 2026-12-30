// Sign-in with Google. Google's page opens in the browser and answers with an ID token signed by Google.
// Both the web app and the Android app come back through <site>/signin.html; only the token is trusted, never the page that delivers it.
// The signed token is kept and checked again at every start, so the app works offline but a made-up account record does not open it.
import { t, lang } from './i18n';

export interface SignInConfig {
  /** OAuth client of type "Web application". Not a secret. */
  client: string;
  /** Public address of the web app, ending in "/". Google returns to signin.html there. */
  site: string;
  /** SHA-256 of the lowercase email addresses that may sign in. Empty: nobody. */
  allow: string[];
  auth: string; keys: string; iss: string[];
}
export interface Account { sub: string; email: string; name: string }
export interface Jwk { kid?: string; kty?: string; n?: string; e?: string; alg?: string; use?: string }
interface Stored { token: string; key: Jwk }
interface Pending { state: string; nonce: string; at: number }

declare const __SIGNIN__: SignInConfig | null;
/** null only in a build made with --no-signin. A build that forgot the setting stays closed. */
export const CONFIG: SignInConfig | null = typeof __SIGNIN__ === 'undefined' ? { client: '', site: '', allow: [], auth: '', keys: '', iss: [] } : __SIGNIN__;

export const ACCOUNT = 'axial.account', ANSWER = 'axial.signin', PENDING = 'axial.signin.pending';
const MAX_WAIT = 30 * 60_000, SKEW = 300;

export class SignInError extends Error {}
const untrusted = () => new SignInError(t('Google’s answer could not be verified, so you are not signed in. Try again.'));

function bytes(s: string): Uint8Array<ArrayBuffer> {
  if (!/^[\w-]+$/.test(s)) throw untrusted();
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out;
}
const json = (s: string): any => { try { const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes(s))); if (v && typeof v === 'object') return v; } catch { /* below */ } throw untrusted(); };
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b as ArrayBuffer), x => x.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(24)));
export const emailHash = async (email: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase())));

/** Checks an ID token. With `fresh` (at sign-in) also its nonce and dates; later only that Google really signed it for this app. */
export async function verify(c: SignInConfig, token: string, keys: Jwk[], fresh?: { nonce: string; now: number }): Promise<{ account: Account; key: Jwk }> {
  if (!c.client || typeof token !== 'string') throw untrusted();
  const part = token.split('.'); if (part.length !== 3) throw untrusted();
  const head = json(part[0]), p = json(part[1]); if (head.alg !== 'RS256') throw untrusted();
  const key = keys.find(k => k.kty === 'RSA' && !!k.n && !!k.e && (k.kid ?? '') === (head.kid ?? '')); if (!key) throw untrusted();
  let ok = false;
  try {
    const k = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: key.n, e: key.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, bytes(part[2]), new TextEncoder().encode(part[0] + '.' + part[1]));
  } catch { /* not a usable key or signature */ }
  if (!ok || !c.iss.includes(p.iss) || p.aud !== c.client || (p.azp !== undefined && p.azp !== c.client) || typeof p.sub !== 'string' || !p.sub || typeof p.email !== 'string' || p.email_verified !== true) throw untrusted();
  if (fresh) {
    if (!fresh.nonce || p.nonce !== fresh.nonce) throw untrusted();
    const now = fresh.now / 1000; if (!(p.exp > now - SKEW) || !(p.iat <= now + SKEW)) throw new SignInError(t('The date or time on this device is wrong. Correct it and sign in again.'));
  }
  // Only approved people. An empty list lets nobody in.
  if (!c.allow.includes(await emailHash(p.email))) throw new SignInError(t('{email} cannot use AxialCad. Ask Axialume Studio for access or choose another account.', { email: p.email }));
  return { account: { sub: p.sub, email: p.email, name: typeof p.name === 'string' ? p.name : '' }, key: { kid: key.kid, kty: 'RSA', n: key.n, e: key.e } };
}

/** The signed-in account, or null. */
export async function current(c: SignInConfig): Promise<Account | null> {
  try { const s = JSON.parse(localStorage.getItem(ACCOUNT) ?? 'null') as Stored | null; return s?.token && s.key ? (await verify(c, s.token, [s.key])).account : null; }
  catch { return null; }
}

/** Starts a sign-in and returns the address of Google's page. */
export function begin(c: SignInConfig, native: boolean): string {
  if (!c.client || !c.site) throw new SignInError(t('Sign-in is not set up in this copy of AxialCad.'));
  const p: Pending = { state: `${native ? 'a' : 'w'}.${lang()}.${random()}`, nonce: random(), at: Date.now() };
  localStorage.setItem(PENDING, JSON.stringify(p));
  const u = new URL(c.auth);
  for (const [k, v] of Object.entries({ client_id: c.client, redirect_uri: c.site + 'signin.html', response_type: 'id_token', scope: 'openid email profile', nonce: p.nonce, state: p.state, prompt: 'select_account', hl: lang() })) u.searchParams.set(k, v);
  return u.href;
}

/** Google's public keys. Tried three times: a phone coming back from the browser is often offline for a moment. */
async function fetchKeys(url: string): Promise<string> {
  for (let n = 0; ; n++) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15_000);
    try { const r = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: stop.signal }); if (r.ok) return await r.text(); throw 0; }
    catch (e) { if (n === 2) throw e; }
    finally { clearTimeout(timer); }
    await new Promise(ok => setTimeout(ok, 1000 * (n + 1)));
  }
}

/** Google's answer (the part after #) for the sign-in begun on this device. `keys` is the key list when the caller already has it. */
export async function finish(c: SignInConfig, answer: string, keys?: string): Promise<Account> {
  const q = new URLSearchParams(answer); let p: Pending | null = null; try { p = JSON.parse(localStorage.getItem(PENDING) ?? 'null'); } catch { /* treated as none */ }
  if (!p || q.get('state') !== p.state || !(Date.now() - p.at < MAX_WAIT)) throw new SignInError(t('This sign-in has expired or was not started here. Try again.'));
  localStorage.removeItem(PENDING);
  const err = q.get('error'); if (err === 'access_denied') throw new SignInError(t('Sign-in was cancelled.')); if (err) throw new SignInError(t('Google refused the sign-in: {reason}. Try again.', { reason: err.slice(0, 80) }));
  let list: Jwk[];
  try { list = JSON.parse(keys ?? await fetchKeys(c.keys)).keys; if (!Array.isArray(list)) throw 0; }
  catch { throw new SignInError(t('Google could not be reached to check the sign-in. Check your internet connection and try again.')); }
  const token = q.get('id_token') ?? '', r = await verify(c, token, list, { nonce: p.nonce, now: Date.now() });
  localStorage.setItem(ACCOUNT, JSON.stringify({ token, key: r.key } satisfies Stored)); return r.account;
}

export function signOut(): void { for (const k of [ACCOUNT, PENDING, ANSWER]) localStorage.removeItem(k); }
