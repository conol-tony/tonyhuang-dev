// @ts-check
import { defineConfig, passthroughImageService } from 'astro/config';

import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  site: 'https://tonyhuang.dev',
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough' }),
  // Admin sessions are signed cookies (src/lib/auth.ts), so no KV session store.
  session: false,
  image: { service: passthroughImageService() },
  integrations: [react()],
  // Tailwind is only pulled in by the admin stylesheet (BlockNote's shadcn UI needs it).
  vite: { plugins: [tailwindcss()] },
  redirects: {
    '/writing': '/blog',
    '/writing/[slug]': '/blog/[slug]',
    '/about': '/',
    '/now': '/',
    '/uses': '/',
    '/links': '/',
    '/speaking': '/',
    '/colophon': '/',
    '/sitemap-index.xml': '/sitemap.xml',
  },
});
