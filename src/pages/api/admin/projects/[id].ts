import { env } from 'cloudflare:workers';
import { api, readJson } from '../../../../lib/api';
import { deleteProject, saveProject } from '../../../../lib/projects';

export const PUT = api(async ({ params, request }) => saveProject(env.DB, params.id!, await readJson(request)));
export const DELETE = api(async ({ params }) => deleteProject(env.DB, params.id!));
