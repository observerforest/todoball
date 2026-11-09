import { t, translatePage } from '../i18n/index.js';
import { STOP_POINT_MIN, STOP_POINT_MAX, reachedStopPoint } from './stop-point.js';

/**
 * Show the editable pre-start choice and the reached-stop decision separately.
 * @param {HTMLElement} root Host above the main actions for the pre-start choice or reached-stop buttons.
 * @param {HTMLElement} reachedRoot Message host inside the dial, below the clock status.
 * @returns {object} Controls for the timer controller plus a render method; never modifies timer state.
 */
export function createStopPointView(root, reachedRoot) {
  root.innerHTML = `
    <div id="stop-point-choice" class="stop-point-choice">
      <span data-i18n="stopPoint"></span>
      <div class="stop-point-stepper">
        <button id="stop-point-less" type="button" data-i18n-label="focusLess">−</button>
        <output id="stop-point-value"></output>
        <button id="stop-point-more" type="button" data-i18n-label="focusMore">+</button>
      </div>
      <button id="stop-point-skip" type="button" class="stop-point-skip"></button>
    </div>
      <div id="stop-point-decisions" class="stop-point-decisions" hidden>
        <button id="stop-point-end" type="button" data-i18n="focusEnd"></button>
        <button id="stop-point-extend" type="button" data-i18n="stopPointExtend"></button>
      </div>`;
  reachedRoot.innerHTML = '<p role="status" data-i18n="stopPointReached"></p>';
  const get = id => root.querySelector(`#stop-point-${id}`);
  return {
    less: get('less'), more: get('more'), skip: get('skip'), extend: get('extend'), end: get('end'),
    render(clock, previewMs, elapsedMs, visible) {
      const reached = reachedStopPoint(clock, elapsedMs);
      root.hidden = !visible;
      reachedRoot.hidden = !visible || !reached;
      get('decisions').hidden = !visible || !reached;
      if (!visible) return;
      translatePage(root);
      translatePage(reachedRoot);
      const locked = clock.status !== 'idle';
      const duration = locked ? clock.stopPoint?.elapsedMs ?? null : previewMs;
      get('choice').hidden = reached;
      get('value').textContent = duration === null ? t('stopPointNone') : t('focusMinutes', { minutes: Math.ceil(duration / 60_000) });
      get('less').disabled = locked || duration === null || duration <= STOP_POINT_MIN;
      get('more').disabled = locked || duration === null || duration >= STOP_POINT_MAX;
      get('skip').disabled = locked;
      get('skip').hidden = locked;
      get('skip').textContent = t(duration === null ? 'stopPointSet' : 'stopPointSkip');
      get('skip').setAttribute('aria-label', t(duration === null ? 'stopPointEnable' : 'stopPointSkip'));
      root.dataset.locked = String(locked);
    },
  };
}
