import { isNewerTaskSchema } from './task-document.js';

/** @param {unknown} error Storage rejection. @returns {string} Translation key when editing must stay blocked, or an empty string for a transient failure. */
export function storageBlockMessage(error) {
  if ((error?.message ?? error) === 'storage_choice_required') return 'storageDirectoryUnavailable';
  if (String(error) === 'data_directory_unavailable' || error?.message === 'data_directory_unavailable') return 'storageDirectoryUnavailable';
  return isNewerTaskSchema(error) ? 'storageSchemaNewer' : '';
}

/**
 * Keep tasks read-only until their backing file and pending saves are ready.
 * @param {{root: HTMLElement, pages: HTMLElement[], input: HTMLInputElement, ready: boolean, pending: boolean, blockedMessage?: string, reason?:unknown, translate: Function}} options Status host, affected editors and localized readiness state.
 * @returns {void} Updates editor accessibility and the visible save/retry message.
 */
export function renderStorageStatus({ root, pages, input, ready, pending, blockedMessage = '', reason, translate }) {
  root.hidden = ready;
  const conflict = (reason?.message ?? reason) === 'cloud_edit_conflict';
  root.textContent = ready ? '' : translate(blockedMessage || (conflict ? 'storageEditConflict' : pending ? 'storagePending' : 'storageWaiting'));
  for (const page of pages) {
    page.inert = !ready;
    page.setAttribute('aria-busy', String(!ready && !blockedMessage && !conflict));
  }
  input.disabled = !ready;
}
