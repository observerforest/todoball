import { bundledVersion, isLegalNotice, isNoticeDate, legalIds } from './legal-notice.js';

const keyFor = (id, language) => `todoball.legal.v1:${id}:${language}`;

/** One reader owns at most eight cached records and one pending request for each. */
export function createLegalSource() {
  const memory = new Map(), pending = new Map();

  function read(key) {
    if (memory.has(key)) return memory.get(key);
    try {
      const raw = globalThis.localStorage?.getItem(key);
      if (!raw || raw.length > 64 * 1024 + 128) return null;
      const record = JSON.parse(raw);
      if (isLegalNotice(record?.document) && record.document.version >= bundledVersion
        && isNoticeDate(record.seenVersion) && record.seenVersion <= record.document.version
        && Object.keys(record).length === 2) return record;
    } catch { /* An unavailable or invalid cache must not prevent reading the bundled copy. */ }
    return null;
  }

  function remember(key, document, seenVersion = document.version) {
    const record = { document, seenVersion };
    memory.set(key, record);
    try { globalThis.localStorage?.setItem(key, JSON.stringify(record)); }
    catch { /* Continue with the in-memory copy for this session. */ }
  }

  function request(key, document, language) {
    if (!pending.has(key)) {
      const result = Promise.resolve()
        .then(() => globalThis.__TAURI__.core.invoke('get_legal_notice', { document, language }))
        .catch(() => null)
        .finally(() => pending.delete(key));
      pending.set(key, result);
    }
    return pending.get(key);
  }

  /**
   * Show an immediately available copy. Only an explicit open may also request a website copy.
   * The reader returns false if the response is stale, so it cannot mark an unseen change as read.
   */
  return function readNotice(id, language, bundled, checkWebsite, display) {
    if (!legalIds.includes(id) || !['zh', 'en'].includes(language)) return;
    const key = keyFor(id, language);
    const cached = read(key);
    const previous = cached?.document.version ?? bundledVersion;
    if (cached) {
      const unseen = cached.seenVersion < previous;
      if (display(cached.document, 'cache', unseen && cached.document.important) === true && unseen) remember(key, cached.document);
    } else {
      display({ ...bundled, version: bundledVersion }, 'bundled', false);
    }
    if (!checkWebsite || !globalThis.__TAURI__?.core?.invoke) return;
    request(key, id, language).then(document => {
      if (!isLegalNotice(document) || document.version < previous) return;
      const current = read(key);
      if (current && document.version < current.document.version) return;
      const important = document.important && (!current || current.seenVersion < document.version);
      const displayed = display(document, 'website', important);
      if (displayed === 'hidden') remember(key, document, current?.seenVersion ?? bundledVersion);
      else if (displayed) remember(key, document);
    });
  };
}
