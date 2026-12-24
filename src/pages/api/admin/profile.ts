import { env } from 'cloudflare:workers';
import { api, readJson } from '../../../lib/api';
import { saveProfile } from '../../../lib/profile';

export const PUT = api(async ({ request }) => saveProfile(env.DB, await readJson(request)));
