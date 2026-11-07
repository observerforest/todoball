/**
 * Open a collapsed bubble on a deliberate mouse hover when the preference allows it.
 * Clicks, drags and transitions cancel pending hover work.
 * @param {{bubble: HTMLElement, canExpand: () => boolean, expand: () => void}} options Bubble and current lifecycle guards.
 * @returns {{pause: () => void, settled: () => void}} Controls to suppress hover during transitions and until the pointer leaves after a manual collapse.
 */
export function bindHoverExpand({ bubble, canExpand, expand }) {
  let timeout;
  let suppressed = false;
  const cancel = () => clearTimeout(timeout);
  function pause() { cancel(); suppressed = true; }
  bubble.addEventListener('pointerenter', event => {
    cancel();
    if (event.pointerType !== 'mouse' || event.buttons !== 0 || suppressed || !canExpand()) return;
    timeout = setTimeout(() => {
      if (!suppressed && canExpand()) expand();
    }, 200);
  });
  bubble.addEventListener('pointerleave', () => { cancel(); suppressed = false; });
  bubble.addEventListener('pointerdown', pause);
  return {
    pause,
    settled() {
      cancel();
      // Do not reopen immediately if collapse leaves the ball under the pointer.
      suppressed = bubble.matches(':hover');
    },
  };
}
