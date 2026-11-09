const rules = {
  zh: {
    on: '自动收集未闭环事项：已开启。Agent 自动收集对话中提及、用户确实打算办理且尚未闭环的具体事项，记入待办；不把假设、举例或已完成、已取消的事项当成新待办，同一事项不重复创建，不擅自补充时间或提醒。此开关优先于个人约定中相冲突的自动收集要求。',
    off: '自动收集未闭环事项：已关闭。不要仅因对话提及事项而主动创建待办；用户明确要求添加时照常执行。此开关优先于个人约定中相冲突的自动收集要求。',
  },
  en: {
    on: 'Automatic collection of unresolved tasks: ON. Record concrete, unresolved tasks mentioned in conversation that the user actually intends to do. Do not turn hypotheticals, examples, completed or cancelled tasks into new tasks, duplicate an existing task, or invent dates or reminders. This switch takes precedence over conflicting automatic-collection instructions in personal conventions.',
    off: 'Automatic collection of unresolved tasks: OFF. Do not create tasks merely because they are mentioned in conversation; still add tasks when the user explicitly requests it. This switch takes precedence over conflicting automatic-collection instructions in personal conventions.',
  },
};

/**
 * Describe the user's saved automatic-collection choice for an agent.
 * @param {'zh'|'en'} language Protocol language.
 * @param {boolean} enabled Whether the user opted in; defaults to off.
 * @returns {string} One protocol rule without Markdown list punctuation.
 */
export function autoCollectRule(language = 'zh', enabled = false) {
  return rules[language === 'en' ? 'en' : 'zh'][enabled ? 'on' : 'off'];
}
