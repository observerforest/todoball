function encoded(bytes) { return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); }
function der(tag, bytes) {
  const length = bytes.length < 128 ? [bytes.length] : bytes.length < 256 ? [0x81, bytes.length] : [0x82, bytes.length >> 8, bytes.length & 255];
  return new Uint8Array([tag, ...length, ...bytes]);
}
function pkcs8(pem) {
  const match = typeof pem === 'string' && pem.trim().match(/^-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----\s*([A-Za-z0-9+/=\s]+)\s*-----END \1-----$/);
  if (!match) throw new Error('Signing configuration unavailable');
  const bytes = Uint8Array.from(atob(match[2].replace(/\s/g, '')), char => char.charCodeAt(0));
  if (match[1] === 'PRIVATE KEY') return bytes;
  // Wrap GitHub's PKCS#1 RSA key in PKCS#8 for Web Crypto; never export or log it.
  return der(0x30, [0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00, ...der(0x04, bytes)]);
}

/** Sign a short-lived GitHub App JWT entirely in service memory.
 * @param {string} appId Confirmed numeric GitHub App ID from service configuration.
 * @param {string} privateKey PKCS#1 or PKCS#8 PEM from secret storage; never updater signing material.
 * @param {number} now Current milliseconds for bounded token validity.
 * @returns {Promise<string>} App JWT, used only for scoped installation-token requests.
 */
export async function appJwt(appId, privateKey, now) {
  if (!/^\d{1,20}$/.test(appId)) throw new Error('Signing configuration unavailable');
  const key = await crypto.subtle.importKey('pkcs8', pkcs8(privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const encodeJson = value => encoded(new TextEncoder().encode(JSON.stringify(value)));
  const seconds = Math.floor(now / 1000);
  const value = `${encodeJson({ alg: 'RS256', typ: 'JWT' })}.${encodeJson({ iat: seconds - 30, exp: seconds + 300, iss: appId })}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(value));
  return `${value}.${encoded(new Uint8Array(signature))}`;
}
