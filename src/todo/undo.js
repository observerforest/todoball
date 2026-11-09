import { t } from '../i18n/index.js';

/**
 * Keep a single short-lived undo action in memory; newer actions replace older ones.
 * @param {{root: HTMLElement, undo: (token:object) => Promise<boolean>}} options Toast host and guarded persistence callback.
 * @returns {{offer: (token:object, label:string) => void, dismiss: () => void}} Show or clear the latest reversible action.
 */
export function createUndo({ root, undo }) {
  let current = null, timeout;
  const message = document.createElement('span'), button = document.createElement('button');
  root.className = 'undo-toast'; root.hidden = true; root.setAttribute('role', 'status');
  button.type = 'button'; root.append(message, button);
  function dismiss() { clearTimeout(timeout); current = null; root.hidden = true; }
  button.onclick = async () => {
    const token = current;
    if (!token) return;
    clearTimeout(timeout); button.disabled = true;
    try {
      const restored = await undo(token);
      if (current !== token) return;
      if (restored) dismiss();
      else { message.textContent = t('undoChanged'); button.hidden = true; timeout = setTimeout(dismiss, 6000); }
    } catch {
      if (current === token) { message.textContent = t('undoFailed'); button.disabled = false; }
    }
  };
  return { dismiss, offer(token, label) {
    clearTimeout(timeout); current = token; message.textContent = label;
    button.textContent = t('undo'); button.disabled = false; button.hidden = false; root.hidden = false;
    timeout = setTimeout(dismiss, 10000);
  } };
}
