import { getLanguage, onLanguageChange } from '../i18n/index.js';
import { createCaptureSession, isCompositionKey } from './session.js';
import { captureMessages } from './messages.js';

/**
 * Render the compact input surface without disturbing the full card's page or draft.
 * @param {{root: HTMLElement, save: Function, ready: () => boolean, close: (options?: {saved: boolean}) => void, changed?:()=>void}} options Capture host, acknowledged task insertion, shell callback and optional in-memory state observer; only successful writes flag saved feedback.
 * @returns {{focus: () => void, pending: () => boolean, snapshot: () => {draft:string,pending:boolean,error:string}, refresh: () => void}} Input focus and transition guard. Closing preserves an unsaved draft for this app session.
 */
export function createQuickCapture({ root, save, ready, close, changed = () => {} }) {
  root.innerHTML = '<form class="capture-form" autocomplete="off"><div class="capture-input-row"><input class="capture-input" type="text" spellcheck="false"/><button class="capture-save" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 5v8a2 2 0 0 1-2 2H5m5-5-5 5 5 5"/></svg></button></div><div class="capture-footer"><span class="capture-status" role="status" aria-live="polite"></span><button class="capture-close" type="button"></button></div></form>';
  const form = root.querySelector('form'), input = root.querySelector('input');
  const submit = root.querySelector('.capture-save'), dismiss = root.querySelector('.capture-close'), status = root.querySelector('.capture-status');
  let composing = false, lastCompositionEnd = -Infinity;
  const session = createCaptureSession({ save, ready, changed: refresh, saved: () => close({ saved: true }) });
  function refresh() {
    const words = captureMessages[getLanguage()], state = session.snapshot();
    root.setAttribute('aria-label', words.title);
    input.setAttribute('aria-label', words.title); input.placeholder = words.placeholder;
    if (input.value !== state.draft) input.value = state.draft;
    input.readOnly = state.pending; submit.disabled = state.pending; dismiss.disabled = state.pending;
    submit.title = words.save; submit.setAttribute('aria-label', words.save);
    dismiss.textContent = words.escape; dismiss.title = words.close;
    status.textContent = state.error ? words[state.error] : state.pending ? words.saving : words.hint;
    status.classList.toggle('error', !!state.error);
    changed();
  }
  input.addEventListener('input', () => session.edit(input.value));
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; lastCompositionEnd = performance.now(); session.edit(input.value); });
  // Only an explicit non-IME keydown or button click saves. Some WebViews issue
  // an implicit submit after compositionend; blocking that must not cancel IME selection.
  form.addEventListener('submit', event => { event.preventDefault(); });
  submit.addEventListener('click', () => { if (!composing) void session.submit(); });
  dismiss.addEventListener('click', () => { if (!session.snapshot().pending) close(); });
  root.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.stopPropagation();
      if (isCompositionKey(event, { composing, lastCompositionEnd, now: performance.now() })) return;
      event.preventDefault();
      if (event.repeat || session.snapshot().pending) return;
      if (event.key === 'Escape' || event.target === dismiss) close();
      else void session.submit();
    } else if (event.key === 'Tab') {
      event.stopPropagation();
      const controls = [input, submit, dismiss].filter(control => !control.disabled);
      const index = controls.indexOf(document.activeElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1).focus(); }
      else if (!event.shiftKey && index === controls.length - 1) { event.preventDefault(); input.focus(); }
    }
  });
  onLanguageChange(refresh); refresh();
  return { pending: () => session.snapshot().pending, snapshot: session.snapshot, refresh,
    focus() { refresh(); input.focus({ preventScroll: true }); input.setSelectionRange(input.value.length, input.value.length); } };
}
