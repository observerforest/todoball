/**
 * Verify the visible save control stays clear of the editable field's focus ring.
 * @returns {object} Browser-only gap check; run with the protocol page open.
 */
export function inspectProtocolSpacing() {
  const field = document.querySelector('#protocol-notes').getBoundingClientRect();
  const button = document.querySelector('#protocol-save').getBoundingClientRect();
  const gap = button.top - field.bottom;
  return { separated: field.height > 0 && gap >= 8, gap };
}
