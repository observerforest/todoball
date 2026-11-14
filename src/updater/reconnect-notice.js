const messages = {
  zh: { text: 'TodoBall 已更新。如果 Agent 连不上 TodoBall，在客户端里重新连接一次就好。', close: '关闭' },
  en: { text: "TodoBall has been updated. If your agent can't reach TodoBall, reconnect it in the client.", close: 'Dismiss' },
};

function observeVisibility(host, body, refresh) {
  const observer = new MutationObserver(refresh);
  observer.observe(host, { attributes: true, attributeFilter: ['data-mode', 'data-busy', 'data-minimized'] });
  observer.observe(body, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

/**
 * Show the installer-owned reconnect hint once the normal card can actually be read.
 * @param {{root: HTMLElement, host: HTMLElement, document: Document, version: string|null, currentVersion: string, read: Function, save: Function, language: Function, subscribeLanguage: Function, observe?: Function}} options Marker, acknowledged-version setting and visibility dependencies; no system notifications or external calls.
 * @returns {{refresh: Function, dispose: Function}} Refresh translations/visibility and release observers.
 */
export function createReconnectNotice({ root, host, document, version, currentVersion, read, save, language, subscribeLanguage, observe = observeVisibility }) {
  const banner = document.createElement('aside'), text = document.createElement('p'), close = document.createElement('button');
  banner.className = 'reconnect-notice'; banner.hidden = true; banner.setAttribute('role', 'status');
  close.type = 'button'; close.textContent = '×'; banner.append(text, close); root.append(banner);
  const eligible = typeof version === 'string' && version === currentVersion && read() !== version;
  let dismissed = false, acknowledged = false, shown = false;
  function refresh() {
    const words = messages[language() === 'en' ? 'en' : 'zh'];
    text.textContent = words.text; close.title = words.close; close.setAttribute('aria-label', words.close);
    if (shown && (host.dataset.mode !== 'expanded' || host.dataset.minimized)) dismissed = true;
    const visible = eligible && !dismissed && host.dataset.mode === 'expanded'
      && !host.dataset.busy && !host.dataset.minimized && !document.body.classList.contains('ghost');
    banner.hidden = !visible;
    if (visible) shown = true;
    if (visible && !acknowledged) {
      // Failure leaves the hint eligible on a later launch, without disrupting startup.
      try { save(version); acknowledged = true; } catch {}
    }
  }
  close.addEventListener('click', () => { dismissed = true; refresh(); });
  const unobserve = observe(host, document.body, refresh), unsubscribe = subscribeLanguage(refresh);
  refresh();
  return { refresh, dispose() { unobserve(); unsubscribe(); } };
}
