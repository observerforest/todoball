/**
 * Check that the expanded guide follows its own control, below the website link.
 * @returns {object} Read-only layout checks with Settings and Getting started open.
 */
export function inspectHelpOrder() {
  const website = document.querySelector('#help-website').getBoundingClientRect();
  const toggle = document.querySelector('#help-guide-toggle').getBoundingClientRect();
  const guide = document.querySelector('#help-guide').getBoundingClientRect();
  return {
    websiteFirst: website.height > 0 && website.bottom <= toggle.top + 1,
    guideFollowsToggle: guide.height > 0 && guide.top >= toggle.bottom - 1 && guide.top - toggle.bottom < 24,
  };
}
