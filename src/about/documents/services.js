import { listLocation, accountChange } from './storage-notice.js';
import { reminderLookup } from './reminder-notice.js';
import { noticeAccess } from './notice-access.js';

export const services = {
  id: 'services',
  zh: {
    title: '第三方服务',
    summary: '按实际连接区分外部服务；开源代码依赖的许可另列在“开源许可”中。',
    sections: [
      { title: 'Apple iCloud 与系统提醒事项', paragraphs: ['用途：云盘文件同步、手机捕获，以及用户授权后的提醒联动。数据可能包括事项文字、时间、标签、个人约定，以及所选账户、清单和提醒的标识。', listLocation.zh, accountChange.zh, reminderLookup.zh, '提醒联动需要用户另外连接、授权并启用。其他可写 CalDAV 账户也可能出现在提醒清单中。数据区域、回收站和备份由实际账户服务及设置决定。', '你可以停止联动或撤回系统权限，但这不等于删除已同步的全部副本。Apple 隐私说明：https://www.apple.com/legal/privacy/；其他账户服务应查看其自身规则。'] },
      { title: '用户连接的 AI 客户端', paragraphs: ['用途：通过本地 MCP 协助管理事项和读取协作约定。用户自行选择和配置客户端，TodoBall 没有指定云端 AI 供应商。', '数据：客户端请求的工具结果，可能包括事项、事项的提醒设置、个人约定、本地时间与数据路径。客户端是否上传到模型服务、保存多久、在哪里处理，取决于该客户端和用户设置。停止连接可在客户端移除 MCP 配置。'] },
      { title: 'GitHub', paragraphs: ["用途：项目页面、版本下载、问题链接和应用更新。桌面版的“自动检查更新”默认开启，每次启动约 30 秒后向 GitHub 检查一次；可在“设置 → 关于”关闭，也可以手动检查。GitHub 会收到 IP 地址、应用版本及常规请求信息，不会收到事项、个人约定或本地数据路径。发现新版本只显示标记；只有你点击确认后才下载和安装，并在安装前验证签名。", 'GitHub 可能按其政策处理访问和账号信息：https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement。'] },
      { title: '联系邮箱及邮件服务', paragraphs: ['你主动发送反馈时，发件和收件邮件服务商会处理地址、正文与附件。联系邮箱是 lyra.opensource@tideprobe.com。收件服务使用阿里云企业邮箱，自行发送邮件时，发件服务由你使用的邮箱决定。阿里云法律声明及隐私权政策：https://terms.aliyun.com/legal-agreement/terms/suit_bu1_ali_cloud/suit_bu1_ali_cloud202107091605_49213.html。'] },
      { title: 'Cloudflare', paragraphs: ['官网 https://todoball.com 由 Cloudflare Pages 托管。', noticeAccess.zh, '官网访问日志、处理地区与保留设置仍待核验。', '截至 2026-11-11，官网响应头包含 Cloudflare 网络错误报告（NEL）配置；支持此机制的浏览器可能向 Cloudflare 报告网站连接失败和请求信息。这与桌面应用崩溃上报不同。机制说明：https://developers.cloudflare.com/network-error-logging/。', '官网通过邮件链接接收反馈。桌面应用未接入访问统计或自动崩溃上报。Cloudflare 隐私说明：https://www.cloudflare.com/privacypolicy/。'] },
    ],
  },
  en: {
    title: 'Third-party services',
    summary: 'External services are distinguished by how they are connected. Open-source dependency licenses are listed separately.',
    sections: [
      { title: 'Apple iCloud and system Reminders', paragraphs: ['Purpose: cloud file sync, phone capture and user-authorized reminder integration. Data may include task text, times, tags, conventions and selected account, list and reminder identifiers.', listLocation.en, accountChange.en, reminderLookup.en, 'Reminder integration separately requires connection, authorization and enablement. Other writable CalDAV accounts may also appear as reminder lists. Processing regions, trash and backups depend on the actual account service and settings.', 'You can disable integration or revoke system access; this does not erase every synchronized copy. Apple privacy information: https://www.apple.com/legal/privacy/. Other account providers have their own rules.'] },
      { title: 'AI clients connected by the user', paragraphs: ['Purpose: manage tasks and read conventions over local MCP. You choose and configure the client; TodoBall does not designate a cloud AI provider.', 'Data: requested tool results may include tasks, task reminder settings, conventions, local time and data paths. Uploads to model services, retention and processing regions depend on the client and your settings. Remove the MCP configuration in that client to disconnect.'] },
      { title: 'GitHub', paragraphs: ["Purpose: the project page, releases, issue links and application updates. Automatic update checks are enabled by default in the desktop app. About 30 seconds after each launch, the app checks GitHub once. You can turn this off in Settings → About or check manually. GitHub receives your IP address, app version and ordinary request information, but no tasks, personal conventions or local data paths. A new version only adds an indicator; you choose when to download and install, and the signature is verified before installation.", 'GitHub may process visit and account information under its policy: https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement.'] },
      { title: 'Contact email and email providers', paragraphs: ['When you send feedback, the sending and receiving email providers process addresses, message content and attachments. The contact address is lyra.opensource@tideprobe.com. Incoming email is handled by Alibaba Cloud Enterprise Mail; the sending provider depends on the email service you use for direct email. Alibaba Cloud Legal Statement and Privacy Policy: https://terms.aliyun.com/legal-agreement/terms/suit_bu1_ali_cloud/suit_bu1_ali_cloud202107091605_49213.html.'] },
      { title: 'Cloudflare', paragraphs: ['Cloudflare Pages hosts https://todoball.com.', noticeAccess.en, 'Website access logs, processing regions and retention settings remain unverified.', 'As of 2026-11-11, website response headers include Cloudflare Network Error Reporting (NEL) configuration. Supporting browsers may report website connection failures and request information to Cloudflare. This is separate from desktop crash reporting. Mechanism: https://developers.cloudflare.com/network-error-logging/.', 'The website accepts feedback through an email link. The desktop app has no usage analytics or automatic crash reporting integration. Cloudflare privacy information: https://www.cloudflare.com/privacypolicy/.'] },
    ],
  },
};
