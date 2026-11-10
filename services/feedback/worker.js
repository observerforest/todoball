import { feedbackRequest } from './http.js';
import { receiveFeedback } from './service.js';
import { createFeedbackStore } from './store.js';
import { sendFeedbackMail } from './mail.js';
import { createPrivateIssue } from './github.js';

function configured(env) {
  return env.FEEDBACK_ENABLED === 'true' && typeof env.FEEDBACK_DB?.prepare === 'function' && typeof env.SEND_EMAIL?.send === 'function'
    && typeof env.RATE_LIMIT_SECRET === 'string' && env.RATE_LIMIT_SECRET.length >= 32
    && typeof env.GITHUB_REPOSITORY === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(env.GITHUB_REPOSITORY)
    && typeof env.GITHUB_APP_ID === 'string' && /^\d{1,20}$/.test(env.GITHUB_APP_ID)
    && typeof env.GITHUB_INSTALLATION_ID === 'string' && /^\d{1,20}$/.test(env.GITHUB_INSTALLATION_ID)
    && typeof env.GITHUB_APP_PRIVATE_KEY === 'string' && /^-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(env.GITHUB_APP_PRIVATE_KEY);
}

export default {
  async fetch(request, env) {
    return feedbackRequest(request, configured(env), input => receiveFeedback(input, {
      store: createFeedbackStore(env.FEEDBACK_DB), now: Date.now,
      ip: request.headers.get('CF-Connecting-IP'), secret: env.RATE_LIMIT_SECRET,
      sendMail: message => sendFeedbackMail(env.SEND_EMAIL, message),
      createIssue: issue => createPrivateIssue(env, issue),
    }));
  },
  async scheduled(_event, env) {
    if (typeof env.FEEDBACK_DB?.prepare !== 'function') return;
    // Deployment must separately approve/enable the cron. Only two bounded metadata deletes occur.
    try { await createFeedbackStore(env.FEEDBACK_DB).cleanup(Date.now()); }
    catch { throw new Error('Feedback metadata cleanup incomplete'); }
  },
};
