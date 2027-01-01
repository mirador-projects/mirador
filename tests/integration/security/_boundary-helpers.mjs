// Shared helpers for the security/boundary integration scenarios (SEC-03..05).
// Files starting with `_` are skipped by the feature runner and feature-map walker.
import http from 'node:http';

export const IS_WINDOWS = process.platform === 'win32';

/**
 * Raw HTTP request that sends the request path verbatim (Node's fetch/URL
 * parser would normalize `..` and `%2e%2e` segments before sending).
 */
export function rawRequest(port, path, { method = 'GET', headers = {}, body = null, timeoutMs = 4000, fetchDefaults = true } = {}) {
  const finalHeaders = {
    host: `127.0.0.1:${port}`,
    ...(fetchDefaults ? { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } : {}),
    ...headers,
  };
  if (body !== null && finalHeaders['content-length'] === undefined) {
    finalHeaders['content-length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: finalHeaders, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: buffer,
          text: buffer.toString('utf8'),
        });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout ${method} ${path}`)));
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}
