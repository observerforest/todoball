import { t } from '../i18n/index.js';
import { parseReminderTime } from './reminder-time.js';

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
  const time = document.createElement('input');
  time.type = 'text';
  time.value = timeValue;
  time.placeholder = '23:06';
  time.maxLength = 5;
  time.required = true;
  time.spellcheck = false;
  time.className = 'picker-time';
  const fields = document.createElement('div');
  fields.className = 'picker-fields';
  fields.setAttribute('role', 'group');
  fields.setAttribute('aria-label', t('reminderTime'));
  date.setAttribute('aria-label', t('reminderDate'));
  time.setAttribute('aria-label', t('reminderTime24'));
  fields.append(date, time);
  form.append(fields);
  const error = document.createElement('p');
  error.className = 'picker-error';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  function saveDraft() {
    error.hidden = true;
    date.removeAttribute('aria-invalid');
    time.removeAttribute('aria-invalid');
    fields.classList.remove('invalid');
    onDraft(`${date.value}T${time.value}`);
  }
  date.addEventListener('input', saveDraft);
  time.addEventListener('input', saveDraft);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const timestamp = parseReminderTime(`${date.value}T${time.value.trim()}`);
    if (timestamp === null) {
      error.textContent = t('reminderInvalid');
      error.hidden = false;
      const invalid = !date.value ? date : time;
      invalid.setAttribute('aria-invalid', 'true');
      fields.classList.add('invalid');
      invalid.focus();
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
  setTimeout(() => { if (time.isConnected) { time.focus(); time.select(); } });
  return form;
}
