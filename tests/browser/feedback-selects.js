/**
 * Inspect both feedback selects without changing the form or submitting data.
 * @returns {object} Browser layout checks; run with the feedback form visible.
 */
export function inspectFeedbackSelects() {
  const controls = [...document.querySelectorAll('.feedback-classification select')].map(select => {
    const wrapper = select.parentElement;
    const controlRect = select.getBoundingClientRect(), wrapperRect = wrapper.getBoundingClientRect();
    const controlStyle = getComputedStyle(select), arrow = getComputedStyle(wrapper, '::after');
    const pixels = value => +value.replace(/px$/, '');
    const width = pixels(arrow.width) || 0, height = pixels(arrow.height) || 0;
    const matrix = arrow.transform.match(/^matrix\(([^)]+)\)$/)?.[1].split(',').map(value => +value.trim());
    const a = matrix?.[0] ?? 1, c = matrix?.[2] ?? 0;
    const paintedWidth = (a < 0 ? -a : a) * width + (c < 0 ? -c : c) * height;
    const inset = controlRect.right - wrapperRect.right + pixels(arrow.right) - (paintedWidth - width) / 2;
    return {
      name: select.name,
      visible: controlRect.width > 0 && controlRect.height > 0,
      singleArrow: controlStyle.appearance === 'none' && !['none', 'normal'].includes(arrow.content) && width > 0,
      rightInset: inset === inset ? inset : null,
      textHasRoom: pixels(controlStyle.paddingRight) >= pixels(arrow.right) + width + 6,
      clickPassesThrough: arrow.pointerEvents === 'none',
    };
  });
  return {
    passed: controls.length === 2 && controls.every(control => control.visible && control.singleArrow
      && control.rightInset >= 10 && control.rightInset <= 20 && control.textHasRoom && control.clickPassesThrough),
    controls,
  };
}
