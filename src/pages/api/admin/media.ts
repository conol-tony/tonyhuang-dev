import { env } from 'cloudflare:workers';
import { api } from '../../../lib/api';
import { HttpError } from '../../../lib/errors';
import { uploadImage } from '../../../lib/media';

export const POST = api(async ({ request }) => {
  const form = await request.formData().catch(() => {
    throw new HttpError(400, 'Expected a file upload');
  });
  return uploadImage(env.DB, env.MEDIA, form.get('file'), { width: form.get('width'), height: form.get('height') });
});
