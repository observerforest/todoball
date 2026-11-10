import { isCompositionKey } from '../capture/session.js';

/**
 * Require an explicit Send activation; IME selection and implicit form submits must never send feedback.
 * @param {{panel:EventTarget,form:EventTarget,submit:EventTarget,back:EventTarget,onSubmit:Function,onClose:Function,now?:()=>number}} options Controls and callbacks; no user content is accessed.
 * @returns {void} Installs handlers for this dialog's lifetime.
 */
export function bindFeedbackActions({ panel, form, submit, back, onSubmit, onClose, now = () => performance.now() }) {
  let composing = false, lastCompositionEnd = -Infinity;
  const isComposing = event => isCompositionKey(event, { composing, lastCompositionEnd, now: now() });
  panel.addEventListener('compositionstart', () => { composing = true; });
  panel.addEventListener('compositionend', () => { composing = false; lastCompositionEnd = now(); });
  form.addEventListener('submit', event => { event.preventDefault(); });
  submit.addEventListener('click', event => { if (!isComposing(event)) onSubmit(); });
  back.addEventListener('click', onClose);
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (isComposing(event)) return;
    event.preventDefault(); onClose();
  });
}
