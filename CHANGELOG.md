# Changelog

Every change that affects an installation is listed here. The version is in
`package.json`; dependencies are pinned exactly in `package-lock.json`.

## Unreleased (commercial-readiness hardening)

### Storage integrity (PR 1)
- Listings: the first save to an empty store only creates the file, so two
  first saves can't overwrite each other; a read for a save is checked to be
  the exact version it claims (a CDN copy up to a minute old could otherwise
  be written back and undo a Sold mark).
- Financial records: saving is one atomic conditional write with a revision
  number, so two devices can't both pass the version check. A conflict
  returns the latest copy and the admin merges this device's unsaved changes
  onto it record by record (js/vault-merge.js) instead of asking for a reload
  that loses them.
- Records are never dropped to fit a limit: limits were raised (10,000
  expenses; 1,000 bills, subscriptions and logins; 2,000 supplies) and a save
  past one is refused with a message saying which list. Older saved records
  load in full.
- Connection settings, the helper list and setup ticks change atomically; the
  Zoho one-time code is exchanged exactly once, before the retryable write.
- Encrypted files: one version check per read, content verified against it;
  moving a legacy (admin-password) file under STUDIO_DATA_KEY never
  overwrites a newer copy.
