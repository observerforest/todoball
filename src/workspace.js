/**
 * Switch between workspace pages with keyboard-accessible tab navigation.
 * @param {Record<string, () => void>} focusers Ordered page names and their focus callbacks.
 * @param {{onShow?: (name: string) => void}} options Optional page-visibility callback, also called for keyboard navigation without moving focus into content.
 * @returns {{focus: () => void, show: (name: string) => void, prepareGhost: () => boolean}} Focus, programmatic navigation and a tasks fallback from preferences or protocol before click-through mode.
 */
export function createWorkspace(focusers, { onShow = () => {} } = {}) {
  const names = Object.keys(focusers);
  let page = names[0];
  const buttons = names.map(name => document.getElementById(`${name}-tab`));
  function focus() { focusers[page](); }
  function select(name, focusContent = true) {
    if (!names.includes(name)) return;
    page = name;
    names.forEach((key, index) => {
      document.getElementById(`${key}-page`).hidden = key !== page;
      buttons[index].setAttribute('aria-selected', String(key === page));
      buttons[index].tabIndex = key === page ? 0 : -1;
    });
    onShow(page);
    if (focusContent) focus();
  }
  buttons.forEach((button, index) => {
    button.addEventListener('click', () => select(names[index]));
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? names.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + names.length) % names.length;
      select(names[next], false);
      buttons[next].focus();
    });
  });
  select(page, false);
  return {
    focus,
    show: name => select(name),
    prepareGhost() {
      if (!['settings', 'protocol'].includes(page)) return false;
      select('todo', false);
      return true;
    },
  };
}
