const limit = 20 * 1024;
function response(value, status) { return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }); }
const rejected = error_code => ({ submission_id: null, status: 'rejected', error_code });
async function readJson(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Missing body');
  const chunks = []; let length = 0, expired = false;
  const timer = setTimeout(() => { expired = true; void reader.cancel().catch(() => {}); }, 5000);
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength; if (length > limit) throw new Error('Body too large'); chunks.push(value);
    }
    if (expired) throw new Error('Body read expired');
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } finally { clearTimeout(timer); void reader.cancel().catch(() => {}); }
}

/** Gate the single feedback endpoint and bound actual streamed bytes, independent of Content-Length.
 * @param {Request} request Incoming HTTP request.
 * @param {boolean} enabled Exact deployment gate supplied by worker.
 * @param {Function} receive Validated delivery service, injected for local tests.
 * @returns {Promise<Response>} Fixed JSON errors; no user content, provider errors, CORS wildcard or caching.
 */
export async function feedbackRequest(request, enabled, receive) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/feedback' || url.search) return response(rejected('invalid_request'), 404);
  if (request.method !== 'POST') return response(rejected('invalid_request'), 405);
  if (!enabled) return response(rejected('unavailable'), 503);
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') || '') || (request.headers.has('content-length') && Number(request.headers.get('content-length')) > limit)) return response(rejected('invalid_request'), 400);
  let input;
  try { input = await readJson(request); }
  catch { return response(rejected('invalid_request'), 400); }
  try {
    const value = await receive(input);
    const code = value.status === 'accepted' ? 200 : value.status === 'unknown' ? 202 : value.error_code === 'rate_limited' ? 429 : value.error_code === 'unavailable' ? 503 : 400;
    return response(value, code);
  } catch { return response(rejected('unavailable'), 503); }
}
