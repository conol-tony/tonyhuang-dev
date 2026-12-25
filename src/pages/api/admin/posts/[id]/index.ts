import { env } from 'cloudflare:workers';
import { api, readJson } from '../../../../../lib/api';
import { deletePost, savePost } from '../../../../../lib/posts';

export const PUT = api(async ({ params, request }) => savePost(env.DB, params.id!, await readJson(request)));
export const DELETE = api(async ({ params }) => deletePost(env.DB, params.id!));
