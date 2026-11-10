import { appVersion } from '../about/generated.js';

/** @param {Function} invoke Desktop bridge. @returns {object} Explicit opt-in read and single, user-initiated submission to the fixed native endpoint. */
export function nativeFeedback(invoke) {
  return { environment: () => invoke('feedback_environment'), submit: payload => invoke('submit_feedback', { payload }) };
}

/** @returns {object} Fully local demonstration; never reads device information or sends network requests. */
export function previewFeedback() {
  return {
    environment: async () => ({ app_version: appVersion, os_name: 'macOS', os_version: '15.0' }),
    submit: async payload => ({ submission_id: payload.submission_id, status: 'accepted', error_code: null }),
  };
}
