// Keep the existing updater checkpoint before install/restart. Its timeout offers
// an ordinary exit, which must never be treated as permission to install an update.
const TIMEOUT_MS = 5000;

/**
 * Wait for the updater's existing save, with the native exit choice if it stalls.
 * @param {{prepare:Function, chooseRetry:Function, schedule?:Function, cancel?:Function}} options
 * The native choice resolves true for retry; a forced ordinary quit stops this update.
 * @returns {Promise<void>} Resolves only after a verified save. Propagates storage failures.
 */
export async function waitForUpdateSave({ prepare, chooseRetry, schedule = setTimeout, cancel = clearTimeout }) {
  let save, failed = false;
  for (;;) {
    if (!save || failed) {
      failed = false;
      save = Promise.resolve().then(prepare).then(() => true, error => { failed = true; throw error; });
    }
    let timer;
    const deadline = new Promise(resolve => { timer = schedule(() => resolve(false), TIMEOUT_MS); });
    let saved;
    try { saved = await Promise.race([save, deadline]); }
    finally { cancel(timer); }
    if (saved) return;
    if (!await chooseRetry()) throw Error('quit_requested');
  }
}
