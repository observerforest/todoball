import { getLanguage, t, translatePage } from '../i18n/index.js';
import { fullProtocolText, protocolText } from './content.js';
import { copyProtocol } from './clipboard.js';
import { createProtocolEditor } from './editor-state.js';
import { MAX_NOTES_LENGTH } from './model.js';
import { createProtocolRepository } from './repository.js';

/**
 * Present app instructions, editable conventions and a complete copyable protocol.
 * @param {{root: HTMLElement, invoke: Function, preview: boolean}} options Host, shared file bridge and browser preview flag.
 * @returns {{focus: () => void, reload: () => Promise<boolean>, refreshLanguage: () => void}} Page lifecycle controls; tab switches and translation preserve drafts.
 */
export function createProtocol({ root, invoke, preview }) {
  root.innerHTML = `
    <div class="protocol-heading"><h2 data-i18n="protocolTitle"></h2><p data-i18n="protocolIntro"></p></div>
    <label class="protocol-label" for="protocol-notes" data-i18n="protocolNotes"></label>
    <p class="protocol-help" id="protocol-notes-help" data-i18n="protocolNotesHelp"></p>
    <textarea id="protocol-notes" rows="5" aria-describedby="protocol-notes-help" data-i18n-placeholder="protocolPlaceholder" spellcheck="false" disabled></textarea>
    <div class="protocol-count" id="protocol-count"></div>
    <div id="protocol-conflict" class="protocol-conflict" hidden>
      <p data-i18n="protocolLatest"></p><pre id="protocol-latest"></pre>
      <button type="button" id="protocol-use-latest" data-i18n="protocolUseLatest"></button>
      <button type="button" id="protocol-keep-draft" data-i18n="protocolKeepDraft"></button>
    </div>
    <div class="protocol-actions">
      <button type="button" id="protocol-save" data-i18n="protocolSave" disabled></button>
      <button type="button" id="protocol-copy" data-i18n="protocolCopy" disabled></button>
    </div>
    <p id="protocol-message" class="protocol-message" role="status" aria-live="polite"></p>
    <button type="button" id="protocol-retry" data-i18n="protocolRetry" hidden></button>
    <textarea id="protocol-copy-text" rows="6" data-i18n-label="protocolCopyText" readonly hidden></textarea>
    <details class="protocol-builtin"><summary data-i18n="protocolBuiltin"></summary><p data-i18n="protocolBuiltinHelp"></p><pre id="protocol-builtin-text"></pre></details>
    <p class="protocol-help protocol-connection" data-i18n="protocolConnection"></p>
    <p class="protocol-help" data-i18n="${preview ? 'protocolPreview' : 'protocolStorage'}"></p>
  `;
  const find = id => root.querySelector(`#protocol-${id}`);
  const editor = createProtocolEditor(createProtocolRepository(invoke));
  const notes = find('notes'), save = find('save'), copy = find('copy'), message = find('message');
  let transient = '', copying = false;
  function refresh() {
    translatePage(root);
    const state = editor.snapshot();
    if (notes.value !== state.draft) notes.value = state.draft;
    notes.disabled = !state.loaded || state.saving;
    save.disabled = !state.loaded || state.loading || state.saving || !state.dirty || !state.valid || !!state.latest;
    copy.disabled = !state.loaded || state.loading || state.saving || state.dirty || !!state.latest || copying;
    copy.title = state.dirty ? t('protocolDraftCopy') : '';
    find('count').textContent = t('protocolLength', { count: state.draft.length, max: MAX_NOTES_LENGTH });
    find('conflict').hidden = !state.latest;
    find('latest').textContent = state.latest?.notes || t('protocolNoNotes');
    const key = state.loading ? 'protocolLoading' : transient || state.message;
    message.textContent = key ? t(key, { max: MAX_NOTES_LENGTH }) : '';
    message.classList.toggle('error', ['protocolLoadFailed', 'protocolSaveFailed', 'protocolConflict', 'protocolLimit', 'protocolCopyFailed'].includes(key));
    find('retry').hidden = state.message !== 'protocolLoadFailed';
    find('retry').disabled = state.loading || state.saving;
    find('builtin-text').textContent = protocolText(getLanguage());
  }
  editor.subscribe(refresh);
  notes.addEventListener('input', () => { transient = ''; find('copy-text').hidden = true; editor.edit(notes.value); });
  save.addEventListener('click', () => { transient = ''; editor.save(); });
  find('retry').addEventListener('click', () => { transient = ''; editor.load(); });
  find('use-latest').addEventListener('click', () => editor.resolve(false));
  find('keep-draft').addEventListener('click', () => editor.resolve(true));
  copy.addEventListener('click', async () => {
    copying = true; transient = ''; refresh();
    try {
      const state = editor.snapshot();
      if (!state.loaded || state.loading || state.dirty || state.latest) return;
      const text = fullProtocolText(getLanguage(), state.base.notes);
      // Start clipboard access within the click gesture (required by WebKit).
      const copied = await copyProtocol(text);
      transient = copied ? 'protocolCopied' : 'protocolCopyFailed';
      find('copy-text').value = text; find('copy-text').hidden = copied;
      if (!copied) { find('copy-text').focus(); find('copy-text').select(); }
    } finally { copying = false; refresh(); }
  });
  return {
    focus() { (notes.disabled ? find('retry') : notes).focus(); transient = ''; editor.load(); },
    reload() { transient = ''; return editor.load(); },
    refreshLanguage: refresh,
  };
}
