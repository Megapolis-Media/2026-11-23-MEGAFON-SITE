import { buildSupportService } from './site.js';

const app = await buildSupportService();
await app.listen({ host: process.env.SITE_HOST ?? '0.0.0.0', port: Number(process.env.SITE_PORT ?? 4400) });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void app.close(); });
