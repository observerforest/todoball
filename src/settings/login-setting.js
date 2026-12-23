import { getLanguage, t } from '../i18n/index.js';

const words = {
  zh: {
    title: '开机时启动 TodoBall', hint: '登录后只显示小球，不展开面板。',
    move: '请把 TodoBall 放进「应用程序」文件夹后再打开。',
    conflict: '已有其他同名启动项，未修改。', system_disabled: '系统已禁用这个启动项，请先在系统中打开。',
    unavailable: '无法确认启动项状态，请重新打开设置查看。', preview: '预览中无法更改系统启动项。',
  },
  en: {
    title: 'Open TodoBall at login', hint: 'Show the ball without opening the panel.',
    move: 'Move TodoBall to Applications, then reopen it.', conflict: 'Another item has this name. Nothing changed.',
    system_disabled: 'Disabled by the system. Enable it in system settings first.',
    unavailable: 'Could not verify the login item. Reopen settings to check.', preview: 'Login items are unavailable in preview.',
  },
};

/**
 * Present the actual OS registration, including configurations the app cannot change.
 * @param {{root:HTMLElement,login:object,preview:boolean}} options Settings row and login state.
 * @returns {{refresh:Function,check:Function}} Refresh translations or recheck system settings.
 */
export function createLoginSetting({ root, login, preview }) {
  root.innerHTML = `<div class="setting-copy">
    <p id="login-label" class="setting-title"></p>
    <p id="login-help" class="setting-help" role="status"></p></div>
    <button id="launch-at-login" class="setting-switch" type="button" role="switch" aria-labelledby="login-label" aria-describedby="login-help" aria-checked="false">
      <span class="setting-switch-track" aria-hidden="true"></span><span class="setting-switch-value" aria-hidden="true"></span>
    </button>`;
  const button = root.querySelector('button');
  function refresh() {
    const text = words[getLanguage()] || words.en;
    const { status, busy } = login.snapshot();
    const enabled = status === 'enabled';
    root.querySelector('#login-label').textContent = text.title;
    root.querySelector('#login-help').textContent = preview ? text.preview : text[status] || text.hint;
    button.setAttribute('aria-checked', String(enabled));
    button.disabled = preview || busy || !['disabled', 'enabled'].includes(status);
    button.querySelector('.setting-switch-value').textContent = t(enabled ? 'enabled' : 'disabled');
  }
  button.addEventListener('click', () => { if (!preview) void login.toggle(); });
  login.subscribe(refresh);
  const check = () => { if (!preview) void login.check(); };
  window.addEventListener('focus', () => { if (root.getClientRects().length && !root.closest('[inert]')) check(); });
  return { refresh, check };
}
