import { t } from '../i18n/index.js';

/**
 * Offer the user's existing, unsaved input for copying or explicit dismissal while editing is blocked.
 * @param {HTMLElement} root Dedicated panel container.
 * @param {Array<{text:string, clear:Function}>} drafts Text typed in this window and its original clear operation.
 * @returns {void} Empty drafts have no controls. No task storage is read or written.
 */
export function renderBlockedDrafts(root, drafts) {
  root.replaceChildren();
  for (const { text, clear } of drafts) {
    if (!text) continue;
    const row = document.createElement('div'), copy = document.createElement('textarea'), discard = document.createElement('button');
    copy.readOnly = true; copy.rows = 2; copy.value = text; copy.setAttribute('aria-label', t('unsavedDraft'));
    discard.type = 'button'; discard.textContent = t('clearDraft'); discard.onclick = clear;
    row.append(copy, discard); root.append(row);
  }
  root.hidden = !root.childElementCount;
}
