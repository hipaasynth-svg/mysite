// Uploads a single photo to Vercel Blob storage. The admin page compresses
// images in the browser first (see admin.js) so this request stays well
// under Vercel's 4.5MB body limit for serverless functions.
//
// It also handles the hi-res scan behind a painting's prints and downloads,
// which is far bigger than that limit allows, so it goes from the browser
// straight to Blob storage:
//   { action: "master-token", pieceId, contentType }
//     → { pathname, clientToken }: a token good for 15 minutes for exactly
//       one upload, to an unguessable path the SERVER picks (see _prints.js).
//     The Blob store is connected with Vercel's keyless (OIDC) login, which
//     has no BLOB_READ_WRITE_TOKEN, and client tokens can only be made from
//     one. So without it this returns { pathname, presigned: true } instead,
//     and the browser uploads with uploadPresigned(), whose presigned URL comes
//     from the "blob.generate-presigned-url" request handled below.
//   { action: "master-prune", pieceId, keep }
//     → deletes this piece's older scans once the new one has uploaded.
//   { action: "master-get", pieceId }
//     → { url, width?, height? } of the current scan, so /admin can show it
//       when adjusting print crops. Admin password only; the address is never
//       put in the public manifest.
import { put, issueSignedToken } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken, handleUploadPresigned } from '@vercel/blob/client';
import { whoIs } from './_auth.js';
import { newMasterPath, pruneMasters, commitMaster, isMasterPathFor, validPieceId, findMaster, inspectImage } from './_prints.js';
import { mediaPath, assertWritable } from './_media.js';
import { privateEnabled, privateToken, signedLink } from './_private.js';

const MASTER_TYPES = ['image/jpeg', 'image/png'];
const MASTER_MAX_BYTES = 200 * 1024 * 1024;

async function handleMaster(req, res, body) {
  if (!validPieceId(body.pieceId)) {
    res.status(400).json({ error: 'Invalid pieceId' });
    return;
  }
  try {
    if (body.action === 'master-token') {
      const contentType = MASTER_TYPES.includes(body.contentType) ? body.contentType : 'image/jpeg';
      const pathname = newMasterPath(body.pieceId, contentType);
      // A private store connected (api/_private.js): the scan goes there,
      // with a client token made from THAT store's key.
      if (privateEnabled()) {
        const clientToken = await generateClientTokenFromReadWriteToken({
          token: privateToken(),
          pathname,
          allowedContentTypes: MASTER_TYPES,
          maximumSizeInBytes: MASTER_MAX_BYTES,
          validUntil: Date.now() + 15 * 60 * 1000,
          addRandomSuffix: false,
        });
        res.status(200).json({ pathname, clientToken, access: 'private' });
        return;
      }
      if (!process.env.BLOB_READ_WRITE_TOKEN) {
        res.status(200).json({ pathname, presigned: true });
        return;
      }
      const clientToken = await generateClientTokenFromReadWriteToken({
        pathname,
        allowedContentTypes: MASTER_TYPES,
        maximumSizeInBytes: MASTER_MAX_BYTES,
        validUntil: Date.now() + 15 * 60 * 1000,
        addRandomSuffix: false,
      });
      res.status(200).json({ pathname, clientToken });
      return;
    }
    if (body.action === 'master-get') {
      const master = await findMaster(body.pieceId);
      if (!master) {
        res.status(404).json({ error: 'No hi-res scan is stored for this painting yet.' });
        return;
      }
      // A private scan: a link that works for 10 minutes, for the crop screen.
      res.status(200).json({ url: master.private ? await signedLink(master.pathname, 600) : master.url, private: Boolean(master.private) });
      return;
    }
    // master-commit (master-prune kept as its old name): make the uploaded
    // scan current after checking it, then remove old scans safely
    // (api/_prints.js commitMaster / pruneMasters).
    const keep = typeof body.keep === 'string' ? body.keep : (typeof body.pathname === 'string' ? body.pathname : '');
    if (!isMasterPathFor(body.pieceId, keep)) {
      res.status(400).json({ error: 'Missing the scan to keep' });
      return;
    }
    let removed = 0;
    try {
      await commitMaster(body.pieceId, keep);
      removed = await pruneMasters(body.pieceId);
    } catch (err) {
      res.status(err.userFacing ? 409 : 500).json({ error: String((err && err.message) || err), kept: true });
      return;
    }
    res.status(200).json({ ok: true, removed });
  } catch (err) {
    res.status(500).json({ error: 'Hi-res upload failed', detail: String((err && err.message) || err) });
  }
}

// A scan path exactly as newMasterPath() makes it, for this piece only.
function isMasterPath(pathname, pieceId) {
  return validPieceId(pieceId) && isMasterPathFor(pieceId, pathname);
}

// Keyless (OIDC) version of the master-token: signs one upload to the path
// the server handed out, scoped to that path, those types and that size.
async function handlePresigned(req, res, body) {
  const payload = body.payload || {};
  if (!isMasterPath(payload.pathname, payload.clientPayload)) {
    res.status(400).json({ error: 'Invalid upload path' });
    return;
  }
  try {
    const result = await handleUploadPresigned({
      body,
      request: req,
      getSignedToken: async (pathname) => ({
        token: await issueSignedToken({
          pathname,
          operations: ['put'],
          validUntil: Date.now() + 15 * 60 * 1000,
          maximumSizeInBytes: MASTER_MAX_BYTES,
          allowedContentTypes: MASTER_TYPES,
        }),
        urlOptions: {
          allowedContentTypes: MASTER_TYPES,
          maximumSizeInBytes: MASTER_MAX_BYTES,
          addRandomSuffix: false,
        },
      }),
    });
    res.status(200).json(result);
  } catch (err) {
    res.status(500).json({ error: 'Hi-res upload failed', detail: String((err && err.message) || err) });
  }
}

const ALLOWED_FOLDERS = new Set(['featured', 'studio', 'stones', 'silverRings', 'process', 'paintings', 'sculptures', 'background', 'projects', 'collaborator', 'bio']);
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_DECODED_BYTES = 8 * 1024 * 1024; // 8MB safety cap after decoding
const PHOTO_MAX_PIXELS = 60000000; // 60 MP: far above any phone photo, far below a bomb
const PHOTO_MAX_SIDE = 20000;
const looksLike = (type, b) => (type === 'image/jpeg' ? b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  : type === 'image/png' ? b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    : type === 'image/webp' ? b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
      : false);

import { refuseDuringRestore } from './_maintenance.js';

export default async function handler(req, res) {
  if (refuseDuringRestore(res)) return;
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  // A helper may upload ordinary photos; hi-res scans (what download buyers
  // pay for) stay the owner's.
  const who = await whoIs(req);
  if (!who) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  const scanRequest = req.body && (req.body.type === 'blob.generate-presigned-url' || ['master-token', 'master-prune', 'master-commit', 'master-get'].includes(req.body.action));
  if (scanRequest && who.role !== 'owner') {
    res.status(403).json({ error: 'Only the owner can manage hi-res scans.' });
    return;
  }

  if (req.body && req.body.type === 'blob.generate-presigned-url') {
    await handlePresigned(req, res, req.body);
    return;
  }
  if (req.body && ['master-token', 'master-prune', 'master-commit', 'master-get'].includes(req.body.action)) {
    await handleMaster(req, res, req.body);
    return;
  }

  const { dataUrl, folder } = req.body || {};
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    res.status(400).json({ error: 'Missing or invalid dataUrl' });
    return;
  }
  if (!ALLOWED_FOLDERS.has(folder)) {
    res.status(400).json({ error: 'Invalid folder' });
    return;
  }

  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    res.status(400).json({ error: 'Malformed data URL' });
    return;
  }
  const [, contentType, base64] = match;
  // Photos only. Anything else (a web page, an SVG with script in it) on
  // the site's public storage address could be used to fool people.
  if (!PHOTO_TYPES.has(contentType)) {
    res.status(400).json({ error: 'Only JPEG, PNG or WebP photos can be uploaded.' });
    return;
  }
  const buffer = Buffer.from(base64, 'base64');
  // The bytes must really be the photo type claimed (a file's first bytes),
  // so nothing else can be stored and served under an image's name.
  if (!looksLike(contentType, buffer)) {
    res.status(400).json({ error: 'That file isn’t a JPG, PNG or WebP photo.' });
    return;
  }
  // And it must DECODE as that format with sane dimensions (header only, so
  // a decompression bomb is refused without being expanded).
  try {
    const img = await inspectImage(buffer, { formats: ['jpeg', 'png', 'webp'], maxPixels: PHOTO_MAX_PIXELS, maxSide: PHOTO_MAX_SIDE });
    if (`image/${img.format}` !== contentType) throw Object.assign(new Error('That photo’s contents don’t match its type.'), { userFacing: true });
    const { default: sharp } = await import('sharp');
    await sharp(buffer, { limitInputPixels: PHOTO_MAX_PIXELS }).stats(); // fully decodes: catches a corrupt body
  } catch (err) {
    res.status(400).json({ error: err.userFacing ? err.message : 'That file isn’t a readable JPG, PNG or WebP photo.' });
    return;
  }
  if (buffer.byteLength > MAX_DECODED_BYTES) {
    res.status(413).json({ error: 'Image too large' });
    return;
  }

  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[contentType];
  const pathname = mediaPath(`gallery/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`);
  assertWritable(pathname);

  try {
    const blob = await put(pathname, buffer, {
      access: 'public',
      contentType,
      addRandomSuffix: false,
    });
    res.status(200).json({ url: blob.url });
  } catch (err) {
    const message = String((err && err.message) || err);
    // The most common setup mistake: no Vercel Blob store connected, so there's
    // no BLOB_READ_WRITE_TOKEN. Translate that into a plain-language hint.
    const detail = /token/i.test(message)
      ? 'No Blob storage connected. In the Vercel project, open the Storage tab, create a Blob store, connect it to this project, then redeploy.'
      : message;
    res.status(500).json({ error: 'Upload failed', detail });
  }
}
