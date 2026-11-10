import { getLanguage } from '../i18n/index.js';
import { copyProtocol as copyText } from '../protocol/clipboard.js';
import { documents } from './catalog.js';
import { appVersion } from './generated.js';
import { publisher } from './profile.js';
import { aboutMessages } from './messages.js';
import { feedbackTemplate } from './feedback.js';
import { createNoticeReader } from './reader.js';
import { createUpdaterView } from '../updater/view.js';
import { createFeedbackView } from '../feedback/view.js';
import { feedbackMessages } from '../feedback/messages.js';
import { nativeFeedback, previewFeedback } from '../feedback/transport.js';

/**
 * Add compact, offline About, legal notices and a manual feedback contact to Settings.
 * @param {{root: HTMLElement, updater?: object, invoke?:Function, preview?:boolean}} options Empty settings group and explicit feedback bridge. No task or account data is accepted.
 * @returns {{refresh: () => void, focusReader: () => boolean}} Translate content without changing its expanded state; focus an already open reader.
 */
export function createAbout({ root, updater, invoke, preview = true }) {
  root.classList.add('about-settings');
  root.innerHTML = '<button type="button" class="about-toggle" aria-expanded="false" aria-controls="about-details"><span></span><span class="about-version"></span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button><div id="about-details" hidden><div class="about-documents"></div><div class="about-feedback"><h3></h3><p class="about-email"></p><p class="setting-help"></p><div class="about-feedback-actions"><button type="button" class="about-copy-email"></button><button type="button" class="about-copy-template"></button></div><p class="about-copy-status" role="status" aria-live="polite"></p></div></div>';
  const toggle = root.querySelector('.about-toggle'), details = root.querySelector('#about-details');
  let updateView;
  if (updater) {
    const host = document.createElement('div'); details.prepend(host);
    updateView = createUpdaterView({ root: host, updater, indicators: [toggle, document.getElementById('settings-tab'), document.getElementById('more')] });
  }
  const list = root.querySelector('.about-documents'), status = root.querySelector('.about-copy-status');
  const reader = createNoticeReader({ host: document.getElementById('card'), settings: document.getElementById('settings-overlay') });
  const feedback = createFeedbackView({ host: document.getElementById('card'), settings: document.getElementById('settings-overlay'), transport: preview ? previewFeedback() : nativeFeedback(invoke), preview });
  const feedbackButton = document.createElement('button'); feedbackButton.type = 'button'; feedbackButton.className = 'about-open-feedback';
  root.querySelector('.about-feedback-actions').prepend(feedbackButton);
  feedbackButton.addEventListener('click', () => feedback.open(feedbackButton));
  const buttons = [...documents.map(item => item.id), 'license'].map(id => {
    const button = document.createElement('button'); button.type = 'button'; button.dataset.notice = id;
    button.addEventListener('click', () => reader.open(id, button)); list.append(button); return button;
  });
  const words = () => aboutMessages[getLanguage()];
  let copyRevision = 0;
  function refresh() {
    copyRevision++; status.textContent = '';
    toggle.querySelector('span').textContent = words().about;
    root.querySelector('.about-version').textContent = `${words().version} ${appVersion}`;
    buttons.forEach(button => { button.textContent = button.dataset.notice === 'license' ? words().license : documents.find(item => item.id === button.dataset.notice)[getLanguage()].title; });
    root.querySelector('.about-feedback h3').textContent = words().feedback;
    root.querySelector('.about-email').textContent = publisher.email;
    root.querySelector('.about-feedback .setting-help').textContent = words().feedbackHelp;
    root.querySelector('.about-copy-email').textContent = words().copyEmail;
    root.querySelector('.about-copy-template').textContent = words().copyTemplate;
    feedbackButton.textContent = feedbackMessages[getLanguage()].open;
    feedback.refresh();
    reader.refresh();
    updateView?.refresh();
  }
  toggle.addEventListener('click', () => { details.hidden = !details.hidden; toggle.setAttribute('aria-expanded', String(!details.hidden)); });
  async function copy(value) { const current = ++copyRevision, success = await copyText(value); if (current === copyRevision) status.textContent = success ? words().copied : words().copyFailed; }
  root.querySelector('.about-copy-email').addEventListener('click', () => { void copy(publisher.email); });
  root.querySelector('.about-copy-template').addEventListener('click', () => { void copy(feedbackTemplate(appVersion, getLanguage())); });
  refresh();
  return { refresh, focusReader: () => feedback.focus() || reader.focus() };
}
