// Point every import of @vercel/blob at the in-memory fake.
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);

// Every test runs against the same made-up business, not the site's own settings.
process.env.SITE_CONFIG_FILE ||= new URL('./fixtures/config.js', import.meta.url).pathname;
