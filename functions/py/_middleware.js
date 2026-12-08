// The Python engine files (/py/*) are only served to a browser that holds a valid access-code licence cookie.
import { validCookie, json } from '../../server/licence.js';

export async function onRequest(context) {
  if (!(await validCookie(context.request, context.env))) {
    return json({ ok: false, reason: 'no_licence', error: 'Enter your access code first.' }, 403);
  }
  const res = await context.next();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'private, no-store');
  return out;
}
