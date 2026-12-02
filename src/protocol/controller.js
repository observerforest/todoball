import { getLanguage, t, translatePage } from '../i18n/index.js';
import { protocolText } from './content.js';
import { connectionGuide } from './connection-guide.js';
import { createMcpConnection } from './connection.js';
import { copyProtocol } from './clipboard.js';
import { createProtocolEditor } from './editor-state.js';
import { MAX_NOTES_LENGTH } from './model.js';
import { createProtocolRepository } from './repository.js';
import { createAutoCollect } from './auto-collect.js';
import { createTransientMessage } from '../ui/transient-message.js';

/**
 * Present a first-connection handoff separately from saved collaboration conventions.
 * @param {{root: HTMLElement, invoke: Function, preview: boolean}} options Host, native bridge and preview flag. Connection metadata is read without starting services or changing client settings.
 * @returns {{focus: () => void, reload: () => Promise<boolean>, refreshLanguage: () => void, snapshot: () => object}} Page lifecycle and editor snapshot; tab switches and translation preserve drafts.
 */
export function createProtocol({ root, invoke, preview }) {
  root.innerHTML = `
    <p class="protocol-intro protocol-help" data-i18n="protocolIntro"></p>
    <section class="preference-group protocol-connection" aria-labelledby="protocol-connection-label">
      <div class="setting-row">
        <div class="setting-copy">
          <h3 id="protocol-connection-label" class="setting-title" data-i18n="protocolConnection"></h3>
          <p id="protocol-connection-status" class="setting-help" role="status" aria-live="polite"></p>
        </div>
        <button type="button" id="protocol-copy" class="protocol-primary" data-i18n="protocolCopy" disabled></button>
      </div>
      <div class="protocol-connection-feedback">
        <button type="button" id="protocol-mcp-retry" data-i18n="protocolRetry" hidden></button>
        <p id="protocol-copy-message" class="protocol-message" role="status" aria-live="polite" hidden></p>
        <textarea id="protocol-copy-text" rows="6" data-i18n-label="protocolCopyText" readonly hidden></textarea>
      </div>
    </section>
    <div id="protocol-auto-collect-setting" class="preference-group"></div>
    <div class="protocol-notes-heading">
      <label class="protocol-label" for="protocol-notes" data-i18n="protocolNotes"></label>
      <p class="protocol-help" id="protocol-notes-help" data-i18n="protocolNotesHelp"></p>
    </div>
    <div class="preference-group protocol-editor">
      <textarea id="protocol-notes" rows="5" aria-describedby="protocol-notes-help protocol-count" data-i18n-placeholder="protocolPlaceholder" spellcheck="false" disabled></textarea>
      <div class="protocol-editor-footer">
        <div class="protocol-count" id="protocol-count"></div>
        <button type="button" id="protocol-save" class="protocol-primary" data-i18n="protocolSave" disabled></button>
      </div>
    </div>
    <div id="protocol-conflict" class="protocol-conflict" hidden>
      <p data-i18n="protocolLatest"></p><pre id="protocol-latest"></pre>
      <button type="button" id="protocol-use-latest" data-i18n="protocolUseLatest"></button>
      <button type="button" id="protocol-keep-draft" data-i18n="protocolKeepDraft"></button>
    </div>
    <p id="protocol-message" class="protocol-message" role="status" aria-live="polite"></p>
    <button type="button" id="protocol-retry" data-i18n="protocolRetry" hidden></button>
    <details class="preference-group protocol-builtin"><summary data-i18n="protocolBuiltin"></summary><pre id="protocol-builtin-text"></pre></details>
    <p id="protocol-storage-help" class="protocol-help" data-i18n="protocolStorage"></p>
  `;
  const find = id => root.querySelector(`#protocol-${id}`);
  find('copy').dataset.i18n = preview ? 'protocolCopyExample' : 'protocolCopy';
  find('storage-help').dataset.i18n = preview ? 'protocolPreview' : 'protocolStorage';
  const editor = createProtocolEditor(createProtocolRepository(invoke));
  const autoCollect = createAutoCollect(find('auto-collect-setting'), editor);
  const connection = createMcpConnection({ invoke, preview });
  const notes = find('notes'), save = find('save'), copy = find('copy'), message = find('message');
  let copyStatus = '', copying = false;
  const feedback = createTransientMessage(text => { copyStatus = text; refresh(); });
  function refresh() {
    translatePage(root);
    const state = editor.snapshot();
    autoCollect.refresh(state);
    if (notes.value !== state.draft) notes.value = state.draft;
    notes.disabled = !state.loaded || state.saving;
    save.disabled = !state.loaded || state.loading || state.saving || !state.dirty || !state.valid || !!state.latest;
    const mcp = connection.snapshot();
    copy.disabled = copying || !['ready', 'preview'].includes(mcp.status);
    find('connection-status').textContent = t({ ready: 'protocolMcpReady', preview: 'protocolMcpPreview', loading: 'protocolMcpLoading', unavailable: 'protocolMcpUnavailable' }[mcp.status]);
    find('mcp-retry').hidden = mcp.status !== 'unavailable';
    find('copy-message').hidden = !copyStatus;
    find('copy-message').textContent = copyStatus ? t(copyStatus) : '';
    find('copy-message').classList.toggle('error', copyStatus === 'protocolCopyFailed');
    find('count').textContent = t('protocolLength', { count: state.draft.length, max: MAX_NOTES_LENGTH });
    find('count').classList.toggle('error', !state.valid);
    notes.setAttribute('aria-invalid', String(!state.valid));
    find('conflict').hidden = !state.latest;
    find('latest').textContent = state.latest ? `${t('protocolAutoCollect')}：${t(state.latest.autoCollect ? 'enabled' : 'disabled')}\n\n${state.latest.notes || t('protocolNoNotes')}` : '';
    const key = state.loading ? 'protocolLoading' : !state.valid ? 'protocolLimit' : state.message;
    message.hidden = !key;
    message.textContent = key ? t(key, { max: MAX_NOTES_LENGTH }) : '';
    message.classList.toggle('error', ['protocolLoadFailed', 'protocolSaveFailed', 'protocolConflict', 'protocolLimit', 'protocolCopyFailed'].includes(key));
    find('retry').hidden = state.message !== 'protocolLoadFailed';
    find('retry').disabled = state.loading || state.saving;
    find('builtin-text').textContent = protocolText(getLanguage(), state.base.autoCollect);
  }
  editor.subscribe(refresh);
  connection.subscribe(refresh);
  find('mcp-retry').addEventListener('click', () => { void connection.load(); });
  notes.addEventListener('input', () => editor.edit(notes.value));
  save.addEventListener('click', () => editor.save());
  find('retry').addEventListener('click', () => editor.load());
  find('use-latest').addEventListener('click', () => editor.resolve(false));
  find('keep-draft').addEventListener('click', () => editor.resolve(true));
  copy.addEventListener('click', async () => {
    copying = true; feedback.clear();
    try {
      const mcp = connection.snapshot();
      if (!['ready', 'preview'].includes(mcp.status)) return;
      const text = connectionGuide(getLanguage(), mcp.context);
      // Start clipboard access within the click gesture (required by WebKit).
      const copied = await copyProtocol(text);
      feedback.show(copied ? 'protocolCopied' : 'protocolCopyFailed');
      find('copy-text').value = text; find('copy-text').hidden = copied;
      if (!copied) { find('copy-text').focus(); find('copy-text').select(); }
    } finally { copying = false; refresh(); }
  });
  return {
    snapshot: editor.snapshot, drainForQuit: editor.drainForQuit,
    focus() { copy.focus({ preventScroll: true }); root.scrollTop = 0; feedback.clear(); void editor.load(); void connection.load(); },
    async reload() { const results = await Promise.all([editor.load(), connection.load()]); return results.every(Boolean); },
    refreshLanguage: refresh,
  };
}
