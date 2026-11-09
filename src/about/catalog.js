import { privacy } from './documents/privacy.js';
import { rights } from './documents/rights.js';
import { services } from './documents/services.js';
import { terms } from './documents/terms.js';
import { updates } from './documents/updates.js';
import { policyDraft } from './profile.js';

export const documents = [privacy, rights, services, terms, updates];

/**
 * Look up a bundled notice; unknown identifiers never become file paths or URLs.
 * @param {string} id Published catalog identifier.
 * @param {'zh'|'en'} language Interface language; other values fall back to Chinese.
 * @returns {object|null} Localized document or null for an unknown identifier.
 */
export function getDocument(id, language) {
  return documents.find(document => document.id === id)?.[language === 'en' ? 'en' : 'zh'] ?? null;
}

/**
 * Export the same notice used by the offline reader as plain Markdown.
 * @param {object} document Localized title, summary and sections.
 * @param {'zh'|'en'} language Notice language.
 * @returns {string} Copyable notice with an explicit draft date rather than an effective date.
 */
export function documentText(document, language) {
  const locale = language === 'en' ? 'en' : 'zh';
  const draftLabel = locale === 'en' ? 'Draft prepared' : '草稿编写日期';
  const parts = [`# ${document.title}`, `${draftLabel}: ${policyDraft.date}`, policyDraft.notice[locale], document.summary];
  for (const section of document.sections) {
    parts.push(`## ${section.title}`, ...(section.paragraphs || []));
    if (section.items?.length) parts.push(section.items.map(item => `- ${item}`).join('\n'));
  }
  return parts.join('\n\n') + '\n';
}
