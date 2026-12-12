import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { counterId, emptySettings, validateSettings } from './settings.mjs';

const origin = new URL(process.env.METRIKA_ADMIN_ORIGIN || 'https://megafonradio.ru');
const passwordHash = process.env.METRIKA_ADMIN_PASSWORD_HASH || '';
const adminUser = process.env.METRIKA_ADMIN_USER || '';
const dataFile = join(process.env.METRIKA_DATA_DIR || 'artifacts/metrika', 'settings.json');
const files = {
  '/admin/metrika/': ['ui/index.html', 'text/html; charset=utf-8'],
  '/admin/metrika/admin.js': ['ui/admin.js', 'text/javascript; charset=utf-8'],
  '/admin/metrika/admin.css': ['ui/admin.css', 'text/css; charset=utf-8'],
  '/admin/metrika/settings.mjs': ['settings.mjs', 'text/javascript; charset=utf-8'],
};

function readSettings() {
  try { return validateSettings(JSON.parse(readFileSync(dataFile, 'utf8'))); }
  catch (error) { if (error.code === 'ENOENT') return emptySettings; throw error; }
}

function authorized(header) {
  if (!/^Basic [A-Za-z0-9+/]+={0,2}$/.test(header || '')) return false;
  const raw = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const separator = raw.indexOf(':');
  if (separator < 0 || raw.slice(0, separator) !== adminUser) return false;
  const digest = createHash('sha256').update(raw.slice(separator + 1)).digest();
  return timingSafeEqual(digest, Buffer.from(passwordHash, 'hex'));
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
    if (!pathname.startsWith('/admin/metrika')) return json(404, { error: 'Раздел не найден.' });
    if (req.headers.host !== origin.host || !adminUser || !/^[a-f0-9]{64}$/i.test(passwordHash)) {
      return json(404, { error: 'Раздел не настроен.' });
    }
    if (!authorized(req.headers.authorization)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Megafon Radio", charset="UTF-8"');
      return json(401, { error: 'Требуется вход.' });
    }
    if (req.method === 'GET' && pathname === '/admin/metrika/check') {
      const settings = readSettings();
      if (!settings.enabled || !counterId.test(settings.id)) return json(409, { error: 'Сохраните и включите счётчик.' });
      if (req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['sec-fetch-dest'] !== 'iframe') {
        return json(403, { error: 'Откройте проверку из раздела Метрики.' });
      }
      return diagnostic(res, settings.id);
    }
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (req.method === 'GET' && pathname === '/admin/metrika') {
      res.writeHead(308, { Location: '/admin/metrika/' }); return res.end();
    }
    if (req.method === 'GET' && files[pathname]) {
      const [file, type] = files[pathname];
      res.setHeader('Content-Type', type);
      return res.end(readFileSync(new URL(file, import.meta.url)));
    }
    if (pathname !== '/admin/metrika/settings') return json(404, { error: 'Раздел не найден.' });
    if (req.method === 'GET') return json(200, readSettings());
    if (req.method !== 'PUT') return json(405, { error: 'Метод не поддерживается.' });
    if (req.headers.origin !== origin.origin) return json(403, { error: 'Адрес запроса не совпадает с адресом админки.' });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return json(415, { error: 'Ожидается JSON.' });
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 2048) return json(413, { error: 'Слишком большой запрос.' });
    }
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
