import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256File(path: string): string {
  return sha256(readFileSync(path));
}

/** Stable integer in [0, buckets) derived from a key. Used for deterministic fold assignment and sampling. */
export function stableBucket(key: string, buckets: number): number {
  const h = createHash('sha256').update(key).digest();
  return h.readUInt32BE(0) % buckets;
}

/** Stable sort key (hex) for deterministic ordering that is not just alphabetical. */
export function stableKey(key: string): string {
  return sha256(key).slice(0, 16);
}
