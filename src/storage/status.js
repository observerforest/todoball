/**
 * Keep tasks read-only until their backing file and pending saves are ready.
 * @param {{root: HTMLElement, pages: HTMLElement[], input: HTMLInputElement, ready: boolean, pending: boolean, newer?: boolean, translate: Function}} options Status host, affected editors and localized readiness state.
 * @returns {void} Updates editor accessibility and the visible save/retry message.
 */
export function renderStorageStatus({ root, pages, input, ready, pending, newer = false, translate }) {
  root.hidden = ready;
  root.textContent = ready ? '' : translate(newer ? 'storageSchemaNewer' : pending ? 'storagePending' : 'storageWaiting');
  for (const page of pages) {
    page.inert = !ready;
    page.setAttribute('aria-busy', String(!ready && !newer));
  }
  input.disabled = !ready;
}
