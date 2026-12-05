// A deployment-wide restore interlock, independent of Blob storage.
// Enable on ALL deployments sharing the target stores before starting a
// restore; drain in-flight requests and disable externally hosted checkout
// links first. No automatic expiry: a partial restore must stay offline.
export const restoreMaintenance = () => process.env.RESTORE_MAINTENANCE === '1';

export function refuseDuringRestore(res) {
  if (!restoreMaintenance()) return false;
  if (typeof res.setHeader === 'function') {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Retry-After', '300');
  }
  res.status(503).json({ error: 'The studio is temporarily offline for recovery. Please try again later.' });
  return true;
}
