import { REPOSITORY } from './metadata.mjs';

/**
 * Create a fixed-origin, timeout-bounded release API client with no automatic retries.
 * @param {string} token Short-lived job token; never logged or written to disk.
 * @returns {(method:string,path:string,body?:object)=>Promise<any>} API operation limited to the release repository.
 */
export function githubApi(token) {
  if (!token) throw new Error('Release publishing requires the workflow job token');
  return async (method, path, body) => {
    const upload = method === 'UPLOAD';
    const url = `https://${upload ? 'uploads' : 'api'}.github.com/repos/${REPOSITORY}${path}${upload ? `?name=${encodeURIComponent(body.name)}` : ''}`;
    const response = await fetch(url, {
      method: upload ? 'POST' : method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': upload ? 'application/octet-stream' : 'application/json' } : {}) },
      body: body ? upload ? body.data : JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(upload ? 120_000 : 30_000),
    });
    if (response.status === 404 && method === 'GET' && path.startsWith('/releases/tags/')) return null;
    if (!response.ok) throw new Error(`GitHub release request failed (${response.status})`);
    return response.json();
  };
}
