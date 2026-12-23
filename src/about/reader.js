import { getLanguage } from '../i18n/index.js';
import { copyProtocol as copyText } from '../protocol/clipboard.js';
import { getDocument, documentText } from './catalog.js';
import { effectiveDateLine } from './profile.js';
import { aboutMessages } from './messages.js';
import { legalIds } from './legal-notice.js';
import { createLegalSource } from './legal-source.js';
import { legalMessages } from './legal-messages.js';
import { licenseText } from './generated.js';
import { createTransientMessage } from '../ui/transient-message.js';

/**
 * Render notices as selectable text in a modal layer above Settings.
 * @param {{host: HTMLElement, settings: HTMLElement}} options Card host and background settings overlay.
 * @returns {{open: (id: string, trigger: HTMLElement) => void, refresh: () => void, focus: () => boolean}} Notice reader preserving the underlying settings and returning keyboard focus on close.
 */
export function createNoticeReader({ host, settings }) {
  const panel = document.createElement('section');
  panel.className = 'workspace-overlay preferences-overlay about-reader'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'about-reader-title');
  panel.innerHTML = '<div class="overlay-heading"><h2 id="about-reader-title"></h2><button type="button" class="about-back"></button></div><div class="about-reader-body" tabindex="0"></div><div class="about-reader-footer"><span role="status" aria-live="polite"></span><button type="button" class="about-copy"></button></div>';
  host.append(panel);
  const heading = panel.querySelector('h2'), body = panel.querySelector('.about-reader-body');
  const back = panel.querySelector('.about-back'), copy = panel.querySelector('.about-copy'), status = panel.querySelector('[role="status"]');
  let active = null, returnTo = null, revision = 0, copyValue = '';
  const readNotice = createLegalSource();
  const feedback = createTransientMessage(text => { status.textContent = text; });
  const words = () => aboutMessages[getLanguage()];
  function append(tag, text, parent = body) { const node = document.createElement(tag); node.textContent = text; parent.append(node); return node; }
  function render(notice, source, important) {
    const { language, id } = active;
    const labels = legalMessages[language];
    const date = source ? `${labels.version} ${notice.version}` : effectiveDateLine[language];
    const line = source ? `${labels[source]} · ${date}` : date;
    const text = id === 'license' ? licenseText : documentText(notice, language, date);
    // A matching website response should preserve the selection, scroll offset and visible alert.
    if (active.dateLine && text === copyValue && !important) {
      active.dateLine.textContent = line;
      return;
    }
    copyValue = text;
    revision++; feedback.clear(); body.replaceChildren();
    back.textContent = words().back; copy.textContent = words().copy;
    if (id === 'license') {
      heading.textContent = words().license;
      append('p', words().licenseHelp); append('pre', licenseText);
      return;
    }
    heading.textContent = notice.title;
    active.dateLine = append('p', line);
    active.dateLine.className = 'about-effective-date';
    if (important) {
      const alert = append('p', '');
      alert.className = 'about-important-notice';
      alert.setAttribute('role', 'alert');
      alert.textContent = labels.important;
      body.scrollTop = 0;
    }
    append('p', notice.summary);
    for (const section of notice.sections) {
      append('h3', section.title);
      for (const paragraph of section.paragraphs || []) append('p', paragraph);
      if (section.items?.length) { const list = append('ul', ''); for (const item of section.items) append('li', item, list); }
    }
  }
  function show(id, checkWebsite) {
    const language = getLanguage(), bundled = getDocument(id, language);
    const view = { id, language };
    active = view;
    if (!legalIds.includes(id)) return render(bundled);
    readNotice(id, language, bundled, checkWebsite, (notice, source, important) => {
      if (active !== view || language !== getLanguage() || panel.hidden) return false;
      if (document.hidden || panel.closest?.('[inert], [hidden], [data-minimized], .ghost')) {
        view.deferred = true;
        return 'hidden';
      }
      render(notice, source, important);
      return true;
    });
  }
  function refresh() {
    if (active && (active.deferred || active.language !== getLanguage())) show(active.id, false);
  }
  document.addEventListener?.('visibilitychange', refresh);
  if (typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(refresh);
    for (const element of [host, host.parentElement, document.body]) {
      if (element) observer.observe(element, { attributes: true, attributeFilter: ['inert', 'data-minimized', 'class'] });
    }
  }
  function close() {
    revision++; feedback.clear(); panel.hidden = true; active = null;
    settings.inert = false; settings.removeAttribute('aria-hidden');
    returnTo?.focus({ preventScroll: true });
  }
  back.addEventListener('click', close);
  copy.addEventListener('click', async () => {
    const current = ++revision, success = await copyText(copyValue);
    if (current === revision && active) feedback.show(success ? words().copied : words().copyFailed);
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    if (event.key !== 'Tab') return;
    // Consume Tab here so the Settings focus trap does not target its inert controls.
    event.stopPropagation();
    const controls = [back, body, copy], index = controls.indexOf(document.activeElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); copy.focus(); }
    else if (!event.shiftKey && index === controls.length - 1) { event.preventDefault(); back.focus(); }
  });
  return {
    open(id, trigger) {
      if (id !== 'license' && !getDocument(id, getLanguage())) return;
      returnTo = trigger;
      settings.inert = true; settings.setAttribute('aria-hidden', 'true'); panel.hidden = false;
      show(id, true);
      // Hidden panels have no layout box, so reset only after the reader is visible.
      body.scrollTop = 0;
      back.focus({ preventScroll: true });
    },
    refresh,
    focus() { if (!active) return false; refresh(); back.focus({ preventScroll: true }); return true; },
  };
}
