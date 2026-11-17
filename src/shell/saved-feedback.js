/**
 * Play one acknowledged-capture pulse on the collapsed shell, with bounded cleanup.
 * @param {HTMLElement} host Shell whose own shadow fits outside its clipped contents.
 * @returns {{play: () => void, cancel: () => void}} Restartable feedback; reduced motion skips both animations. Child count animation events do not end the longer pulse.
 */
export function createSavedFeedback(host) {
  const page = host.ownerDocument;
  let cleanup, waiting = false;
  function cancel() {
    waiting = false;
    clearTimeout(cleanup);
    host.classList.remove('just-saved');
  }
  function play() {
    cancel();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Native restore and WebKit visibility arrive independently. Start the
    // cleanup clock only when the companion can actually paint the feedback.
    if (page?.hidden) { waiting = true; return; }
    void host.offsetWidth;
    host.classList.add('just-saved');
    cleanup = setTimeout(cancel, 800);
  }
  page?.addEventListener('visibilitychange', () => {
    if (waiting && !page.hidden) play();
  });
  host.addEventListener('animationend', event => {
    if (event.target === host && event.animationName === 'saved-pulse') cancel();
  });
  return {
    cancel,
    play,
  };
}
