import { privacy } from './documents/privacy.js';
import { rights } from './documents/rights.js';
import { services } from './documents/services.js';
import { terms } from './documents/terms.js';
import { updates } from './documents/updates.js';
import { effectiveDateLine } from './profile.js';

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
 * Export the notice being read as plain Markdown.
 * @param {object} document Localized title, summary and sections.
 * @param {'zh'|'en'} language Notice language.
 * @param {string} [dateLine] Version line for website notices. Bundled documents keep their effective date.
 * @returns {string} Copyable notice with the displayed date.
 */
export function documentText(document, language, dateLine) {
  const locale = language === 'en' ? 'en' : 'zh';
  const parts = [`# ${document.title}`, dateLine ?? effectiveDateLine[locale], document.summary];
  for (const section of document.sections) {
    parts.push(`## ${section.title}`, ...(section.paragraphs || []));
    if (section.items?.length) parts.push(section.items.map(item => `- ${item}`).join('\n'));
  }
  return parts.join('\n\n') + '\n';
}
