import { t } from '../i18n/index.js';
import { createItemAction } from './action-button.js';

const ACTIONS = {
  todo: [['schedule', 'scheduleAdd'], ['remind', 'remind'], ['pending', 'pending'], ['cancelled', 'cancelAction'], ['delete', 'delete']],
  pending: [['remind', 'remind'], ['todo', 'moveBack'], ['cancelled', 'cancelAction'], ['delete', 'delete']],
  done: [['delete', 'delete']], cancelled: [['todo', 'moveBack'], ['delete', 'delete']],
};

/**
 * Share task actions between list rows and compact chips.
 * @param {object} item Current task.
 * @param {(id:string, action:string) => void} onAction Existing task commands.
 * @returns {HTMLElement} A hover/keyboard action bar with descriptive icon labels.
 */
export function createItemActions(item, onAction) {
  const actions = document.createElement('div'); actions.className = 'actions';
  for (const [command, label] of ACTIONS[item.status]) {
    const action = command === 'remind' && item.remindAt ? 'clearReminder' : command;
    actions.append(createItemAction({ action, label: t(action === 'clearReminder' ? action : label), onClick: () => onAction(item.id, action) }));
  }
  return actions;
}
