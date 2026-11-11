import { appJwt } from './github-auth.js';

function validRepository(repo, name, id) {
  return repo?.private === true && repo.archived === false && repo.has_issues === true && repo.full_name === name && Number.isSafeInteger(repo.id) && repo.id > 0 && (id === undefined || repo.id === id);
}
async function boundedJson(response) {
  const reader = response.body?.getReader(); if (!reader) throw new Error('Provider outcome unknown');
  let count = 0; const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      count += value.byteLength; if (count > 65536) throw new Error('Provider response too large'); chunks.push(value);
    }
    const bytes = new Uint8Array(count); let offset = 0;
    for (const value of chunks) { bytes.set(value, offset); offset += value.byteLength; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } finally { void reader.cancel().catch(() => {}); }
}

/** Create one metadata-only issue in the configured, verified private repository.
 * @param {object} env Service-only GitHub App configuration and secret, never supplied by a user request.
 * @param {{title:string,body:string}} issue Controlled issue projection without raw feedback.
 * @param {{fetcher?:Function,clock?:Function}} options Injectable network and clock for fake-data tests.
 * @returns {Promise<number>} Created issue number. Every network failure is terminal; no retries or alternate targets.
 */
export async function createPrivateIssue(env, issue, { fetcher = fetch, clock = Date.now } = {}) {
  const name = env.GITHUB_REPOSITORY;
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(name) || !/^\d{1,20}$/.test(env.GITHUB_INSTALLATION_ID)) throw new Error('Issue destination unavailable');
  const deadline = clock() + 10000;
  const jwt = await appJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, clock());
  async function request(path, token, body, status = 200) {
    const remaining = deadline - clock(); if (remaining <= 0) throw new Error('Issue operation expired');
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), Math.min(3000, remaining));
    try {
      const result = await fetcher(`https://api.github.com${path}`, {
        // Workers rejects redirect: 'error' before sending. Manual returns 3xx,
        // which the exact status check below rejects without forwarding credentials.
        method: body === undefined ? 'GET' : 'POST', redirect: 'manual', signal: abort.signal,
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'todoball-feedback', 'X-GitHub-Api-Version': '2026-03-10' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (result.status !== status) { void result.body?.cancel().catch(() => {}); throw new Error('Issue operation unconfirmed'); }
      return await boundedJson(result);
    } catch { throw new Error('Issue operation unconfirmed'); }
    finally { clearTimeout(timer); }
  }
  const tokenPath = `/app/installations/${env.GITHUB_INSTALLATION_ID}/access_tokens`;
  const tokenValue = result => { if (typeof result?.token !== 'string' || !result.token || result.token.length > 8192) throw new Error('Token unavailable'); return result.token; };
  const metadataToken = tokenValue(await request(tokenPath, jwt, { repositories: [name.split('/')[1]], permissions: { metadata: 'read' } }, 201));
  const repository = await request(`/repos/${name}`, metadataToken);
  if (!validRepository(repository, name)) throw new Error('Private issue destination unavailable');
  const issueToken = tokenValue(await request(tokenPath, jwt, { repository_ids: [repository.id], permissions: { metadata: 'read', issues: 'write' } }, 201));
  if (!validRepository(await request(`/repos/${name}`, issueToken), name, repository.id)) throw new Error('Private issue destination changed');
  const created = await request(`/repos/${name}/issues`, issueToken, issue, 201);
  if (!Number.isSafeInteger(created?.number) || created.number < 1) throw new Error('Issue creation unknown');
  return created.number;
}
