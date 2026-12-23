import { getLanguage, onLanguageChange } from '../i18n/index.js';

/**
 * Use the existing timer-sized surface next to the ball, or an inline strip in the open card.
 * @param {{host:HTMLElement,shell:object,login:object}} options Window, layout adapter and login state.
 * @returns {void} The offer never focuses, expands or unhides a window.
 */
export function attachLoginPrompt({ host, shell, login }) {
  const prompt = document.createElement('aside');
  prompt.className = 'login-prompt';
  prompt.hidden = true;
  prompt.setAttribute('role', 'status');
  const label = document.createElement('span');
  const yes = document.createElement('button'), no = document.createElement('button');
  yes.type = no.type = 'button';
  yes.addEventListener('click', () => void login.respond(true));
  no.addEventListener('click', () => void login.respond(false));
  prompt.append(label, yes, no);
  host.append(prompt);
  function refresh() {
    const { offer, busy, failed } = login.snapshot();
    const { mode, minimized } = host.dataset;
    const visible = (offer || failed) && !document.hidden && !minimized && !document.body.classList.contains('ghost');
    const nextToBall = visible && mode === 'collapsed' && !host.querySelector('.bubble.has-timer');
    shell.setLoginOffer(nextToBall);
    const active = visible && !host.dataset.busy && (mode === 'expanded' || (nextToBall && host.clientWidth > 245));
    yes.disabled = no.disabled = busy;
    prompt.className = busy || failed ? 'login-prompt login-static' : 'login-prompt';
    prompt.hidden = !active;
    if (!active) return;
    const english = getLanguage() === 'en';
    label.textContent = english ? 'Open TodoBall at login?' : '要开机自动启动吗？';
    yes.hidden = no.hidden = failed;
    if (failed) label.textContent = english ? 'Could not enable login. Check Settings.' : '未能确认开启，请到设置中查看。';
    yes.textContent = english ? 'Sure' : '好';
    no.textContent = english ? 'No thanks' : '不用';
    login.shown();
  }
  // AppKit may apply the requested bounds after the Tauri command resolves.
  new ResizeObserver(refresh).observe(host);
  const observer = new MutationObserver(refresh);
  observer.observe(host, { attributes: true, attributeFilter: ['data-mode', 'data-busy', 'data-minimized'] });
  for (const element of [document.body, host.querySelector('.bubble')]) observer.observe(element, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', refresh);
  onLanguageChange(refresh);
  login.subscribe(refresh);
}
