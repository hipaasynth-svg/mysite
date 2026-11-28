import { reset, store } from './fake-blob.mjs';
import { issueSession } from '../api/_session.js';
export { reset, store };
export function call(handler, { method = 'POST', body = {}, headers = {}, query = {} } = {}) {
  return new Promise((resolve, reject) => {
    const res = {
      code: 200, body: undefined, headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      status(c) { this.code = c; return this; },
      json(b) { this.body = b; resolve(this); return this; },
      send(b) { this.body = b; resolve(this); return this; },
      end(b) { this.body = b; resolve(this); return this; },
    };
    // Acting as the signed-in owner by default: a real signed session, the
    // only way the owner gets in now (api/_session.js). A test that sends its
    // own credentials (a helper key, a session, a password) gets only those.
    const own = 'x-admin-password' in headers || 'x-admin-session' in headers;
    const canSign = Boolean(process.env.ADMIN_PASSWORD || process.env.STUDIO_DATA_KEY);
    const auth = own || !canSign ? {} : { 'x-admin-session': issueSession('owner').token };
    Promise.resolve(handler({ method, body, headers: { ...auth, ...headers }, query }, res))
      .then(() => resolve(res), reject);
  });
}
