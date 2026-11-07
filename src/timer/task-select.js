/**
 * Give a task select a bounded, keyboard-accessible popup while retaining its
 * value/change contract for the timer controller. User text is never HTML.
 * @param {HTMLSelectElement} select Backing control containing the task choices.
 * @returns {{refresh: () => void, setDisabled: (disabled: boolean) => void}} Refresh options after data/language changes and lock selection while timing.
 */
export function createTaskSelect(select) {
  const wrapper = document.createElement('div');
  wrapper.className = 'task-select';
  select.before(wrapper);
  select.hidden = true;
  wrapper.append(select);

  const trigger = document.createElement('button');
  trigger.id = `${select.id}-trigger`;
  trigger.type = 'button';
  trigger.className = 'task-select-trigger';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const value = document.createElement('span');
  value.className = 'task-select-value';
  const arrow = document.createElement('span');
  arrow.className = 'task-select-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  trigger.append(value, arrow);

  const popup = document.createElement('div');
  popup.id = `${select.id}-options`;
  popup.className = 'task-select-options';
  popup.setAttribute('role', 'listbox');
  popup.hidden = true;
  trigger.setAttribute('aria-controls', popup.id);
  if (select.dataset.i18nLabel) {
    trigger.dataset.i18nLabel = select.dataset.i18nLabel;
    popup.dataset.i18nLabel = select.dataset.i18nLabel;
  }
  wrapper.append(trigger, popup);

  let options = [];
  let active = -1;
  let search = '';
  let lastSearch = 0;
  const isOpen = () => !popup.hidden;
  function close() {
    popup.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
    search = '';
  }
  function highlight(index, scroll = true) {
    active = index;
    [...popup.children].forEach((option, i) => {
      option.dataset.active = String(i === active);
      option.setAttribute('aria-selected', String(options[i].value === select.value));
    });
    const option = popup.children[active];
    if (option && isOpen()) {
      trigger.setAttribute('aria-activedescendant', option.id);
      if (scroll) option.scrollIntoView({ block: 'nearest' });
    }
  }
  function open() {
    if (trigger.disabled || !options.length) return;
    popup.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    highlight(Math.max(0, options.findIndex(option => option.value === select.value)));
  }
  function choose(index) {
    if (trigger.disabled || !options[index]) return;
    const changed = select.value !== options[index].value;
    select.value = options[index].value;
    value.textContent = options[index].label;
    trigger.title = options[index].label;
    close();
    if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function setDisabled(disabled) {
    select.disabled = disabled;
    trigger.disabled = disabled;
    if (disabled) close();
  }
  function refresh() {
    const previousActive = options[active]?.value;
    options = [...select.options].map(option => ({ value: option.value, label: option.textContent }));
    popup.replaceChildren();
    options.forEach((option, index) => {
      const row = document.createElement('div');
      row.id = `${popup.id}-${index}`;
      row.className = 'task-select-option';
      row.setAttribute('role', 'option');
      row.textContent = option.label;
      row.title = option.label;
      row.addEventListener('pointerdown', event => event.preventDefault());
      row.addEventListener('pointermove', () => highlight(index, false));
      row.addEventListener('click', () => choose(index));
      popup.append(row);
    });
    const selected = options.find(option => option.value === select.value);
    value.textContent = selected?.label || '';
    trigger.title = selected?.label || '';
    const label = select.getAttribute('aria-label') || '';
    trigger.setAttribute('aria-label', label);
    popup.setAttribute('aria-label', label);
    setDisabled(select.disabled);
    const previousIndex = options.findIndex(option => option.value === previousActive);
    highlight(previousIndex >= 0 ? previousIndex : Math.max(0, options.findIndex(option => option.value === select.value)), false);
  }
  trigger.addEventListener('click', () => isOpen() ? close() : open());
  trigger.addEventListener('keydown', event => {
    if (trigger.disabled) return;
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'Escape') {
      if (isOpen()) { event.preventDefault(); event.stopPropagation(); close(); }
      return;
    }
    if (['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      if (isOpen()) choose(active); else open();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (!isOpen()) open();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
        : Math.max(0, Math.min(options.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
      highlight(next);
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      if (!isOpen()) open();
      const now = Date.now();
      const letter = event.key.toLocaleLowerCase();
      search = now - lastSearch > 500 || search === letter ? letter : search + letter;
      lastSearch = now;
      const start = search.length === 1 ? active + 1 : active;
      for (let offset = 0; offset < options.length; offset++) {
        const index = (start + offset) % options.length;
        if (options[index].label.toLocaleLowerCase().startsWith(search)) { highlight(index); break; }
      }
    }
  });
  document.addEventListener('pointerdown', event => { if (!wrapper.contains(event.target)) close(); });
  wrapper.addEventListener('focusout', event => { if (!wrapper.contains(event.relatedTarget)) close(); });
  window.addEventListener('blur', close);
  refresh();
  return { refresh, setDisabled };
}
