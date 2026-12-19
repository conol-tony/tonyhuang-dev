import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from '@astrojs/cloudflare/entrypoints/server' with { type: 'cf-worker' };

export default defineConfig({
	worker: {
		name: "tonyhuang-dev",
		compatibilityDate: "2026-12-16",
		compatibilityFlags: ['global_fetch_strictly_public'],
		entrypoint,
		assets: {
			notFoundHandling: "404-page",
		},
		env: {
			ASSETS: bindings.assets(),
		},
		observability: {
			enabled: true,
		},
	},
});
