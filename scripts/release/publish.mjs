function requireDraft(release, metadata) {
  if (!release?.draft || release.tag_name !== metadata.tag || release.target_commitish !== metadata.commit) throw new Error('Only an existing draft for this exact tag and commit may be reused; published releases are never modified');
  if (release.body !== metadata.notes) throw new Error('Draft release notes differ from the annotated tag');
}
function verifyExisting(release, assets) {
  for (const remote of release.assets ?? []) {
    const planned = assets.find(item => item.name === remote.name);
    if (!planned || remote.digest !== `sha256:${planned.sha256}`) throw new Error('Draft contains a conflicting or unverified asset; inspect the draft before retrying');
  }
}

/**
 * Create a draft after preflight, or safely finish an identical partial draft.
 * @param {{metadata:object, assets:Array<{name:string,data:Buffer,sha256:string}>}} plan Validated upload plan for the selected platforms.
 * @param {(method:string,path:string,body?:object)=>Promise<any>} api Authenticated, bounded GitHub transport; injected for isolated tests.
 * @returns {Promise<void>} Uploads only missing identical-plan assets, never overwrites or publishes a release.
 */
export async function publishDraft({ metadata, assets }, api) {
  const tag = await api('GET', `/git/ref/tags/${metadata.tag}`);
  if (tag?.object?.type !== 'tag' || tag.object.sha !== metadata.tagObject) throw new Error('Remote release tag changed after validation');
  let release = await api('GET', `/releases/tags/${metadata.tag}`);
  if (release) { requireDraft(release, metadata); verifyExisting(release, assets); }
  else release = await api('POST', '/releases', { tag_name: metadata.tag, target_commitish: metadata.commit, name: metadata.tag, body: metadata.notes, draft: true, prerelease: false });
  requireDraft(release, metadata);
  for (const item of assets) {
    release = await api('GET', `/releases/${release.id}`);
    requireDraft(release, metadata); verifyExisting(release, assets);
    if ((release.assets ?? []).some(existing => existing.name === item.name)) continue;
    await api('UPLOAD', `/releases/${release.id}/assets`, item);
  }
  release = await api('GET', `/releases/${release.id}`);
  requireDraft(release, metadata); verifyExisting(release, assets);
  if (release.assets.length !== assets.length) throw new Error('Draft release upload verification failed');
}
