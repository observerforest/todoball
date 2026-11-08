import { createHash } from 'node:crypto';

/**
 * Hash a shipped file for the build manifest and package verification.
 * @param {Uint8Array|string} bytes File contents.
 * @returns {string} Lowercase SHA-256 digest.
 */
export function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
