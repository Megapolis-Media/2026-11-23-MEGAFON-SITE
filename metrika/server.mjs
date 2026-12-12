import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { counterId, emptySettings, validateSettings } from './settings.mjs';
import { createAdminAuth } from './auth.mjs';

const origin = new URL(process.env.METRIKA_ADMIN_ORIGIN || 'https://megafonradio.ru');
const auth = createAdminAuth(process.env.METRIKA_ADMIN_PASSWORD_HASH || '', origin.protocol === 'https:');
const dataFile = join(process.env.METRIKA_DATA_DIR || 'artifacts/metrika', 'settings.json');
const files = {
  '/admin': ['ui/index.html', 'text/html; charset=utf-8'],
  '/admin/metrika/admin.js': ['ui/admin.js', 'text/javascript; charset=utf-8'],
  '/admin/admin.css': ['ui/admin.css', 'text/css; charset=utf-8'],
  '/admin/metrika/settings.mjs': ['settings.mjs', 'text/javascript; charset=utf-8'],
};

function readSettings() {
  try { return validateSettings(JSON.parse(readFileSync(dataFile, 'utf8'))); }
  catch (error) { if (error.code === 'ENOENT') return emptySettings; throw error; }
}

async function readBody(req) {
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 2048) return null;
  }
  return raw;
}

const loginPage = readFileSync(new URL('./ui/login.html', import.meta.url), 'utf8');
const adminCsp = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

function showLogin(res, status, message = '') {
  res.setHeader('Content-Security-Policy', adminCsp);
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(loginPage.replace('<!-- login-message -->', message));
}

function diagnostic(res, id) {
  const nonce = randomBytes(18).toString('base64');
  res.setHeader('Content-Security-Policy', `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}' https://mc.yandex.ru/metrika/tag.js; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const code = readFileSync(new URL('./ui/diagnostic.js', import.meta.url), 'utf8');
  res.end(`<!doctype html><meta charset="utf-8"><script nonce="${nonce}">const id = ${id};\n${code}</script>`);
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const json = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };
  try {
    const pathname = new URL(req.url, origin).pathname;
    if (req.method === 'GET' && pathname === '/metrika-config.json') {
      const settings = readSettings();
      return json(200, settings.enabled ? settings : { enabled: false });
    }
    if (!/^\/admin(?:\/|$)/.test(pathname)) return json(404, { error: 'Раздел не найден.' });
    if (req.headers.host !== origin.host || !auth.configured) {
      return json(404, { error: 'Раздел не настроен.' });
    }
    res.setHeader('Content-Security-Policy', adminCsp);
    // Native forms need the canonical Origin header for same-origin POSTs.
    res.setHeader('Referrer-Policy', 'same-origin');
    const pageRequest = req.method === 'GET' || req.method === 'HEAD';
    if (pageRequest && pathname === '/admin/') {
      res.writeHead(308, { Location: '/admin' }); return res.end();
    }
    if (pageRequest && ['/admin/metrika', '/admin/metrika/', '/admin/metrika/login'].includes(pathname)) {
      res.writeHead(308, { Location: '/admin#metrika' }); return res.end();
    }
    if (req.method === 'POST' && pathname === '/admin/login') {
      if (req.headers.origin !== origin.origin) return json(403, { error: 'Адрес запроса не совпадает с адресом админки.' });
      if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) {
        return json(415, { error: 'Ожидается форма входа.' });
      }
      const raw = await readBody(req);
      if (raw === null) return json(413, { error: 'Слишком большой запрос.' });
      const result = auth.signIn(req, new URLSearchParams(raw).get('password'));
      if (result.status === 303) {
        res.writeHead(303, { Location: '/admin', 'Set-Cookie': result.cookie });
        return res.end();
      }
      if (result.status === 429) {
        res.setHeader('Retry-After', result.retryAfter);
        return showLogin(res, 429, 'Слишком много попыток. Попробуйте позже.');
      }
      return showLogin(res, 401, 'Неверный пароль.');
    }
    const authenticated = auth.authorized(req);
    if (!authenticated && pageRequest && pathname === '/admin') return showLogin(res, 200);
    if (!authenticated && !(pageRequest && pathname === '/admin/admin.css')) {
      return json(401, { error: 'Войдите в админку.' });
    }
    if (req.method === 'POST' && pathname === '/admin/logout') {
      if (req.headers.origin !== origin.origin) return json(403, { error: 'Адрес запроса не совпадает с адресом админки.' });
      res.writeHead(303, { Location: '/admin', 'Set-Cookie': auth.signOut(req) });
      return res.end();
    }
    if (req.method === 'GET' && pathname === '/admin/metrika/check') {
      const settings = readSettings();
      if (!settings.enabled || !counterId.test(settings.id)) return json(409, { error: 'Сохраните и включите счётчик.' });
      if (req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['sec-fetch-dest'] !== 'iframe') {
        return json(403, { error: 'Откройте проверку из раздела Метрики.' });
      }
      return diagnostic(res, settings.id);
    }
    if (pageRequest && files[pathname]) {
      const [file, type] = files[pathname];
      res.setHeader('Content-Type', type);
      return res.end(readFileSync(new URL(file, import.meta.url)));
    }
    if (pathname !== '/admin/metrika/settings') return json(404, { error: 'Раздел не найден.' });
    if (req.method === 'GET') return json(200, readSettings());
    if (req.method !== 'PUT') return json(405, { error: 'Метод не поддерживается.' });
    if (req.headers.origin !== origin.origin) return json(403, { error: 'Адрес запроса не совпадает с адресом админки.' });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return json(415, { error: 'Ожидается JSON.' });
    const raw = await readBody(req);
    if (raw === null) return json(413, { error: 'Слишком большой запрос.' });
    let value;
    try { value = validateSettings(JSON.parse(raw)); }
    catch (error) { return json(400, { error: error instanceof SyntaxError ? 'Некорректный JSON.' : error.message }); }
    writeFileSync(dataFile + '.tmp', JSON.stringify(value) + '\n', { mode: 0o600 });
    renameSync(dataFile + '.tmp', dataFile);
    return json(200, value);
  } catch {
    return json(500, { error: 'Настройки недоступны. Проверьте конфигурацию хранилища.' });
  }
});
server.listen(Number(process.env.METRIKA_PORT || 4420), process.env.METRIKA_HOST || '127.0.0.1');
