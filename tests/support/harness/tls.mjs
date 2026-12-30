// Throwaway self-signed certificates for HTTPS integration tests.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/** Generate a throwaway self-signed certificate for HTTPS integration tests. */
export function createSelfSignedCert(dir) {
  const cert = join(dir, 'cert.pem');
  const key = join(dir, 'key.pem');
  const generated = spawnSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', key, '-out', cert, '-days', '2',
      '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { encoding: 'utf8', timeout: 20000 },
  );
  if (generated.status !== 0) {
    throw new Error(`openssl cert generation failed: ${generated.stderr || generated.stdout}`);
  }
  return { cert, key };
}
