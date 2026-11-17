const messages = {
  zh: {
    named: names => `更新时断开了 ${names} 和 TodoBall 的连接，请重启 ${names}。`,
    generic: '更新时断开了 Agent 客户端和 TodoBall 的连接，请重启相应客户端。',
    close: '关闭',
  },
  en: {
    named: names => `The update disconnected ${names} from TodoBall. Please restart ${names}.`,
    generic: 'The update disconnected your agent clients from TodoBall. Please restart the affected clients.',
    close: 'Dismiss',
  },
};

function observeVisibility(host, body, refresh) {
  const observer = new MutationObserver(refresh);
  observer.observe(host, { attributes: true, attributeFilter: ['data-mode', 'data-busy', 'data-minimized'] });
  observer.observe(body, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

function validMarker(marker, currentVersion) {
  return marker?.version === currentVersion && typeof marker.installId === 'string' && /^[a-f0-9]{32}$/i.test(marker.installId)
    && Number.isSafeInteger(marker.terminatedCount) && marker.terminatedCount > 0 && marker.terminatedCount <= 64
    && Array.isArray(marker.parentNames) && marker.parentNames.length === marker.terminatedCount;
}

function clientNames(parentNames) {
  const names = [], seen = new Set();
  for (const parent of parentNames) {
    // A parent executable is evidence, not a client registry. Missing names or
    // common launch wrappers cannot establish which client should be restarted.
    if (typeof parent !== 'string' || !/^[^\\/:*?"<>|\u0000-\u001f\u007f]{1,128}\.exe$/i.test(parent)) return null;
    const name = parent.slice(0, -4), key = name.toLowerCase();
    if (!name.trim() || ['node', 'cmd', 'powershell', 'pwsh'].includes(key)) return null;
    if (!seen.has(key)) { seen.add(key); names.push(name); }
  }
  return names;
}

/**
 * Show an actual installer-reported disconnection until the user dismisses it.
 * @param {{root: HTMLElement, host: HTMLElement, document: Document, marker: {version: string, installId: string, terminatedCount: number, parentNames: (string|null)[]}|null, currentVersion: string, read: Function, save: Function, language: Function, subscribeLanguage: Function, observe?: Function}} options Installation event, acknowledged-installation setting and visibility dependencies; no system notifications or external calls. Legacy version-only markers do not prove a disconnection.
 * @returns {{refresh: Function, dispose: Function}} Refresh translations/visibility and release observers; acknowledgement is saved only after an explicit visible-banner dismissal.
 */
export function createReconnectNotice({ root, host, document, marker, currentVersion, read, save, language, subscribeLanguage, observe = observeVisibility }) {
  const banner = document.createElement('aside'), text = document.createElement('p'), close = document.createElement('button');
  banner.className = 'reconnect-notice'; banner.hidden = true; banner.setAttribute('role', 'status');
  close.type = 'button'; close.textContent = '×'; banner.append(text, close); root.append(banner);
  const eligible = validMarker(marker, currentVersion) && read() !== marker.installId;
  const names = eligible ? clientNames(marker.parentNames) : null;
  let dismissed = false;
  function refresh() {
    const locale = language() === 'en' ? 'en' : 'zh', words = messages[locale];
    const listed = names && (locale === 'zh' ? names.join('、') : new Intl.ListFormat('en', { type: 'conjunction' }).format(names));
    text.textContent = listed ? words.named(listed) : words.generic;
    close.title = words.close; close.setAttribute('aria-label', words.close);
    banner.hidden = !(eligible && !dismissed && !document.hidden && host.dataset.mode === 'expanded'
      && !host.dataset.busy && !host.dataset.minimized && !document.body.classList.contains('ghost'));
  }
  close.addEventListener('click', () => {
    if (banner.hidden || dismissed) return;
    dismissed = true;
    // A quota failure must not trap the user. This instance closes, but a later
    // launch will show the still-unacknowledged installation event again.
    try { save(marker.installId); } catch {}
    refresh();
  });
  const unobserve = observe(host, document.body, refresh), unsubscribe = subscribeLanguage(refresh);
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return { refresh, dispose() { unobserve(); unsubscribe(); document.removeEventListener('visibilitychange', refresh); } };
}
