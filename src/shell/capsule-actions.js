import { t } from '../i18n/index.js';

/**
 * Put stop-point actions beside the capsule's open/drag button, never inside it.
 * @param {{host:HTMLElement,onExtend:()=>void,onEnd:()=>void}} options Collapsed surface and stopwatch-only commands.
 * @returns {{update:(display:object|null,interactive:boolean)=>void}} Shows actions only for a reached stopwatch while the shell is interactive.
 */
export function createCapsuleActions({ host, onExtend, onEnd }) {
  const group = document.createElement('div');
  group.className = 'capsule-actions';
  group.setAttribute('role', 'group');
  const extend = document.createElement('button');
  extend.type = 'button'; extend.setAttribute('data-capsule-action', 'extend');
  extend.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M21 12A9 9 0 1 1 18.364 5.636L21 8M21 3v5h-5" />
    <text x="12" y="15.5" text-anchor="middle">15</text>
  </svg>`;
  const end = document.createElement('button');
  end.type = 'button'; end.setAttribute('data-capsule-action', 'end');
  end.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>';
  group.append(extend, end);
  host.append(group);
  let visible = false;
  for (const [button, action] of [[extend, onExtend], [end, onEnd]]) {
    button.addEventListener('pointerdown', event => event.stopPropagation?.());
    button.addEventListener('click', event => {
      event.stopPropagation?.();
      if (visible && !button.disabled) action();
    });
  }
  function update(display, interactive) {
    const hasActions = display?.kind === 'stopwatch' && display.stopPointReached === true && ['running', 'paused'].includes(display.status);
    visible = interactive && hasActions;
    group.hidden = !visible;
    extend.disabled = end.disabled = !visible;
    // Reserve the final text width while the buttons are temporarily inert.
    host.classList.toggle('has-stop-actions', hasActions);
    group.setAttribute('aria-label', t('stopPoint'));
    for (const [button, key] of [[extend, 'stopPointExtend'], [end, 'focusEnd']]) {
      button.title = t(key);
      button.setAttribute('aria-label', button.title);
    }
  }
  update(null, false);
  return { update };
}
