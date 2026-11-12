/**
 * Show short-lived feedback without letting an older timeout clear a newer message.
 * @param {(message: string) => void} render Update the owning view's status.
 * @returns {{show: (message: string) => void, clear: () => void}} Two-second messages and explicit cleanup when leaving a view.
 */
export function createTransientMessage(render) {
  let timer;
  function clear() { clearTimeout(timer); timer = undefined; render(''); }
  return {
    clear,
    show(message) {
      clearTimeout(timer);
      render(message);
      timer = setTimeout(clear, 2000);
    },
  };
}
