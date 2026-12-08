// All /api/* requests: licence, usage log and admin API. Logic lives in server/licence.js.
import { handleApi } from '../../server/licence.js';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return handleApi(context.request, context.env, path);
}
