/**
 * Copy text in a browser or desktop WebView, with a selection-preserving fallback.
 * @param {string} text Complete protocol to copy after a user gesture.
 * @returns {Promise<boolean>} Whether the clipboard operation reported success.
 */
export async function copyProtocol(text) {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch {}
  const previous = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text; field.setAttribute('aria-hidden', 'true');
  Object.assign(field.style, { position: 'fixed', left: '-9999px', top: '0' });
  document.body.append(field); field.select();
  try { return document.execCommand('copy'); } catch { return false; }
  finally { field.remove(); previous?.focus(); }
}
