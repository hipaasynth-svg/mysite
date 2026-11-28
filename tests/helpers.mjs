import { reset, store } from './fake-blob.mjs';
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
    Promise.resolve(handler({ method, body, headers: { 'x-admin-password': 'test-pw', ...headers }, query }, res))
      .then(() => resolve(res), reject);
  });
}
