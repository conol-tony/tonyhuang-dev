import { handle } from '@astrojs/cloudflare/handler';
import { publishDuePosts } from './lib/posts';

export default {
  fetch: handle,
  async scheduled(_controller, env) {
    const count = await publishDuePosts(env.DB);
    if (count > 0) console.log(`Published ${count} scheduled post(s)`);
  },
} satisfies ExportedHandler<Env>;
