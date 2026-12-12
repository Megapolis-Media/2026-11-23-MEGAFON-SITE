import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

const sessionTtl = 8 * 60 * 60;
const windowMs = 15 * 60 * 1000;
const maxAttempts = 5;
const maxClients = 4096;
const maxSessions = 64;
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export function createAdminAuth(hash, secure) {
  const match = /^scrypt:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(hash);
  const salt = match && Buffer.from(match[1], 'hex');
  const expected = match && Buffer.from(match[2], 'hex');
  const key = secure ? '__Host-megafon-metrika' : 'megafon-metrika';
  const tokenPattern = new RegExp('(?:^|;\\s*)' + key + '=([A-Za-z0-9_-]{43})(?:;|$)');
  const tokenOf = req => tokenPattern.exec(req.headers.cookie || '')?.[1];
  const sessions = new Map();
  const attempts = new Map();
  const cookie = (value, age) => `${key}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

  function prune(map, now) {
    for (const [id, value] of map) {
      if (value.until <= now) map.delete(id);
    }
  }

  return {
    configured: Boolean(match),
    authorized(req) {
      return (sessions.get(tokenOf(req))?.until ?? 0) > Date.now();
    },
    signIn(req, password) {
      if (!expected) return { status: 404 };
      const ip = req.headers['x-metrika-client-ip'];
      const client = typeof ip === 'string' && isIP(ip) ? ip : req.socket.remoteAddress;
      const now = Date.now();
      prune(attempts, now);
      let attempt = attempts.get(client);
      if (!attempt) {
        if (attempts.size >= maxClients) return { status: 429, retryAfter: 60 };
        attempt = { until: now + windowMs, failures: 0 };
        attempts.set(client, attempt);
      }
      if (attempt.failures >= maxAttempts) {
        return { status: 429, retryAfter: Math.ceil((attempt.until - now) / 1000) };
      }
      if (typeof password !== 'string' || password.length < 6 || password.length > 128 ||
          !timingSafeEqual(scryptSync(password, salt, 32, scryptOptions), expected)) {
        attempt.failures++;
        return { status: 401 };
      }
      attempts.delete(client);
      sessions.delete(tokenOf(req));
      prune(sessions, now);
      if (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString('base64url');
      sessions.set(token, { until: now + sessionTtl * 1000 });
      return { status: 303, cookie: cookie(token, sessionTtl) };
    },
    signOut(req) {
      sessions.delete(tokenOf(req));
      return cookie('', 0);
    },
  };
}
