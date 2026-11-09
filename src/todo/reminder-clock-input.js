import { t } from '../i18n/index.js';

const digits = value => value.replace(/[^0-9]/g, '').slice(0, 2);
const padded = value => value ? value.padStart(2, '0') : '';

/**
 * Build editable hour/minute segments around a fixed, non-editable colon.
 * @param {{value: string, onInput: () => void}} options HH:mm draft and edit callback.
 * @returns {{element: HTMLElement, read: () => string, focus: () => void, setInvalid: (invalid: boolean) => void}} Numeric clock fields; ranges are validated by the reminder parser.
 */
export function createReminderClockInput({ value, onInput }) {
  const element = document.createElement('div');
  element.className = 'picker-time';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', t('reminderTime24'));
  const parts = value.split(':');
  const inputs = ['reminderHour', 'reminderMinute'].map((label, index) => {
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.pattern = '[0-9]{1,2}';
    input.maxLength = 2;
    input.required = true;
    input.spellcheck = false;
    input.placeholder = index === 0 ? 'HH' : 'mm';
    input.value = digits(parts[index] || '');
    input.setAttribute('aria-label', t(label));
    input.addEventListener('beforeinput', event => {
      if (!event.isComposing && event.data && /[^0-9]/.test(event.data)) event.preventDefault();
    });
    const changed = () => {
      const caret = digits(input.value.slice(0, input.selectionStart ?? input.value.length)).length;
      const cleaned = digits(input.value);
      if (input.value !== cleaned) {
        input.value = cleaned;
        input.setSelectionRange(caret, caret);
      }
      onInput();
    };
    input.addEventListener('input', event => { if (!event.isComposing) changed(); });
    input.addEventListener('compositionend', changed);
    // read() already pads the draft. Formatting on blur must not clear a
    // validation error while focus moves between the hour/minute segments.
    input.addEventListener('blur', () => { input.value = padded(digits(input.value)); });
    input.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const collapsed = input.selectionStart === input.selectionEnd;
      if (collapsed && ((index === 0 && event.key === 'ArrowRight' && input.selectionEnd === input.value.length) ||
          (index === 1 && event.key === 'ArrowLeft' && input.selectionStart === 0))) {
        event.preventDefault();
        const other = inputs[1 - index];
        other.focus();
        const position = index === 0 ? 0 : other.value.length;
        other.setSelectionRange(position, position);
      }
    });
    return input;
  });
  const colon = document.createElement('span');
  colon.textContent = ':';
  colon.setAttribute('aria-hidden', 'true');
  element.append(inputs[0], colon, inputs[1]);
  return {
    element,
    read: () => inputs.map(input => padded(input.value)).join(':'),
    focus() { inputs[0].focus(); inputs[0].select(); },
    setInvalid(invalid) {
      inputs.forEach(input => invalid ? input.setAttribute('aria-invalid', 'true') : input.removeAttribute('aria-invalid'));
    },
  };
}
