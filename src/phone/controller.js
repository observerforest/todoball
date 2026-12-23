import { getLanguage, t, translatePage } from '../i18n/index.js';
import { createShortcutNotice } from './shortcut-notice.js';
import { createShortcutInstaller } from './shortcut-installer.js';

/**
 * Render opt-in Apple Reminders setup and the ready-made phone capture installer.
 * @param {{root: HTMLElement, sync: object, invoke: Function, preview: boolean}} options Host, synchronization service and native export bridge.
 * @returns {{refresh: () => void, initialize: () => void}} Prepare the phone installer after startup and refresh translations without replacing selection or open details.
 */
export function createPhoneSettings({ root, sync, invoke, preview }) {
  root.innerHTML = `
    <details class="phone-settings">
      <summary data-i18n="phoneTitle"></summary>
      <p class="setting-help" data-i18n="phoneSetupOrder"></p>
      <section class="phone-step" aria-labelledby="phone-install-title">
        <h3 id="phone-install-title" data-i18n="phoneInstallTitle"></h3>
        <p class="setting-help" data-i18n="phoneCaptureHelp"></p>
        <p id="phone-install-path" class="phone-path setting-help" data-i18n="phoneInstallPath"></p>
        <p class="setting-help" data-i18n="phoneCaptureShortcut"></p>
        <p class="setting-help" data-i18n="phoneReminderShortcut"></p>
        <p class="setting-help" data-i18n="phoneInstallFile"></p>
        <p id="phone-install-status" class="setting-help" role="status" aria-live="polite"></p>
        <details class="phone-extra" id="phone-install-fallback">
          <summary data-i18n="phoneInstallFallback"></summary>
          <p class="setting-help" data-i18n="phoneFallbackHelp"></p>
          <button type="button" id="phone-prepare" data-i18n="phonePrepareAgain"></button>
          <button type="button" id="phone-export" data-i18n="phoneSaveLocal"></button>
          <a id="phone-download-capture" data-i18n="phoneDownloadCapture" download></a>
          <a id="phone-download-reminder" data-i18n="phoneDownloadReminder" download></a>
        </details>
      </section>
      <section class="phone-step" aria-labelledby="phone-try-title">
        <h3 id="phone-try-title" data-i18n="phoneTryTitle"></h3>
        <p class="setting-help" data-i18n="phoneTryHelp"></p>
        <p id="phone-import-status" class="setting-help phone-error" role="status"></p>
        <details class="phone-extra">
          <summary data-i18n="phoneGestureTitle"></summary>
          <p class="setting-help" data-i18n="phoneGesturePath"></p>
          <p class="setting-help" data-i18n="phoneGestureAction"></p>
        </details>
        <details class="phone-extra">
          <summary data-i18n="phoneSiriTitle"></summary>
          <p class="setting-help" data-i18n="phoneSiriHelp"></p>
        </details>
      </section>
      <details class="phone-extra">
        <summary id="phone-connect-title" data-i18n="phoneConnectTitle"></summary>
        <p class="setting-help" data-i18n="phoneMirrorHelp"></p>
        <p id="phone-availability" class="setting-help"></p>
        <div id="phone-native">
          <p id="phone-permission-help" class="setting-help" data-i18n="phoneConnectHelp"></p>
          <button type="button" id="phone-connect" data-i18n="phoneConnect"></button>
          <div id="phone-choose" hidden>
            <label for="phone-list" data-i18n="phoneChooseList"></label>
            <select id="phone-list" aria-describedby="phone-list-help"></select>
            <p id="phone-list-help" class="setting-help" data-i18n="phoneChooseHelp"></p>
            <button type="button" id="phone-enable" data-i18n="phoneEnable"></button>
            <details class="phone-create">
              <summary data-i18n="phoneChooseSource"></summary>
              <label class="phone-source-label" for="phone-source" data-i18n="phoneChooseSource"></label>
              <select id="phone-source"></select>
              <button type="button" id="phone-create-list" data-i18n="phoneCreateList"></button>
            </details>
          </div>
          <p id="phone-linked" class="setting-help"></p>
          <div class="phone-buttons"><button type="button" id="phone-sync" data-i18n="phoneSync"></button><button type="button" id="phone-pause" data-i18n="phonePause"></button><button type="button" id="phone-resume" data-i18n="phoneResume"></button></div>
          <p id="phone-status" class="setting-help" role="status" aria-live="polite"></p>
        </div>
      </details>
      <details class="phone-troubleshooting">
        <summary data-i18n="phoneTroubleshooting"></summary>
        <p class="setting-help" data-i18n="phoneTroubleshootingHelp"></p>
        <p class="setting-help" data-i18n="phoneBoundary"></p>
      </details>
    </details>`;
  const find = id => root.querySelector(`#phone-${id}`);
  const installer = createShortcutInstaller({ invoke, preview });
  const refreshNotice = createShortcutNotice(document.getElementById('workspace-base'));
  let initialized = false;
  function options(select, records, placeholder, label) {
    const selected = select.value;
    const choices = [{ id: '', label: t(placeholder) }, ...records.map(record => ({ id: record.id, label: label(record) }))];
    const signature = JSON.stringify(choices);
    if (select.dataset.options === signature) return;
    select.dataset.options = signature;
    select.replaceChildren(...choices.map(choice => {
      const option = document.createElement('option'); option.value = choice.id;
      option.textContent = choice.label.length > 42 ? choice.label.slice(0, 40) + '…' : choice.label;
      option.title = choice.label; return option;
    }));
    if (choices.some(choice => choice.id === selected)) select.value = selected;
  }
  function refresh() {
    translatePage(root);
    const state = sync.snapshot();
    const authorized = state.authorization === 'authorized';
    find('availability').textContent = preview ? t('phonePreview') : state.supported === false ? t('phoneUnsupported') : '';
    find('native').hidden = preview || state.supported === false;
    find('connect').hidden = authorized;
    find('connect').disabled = state.busy;
    find('permission-help').hidden = authorized;
    find('choose').hidden = !authorized || !!state.calendarId;
    options(find('list'), state.calendars, 'phoneChoosePlaceholder', list => `${list.sourceTitle} / ${list.title}`);
    options(find('source'), state.sources, 'phoneChooseSourcePlaceholder', source => source.title);
    for (const name of ['list', 'source']) find(name).disabled = state.busy;
    find('enable').disabled = state.busy || !find('list').value;
    find('create-list').disabled = state.busy || !find('source').value;
    find('sync').hidden = !state.enabled;
    find('pause').hidden = !state.enabled;
    find('resume').hidden = state.enabled || !state.calendarId || !authorized;
    for (const name of ['sync', 'pause', 'resume']) find(name).disabled = state.busy;
    find('linked').textContent = state.calendarId ? t('phoneLinked', { source: state.sourceTitle || '—', calendar: state.calendarTitle || '—' }) : '';
    let key = state.enabled ? 'phoneReady' : state.calendarId ? 'phonePaused' : 'phoneIdle';
    if (state.pendingIds.length) key = 'phonePending';
    if (state.error && state.error !== 'pending_read_only') key = 'phoneError';
    if (/calendar.*(missing|unavailable|not_found)/i.test(state.error || '')) key = 'phoneMissingList';
    if (['denied', 'restricted'].includes(state.authorization)) key = 'phoneDenied';
    else if (authorized && !state.sources.length && !state.calendars.length && !state.enabled) key = 'phoneNoLists';
    if (state.busy) key = 'phoneBusy';
    find('status').textContent = t(key, { count: state.pendingIds.length });
    find('status').classList.toggle('phone-error', ['phoneError', 'phoneDenied', 'phoneMissingList'].includes(key));
    const install = installer.snapshot(getLanguage());
    const installKey = { idle: 'phonePreparing', pending: 'phonePreparing', cloud: 'phonePrepared', updated: 'phoneUpdated', local: 'phoneNoCloud', downloaded: 'phoneExportedLocal', error: 'phonePrepareFailed', conflict: 'phonePrepareConflict' }[install.phase];
    refreshNotice(getLanguage(), install.updated ? 'updated' : install.phase);
    find('install-status').hidden = preview;
    find('install-status').textContent = installKey ? t(installKey) : '';
    find('install-status').classList.toggle('phone-error', ['error', 'conflict'].includes(install.phase));
    find('prepare').hidden = preview;
    find('prepare').disabled = ['idle', 'pending'].includes(install.phase);
    find('export').hidden = preview;
    find('export').disabled = ['idle', 'pending'].includes(install.phase);
    // Native startup prepares iCloud files; local fallback is an explicit save.
    for (const variant of ['Capture', 'Reminder']) {
      const download = find(`download-${variant.toLowerCase()}`);
      download.hidden = !preview;
      download.href = `phone/shortcuts/TodoBall-${variant}-${getLanguage()}.shortcut`;
      download.download = `${t(`phone${variant}Name`)}.shortcut`;
    }
    find('import-status').textContent = state.captureIssue ? t(state.captureIssue.failed ? 'phoneImportFailed' : 'phoneImportInvalid', { count: state.captureIssue.invalid }) : '';
  }
  find('list').addEventListener('change', refresh);
  find('source').addEventListener('change', refresh);
  find('connect').addEventListener('click', () => sync.connect());
  find('enable').addEventListener('click', () => sync.enable(find('list').value));
  find('create-list').addEventListener('click', () => sync.createList(find('source').value));
  find('pause').addEventListener('click', () => sync.pause());
  find('resume').addEventListener('click', () => sync.enable(sync.snapshot().calendarId));
  find('sync').addEventListener('click', () => sync.sync());
  find('prepare').addEventListener('click', () => installer.retry(getLanguage()));
  find('export').addEventListener('click', () => installer.download(getLanguage()));
  sync.subscribe(refresh);
  installer.subscribe(refresh);
  refresh();
  return {
    refresh() { refresh(); if (initialized) void installer.ensure(getLanguage()); },
    initialize() { initialized = true; void installer.ensure(getLanguage()); },
  };
}
