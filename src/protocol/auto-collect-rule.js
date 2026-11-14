const rules = {
  "zh": {
    "on": "自动收集未闭环事项：已开启。对话中，只要用户表达了自己打算做、还没完成的事，包括「我决定……」「我要……」「回头……」「以后打算……」，就直接记入待办，不用等用户要求。没有时间就不带时间，信息不全就按已知内容记录，不要为了补全信息追问，也不要擅自补时间或提醒。假设、举例、别人要做的事、已完成或已取消的事不记；已有相同事项不重复记。用户抱怨某件事已经有提醒或工具在管、只是没起作用时，不记；只说自己总忘了做某事时，记那件事。拿不准时不记，在回复里顺口问一句。记录是附带动作，不能代替、打断或结束正常讨论。此开关是个人指令的快捷设置；个人协作约定里有不同要求时，以个人协作约定为准；但用户在当前对话里明确说要记或不要记时，以用户当下说的为准。",
    "off": "自动收集未闭环事项：已关闭。不要仅因对话提及事项而主动创建待办；用户明确要求添加时照常执行。此开关是个人指令的快捷设置；个人协作约定里有不同要求时，以个人协作约定为准；但用户在当前对话里明确说要记或不要记时，以用户当下说的为准。"
  },
  "en": {
    "on": "Automatic collection of unresolved tasks: ON. Whenever the user expresses something they intend to do and have not finished, including “I’ve decided to…”, “I’m going to…”, “Later I’ll…” or “I plan to…”, record it without waiting for a request to save it. If no time is given, leave it unset. Capture the known details without asking questions just to fill gaps, and do not invent dates or reminders. Do not record hypotheticals, examples, other people’s tasks, or completed or cancelled tasks. Do not duplicate an existing item. If the user complains that something already has a reminder or tool that isn't working, don't record it. If they only say they keep forgetting to do something, record that task. When unsure, don't record; ask in passing in your reply. Recording is an additional action; it must not replace, interrupt or end the normal discussion. This switch is a shortcut for personal instructions; if personal conventions differ, follow the personal conventions. Explicit instructions to record or not record in the current conversation override personal conventions and this switch.",
    "off": "Automatic collection of unresolved tasks: OFF. Do not create tasks merely because they are mentioned in conversation; still add tasks when the user explicitly requests it. This switch is a shortcut for personal instructions; if personal conventions differ, follow the personal conventions. Explicit instructions to record or not record in the current conversation override personal conventions and this switch."
  }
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
