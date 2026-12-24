import { env } from 'cloudflare:workers';
import { api, readJson } from '../../../../../lib/api';
import { restoreRevision } from '../../../../../lib/posts';

export const POST = api(async ({ params, request }) => {
  const { revision_id } = await readJson(request);
  return restoreRevision(env.DB, params.id!, String(revision_id));
});
