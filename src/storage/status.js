import { isNewerTaskSchema } from './task-document.js';

/** @param {unknown} error Storage rejection. @returns {string} Translation key when editing must stay blocked, or an empty string for a transient failure. */
export function storageBlockMessage(error) {
  if (String(error) === 'data_directory_unavailable' || error?.message === 'data_directory_unavailable') return 'storageDirectoryUnavailable';
  return isNewerTaskSchema(error) ? 'storageSchemaNewer' : '';
}

/**
 * Keep tasks read-only until their backing file and pending saves are ready.
 * @param {{root: HTMLElement, pages: HTMLElement[], input: HTMLInputElement, ready: boolean, pending: boolean, blockedMessage?: string, translate: Function}} options Status host, affected editors and localized readiness state.
 * @returns {void} Updates editor accessibility and the visible save/retry message.
 */
export function renderStorageStatus({ root, pages, input, ready, pending, blockedMessage = '', translate }) {
  root.hidden = ready;
  root.textContent = ready ? '' : translate(blockedMessage || (pending ? 'storagePending' : 'storageWaiting'));
  for (const page of pages) {
    page.inert = !ready;
    page.setAttribute('aria-busy', String(!ready && !blockedMessage));
  }
  input.disabled = !ready;
}
