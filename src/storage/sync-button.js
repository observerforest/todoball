import { t } from '../i18n/index.js';

/**
 * Bind the header sync icon to progress and a truthful storage-mode tooltip.
 * @param {{button: HTMLButtonElement, status: HTMLElement, sync: object, context: () => ('cloud'|'local'|'preview'|null), schedule?: Function, cancel?: Function}} options Icon, live status and existing sync service; null context means startup is still resolving storage.
 * @returns {{refresh: Function}} Refresh localized labels when language or storage information changes.
 */
export function createSyncButton({ button, status, sync, context, schedule = setTimeout, cancel = clearTimeout }) {
  let lastPhase = null, dismissed = false, timer = null, generation = 0;
  function refresh() {
    const { phase, reason, imported } = sync.snapshot();
    if (phase !== lastPhase) {
      lastPhase = phase; dismissed = false; generation++;
      if (timer !== null) cancel(timer);
      timer = null;
      if (['success', 'partial', 'error'].includes(phase)) {
        const current = generation;
        timer = schedule(() => {
          if (current !== generation) return;
          timer = null; dismissed = true; refresh();
        }, 3000);
      }
    }
    const mode = context();
    const label = t(phase === 'error' && reason === 'read' ? 'dataSyncReadError'
      : { syncing: 'dataSyncBusy', success: 'dataSyncDone', partial: 'dataSyncPartial', error: 'dataSyncError', idle: 'dataSync' }[phase], { count: imported });
    const hint = t({ cloud: 'dataSyncCloud', local: 'dataSyncLocal', preview: 'dataSyncPreview' }[mode] || 'storageWaiting');
    button.title = `${label}\n${hint}`;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-busy', String(phase === 'syncing'));
    button.dataset.state = phase;
    button.disabled = phase === 'syncing' || !mode;
    status.textContent = phase === 'idle' || dismissed ? '' : label;
    status.dataset.state = phase;
  }
  // The header is a drag handle; a click here must retain the button's pointer.
  button.addEventListener('pointerdown', event => event.stopPropagation());
  button.addEventListener('click', () => { void sync.request(); });
  sync.subscribe(refresh);
  refresh();
  return { refresh };
}
