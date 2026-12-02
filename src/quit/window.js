/**
 * Drain one window's submitted edits when the native exit coordinator requests it.
 * @param {EventTarget} target Window receiving native, process-local DOM events.
 * @param {{lock:Function, drain:Function, acknowledge:Function}} hooks Freeze new edits, wait for
 * persistence, then report this window's result for the latest request. A session-ending
 * notification is best effort and must leave the window usable if shutdown is cancelled.
 * @returns {void} Installs handlers for the lifetime of the window.
 */
export function bindQuitWindow(target, { lock, drain, acknowledge }) {
  let latest = 0, reported = 0, running = null, locked = false;
  const blockedEvents = ['keydown', 'click', 'submit', 'beforeinput', 'drop', 'pointerdown', 'pointerup'];
  const block = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  function start() {
    if (running) return;
    running = Promise.resolve().then(drain).then(() => true, () => false).then(saved => {
      running = null;
      if (latest <= reported) return;
      reported = latest;
      return acknowledge(latest, saved);
    }).catch(error => console.error('Could not acknowledge exit', error));
  }
  function request(attempt, userQuit) {
    if (!Number.isSafeInteger(attempt) || attempt <= latest) return;
    if (userQuit && !locked) {
      locked = true;
      lock(true);
      // Older WebViews do not implement HTMLElement.inert. Stop activation
      // and text entry before a last keystroke can race the save acknowledgement.
      for (const type of blockedEvents) {
        target.addEventListener(type, block, true);
      }
    }
    latest = attempt;
    start();
  }
  target.addEventListener('quit-request', event => request(event.detail, true));
  target.addEventListener('quit-cancelled', event => {
    if (!locked || (Number.isSafeInteger(event.detail) && event.detail !== latest)) return;
    reported = latest;
    locked = false;
    for (const type of blockedEvents) target.removeEventListener(type, block, { capture: true });
    lock(false);
  });
  target.addEventListener('session-ending', event => {
    if (Number.isSafeInteger(event.detail)) request(event.detail, false);
    else start();
  });
}
