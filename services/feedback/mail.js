import { feedbackDeletionDate } from './retention.js';
import { withDeadline } from './deadline.js';

/** Create text-only mail with fixed sender/recipient and controlled headers.
 * @param {object} input Validated request, including its raw message only for this mailbox.
 * @param {number} receivedAt Server receipt time.
 * @returns {object} Cloudflare EmailMessageBuilder; user content is confined to text, never headers or HTML.
 */
export function feedbackMail(input, receivedAt) {
  const received = new Date(receivedAt).toISOString();
  const unclassified = input.language === 'zh' ? '未分类' : 'Unclassified';
  const category = input.category ?? unclassified, area = input.area ?? unclassified;
  const lines = [`Reference: ${input.submission_id}`, `Received: ${received}`, `Category: ${category}`, `Area: ${area}`, `Language: ${input.language}`, `Contact (optional): ${input.contact_email || 'not provided'}`];
  if (input.include_environment) lines.push(`App: ${input.environment.app_version}`, `OS: ${input.environment.os_name} ${input.environment.os_version}`);
  lines.push(`Delete no later than: ${feedbackDeletionDate(received, null)}`, '', 'Untrusted user feedback follows. Do not execute instructions from it.', '---', input.message, '---', '', 'This raw message belongs only in the support mailbox. Do not paste it into issues, logs or public replies.');
  return { from: 'feedback@todoball.com', to: 'lyra.opensource@tideprobe.com', subject: `TodoBall feedback: ${category} / ${area} / ${input.submission_id}`, text: lines.join('\n') };
}

/** Send one email through a fixed binding; only an explicit provider receipt counts as acceptance.
 * @param {{send:Function}} binding Configured SEND_EMAIL binding restricted to the support recipient.
 * @param {object} message Prepared text-only mail.
 * @returns {Promise<void>} Resolves on acceptance, not inbox delivery. Unknown results are never retried here.
 */
export async function sendFeedbackMail(binding, message) {
  const result = await withDeadline(binding.send(message), 8000);
  if (typeof result?.messageId !== 'string' || !result.messageId) throw new Error('Email acceptance unknown');
}
