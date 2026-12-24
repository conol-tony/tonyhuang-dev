import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/worker.ts' with { type: 'cf-worker' };

export default defineConfig({
	worker: {
		name: 'tonyhuang-dev',
		compatibilityDate: '2026-12-16',
		compatibilityFlags: ['global_fetch_strictly_public', 'nodejs_compat'],
		entrypoint,
		// No `assets.notFoundHandling` here: with '404-page', browser navigations that
		// match no static file get the 404 page without ever reaching the Worker.
		env: {
			ASSETS: bindings.assets(),
			// Same database as wrangler.d1.jsonc, which the migration scripts use.
			DB: bindings.d1({
				name: 'tonyhuang-dev-db',
				id: '4839a368-2e80-4a9c-8fc5-05b174ad85c7',
			}),
			MEDIA: bindings.r2({ name: 'tonyhuang-dev-media' }),
			ADMIN_PASSWORD: bindings.secret(),
			SESSION_SECRET: bindings.secret(),
		},
		triggers: [triggers.scheduled({ schedule: '*/5 * * * *' })],
		observability: {
			enabled: true,
		},
	},
});
