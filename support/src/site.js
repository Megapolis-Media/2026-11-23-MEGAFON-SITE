import Fastify from 'fastify';
import { buildSiteAdapter } from './app.js';

export async function buildSupportService(env = process.env) {
  const apiKey = env.SUPPORT_API_KEY?.trim();
  let app;
  if (!apiKey) {
    app = Fastify({ logger: false, bodyLimit: 32768 });
    const disabled = (_request, reply) => reply
      .header('Cache-Control', 'no-store')
      .code(503)
      .send({ error: 'Поддержка на этом сайте пока не подключена.', code: 'SUPPORT_NOT_CONFIGURED' });
    app.all('/support-api/*', disabled);
    app.get('/.well-known/support-bridge.json', disabled);
  } else {
    if (!env.SUPPORT_SITE_ORIGIN) throw new Error('SUPPORT_SITE_ORIGIN is required with SUPPORT_API_KEY');
    const origin = new URL(env.SUPPORT_SITE_ORIGIN);
    app = await buildSiteAdapter({
      apiKey,
      siteOrigin: origin.href,
      siteName: env.SUPPORT_SITE_NAME || 'МегаФон Радио',
      supportUrl: env.SUPPORT_API_URL || 'https://help.megapolis.media/websites',
    });
    // The proxy forwards the original Host. Only the registered host serves this bridge.
    app.addHook('onRequest', (request, reply, done) => {
      if (request.url !== '/healthz' && request.headers.host?.toLowerCase() !== origin.host) {
        reply.header('Cache-Control', 'no-store').code(421)
          .send({ error: 'Поддержка подключена на другом адресе сайта.', code: 'SUPPORT_ORIGIN_MISMATCH' });
        return;
      }
      done();
    });
  }
  app.get('/healthz', { config: { rateLimit: false } }, (_request, reply) => reply.code(204).send());
  return app;
}

export async function registerVerifiedDomain(app, expectedOrigin) {
  if (!app.hasDecorator('registerDomain')) throw new Error('SUPPORT_API_KEY is required for registration');
  const { domain } = await app.registerDomain();
  if (domain?.origin !== new URL(expectedOrigin).origin || domain.status !== 'healthy' ||
      typeof domain.verifiedAt !== 'string' || !Number.isFinite(Date.parse(domain.verifiedAt))) {
    throw new Error(`Регистрация не подтверждена (статус: ${domain?.status ?? 'unknown'}).`);
  }
  return { origin: domain.origin, status: domain.status, verifiedAt: domain.verifiedAt };
}
