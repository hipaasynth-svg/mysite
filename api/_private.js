// A PRIVATE Vercel Blob store for the files buyers pay for (hi-res scans).
//
// A public Blob address works for anyone who has it, forever: "unguessable"
// is not access control. When the owner connects a second, private store to
// the project (Vercel → Storage → Create → Blob, access Private, connected
// with the environment variable prefix PRIVATE_BLOB so its key is
// PRIVATE_BLOB_READ_WRITE_TOKEN), scans go there instead:
//   • new scans upload straight into it (api/upload.js);
//   • a buyer's download is a signed link that works for 5 minutes;
//   • existing public scans move over (migrateMasters, run by the daily job
//     and from the admin), each copy verified before the public one is
//     deleted.
// Without it, everything works as before and the admin says plainly that
// paid files are only unguessable, not private.
//
// Not covered: the print file sent to Printful (a resized crop) stays at an
// unguessable public address, because Printful has to fetch it by URL.
import { list, head, put, del, get, issueSignedToken, presignUrl } from '@vercel/blob';
import { assertWritable } from './_media.js';

export const privateToken = () => String(process.env.PRIVATE_BLOB_READ_WRITE_TOKEN || '').trim();
export const privateEnabled = () => Boolean(privateToken());
const opts = () => ({ token: privateToken() });

export const DOWNLOAD_LINK_SECONDS = 5 * 60;

export async function listPrivate(prefix, limit = 100) {
  return list({ prefix, limit, ...opts() });
}

export async function headPrivate(pathname) {
  return head(pathname, opts());
}

export async function deletePrivate(urls) {
  assertWritable(urls);
  return del(urls, opts());
}

/** A link to a private file that works for `seconds`, then never again. */
export async function signedLink(pathname, seconds = DOWNLOAD_LINK_SECONDS) {
  const until = Date.now() + seconds * 1000;
  const token = await issueSignedToken({ pathname, operations: ['get'], validUntil: until, ...opts() });
  const { presignedUrl } = await presignUrl(token, { operation: 'get', pathname, access: 'private', validUntil: until });
  return presignedUrl;
}

/** The bytes of a private file (server side only). */
export async function readPrivate(pathname) {
  const r = await get(pathname, { access: 'private', ...opts() });
  if (!r || r.statusCode !== 200 || !r.stream) throw new Error('could not read the private scan');
  return Buffer.from(await new Response(r.stream).arrayBuffer());
}

/** Store bytes privately at exactly `pathname`, never overwriting. */
export async function putPrivate(pathname, body, contentType) {
  assertWritable(pathname);
  return put(pathname, body, { access: 'private', contentType, addRandomSuffix: false, allowOverwrite: false, ...opts() });
}
