import { bindQuitWindow } from '../quit/window.js';
import { refreshLanguage } from '../i18n/index.js';
import { createTheme } from '../theme/controller.js';
import { createDetachedCapture } from './detached-controller.js';

const root = document.getElementById('quick-capture');
const native = window.__TAURI__;
const readTheme = () => {
  try { return JSON.parse(localStorage.getItem('todoball.settings.v1') || '{}').theme; } catch { return 'system'; }
};
const theme = createTheme({ root: document.documentElement, media: matchMedia('(prefers-color-scheme: dark)'), read: readTheme, save() {} });
function preferences() {
  const language = refreshLanguage();
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
  theme.setMode(readTheme() || 'system');
}
const capture = createDetachedCapture({
  root, invoke: (command, args) => native.core.invoke(command, args),
  beforeOpen() { delete root.dataset.closing; preferences(); },
  async beforeClose() {
    root.dataset.closing = 'true';
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise(resolve => setTimeout(resolve, 110));
  },
});
bindQuitWindow(window, {
  lock: locked => { root.inert = locked; },
  drain: () => capture.drainForQuit(),
  acknowledge: (attempt, saved) => native.core.invoke('finish_quit', { attempt, saved }),
});
window.addEventListener('file-changed', () => { void capture.refreshLibrary(); });
window.addEventListener('capture-request', event => capture.open(event.detail.generation ?? event.detail, event.detail.directoryUnavailable === true));
window.addEventListener('capture-blur', () => capture.blur());
window.addEventListener('capture-close', () => capture.dismiss());
window.addEventListener('storage', event => {
  if (['todoball.settings.v1', 'todoball.language.v1'].includes(event.key)) preferences();
});

// Page-load completion does not mean module listeners are installed. Pull the
// current native session now, and again on focus to recover a missed message.
function requestSession() {
  void native.core.invoke('finish_capture', { activate: true }).catch(error => console.error('Could not prepare quick capture', error));
}
window.addEventListener('focus', requestSession);
requestSession();
