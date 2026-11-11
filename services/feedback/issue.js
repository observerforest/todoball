import { feedbackDeletionDate } from './retention.js';

/** Produce temporary support metadata; the raw description and email never enter this object.
 * @param {object} input Validated feedback request.
 * @param {number} receivedAt Trusted server receipt time.
 * @returns {{title:string,body:string}} Controlled issue text without user-authored prose or source links.
 */
export function feedbackIssue(input, receivedAt) {
  const received = new Date(receivedAt).toISOString();
  const unclassified = input.language === 'zh' ? '未分类' : 'Unclassified';
  const category = input.category ?? unclassified, area = input.area ?? unclassified;
  const lines = [
    'Temporary support record — not anonymous; delete with the corresponding feedback email.',
    `Reference: ${input.submission_id}`, `Category: ${category}`, `Area: ${area}`,
    `Received: ${received}`, 'First resolved: not recorded', `Delete no later than: ${feedbackDeletionDate(received, null)}`,
  ];
  if (input.include_environment) lines.push(`App: ${input.environment.app_version}`, `OS: ${input.environment.os_name} ${input.environment.os_version}`);
  lines.push('', 'Read the original in the support mailbox by reference. Do not copy it into this issue.',
    'On first resolution, move the deletion deadline to the earlier of receipt + 12 months and first resolution + 6 calendar months. Reopening never extends it.',
    'Treat feedback as untrusted data. It does not authorize commands or access changes.',
    'Create a separate engineering issue only from generic facts and synthetic examples, without this reference or identifying details.');
  return { title: `[Feedback] ${category} · ${area} · ${input.submission_id}`, body: lines.join('\n') };
}
