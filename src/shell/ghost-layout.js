/**
 * Measure visible ghost content without the normal card's fixed-height flex fill.
 * @param {HTMLElement} card The rendered card; measurement styling is removed synchronously.
 * @returns {number} Desired native window height including the surface border and shadow inset.
 */
export function measureGhostHeight(card) {
  card.classList.add('ghost-measuring');
  try { return Math.ceil(card.getBoundingClientRect().height) + 18; }
  finally { card.classList.remove('ghost-measuring'); }
}

/**
 * Fit ghost content after DOM changes, serializing native resizing with restoration.
 * @param {{card: HTMLElement, host: HTMLElement, canResize: () => boolean, fit: (height: number|null) => Promise<object|null>, apply: (bounds: object) => void, measure?: () => number}} options Surface, lifecycle guard and window adapter. Null height restores normal bounds.
 * @returns {{refresh: (force?: boolean) => void, restore: () => Promise<void>}} Restore must finish before a ball/card transition starts.
 */
export function createGhostLayout({ card, host, canResize, fit, apply, measure = () => measureGhostHeight(card) }) {
  let scheduled = false;
  let forceNext = false;
  let fitted = false;
  let lastHeight = null;
  let work = Promise.resolve();

  async function update() {
    if (!canResize()) return;
    const ghost = document.body.classList.contains('ghost');
    if (!ghost && !fitted) return;
    const height = ghost ? measure() : null;
    const forced = forceNext;
    forceNext = false;
    if (ghost && fitted && height === lastHeight && !forced) return;
    const bounds = await fit(height);
    if (!bounds) return;
    apply(bounds);
    fitted = ghost;
    lastHeight = height;
  }
  function refresh(force = false) {
    forceNext ||= force;
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      work = work.then(update).catch(error => console.error('Could not fit ghost content', error));
    });
  }
  if (typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(records => {
      // The temporary measurement class changes twice without changing the visible DOM.
      if (records.some(record => record.target !== card || record.attributeName !== 'class')) refresh();
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    observer.observe(host, { attributes: true, attributeFilter: ['data-mode', 'data-busy'] });
    observer.observe(card, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  }
  window.addEventListener?.('resize', () => refresh(true));
  document.fonts?.ready.then(() => refresh(true));
  return {
    refresh,
    async restore() {
      await work;
      if (!fitted) return;
      const bounds = await fit(null);
      if (bounds) apply(bounds);
      fitted = false;
      lastHeight = null;
    },
  };
}
