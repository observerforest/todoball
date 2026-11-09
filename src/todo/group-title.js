import { NO_TAG } from '../core.js';
import { t } from '../i18n/index.js';
import { fillGroupInput } from './group-input.js';
import { tagColor } from './tag-color.js';

/**
 * Create a group heading that fills the add field while keeping its task draft.
 * @param {{tag: string, input: HTMLInputElement}} options Group name and the shared add field.
 * @returns {HTMLButtonElement} Named groups fill the prefix; the untagged heading clears it. Both preserve and focus the task draft.
 */
export function createGroupTitle({ tag, input }) {
  const untagged = tag === NO_TAG;
  const title = document.createElement('button');
  title.className = `group-title tag-${tagColor(tag)}`;
  title.textContent = untagged ? t('other') : tag;
  title.type = 'button';
  title.title = untagged ? t('clearInputGroup') : t('useGroup', { tag });
  title.setAttribute('aria-label', title.title);
  title.addEventListener('click', () => fillGroupInput(input, tag));
  return title;
}
