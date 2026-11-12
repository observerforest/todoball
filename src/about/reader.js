import { getLanguage } from '../i18n/index.js';
import { copyProtocol as copyText } from '../protocol/clipboard.js';
import { getDocument, documentText } from './catalog.js';
import { policyDraft } from './profile.js';
import { aboutMessages } from './messages.js';
import { licenseText } from './generated.js';
import { createTransientMessage } from '../ui/transient-message.js';

/**
 * Render bundled notices as selectable text in a modal layer above Settings.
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
  let active = null, returnTo = null, revision = 0;
  const feedback = createTransientMessage(text => { status.textContent = text; });
  const words = () => aboutMessages[getLanguage()];
  function append(tag, text, parent = body) { const node = document.createElement(tag); node.textContent = text; parent.append(node); return node; }
  function content() { return active === 'license' ? licenseText : documentText(getDocument(active, getLanguage()), getLanguage()); }
  function refresh() {
    if (!active) return;
    revision++; feedback.clear(); body.replaceChildren();
    back.textContent = words().back; copy.textContent = words().copy;
    if (active === 'license') {
      heading.textContent = words().license;
      append('p', words().licenseHelp); append('pre', licenseText);
    } else {
      const document = getDocument(active, getLanguage());
      heading.textContent = document.title;
      append('p', `${words().draft} · ${policyDraft.date}`).className = 'about-draft-label';
      append('p', policyDraft.notice[getLanguage()]).className = 'about-draft-notice';
      append('p', document.summary);
      for (const section of document.sections) {
        append('h3', section.title);
        for (const paragraph of section.paragraphs || []) append('p', paragraph);
        if (section.items?.length) { const list = append('ul', ''); for (const item of section.items) append('li', item, list); }
      }
    }
  }
  function close() {
    revision++; feedback.clear(); panel.hidden = true; active = null;
    settings.inert = false; settings.removeAttribute('aria-hidden');
    returnTo?.focus({ preventScroll: true });
  }
  back.addEventListener('click', close);
  copy.addEventListener('click', async () => {
    const current = ++revision, success = await copyText(content());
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
      active = id; returnTo = trigger; refresh();
      settings.inert = true; settings.setAttribute('aria-hidden', 'true'); panel.hidden = false;
      // Hidden panels have no layout box, so reset only after the reader is visible.
      body.scrollTop = 0;
      back.focus({ preventScroll: true });
    },
    refresh,
    focus() { if (!active) return false; back.focus({ preventScroll: true }); return true; },
  };
}
