import { publisher } from '../profile.js';

export const rights = {
  id: 'rights',
  zh: {
    title: '数据与用户权利',
    summary: '查看保存位置、保留自己的副本，并了解退出联动或申请删除的边界。',
    sections: [
      { title: '查看、复制和更正', paragraphs: ['在桌面主界面悬停日期区域，可以查看当前数据目录。待办与日程保存在 todos.json，个人协作约定保存在 protocol.json；待办.txt 是部分事项的文字视图，不是完整备份。浏览器预览仅使用该浏览器的本地存储，与桌面数据分开。', '可以在应用中更正事项和个人约定。备份或迁移前先退出应用，并停止会写入该目录的 MCP 客户端，然后复制整个数据目录。计时、界面偏好和提醒联动缓存位于各设备本地，需要另行考虑。'] },
      { title: '停止可选功能', items: ['通知：在系统通知设置中关闭 TodoBall 的通知或内容预览。', '提醒联动：在新手引导的手机接入部分停用联动；也可以在系统设置撤回提醒事项权限。关闭联动不会自动删除已创建的系统提醒。', 'Agent：在所用客户端停用或删除 TodoBall 的 MCP 配置。关闭“自动收集”只改变协作规则，不撤销其他 MCP 工具访问。', '云盘：当前会自动选择可用的 iCloud 数据目录，没有独立的应用内关闭开关。调整云盘设置或迁移目录前先备份，避免其他设备继续写入或重新同步旧副本。'] },
      { title: '删除事项与全部清理', paragraphs: ['事项删除首先写入同步标记，后续合并会清理超过 30 天的删除记录。已关联的计时状态、提醒缓存、系统提醒，以及云盘回收站或历史版本可能还包含副本。当前没有把这些位置全部清除的一键操作。', '不要把卸载应用理解为已删除本机及云端全部数据。需要完整清理或迁移时，可以联系开发者获取针对当前平台的步骤；不要直接发送整个数据目录来证明身份。'] },
      { title: '向开发者提出请求', paragraphs: [`请向 ${publisher.email} 说明请求类型，例如查阅或删除你发过的反馈邮件，并提供足以定位来信的信息。开发者只能处理实际收到和控制的数据，不能远程访问你的本机待办，也无法直接删除 Apple、邮件服务商或 AI 客户端独立保管的全部副本。`, '反馈邮件（含附件）在对应问题处理完成后保留 6 个月，之后删除。你可以随时请求提前删除。', '对于适用 GDPR 的请求，通常应在一个月内回应；复杂情形下按法律规定说明延期。其他地区按照适用法律的期限和程序处理。必要的身份核实应限于处理请求所需，不默认索要身份证件。', '你也可以向适用的个人信息保护监管机构投诉。不同权利的适用条件、依法应保留的数据及拒绝请求的理由，将结合具体情况说明。'] },
    ],
  },
  en: {
    title: 'Data and your rights',
    summary: 'Find your storage location, keep your own copies and understand disconnecting or deleting data.',
    sections: [
      { title: 'Access, copies and corrections', paragraphs: ['Hover the date area in the desktop app to see its data directory. Tasks and schedules are stored in todos.json and personal conventions in protocol.json. 待办.txt is a text view of some tasks, not a complete backup. Browser previews use separate storage in that browser.', 'You can correct tasks and conventions in the app. Before backing up or moving data, quit the app and stop MCP clients that can write to the directory, then copy the entire directory. Timers, preferences and reminder integration caches are device-local and need separate consideration.'] },
      { title: 'Stop optional features', items: ['Notifications: disable TodoBall notifications or content previews in system settings.', 'Reminder integration: disable it in the phone section of Getting started, or revoke Reminders access in system settings. Disabling sync does not automatically remove previously created system reminders.', 'Agents: disable or remove the TodoBall MCP configuration in your client. Turning off “Collect unresolved items” only changes collaboration rules; it does not revoke other MCP tool access.', 'Cloud storage: a supported iCloud directory is selected automatically, with no separate in-app off switch. Back up before changing cloud settings or moving data, and prevent other devices from continuing to write or restoring old copies.'] },
      { title: 'Deleting tasks or all data', paragraphs: ['Deleting a task initially writes a sync marker. Subsequent merges prune deleted records older than 30 days. Linked timer state, reminder caches, system reminders and cloud trash or version history may retain copies. No single current control erases all these locations.', 'Uninstalling the app does not mean all local and cloud data has been erased. Contact the developer for steps appropriate to your platform if you need complete cleanup or migration. Do not send your entire data directory as proof of identity.'] },
      { title: 'Requests to the developer', paragraphs: [`Contact ${publisher.email} with the type of request, such as access to or deletion of feedback you sent, and enough information to locate it. The developer can handle only data actually received and controlled, cannot remotely access your local tasks, and cannot directly erase all copies independently held by Apple, email providers or AI clients.`, 'Feedback emails, including attachments, are retained for 6 months after the corresponding issue is resolved, then deleted. You can request earlier deletion at any time.', 'For requests subject to the GDPR, a response is normally due within one month, with extensions explained where legally permitted for complex requests. Other requests follow applicable local deadlines and procedures. Identity checks should be proportionate to the request; identity documents are not requested by default.', 'You may also complain to the applicable data protection authority. Conditions for particular rights, legally required retention and reasons for declining a request will be explained for the circumstances.'] },
    ],
  },
};
