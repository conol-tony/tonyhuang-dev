import { env } from 'cloudflare:workers';
import { api, readJson } from '../../../../lib/api';
import { saveProject } from '../../../../lib/projects';

export const POST = api(async ({ request }) => saveProject(env.DB, null, await readJson(request)));
