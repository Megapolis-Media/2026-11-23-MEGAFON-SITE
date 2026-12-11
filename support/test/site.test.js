import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSupportService, registerVerifiedDomain } from '../src/site.js';

const origin = 'https://megafonradio.example';
const env = { SUPPORT_SITE_ORIGIN: origin, SUPPORT_API_KEY: 'test-key-not-valid-outside-tests' };

test('without a key the service remains healthy, with an explicit unavailable response', async (t) => {
  const app = await buildSupportService({});
  t.after(() => app.close());
  assert.equal((await app.inject('/healthz')).statusCode, 204);
  for (const url of ['/support-api/session', '/.well-known/support-bridge.json?challenge=example42']) {
    const response = await app.inject(url);
    assert.equal(response.statusCode, 503);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.json().code, 'SUPPORT_NOT_CONFIGURED');
  }
});

test('the bridge proves its configured host and refuses other hostnames', async (t) => {
  const app = await buildSupportService(env);
  t.after(() => app.close());
  const url = '/.well-known/support-bridge.json?challenge=example42';
  const valid = await app.inject({ url, headers: { host: 'megafonradio.example' } });
  assert.equal(valid.statusCode, 200);
  assert.equal(valid.json().origin, origin);
  for (const path of [url, '/support-api/session']) {
    const response = await app.inject({ url: path, headers: { host: 'other.example' } });
    assert.equal(response.statusCode, 421);
    assert.equal(response.json().code, 'SUPPORT_ORIGIN_MISMATCH');
  }
});

test('registration requires the exact origin, healthy status and a verification timestamp', async () => {
  const verifiedAt = '2026-12-11T12:00:00.000Z';
  const healthy = { origin, status: 'healthy', verifiedAt };
  const adapter = (domain) => ({
    hasDecorator: () => true,
    registerDomain: async () => ({ domain }),
  });
  assert.deepEqual(await registerVerifiedDomain(adapter(healthy), origin), healthy);
  for (const domain of [
    { ...healthy, origin: 'https://other.example' },
    { ...healthy, status: 'pending' },
    { ...healthy, verifiedAt: null },
    { ...healthy, verifiedAt: 'invalid' },
  ]) await assert.rejects(registerVerifiedDomain(adapter(domain), origin), /Регистрация не подтверждена/);
});
