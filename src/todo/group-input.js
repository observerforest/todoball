import { NO_TAG, parse } from '../core.js';

function selectedGroup(input) {
  const tag = input.dataset.groupTag;
  if (!tag) return null;
  if (tag === NO_TAG) {
    const leadingTag = input.value.trimStart().match(/^#\S+/)?.[0];
    return !leadingTag || leadingTag === input.dataset.ungroupedPrefix ? NO_TAG : null;
  }
  const prefix = `#${tag}`;
  return input.value === prefix || input.value.startsWith(`${prefix} `) ? tag : null;
}

/**
 * Select a complete group name without discarding the current task or reminder draft.
 * @param {HTMLInputElement} input Shared add field; its metadata tracks a clicked group, including spaces.
 * @param {string} tag Group to select; NO_TAG clears the displayed prefix without dropping the draft.
 * @returns {void} Replaces the old group prefix, then focuses the end of the retained draft.
 */
export function fillGroupInput(input, tag) {
  const previous = selectedGroup(input);
  const draft = (previous === NO_TAG ? input.value : previous
    ? input.value.slice(previous.length + 1)
    : input.value.replace(/(^|\s)#\S+/, '$1')).trimStart();
  input.value = tag === NO_TAG ? draft : `#${tag} ${draft}`;
  input.dataset.groupTag = tag;
  // A body hashtag kept while clearing must not become a newly selected group.
  if (tag === NO_TAG) input.dataset.ungroupedPrefix = draft.match(/^#\S+/)?.[0] || '';
  else delete input.dataset.ungroupedPrefix;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

/**
 * Parse a task draft using the clicked group while its complete prefix remains intact.
 * @param {HTMLInputElement} input Add field with optional clicked-group metadata.
 * @param {number} [now=Date.now()] Reference timestamp for relative reminders.
 * @returns {{tag: string, text: string, remindAt: number|null}} Parsed task; a changed prefix restores typed-tag parsing. After clearing, a new leading #tag selects a group again.
 */
export function parseGroupInput(input, now = Date.now()) {
  const tag = selectedGroup(input);
  return tag === null
    ? parse(input.value, now)
    : parse(tag === NO_TAG ? input.value : input.value.slice(tag.length + 1), now, tag);
}
