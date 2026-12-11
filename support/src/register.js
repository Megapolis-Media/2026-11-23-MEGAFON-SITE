import { buildSupportService, registerVerifiedDomain } from './site.js';

let app;
try {
  app = await buildSupportService();
  const domain = await registerVerifiedDomain(app, process.env.SUPPORT_SITE_ORIGIN);
  console.log(JSON.stringify(domain));
} catch (error) {
  console.error(error.platformCode || (error.statusCode ? `HTTP ${error.statusCode}` : error.message));
  process.exitCode = 1;
} finally {
  await app?.close();
}
