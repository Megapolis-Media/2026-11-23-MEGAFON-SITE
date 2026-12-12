import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { scryptSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';

test('Site admin uses one password-only login and protects Metrika settings', async () => {
  const available = createServer().listen(0, '127.0.0.1');
  await once(available, 'listening');
  const { port } = available.address();
  await new Promise(resolve => available.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const password = 'f7M3zB';
  const salt = Buffer.alloc(16, 3);
  const digest = scryptSync(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  const dir = await mkdtemp(join(tmpdir(), 'megafon-auth-test-'));
  const server = spawn(process.execPath, ['metrika/server.mjs'], {
    env: { ...process.env, METRIKA_PORT: String(port), METRIKA_HOST: '127.0.0.1', METRIKA_DATA_DIR: dir,
      METRIKA_ADMIN_ORIGIN: origin, METRIKA_ADMIN_PASSWORD_HASH: 'scrypt:' + salt.toString('hex') + ':' + digest.toString('hex') },
    stdio: 'ignore',
  });

  const base = origin + '/admin';
  const login = (value, requestOrigin = origin, ip = '192.0.2.31') => fetch(base + '/login', {
    method: 'POST', redirect: 'manual', headers: { Origin: requestOrigin, 'X-Metrika-Client-IP': ip },
    body: new URLSearchParams({ password: value }),
  });
  const current = cookie => fetch(base + '/metrika/settings', { headers: cookie ? { Cookie: cookie } : {} });
  try {
    let form;
    for (let attempt = 0; attempt < 60 && !form; attempt++) {
      try { form = await fetch(base); }
      catch { await pause(25); }
    }
    assert.equal(form?.status, 200);
    assert.equal(form.headers.get('www-authenticate'), null);
    assert.equal(form.headers.get('referrer-policy'), 'same-origin');
    assert.match(await (await fetch(base + '/admin.css')).text(), /\.login/);
    for (const path of ['/metrika', '/metrika/', '/metrika/login']) {
      const legacy = await fetch(base + path, { redirect: 'manual' });
      assert.equal(legacy.status, 308);
      assert.equal(legacy.headers.get('location'), '/admin#metrika');
    }
    const html = await form.text();
    assert.match(html, /action="\/admin\/login"/);
    assert.match(html, /name="password" type="password"/);
    assert.doesNotMatch(html, /name="(?:username|login)"/);
    assert.equal((await current()).status, 401);
    assert.equal((await fetch(base + '/metrika/settings', { headers: { Authorization: 'Basic ' + Buffer.from('unused:f7M3zB').toString('base64') } })).status, 401);
    assert.equal((await login(password, 'https://other.invalid')).status, 403);
    const signIn = await login(password);
    assert.equal(signIn.status, 303);
    assert.equal(signIn.headers.get('location'), '/admin');
    const cookieHeader = signIn.headers.get('set-cookie');
    assert.match(cookieHeader, /HttpOnly; SameSite=Strict/);
    const cookie = cookieHeader.split(';')[0];
    const admin = await fetch(base, { headers: { Cookie: cookie } });
    assert.equal(admin.status, 200);
    assert.equal(admin.headers.get('referrer-policy'), 'same-origin');
    const panel = await admin.text();
    assert.match(panel, /<h1>Админка сайта<\/h1>/);
    assert.match(panel, /<section id="metrika"/);
    assert.match(panel, /action="\/admin\/logout"/);
    assert.deepEqual(await (await current(cookie)).json(), { id: '', enabled: false, webvisor: false });
    assert.equal((await fetch(base + '/logout', {
      method: 'POST', redirect: 'manual', headers: { Origin: 'https://other.invalid', Cookie: cookie },
    })).status, 403);
    const signedOut = await fetch(base + '/logout', { method: 'POST', redirect: 'manual', headers: { Origin: origin, Cookie: cookie } });
    assert.equal(signedOut.status, 303);
    assert.match(signedOut.headers.get('set-cookie'), /Max-Age=0/);
    assert.equal((await current(cookie)).status, 401);
    for (let attempt = 0; attempt < 5; attempt++) assert.equal((await login('wrong1')).status, 401);
    const locked = await login(password);
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
    assert.equal((await login(password, origin, '192.0.2.32')).status, 303);
    assert.deepEqual(await (await fetch(origin + '/metrika-config.json')).json(), { enabled: false });
  } finally {
    const closed = once(server, 'exit');
    server.kill();
    await closed;
    await rm(dir, { recursive: true, force: true });
  }
});
