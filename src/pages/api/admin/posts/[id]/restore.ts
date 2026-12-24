import { env } from 'cloudflare:workers';
import { api, readJson } from '../../../../../lib/api';
import { restoreRevision } from '../../../../../lib/posts';

export const POST = api(async ({ params, request }) => {
  const { revision_id, confirm_live, base_updated_at } = await readJson(request);
  return restoreRevision(env.DB, params.id!, String(revision_id), {
    confirmLive: confirm_live === true,
    base: typeof base_updated_at === 'string' ? base_updated_at : undefined,
  });
});
