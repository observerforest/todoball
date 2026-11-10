import { getLanguage } from '../i18n/index.js';
import { updaterMessages } from './messages.js';

/**
 * Display update availability inline in About; remote release notes remain plain text.
 * @param {{root:HTMLElement,updater:object,indicators:HTMLElement[]}} options About host, state machine and navigation dot hosts.
 * @returns {{refresh:()=>void}} Refresh translated labels while retaining status.
 */
export function createUpdaterView({ root, updater, indicators }) {
  root.className = 'updater';
  root.innerHTML = '<div class="updater-preference"><label id="updater-auto-label"></label><button type="button" class="setting-switch updater-auto" role="switch" aria-labelledby="updater-auto-label"><span class="setting-switch-track" aria-hidden="true"></span><span class="setting-switch-value" aria-hidden="true"></span></button></div><p class="setting-help updater-help"></p><p class="updater-version"></p><details class="updater-notes"><summary></summary><p></p></details><div class="updater-actions"><button type="button" class="updater-check"></button><button type="button" class="updater-install"></button><button type="button" class="updater-restart" hidden></button></div><div class="updater-confirm" hidden><p></p><div class="updater-actions"><button type="button" class="updater-continue"></button><button type="button" class="updater-cancel"></button></div></div><p class="updater-status" role="status" aria-live="polite"></p>';
  const find = name => root.querySelector(`.updater-${name}`);
  function refresh() {
    const state = updater.snapshot(), words = updaterMessages[getLanguage()];
    const busy = ['checking', 'downloading', 'installing', 'restarting'].includes(state.phase);
    root.querySelector('label').textContent = words.auto;
    find('auto').setAttribute('aria-checked', String(state.enabled));
    find('auto').disabled = busy || !state.available;
    find('auto').querySelector('.setting-switch-value').textContent = words[state.enabled ? 'on' : 'off'];
    find('help').textContent = state.available ? words.autoHelp : words.desktopOnly;
    find('version').textContent = state.update ? words.version.replace('{version}', state.update.version) : '';
    find('notes').hidden = !state.update?.notes;
    find('notes').querySelector('summary').textContent = words.notes;
    find('notes').querySelector('p').textContent = state.update?.notes || '';
    for (const name of ['check', 'install', 'restart', 'continue', 'cancel']) find(name).textContent = words[name === 'install' ? 'download' : name];
    find('check').disabled = busy || state.phase === 'confirm' || state.phase === 'restartRequired' || !state.available;
    find('install').hidden = !state.update || state.phase === 'restartRequired' || state.phase === 'confirm';
    find('install').disabled = busy;
    find('restart').hidden = state.phase !== 'restartRequired';
    find('confirm').hidden = state.phase !== 'confirm'; find('confirm').querySelector('p').textContent = words.confirmation;
    find('status').textContent = busy ? words[state.phase] : state.message === 'checked' && state.update ? '' : words[state.message] || '';
    indicators.filter(Boolean).forEach(element => element.classList.toggle('has-update', !!state.update));
  }
  find('auto').addEventListener('click', () => updater.setEnabled(!updater.snapshot().enabled));
  find('check').addEventListener('click', () => { void updater.check(); });
  find('install').addEventListener('click', () => { void updater.install(); });
  find('continue').addEventListener('click', () => { void updater.install(true); });
  find('cancel').addEventListener('click', () => updater.cancel());
  find('restart').addEventListener('click', () => { void updater.restart(); });
  updater.subscribe(refresh);
  return { refresh };
}
