import { env } from 'cloudflare:workers';
import { api, readJson } from '../../../../lib/api';
import { savePost } from '../../../../lib/posts';

export const POST = api(async ({ request }) => savePost(env.DB, null, await readJson(request)));
