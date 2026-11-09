import { t, translatePage } from '../i18n/index.js';
import { createPhoneSettings } from '../phone/controller.js';

const HOMEPAGE = 'https://github.com/observerforest/todoball';

/**
 * Present optional onboarding beside the official homepage without leaving settings.
 * @param {{root: HTMLElement, preview: boolean, invoke: Function, phoneSync: object}} options Host, native link bridge and phone synchronization service.
 * @returns {{refresh: () => void, initialize: () => void}} Refresh labels without resetting the guide or phone controls, and prepare the phone installer after startup even while the guide is closed.
 */
export function createHelp({ root, preview, invoke, phoneSync }) {
  root.innerHTML = `
    <div class="help-links">
      <a id="help-website" href="https://github.com/observerforest/todoball" target="_blank" rel="noopener noreferrer" data-i18n-title="helpWebsiteHint">
        <span data-i18n="helpWebsite"></span><span aria-hidden="true">↗</span>
      </a>
      <p id="help-website-error" class="setting-help help-error" role="status" hidden></p>
      <button id="help-guide-toggle" type="button" aria-expanded="false" aria-controls="help-guide">
        <span data-i18n="helpGuide"></span>
        <svg class="help-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6" /></svg>
      </button>
    </div>
    <section id="help-guide" class="help-guide" aria-labelledby="help-guide-toggle" hidden>
      <details class="help-topic" open>
        <summary data-i18n="helpDesktop"></summary>
        <ol><li data-i18n="helpDesktopCapture"></li><li data-i18n="helpDesktopPlan"></li><li data-i18n="helpDesktopFocus"></li></ol>
      </details>
      <div id="help-phone-settings" class="help-topic"></div>
    </section>`;
  const toggle = root.querySelector('#help-guide-toggle');
  const guide = root.querySelector('#help-guide');
  const error = root.querySelector('#help-website-error');
  const phone = createPhoneSettings({ root: root.querySelector('#help-phone-settings'), sync: phoneSync, invoke, preview });
  let failed = false;
  function refresh() {
    translatePage(root);
    error.hidden = !failed;
    error.textContent = failed ? `${t('helpWebsiteError')} ${HOMEPAGE}` : '';
    phone.refresh();
  }
  toggle.addEventListener('click', () => {
    guide.hidden = !guide.hidden;
    toggle.setAttribute('aria-expanded', String(!guide.hidden));
  });
  root.querySelector('#help-website').addEventListener('click', async event => {
    if (preview) return;
    event.preventDefault();
    failed = false; refresh();
    try { await invoke('open_project_homepage'); }
    catch { failed = true; refresh(); }
  });
  refresh();
  return { refresh, initialize: phone.initialize };
}
