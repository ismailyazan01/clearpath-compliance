import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256Text } from '../src/util/sha256.js';
import { REQUIRED_FILES } from '../src/reference/build.js';
import { REF_DIR, ref } from './helpers.js';

const node = (s: string) => createHash('sha256').update(s).digest('hex');

describe('pure SHA-256', () => {
  it('matches Node crypto across lengths and Unicode', () => {
    for (let n = 0; n < 140; n++) {
      const s = 'a€b'.repeat(n).slice(0, n);
      expect(sha256Text(s), `length ${n}`).toBe(node(s));
    }
    expect(sha256Text('Checking your rate won\u2019t affect your credit score. \u{1F600}')).toBe(node('Checking your rate won\u2019t affect your credit score. \u{1F600}'));
  });
  it('gives the reference data the same hash as before the browser refactor', () => {
    const files = REQUIRED_FILES.map((f) => `${f}:${node(readFileSync(join(REF_DIR, f), 'utf8'))}`).join('\n');
    expect(ref.sha256).toBe(node(files));
  });
});
