/** Consume local-address and global budgets with atomic store operations; no raw address is stored.
 * @param {object} store D1 store with consume(bucket, window, maximum, expiresAt).
 * @param {string} ip Trusted Cloudflare connecting address, never a client-supplied forwarding chain.
 * @param {string} secret Service-only random HMAC key, at least 32 characters.
 * @param {number} now Server clock in milliseconds.
 * @returns {Promise<boolean>} False when either budget is exhausted; errors fail closed at the caller.
 */
export async function consumeLimits(store, ip, secret, now) {
  if (typeof secret !== 'string' || secret.length < 32 || typeof ip !== 'string' || ip.length > 64 || !/^[0-9a-fA-F:.]+$/.test(ip)) throw new Error('Rate limiter unavailable');
  const tenMinutes = Math.floor(now / 600000) * 600000, day = Math.floor(now / 86400000) * 86400000;
  // Consume the shared cap first: a flood of distinct addresses cannot create unbounded bucket rows.
  if (!await store.consume('global:day', day, 200, day + 86400000)) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${tenMinutes}:${ip}`));
  const digest = Array.from(new Uint8Array(signed), value => value.toString(16).padStart(2, '0')).join('');
  return store.consume(`ip:${digest}`, tenMinutes, 5, tenMinutes + 600000);
}
