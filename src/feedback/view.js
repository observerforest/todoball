import { getLanguage } from '../i18n/index.js';
import { publisher } from '../about/profile.js';
import { createFeedbackSession } from './session.js';
import { feedbackMessages } from './messages.js';
import { bindFeedbackActions } from './interaction.js';

/**
 * Present a user-initiated feedback dialog without reading task storage or persisting drafts.
 * @param {{host:HTMLElement,settings:HTMLElement,transport:object,preview:boolean}} options Modal host, inert background and native/fake transport.
 * @returns {{open:(trigger:HTMLElement)=>void,refresh:()=>void,focus:()=>boolean}} Dialog operations, including focus restoration after closing.
 */
export function createFeedbackView({ host, settings, transport, preview }) {
  const panel = document.createElement('section');
  panel.className = 'workspace-overlay preferences-overlay feedback-panel'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'feedback-title');
  panel.innerHTML = `<div class="overlay-heading"><h2 id="feedback-title"></h2><button type="button" class="feedback-back"></button></div>
    <form class="feedback-form" novalidate tabindex="-1">
      <p class="feedback-preview"></p>
      <div class="feedback-fields">
        <div class="feedback-classification"><label><span data-label="category"></span><span class="feedback-select"><select name="category"><option value="bug"></option><option value="suggestion"></option></select></span></label><label><span data-label="area"></span><span class="feedback-select"><select name="area"><option value="other"></option><option value="capture"></option><option value="tasks"></option><option value="schedule"></option><option value="timer"></option><option value="sync"></option><option value="mcp"></option></select></span></label></div>
        <label><span data-label="message"></span><textarea name="message" rows="4" aria-describedby="feedback-precaution feedback-count"></textarea></label>
        <div id="feedback-count"></div><p id="feedback-precaution" class="feedback-help"></p>
        <label><span data-label="email"></span><input type="email" name="contactEmail" maxlength="254" autocomplete="off" aria-describedby="feedback-email-help" /></label><p id="feedback-email-help" class="feedback-help"></p>
        <label class="feedback-consent"><input type="checkbox" name="includeEnvironment" /><span></span></label>
        <p class="feedback-help feedback-environment-help"></p><output class="feedback-environment" aria-live="polite"></output>
        <div class="feedback-disclosure"><p class="feedback-notice"></p><p class="feedback-retention"></p></div>
      </div>
      <p class="feedback-status" role="status" aria-live="polite"></p><p class="feedback-reference"></p><p class="feedback-contact"></p>
      <button type="button" class="feedback-submit"></button>
    </form>`;
  host.append(panel);
  const form = panel.querySelector('form'), back = panel.querySelector('.feedback-back'), submit = panel.querySelector('.feedback-submit');
  const fields = panel.querySelector('.feedback-fields'), status = panel.querySelector('.feedback-status'), reference = panel.querySelector('.feedback-reference');
  const inputs = Object.fromEntries([...form.querySelectorAll('[name]')].map(input => [input.name, input]));
  let returnTo = null;
  const words = () => feedbackMessages[getLanguage()];
  const session = createFeedbackSession({ transport, onChange: render });
  function render(state = session.read()) {
    const w = words(), terminal = state.phase === 'accepted' || state.phase === 'unknown';
    const locked = state.phase !== 'editing';
    for (const [name, input] of Object.entries(inputs)) {
      input.disabled = locked;
      if (name === 'includeEnvironment') input.checked = state.includeEnvironment;
      else if (input.value !== state.draft[name]) input.value = state.draft[name];
    }
    fields.hidden = terminal; submit.hidden = terminal; back.disabled = state.phase === 'sending';
    back.textContent = terminal ? w.done : w.back;
    submit.disabled = state.phase !== 'editing' || state.environmentLoading;
    submit.textContent = state.phase === 'sending' ? w.sending : w.submit;
    panel.querySelector('#feedback-count').textContent = `${[...state.draft.message].length} / 4000 ${w.count}`;
    const env = panel.querySelector('.feedback-environment');
    env.textContent = state.environmentLoading ? w.loading : state.environment ? `TodoBall ${state.environment.app_version} · ${state.environment.os_name} ${state.environment.os_version}` : '';
    env.hidden = !env.textContent;
    status.textContent = state.phase === 'accepted' ? (preview ? w.previewAccepted : w.accepted)
      : state.phase === 'unknown' ? w.unknown : state.error ? w.errors[state.error] : state.phase === 'sending' ? w.sending : '';
    status.classList.toggle('feedback-error', !!state.error);
    reference.textContent = state.reference ? `${w.reference}: ${state.reference}` : ''; reference.hidden = !state.reference;
    form.setAttribute('aria-busy', String(state.phase === 'sending'));
    if (state.phase === 'sending' && !panel.hidden) form.focus({ preventScroll: true });
    if (terminal && !panel.hidden) back.focus({ preventScroll: true });
  }
  function refresh() {
    const w = words();
    panel.querySelector('h2').textContent = w.title;
    for (const label of panel.querySelectorAll('[data-label]')) label.textContent = w[label.dataset.label];
    for (const option of panel.querySelectorAll('option')) option.textContent = w[option.value];
    inputs.message.placeholder = w.placeholder;
    panel.querySelector('#feedback-precaution').textContent = w.precaution;
    panel.querySelector('#feedback-email-help').textContent = w.emailHelp;
    panel.querySelector('.feedback-consent span').textContent = w.consent;
    panel.querySelector('.feedback-environment-help').textContent = w.environmentHelp;
    panel.querySelector('.feedback-notice').textContent = w.notice;
    panel.querySelector('.feedback-retention').textContent = w.retention;
    panel.querySelector('.feedback-contact').textContent = publisher.email;
    const previewNote = panel.querySelector('.feedback-preview'); previewNote.hidden = !preview; previewNote.textContent = w.preview;
    render();
  }
  function close() {
    if (!session.close()) return;
    panel.hidden = true; settings.inert = false; settings.removeAttribute('aria-hidden');
    returnTo?.focus({ preventScroll: true }); returnTo = null;
  }
  for (const name of ['message', 'contactEmail', 'category', 'area']) inputs[name].addEventListener('input', () => session.edit({ [name]: inputs[name].value }));
  inputs.includeEnvironment.addEventListener('change', () => { void session.setEnvironment(inputs.includeEnvironment.checked); });
  bindFeedbackActions({ panel, form, submit, back, onSubmit: () => { void session.submit(getLanguage()); }, onClose: close });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    event.stopPropagation();
    const controls = [...panel.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')].filter(node => !node.hidden && node.getClientRects().length);
    if (!controls.length) { event.preventDefault(); form.focus({ preventScroll: true }); return; }
    const index = controls.indexOf(document.activeElement);
    if (controls.length && event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1).focus(); }
    else if (controls.length && !event.shiftKey && (index === controls.length - 1 || index < 0)) { event.preventDefault(); controls[0].focus(); }
  });
  refresh();
  return {
    open(trigger) {
      if (!panel.hidden) { back.focus(); return; }
      returnTo = trigger; session.open(); refresh(); form.scrollTop = 0;
      settings.inert = true; settings.setAttribute('aria-hidden', 'true'); panel.hidden = false; inputs.message.focus({ preventScroll: true });
    },
    refresh,
    focus() { if (panel.hidden) return false; back.focus({ preventScroll: true }); return true; },
  };
}
