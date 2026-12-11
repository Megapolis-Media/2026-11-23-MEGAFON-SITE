import { createHash, createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const apiKey = 'megafonradio-local-fixture-key';
const origin = new URL(process.env.SITE_ORIGIN).origin;
const sessions = new Map();
const recoveryCodes = new Map();
let nextVisitor = 1;
let nextTicket = 1;
let nextMessage = 1;
let verifiedAt;

const timestamp = () => new Date().toISOString();
const invalidSession = { error: 'Сессия истекла.', code: 'SESSION_INVALID' };

function message(body, authorType, authorName) {
  return { id: nextMessage++, body, authorType, authorName, createdAt: timestamp() };
}

async function verifyBridge() {
  const challenge = randomUUID();
  const url = new URL('/.well-known/support-bridge.json', process.env.PROBE_URL);
  url.searchParams.set('challenge', challenge);
  const response = await fetch(url, {
    headers: { host: new URL(origin).host },
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) return false;
  const data = await response.json();
  const hash = createHash('sha256').update(apiKey).digest('hex');
  const proof = createHmac('sha256', hash).update(`${challenge}\n${origin}`).digest('hex');
  return data.origin === origin && data.challenge === challenge && data.proof === proof &&
    data.protocol === 'support-websites' && data.version === '1.0' && data.capabilities.includes('guest-recovery');
}

async function handle(request, respond) {
  const { pathname, searchParams } = new URL(request.url, 'http://fixture.invalid');
  if (request.headers.authorization !== `Bearer ${apiKey}` || request.headers['x-support-origin'] !== origin) {
    return respond(401, { error: 'Unknown fixture integration', code: 'INTEGRATION_UNAUTHORIZED' });
  }
  const path = pathname.replace(/^\/websites\/api\/v1/, '');
  const method = request.method;
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  const token = request.headers['x-support-session'];

  if (path === '/register' && method === 'POST') {
    const healthy = body.origin === origin && await verifyBridge();
    if (healthy) verifiedAt ??= timestamp();
    return respond(healthy ? 201 : 200, { domain: { origin, status: healthy ? 'healthy' : 'unreachable', verifiedAt: healthy ? verifiedAt : null } });
  }
  if (path === '/sessions' && method === 'POST') {
    const existing = sessions.get(token);
    const visitorToken = existing?.visitorToken ?? randomUUID();
    const visitor = { id: existing?.visitor.id ?? nextVisitor++, kind: 'guest', name: body.name };
    const session = { visitor, visitorToken, tickets: existing?.tickets ?? new Map() };
    sessions.set(visitorToken, session);
    return respond(201, { visitor, visitorToken });
  }
  if (path === '/sessions/resume' || path === '/sessions/recover') {
    const credential = path.endsWith('recover') ? recoveryCodes.get(body.recoveryCode) : body.token;
    const session = sessions.get(credential);
    return session ? respond(200, { visitor: session.visitor, visitorToken: credential }) : respond(401, invalidSession);
  }
  const session = sessions.get(token);
  if (!session) return respond(401, invalidSession);
  if (path === '/sessions/recovery-code') {
    const recoveryCode = `QA${String(session.visitor.id + 21).padStart(2, '0')}`;
    recoveryCodes.set(recoveryCode, token);
    return respond(200, { recoveryCode, expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() });
  }
  if (path === '/sessions/revoke') {
    sessions.delete(token);
    return respond(200, { ok: true });
  }
  if (path === '/tickets' && method === 'GET') {
    return respond(200, { tickets: Array.from(session.tickets.values(), record => record.ticket).reverse(), hasMore: false, nextCursor: null });
  }
  if (path === '/tickets' && method === 'POST') {
    const previous = Array.from(session.tickets.values()).find(record => record.requestId === body.clientRequestId);
    if (previous) return respond(201, { ticket: previous.ticket, messages: previous.messages });
    const ticket = { id: nextTicket++, subject: body.subject, status: 'IN_PROGRESS', createdAt: timestamp() };
    const messages = [
      message(body.body, 'visitor', session.visitor.name),
      message('Тестовый ответ оператора.', 'agent', 'Поддержка'),
    ];
    session.tickets.set(ticket.id, { ticket, messages, requestId: body.clientRequestId, sent: new Map() });
    return respond(201, { ticket, messages });
  }
  const matches = /^\/tickets\/(\d+)\/messages$/.exec(path);
  const record = matches && session.tickets.get(Number(matches[1]));
  if (!record) return respond(404, { error: 'Fixture route not found' });
  if (method === 'GET') {
    const after = Number(searchParams.get('after'));
    return respond(200, { ticket: record.ticket, messages: record.messages.filter(item => item.id > after), hasMore: false, nextCursor: null });
  }
  if (method === 'POST') {
    let sent = record.sent.get(body.clientMessageId);
    if (!sent) {
      sent = message(body.body, 'visitor', session.visitor.name);
      record.sent.set(body.clientMessageId, sent);
      record.messages.push(sent);
    }
    return respond(201, { message: sent });
  }
  return respond(405, { error: 'Fixture method not allowed' });
}

createServer((request, response) => {
  const respond = (status, data) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(data));
  };
  handle(request, respond).catch(() => respond(500, { error: 'Local fixture failed' }));
}).listen(Number(process.env.MOCK_PORT ?? 4300), process.env.MOCK_HOST ?? '0.0.0.0');
