/**
 * Play one acknowledged-capture pulse on the collapsed shell, with bounded cleanup.
 * @param {HTMLElement} host Shell whose own shadow fits outside its clipped contents.
 * @returns {{play: () => void, cancel: () => void}} Restartable feedback; reduced motion skips both animations. Child count animation events do not end the longer pulse.
 */
export function createSavedFeedback(host) {
  let cleanup;
  function cancel() {
    clearTimeout(cleanup);
    host.classList.remove('just-saved');
  }
  host.addEventListener('animationend', event => {
    if (event.target === host && event.animationName === 'saved-pulse') cancel();
  });
  return {
    cancel,
    play() {
      cancel();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      void host.offsetWidth;
      host.classList.add('just-saved');
      // Also clean up if the animation is interrupted or reduced motion changes.
      cleanup = setTimeout(cancel, 800);
    },
  };
}
