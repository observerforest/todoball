/**
 * Inspect the simplified feedback form without editing or submitting any data.
 * @returns {object} Checks to run with an empty feedback form visible in the browser.
 */
export function inspectFeedbackForm() {
  const panel = document.querySelector('.feedback-panel');
  const fields = [...panel.querySelectorAll('[name]')].map(input => input.name).sort();
  const result = {
    visible: panel.getBoundingClientRect().height > 0,
    noClassification: panel.querySelectorAll('select,[name="category"],[name="area"]').length === 0,
    fields: fields.join(','),
    consentOff: panel.querySelector('[name="includeEnvironment"]').checked === false,
    messageFocused: document.activeElement === panel.querySelector('[name="message"]'),
  };
  return { ...result, passed: result.visible && result.noClassification
    && result.fields === 'contactEmail,includeEnvironment,message' && result.consentOff && result.messageFocused };
}
