/** The sign-in check, against tokens made here with our own keys: everything that is not exactly right must be refused. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ACCOUNT, PENDING, CONFIG, begin, current, emailHash, finish, signOut, verify, type SignInConfig } from '../src/lib/auth';

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
const pair = () => { const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); return { priv: privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' } as any }; };
const google = pair(), other = pair(), C: SignInConfig = { client: 'app.example', site: 'https://cad.example/', allow: [crypto.createHash('sha256').update('a.user@example.com').digest('hex')], auth: 'https://accounts.google.com/o/oauth2/v2/auth', keys: 'https://keys.invalid/', iss: ['https://accounts.google.com', 'accounts.google.com'] };
const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url'), now = () => Math.floor(Date.now() / 1000);
const claims = (o = {}) => ({ iss: 'https://accounts.google.com', aud: C.client, azp: C.client, sub: '1', email: 'A.User@example.com', email_verified: true, name: 'ئاوات', nonce: 'n', iat: now(), exp: now() + 3600, ...o });
const token = (p: object, { key = google.priv, head = {} as object } = {}) => { const d = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...head }) + '.' + b64(p); return d + '.' + crypto.sign('sha256', Buffer.from(d), key).toString('base64url'); };
const fresh = () => ({ nonce: 'n', now: Date.now() }), no = (p: Promise<unknown>, what: string, re = /could not be verified/) => assert.rejects(p, re, what);

test('a correct token signs in', async () => {
  const r = await verify(C, token(claims()), [google.jwk], fresh()); assert.deepEqual(r.account, { sub: '1', email: 'A.User@example.com', name: 'ئاوات' });
  await verify(C, token(claims({ iss: 'accounts.google.com' })), [other.jwk, google.jwk].map((k, i) => ({ ...k, kid: 'k' + i })) as any, fresh()); await verify(C, token(claims({ azp: undefined })), [google.jwk], fresh());
});

test('forged, foreign and old tokens are refused', async () => {
  const good = token(claims()), [h, , s] = good.split('.'), K = [google.jwk];
  await no(verify(C, token(claims(), { key: other.priv }), K, fresh()), 'another key');
  await no(verify(C, `${h}.${b64(claims({ email: 'owner@example.com' }))}.${s}`, K, fresh()), 'changed contents');
  await no(verify(C, `${b64({ alg: 'none', kid: 'k1' })}.${b64(claims())}.`, K, fresh()), 'unsigned');
  const hs = b64({ alg: 'HS256', kid: 'k1' }) + '.' + b64(claims()); await no(verify(C, hs + '.' + crypto.createHmac('sha256', google.jwk.n).update(hs).digest('base64url'), K, fresh()), 'signed with the public key');
  await no(verify(C, token(claims(), { head: { kid: 'zz' } }), K, fresh()), 'unknown key name'); await no(verify(C, good, [], fresh()), 'no keys');
  for (const [k, v] of Object.entries({ aud: 'another-app', azp: 'another-app', iss: 'https://evil.example', nonce: 'x', email_verified: false, sub: '', email: undefined })) await no(verify(C, token(claims({ [k]: v })), K, fresh()), k);
  await no(verify(C, token(claims({ aud: [C.client] })), K, fresh()), 'list of audiences'); await no(verify(C, token(claims({ nonce: undefined })), K, { nonce: '', now: Date.now() }), 'no nonce'); await no(verify(C, token(claims({ email_verified: 'true' })), K, fresh()), 'text instead of true');
  for (const x of ['', 'a', 'a.b', 'a.b.c', good + '.x', good.replace('.', '..')]) await no(verify(C, x, K, fresh()), x);
  await no(verify(C, token(claims({ exp: now() - 3600, iat: now() - 7200 })), K, fresh()), 'expired', /date or time/); await no(verify(C, token(claims({ iat: now() + 7200, exp: now() + 9000 })), K, fresh()), 'from the future', /date or time/);
  await no(verify({ ...C, client: '' }, token(claims({ aud: '' })), K, fresh()), 'an app without a client ID');
});

test('only approved people get in, and an empty list lets nobody in', async () => {
  const L = { ...C, allow: [await emailHash(' a.user@EXAMPLE.com ')] }; await verify(L, token(claims()), [google.jwk], fresh());
  await no(verify(L, token(claims({ email: 'b.user@example.com' })), [google.jwk], fresh()), 'not listed', /b\.user@example\.com cannot use AxialCad/);
  await no(verify({ ...C, allow: [] }, token(claims()), [google.jwk], fresh()), 'empty list', /cannot use AxialCad/);
});

const start = (c = C, native = true) => { const u = new URL(begin(c, native)); return { u, state: u.searchParams.get('state')!, nonce: u.searchParams.get('nonce')! }; };
const answer = (s: { state: string; nonce: string }, o = {}) => new URLSearchParams({ state: s.state, id_token: token(claims({ nonce: s.nonce, ...o })) }).toString(), keys = JSON.stringify({ keys: [google.jwk] });

test('a whole sign-in, a restart, and signing out', async () => {
  store.clear(); assert.equal(await current(C), null); const s = start(), q = Object.fromEntries(s.u.searchParams);
  assert.equal(s.u.origin + s.u.pathname, C.auth); assert.deepEqual([q.client_id, q.redirect_uri, q.response_type, q.scope], [C.client, 'https://cad.example/signin.html', 'id_token', 'openid email profile']); assert.match(s.state, /^a\.en\.[0-9a-f]{48}$/); assert.match(s.nonce, /^[0-9a-f]{48}$/);
  assert.equal((await finish(C, answer(s), keys)).email, 'A.User@example.com'); assert.equal((await current(C))?.name, 'ئاوات'); assert.equal(store.has(PENDING), false);
  await no(finish(C, answer(s), keys), 'the same answer twice', /expired or was not started here/);
  signOut(); assert.equal(await current(C), null); assert.equal(store.size, 0);
});

test('the kept account opens the app later, but an edited one does not', async () => {
  store.clear(); await finish(C, answer(start()), keys); const kept = JSON.parse(store.get(ACCOUNT)!), put = (o: object) => store.set(ACCOUNT, JSON.stringify({ ...kept, ...o }));
  const real = Date.now; try { Date.now = () => real() + 400 * 864e5; assert.ok(await current(C), 'after a year without a network'); } finally { Date.now = real; }
  put({ token: token(claims({ email: 'owner@example.com' }), { key: other.priv }) }); assert.equal(await current(C), null); put({ key: other.jwk }); assert.equal(await current(C), null);
  for (const v of ['true', '{}', '{"email":"a@b.c"}', 'x', '{"token":"a.b.c","key":{}}']) { store.set(ACCOUNT, v); assert.equal(await current(C), null, v); }
  put({}); assert.ok(await current(C)); assert.equal(await current({ ...C, client: 'another-app' }), null); assert.equal(await current({ ...C, allow: ['00'] }), null, 'taken off the list in a later version');
});

test('answers that were not asked for are refused', async () => {
  store.clear(); const bad = /expired or was not started here/; await no(finish(C, answer({ state: 'a.en.1', nonce: 'n' }), keys), 'never started', bad);
  const s = start(); await no(finish(C, answer({ ...s, state: s.state + '0' }), keys), 'another state', bad); assert.ok(store.has(PENDING), 'a stray answer does not end the real sign-in'); await finish(C, answer(s), keys); signOut();
  const old = start(); store.set(PENDING, JSON.stringify({ ...old, at: Date.now() - 31 * 60_000 })); await no(finish(C, answer(old), keys), 'too late', bad);
  const e = start(); await no(finish(C, new URLSearchParams({ state: e.state, error: 'access_denied' }).toString(), keys), 'cancelled', /cancelled/); const f = start(); await no(finish(C, new URLSearchParams({ state: f.state, error: 'server_error' }).toString(), keys), 'error', /server_error/);
  await no(finish(C, answer(start()), ''), 'no keys', /could not be reached/); await no(finish(C, answer({ ...start(), nonce: 'x' }), keys), 'nonce of another sign-in'); assert.equal(await current(C), null);
});

test('a build without the setting stays closed', () => { assert.equal(CONFIG?.client, ''); assert.throws(() => begin(CONFIG!, false), /not set up/); });
