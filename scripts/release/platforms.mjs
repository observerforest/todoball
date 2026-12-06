/**
 * Expand a platform selection into the concrete release targets.
 * @param {string} selection The validated workflow or tag field value.
 * @returns {string[]} Target names, or an error for an unsupported selection.
 */
export function selectedPlatforms(selection) {
  if (selection === 'both') return ['macos', 'windows'];
  if (selection === 'macos' || selection === 'windows') return [selection];
  throw new Error('Platforms must be macos, windows or both');
}

/**
 * Separate the optional last-line Platforms field from the user-facing notes.
 * @param {string} message The annotation body, without a Git tag signature.
 * @returns {{notes:string, platforms:string}} Notes and the scope of this release.
 */
export function parseReleaseNotes(message) {
  const lines = message.trimEnd().split(/\r?\n/);
  const fields = lines.filter(line => /^[ \t]*Platforms[ \t]*[:=：]/i.test(line));
  let notes = message;
  let platforms = 'both';
  if (fields.length) {
    const match = /^Platforms:[ \t]*(macos|windows|both)[ \t]*$/.exec(lines.at(-1));
    if (fields.length !== 1 || !match) {
      throw new Error('Use exactly one final Platforms: macos, windows or both line');
    }
    platforms = match[1];
    notes = lines.slice(0, -1).join('\n').trimEnd() + '\n';
  }
  if (!notes.trim()) throw new Error('Annotated release tag needs release notes');
  return { notes, platforms };
}
