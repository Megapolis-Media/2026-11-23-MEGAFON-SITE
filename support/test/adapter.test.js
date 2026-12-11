import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { buildSiteAdapter } from '../src/app.js';

const ORIGIN = 'https://website.example';
const GUEST_EMAIL = 'guest@example.org';
const API_KEY = 'integration-secret-key-for-tests-only';
const headers = { origin: ORIGIN, 'content-type': 'application/json' };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

function platformMock() {
  let nextId = 0;
  let activeKey = API_KEY;
  const sessions = new Map();
  const recoveryCodes = new Map();
  const calls = [];
  return { sessions, calls, rotateKey: (key) => { activeKey = key; }, fetch: async (raw, options) => {
    const path = new URL(raw).pathname;
    const body = options.body ? JSON.parse(options.body) : {};
    const token = options.headers['X-Support-Session'];
    calls.push({ path, body, headers: options.headers });
    if (options.headers.Authorization !== `Bearer ${activeKey}`) return json({ error: 'API-ключ не найден или отозван', code: 'INTEGRATION_UNAUTHORIZED' }, 401);
    if (path === '/api/v1/sessions/resume') {
      const session = sessions.get(body.token);
      return session ? json(session) : json({ error: 'Сессия не найдена', code: 'SESSION_INVALID' }, 401);
    }
    if (path === '/api/v1/sessions/recovery-code') {
      recoveryCodes.set('GH26', token);
      return json({ recoveryCode: 'GH26', expiresAt: '2026-11-20T10:00:00.000Z' });
    }
    if (path === '/api/v1/sessions/recover') {
      const session = sessions.get(recoveryCodes.get(body.recoveryCode));
      return session ? json(session) : json({ error: 'Код не найден', code: 'RECOVERY_INVALID' }, 401);
    }
    if (path === '/api/v1/sessions') {
      const old = sessions.get(token);
      if (old?.visitor.kind === body.kind && (body.kind === 'guest' || old.visitor.externalUserId === body.externalUserId)) {
        old.visitor.name = body.name;
        if (body.email) old.visitor.email = body.email;
        return json(old);
      }
      const id = ++nextId;
      const session = { visitorToken: `visitor-secret-${id}`, visitor: { id, kind: body.kind, name: body.name, externalUserId: body.externalUserId ?? null, email: body.email } };
      sessions.set(session.visitorToken, session);
      return json(session);
    }
    if (path === '/api/v1/sessions/revoke') { sessions.delete(token); return json({ ok: true }); }
    if (path === '/api/v1/tickets') {
      return options.method === 'POST' ? json({ ticket: { id: 1, subject: body.subject, visitorId: sessions.get(token)?.visitor.id } }, 201) : json({ tickets: [{ id: 1, visitorId: sessions.get(token)?.visitor.id }] });
    }
    if (path === '/api/v1/register') return json({ domain: { origin: body.origin } });
    return json({ messages: [], nextCursor: 0, hasMore: false });
  } };
}

async function fixture(options = {}) {
  const platform = platformMock();
  const app = await buildSiteAdapter({ siteOrigin: ORIGIN, supportUrl: 'https://support.example', apiKey: API_KEY, upstreamFetch: platform.fetch, ...options });
  await app.ready();
  return { app, platform };
}

const cookieOf = (response) => String(response.headers['set-cookie']).split(';')[0];

test('upstream requests preserve the platform product prefix', async (t) => {
  const mock = platformMock();
  const urls = [];
  const { app } = await fixture({
    supportUrl: 'https://support.example/websites/',
    upstreamFetch: (url, options) => {
      urls.push(url);
      return mock.fetch(url.replace('/websites/api/v1/', '/api/v1/'), options);
    },
  });
  t.after(() => app.close());

  assert.equal((await app.registerDomain()).domain.origin, ORIGIN);
  const session = await app.inject({ method: 'POST', url: '/support-api/session', headers, payload: { name: 'Иван', email: GUEST_EMAIL } });
  assert.equal(session.statusCode, 200);
  assert.deepEqual(urls, [
    'https://support.example/websites/api/v1/register',
    'https://support.example/websites/api/v1/sessions',
  ]);
});

test('email is required for a new guest and comes from the server profile for signed-in accounts', async (t) => {
  let account = null;
  const { app, platform } = await fixture({ resolveAccount: async () => account });
  t.after(() => app.close());
  for (const payload of [{ name: 'Гость' }, { name: 'Гость', email: 'invalid' }]) {
    assert.equal((await app.inject({ method:'POST', url:'/support-api/session', headers, payload })).statusCode, 400);
  }
  assert.equal(platform.calls.length, 0);

  account = { id: 'customer', name: 'Анна', email: 'account@example.org' };
  const session = await app.inject({
    method:'POST', url:'/support-api/session', headers, payload:{ email:'forged@example.org' },
  });
  assert.equal(session.statusCode, 200);
  assert.equal(session.json().visitor.email, undefined);
  assert.equal(platform.calls.at(-1).body.email, account.email);
  account.email = 'updated@example.org';
  const updated = await app.inject({ url:'/support-api/session', headers:{ cookie:cookieOf(session) } });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().visitor.email, undefined);
  assert.equal(platform.calls.at(-1).body.email, account.email);
});

test('health challenge proves key ownership and uses configured origin, never Host', async (t) => {
  const { app } = await fixture();
  t.after(() => app.close());
  const challenge = '0123456789abcdef';
  const response = await app.inject({ url: `/.well-known/support-bridge.json?challenge=${challenge}`, headers: { host: 'attacker.example' } });
  const result = response.json();
  const keyHash = createHash('sha256').update(API_KEY).digest('hex');
  assert.equal(result.origin, ORIGIN);
  assert.equal(result.proof, createHmac('sha256', keyHash).update(`${challenge}\n${ORIGIN}`).digest('hex'));
  assert.equal(JSON.stringify(result).includes(API_KEY), false);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal((await app.inject('/.well-known/support-bridge.json?challenge=x')).statusCode, 400);
});

test('mutations enforce first-party Origin and JSON before calling platform', async (t) => {
  const { app, platform } = await fixture();
  t.after(() => app.close());
  const missing = await app.inject({ method: 'POST', url: '/support-api/session', payload: { name: 'Иван', email: GUEST_EMAIL } });
  const foreign = await app.inject({ method: 'POST', url: '/support-api/session', headers: { ...headers, origin: 'https://attacker.example' }, payload: { name: 'Иван', email: GUEST_EMAIL } });
  const wrongType = await app.inject({ method: 'POST', url: '/support-api/session', headers: { origin: ORIGIN, 'content-type': 'text/plain' }, payload: '{}' });
  assert.equal(missing.statusCode, 403);
  assert.equal(foreign.statusCode, 403);
  assert.equal(wrongType.statusCode, 415);
  assert.equal(platform.calls.length, 0);
});

test('guest cookie is durable HttpOnly and creation cannot forge account or domain', async (t) => {
  const { app, platform } = await fixture();
  t.after(() => app.close());
  const response = await app.inject({ method: 'POST', url: '/support-api/session', headers, payload: { name: 'Иван', email: GUEST_EMAIL, kind: 'account', externalUserId: 'admin' } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().visitor.kind, 'guest');
  assert.equal(response.json().visitorToken, undefined);
  assert.match(response.headers['set-cookie'], /HttpOnly/);
  assert.match(response.headers['set-cookie'], /Secure/);
  assert.match(response.headers['set-cookie'], /SameSite=Lax/);
  assert.match(response.headers['set-cookie'], /Max-Age=31536000/);
  assert.match(response.headers['set-cookie'], /^__Host-support-session=/);
  const cookie = cookieOf(response);
  const again = await app.inject({ method: 'POST', url: '/support-api/session', headers: { ...headers, cookie }, payload: { name: 'Новое имя' } });
  assert.equal(again.json().visitor.id, response.json().visitor.id);
  assert.equal(again.json().visitor.name, 'Новое имя');
  const ticket = await app.inject({ method: 'POST', url: '/support-api/tickets', headers: { ...headers, cookie }, payload: { subject: 'Проблема', body: 'Текст', clientRequestId: 'stable-id', domain: 'attacker', visitorId: 999, status: 'CLOSED' } });
  assert.equal(ticket.statusCode, 201);
  const call = platform.calls.at(-1);
  assert.deepEqual(call.body, { subject: 'Проблема', body: 'Текст', clientRequestId: 'stable-id' });
  assert.equal(call.headers['X-Support-Origin'], ORIGIN);
  assert.equal(call.headers.Authorization, `Bearer ${API_KEY}`);
  assert.equal(ticket.body.includes(API_KEY), false);
});

test('account cookie cannot be used after site logout or by another account', async (t) => {
  let user = { id: 'account-A', name: 'Аккаунт А' };
  const { app } = await fixture({ resolveAccount: async () => user });
  t.after(() => app.close());
  const response = await app.inject({ method: 'POST', url: '/support-api/session', headers, payload: { name: 'Можно изменить', externalUserId: 'account-B' } });
  assert.equal(response.json().visitor.externalUserId, 'account-A');
  assert.equal(response.json().visitor.name, 'Аккаунт А');
  const cookie = cookieOf(response);
  const repeated = await app.inject({ method: 'POST', url: '/support-api/session', headers: { ...headers, cookie }, payload: { name: 'Ещё одно обращение' } });
  assert.equal(cookieOf(repeated), cookie, 'same verified account should reuse the credential');
  user = null;
  const loggedOut = await app.inject({ url: '/support-api/tickets', headers: { cookie } });
  assert.equal(loggedOut.statusCode, 401);
  user = { id: 'account-B', name: 'Аккаунт Б' };
  const switched = await app.inject({ url: '/support-api/session', headers: { cookie } });
  assert.equal(switched.json().visitor.externalUserId, 'account-B');
  assert.notEqual(switched.json().visitor.id, response.json().visitor.id);
});

test('guest recovery is explicit and revoked codes stop restoring', async (t) => {
  const { app } = await fixture();
  t.after(() => app.close());
  const created = await app.inject({ method: 'POST', url: '/support-api/session', headers, payload: { name: 'Гость', email: GUEST_EMAIL } });
  const cookie = cookieOf(created);
  const exported = await app.inject({ method: 'POST', url: '/support-api/session/recovery-code', headers: { ...headers, cookie }, payload: {} });
  const { recoveryCode } = exported.json();
  assert.ok(recoveryCode);
  assert.equal(recoveryCode, 'GH26');
  assert.notEqual(recoveryCode, cookie.split('=')[1]);
  const restored = await app.inject({ method: 'POST', url: '/support-api/session/recover', headers, payload: { recoveryCode } });
  assert.equal(restored.json().visitor.id, created.json().visitor.id);
  const forgotten = await app.inject({ method: 'POST', url: '/support-api/session/forget', headers: { ...headers, cookie }, payload: {} });
  assert.equal(forgotten.statusCode, 200);
  const rejected = await app.inject({ method: 'POST', url: '/support-api/session/recover', headers, payload: { recoveryCode } });
  assert.equal(rejected.statusCode, 401);
});

test('varying invalid cookies cannot bypass anonymous IP rate limit', async (t) => {
  const { app, platform } = await fixture();
  t.after(() => app.close());
  let last;
  for (let i = 0; i < 121; i++) {
    last = await app.inject({ url: '/support-api/session', headers: { cookie: `__Host-support-session=fake-token-${i}` } });
  }
  assert.equal(last.statusCode, 429);
  assert.equal(platform.calls.length, 120);
});

test('integration key rotation preserves guest cookie and history after new key installation', async (t) => {
  const { app, platform } = await fixture();
  t.after(() => app.close());
  const created = await app.inject({ method: 'POST', url: '/support-api/session', headers, payload: { name: 'Гость', email: GUEST_EMAIL } });
  const cookie = cookieOf(created);
  const visitorId = created.json().visitor.id;
  const ticket = await app.inject({ method: 'POST', url: '/support-api/tickets', headers: { ...headers, cookie }, payload: { subject: 'До ротации', body: 'История должна сохраниться', clientRequestId: 'before-key-rotation' } });
  assert.equal(ticket.statusCode, 201);

  const newKey = 'replacement-integration-secret-for-tests';
  platform.rotateKey(newKey);
  const outage = await app.inject({ url: '/support-api/tickets', headers: { cookie } });
  assert.equal(outage.statusCode, 502);
  assert.equal(outage.json().code, 'INTEGRATION_UNAUTHORIZED');
  assert.equal(outage.headers['set-cookie'], undefined, 'website configuration error must not erase or replace guest cookie');

  const updatedAdapter = await buildSiteAdapter({ siteOrigin: ORIGIN, supportUrl: 'https://support.example', apiKey: newKey, upstreamFetch: platform.fetch });
  t.after(() => updatedAdapter.close());
  await updatedAdapter.ready();
  await updatedAdapter.registerDomain();
  const restored = await updatedAdapter.inject({ url: '/support-api/tickets', headers: { cookie } });
  assert.equal(restored.statusCode, 200);
  assert.equal(restored.json().tickets[0].visitorId, visitorId);
  assert.equal(cookieOf(restored), cookie);
});
