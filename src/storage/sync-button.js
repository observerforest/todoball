import { t } from '../i18n/index.js';

/**
 * Bind the header sync icon to progress and a truthful storage-mode tooltip.
 * @param {{button: HTMLButtonElement, status: HTMLElement, sync: object, context: () => ('cloud'|'local'|'preview'|null)}} options Icon, live status and existing sync service; null context means startup is still resolving storage.
 * @returns {{refresh: Function}} Refresh localized labels when language or storage information changes.
 */
export function createSyncButton({ button, status, sync, context }) {
  function refresh() {
    const { phase, reason } = sync.snapshot();
    const mode = context();
    const label = t(phase === 'error' && reason === 'read' ? 'dataSyncReadError'
      : { syncing: 'dataSyncBusy', success: 'dataSyncDone', error: 'dataSyncError', idle: 'dataSync' }[phase]);
    const hint = t({ cloud: 'dataSyncCloud', local: 'dataSyncLocal', preview: 'dataSyncPreview' }[mode] || 'storageWaiting');
    button.title = `${label}\n${hint}`;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-busy', String(phase === 'syncing'));
    button.dataset.state = phase;
    button.disabled = phase === 'syncing' || !mode;
    status.textContent = phase === 'idle' ? '' : label;
    status.dataset.state = phase;
  }
  // The header is a drag handle; a click here must retain the button's pointer.
  button.addEventListener('pointerdown', event => event.stopPropagation());
  button.addEventListener('click', () => { void sync.request(); });
  sync.subscribe(refresh);
  refresh();
  return { refresh };
}
