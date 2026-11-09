import { t } from '../i18n/index.js';
import { parseReminderTime } from './reminder-time.js';
import { createReminderClockInput } from './reminder-clock-input.js';

/**
 * Build a reminder editor with a calendar, explicit 24-hour time and Enter-to-save.
 * @param {{value: string, hasReminder: boolean, onDraft: (value: string) => void, onConfirm: (timestamp: number) => void, onDismiss: () => void}} options Current local draft and persistence callbacks.
 * @returns {HTMLFormElement} Editor that preserves incomplete drafts and rejects invalid times.
 */
export function createReminderPicker({ value, hasReminder, onDraft, onConfirm, onDismiss }) {
  const form = document.createElement('form');
  form.className = 'picker';
  form.noValidate = true;
  form.autocomplete = 'off';
  const [dateValue = '', timeValue = ''] = value.split('T');
  const date = document.createElement('input');
  date.type = 'date';
  date.value = dateValue;
  date.required = true;
  const time = createReminderClockInput({ value: timeValue, onInput: saveDraft });
  const fields = document.createElement('div');
  fields.className = 'picker-fields';
  fields.setAttribute('role', 'group');
  fields.setAttribute('aria-label', t('reminderTime'));
  date.setAttribute('aria-label', t('reminderDate'));
  fields.append(date, time.element);
  form.append(fields);
  const error = document.createElement('p');
  error.className = 'picker-error';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  function saveDraft() {
    error.hidden = true;
    date.removeAttribute('aria-invalid');
    time.setInvalid(false);
    fields.classList.remove('invalid');
    onDraft(`${date.value}T${time.read()}`);
  }
  date.addEventListener('input', saveDraft);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const timestamp = parseReminderTime(`${date.value}T${time.read()}`);
    if (timestamp === null) {
      error.textContent = t('reminderInvalid');
      error.hidden = false;
      if (!date.value) date.setAttribute('aria-invalid', 'true');
      else time.setInvalid(true);
      fields.classList.add('invalid');
      if (!date.value) date.focus();
      else time.focus();
      return;
    }
    onConfirm(timestamp);
  });
  form.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || event.target.tagName !== 'INPUT') return;
    // Enter first chooses the date while the native calendar itself is open.
    try { if (date.matches(':open')) return; } catch {}
    event.preventDefault();
    form.requestSubmit();
  });
  const actions = document.createElement('div');
  actions.className = 'picker-actions';
  const confirm = document.createElement('button');
  confirm.type = 'submit';
  confirm.textContent = t('confirm');
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = t(hasReminder ? 'clear' : 'dismiss');
  dismiss.onclick = onDismiss;
  actions.append(confirm, dismiss);
  form.append(error, actions);
  setTimeout(() => { if (time.element.isConnected) time.focus(); });
  return form;
}
