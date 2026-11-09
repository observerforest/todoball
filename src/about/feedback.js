/**
 * Create a user-initiated feedback template without reading application or device data.
 * @param {string} version Package version displayed in About.
 * @param {'zh'|'en'} language Requested language.
 * @returns {string} Plain text for the user to review and send themselves; nothing is transmitted.
 */
export function feedbackTemplate(version, language) {
  return language === 'en'
    ? `TodoBall ${version}\n\nQuestion or suggestion:\n\nSteps to reproduce (if applicable):\n\nExpected result:\n\nActual result:\n\nOperating system (optional):\n`
    : `TodoBall ${version}\n\n问题或建议：\n\n复现步骤（如适用）：\n\n预期结果：\n\n实际结果：\n\n操作系统（选填）：\n`;
}
