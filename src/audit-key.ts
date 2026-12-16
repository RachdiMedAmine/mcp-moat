import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The key that signs audit log entries (ADR 0028). */
export interface SigningKey {
  /** The public key, as the base64url `x` of its JWK, written into each log's first entry. */
  readonly publicKey: string;
  readonly fingerprint: string;
  sign(data: string): string;
}

/** Hex characters of a fingerprint: 128 bits, enough that nobody can make a key to match one. */
const FINGERPRINT_LENGTH = 32;

/** A short, stable name for a public key, to keep somewhere the logs are not. */
export function fingerprintOf(publicKey: string): string {
  return createHash('sha256')
    .update(Buffer.from(publicKey, 'base64url'))
    .digest('hex')
    .slice(0, FINGERPRINT_LENGTH);
}

function publicKeyOf(key: KeyObject): string {
  const { x } = createPublicKey(key).export({ format: 'jwk' });
  if (x === undefined) throw new Error('the key is not an Ed25519 key');
  return x;
}

function signingKey(privateKey: KeyObject): SigningKey {
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('the key is not an Ed25519 key');
  const publicKey = publicKeyOf(privateKey);
  return {
    publicKey,
    fingerprint: fingerprintOf(publicKey),
    sign: (data) => sign(null, Buffer.from(data), privateKey).toString('base64'),
  };
}

/**
 * Reads the signing key from `file`, or creates it there. A new key is written with `wx` and
 * mode 0600, so a key that another process has just created is read, never replaced. `created`
 * tells the caller to show the user the new fingerprint.
 */
export function loadOrCreateKey(file: string): { key: SigningKey; created: boolean } {
  try {
    return { key: signingKey(createPrivateKey(readFileSync(file))), created: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const { privateKey } = generateKeyPairSync('ed25519');
  mkdirSync(path.dirname(file), { recursive: true });
  try {
    writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
      flag: 'wx',
      mode: 0o600,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return { key: signingKey(createPrivateKey(readFileSync(file))), created: false };
  }
  return { key: signingKey(privateKey), created: true };
}

/** Whether `signature` is `publicKey`'s signature of `data`. False for anything malformed. */
export function verifySignature(publicKey: string, data: string, signature: string): boolean {
  try {
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: publicKey },
      format: 'jwk',
    });
    return verify(null, Buffer.from(data), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

/** Where a config's signing key goes unless it names a file: beside it. */
export function keyFileFor(configPath: string, configured: string | undefined): string {
  const dir = path.dirname(configPath);
  if (configured !== undefined) return path.resolve(dir, configured);
  return path.join(dir, `${path.basename(configPath, path.extname(configPath))}.key`);
}
