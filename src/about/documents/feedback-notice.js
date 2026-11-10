// Shared wording keeps the feedback retention promise consistent across notices.
export const feedbackRetention = {
  zh: '反馈邮件（含自行发来邮件的附件）、临时 GitHub issue 及关联记录，在对应问题处理完成后最多保留 6 个月；从收到起最多保留 12 个月，以较早期限为准，之后删除。处理完成指修复已交付或明确作出不采纳、结束支持的决定；仅加入待办不算完成，重新打开也不自动延长期限。你可以随时请求提前删除。关闭 issue 不等于删除；经人工核查且不再关联来源、不能识别个人的独立工程结论可以保留。',
  en: 'Feedback emails (including attachments sent directly by email), temporary GitHub issues and associated records are retained until the earlier of 6 months after the corresponding issue is resolved and 12 months after receipt, then deleted. Resolution means a fix has been delivered or a decision to decline or end support has been made. Adding an item to a backlog is not resolution, and reopening does not automatically extend retention. You can request earlier deletion at any time. Closing an issue is not deletion. Independently written engineering findings may be retained after human review confirms that they no longer link to the source or identify a person.',
};

export const feedbackDataFlow = {
  zh: [
    '应用内文字反馈包含你填写的类型、功能、描述、选填联系邮箱和随机提交编号。附带应用版本和操作系统类型、版本的选项默认关闭；开启后先读取并展示这三项信息，再由你提交。不自动读取或附带待办、协议、文件路径、日志、截图或设备标识，也不接收附件。请勿主动填写密钥、真实待办或他人的个人信息；模式检查不能识别全部敏感内容。表单草稿和授权仅在本次打开期间保留。',
    '接收服务启用后，原文经 Cloudflare 发至开发者邮箱；GitHub 私有临时 issue 只包含固定分类、随机反馈编号、你允许的环境信息和处理日期，不包含原文、联系邮箱或附件。反馈编号仍可关联邮件，因此临时 issue 不是匿名资料。内容仅用于处理反馈，不因提交反馈而用于广告或模型训练。',
    '接收服务使用短期编号和投递状态防重复，用带密钥的 IP 摘要计数限制滥用，不在这两张业务表保存原始 IP、原文或联系邮箱。在线记录在 24 小时后失效，随后定期清理；清理失败会延迟物理删除，服务商恢复副本也可能保存更久。Cloudflare 和邮件服务仍会处理网络及投递元数据。应用不会把反馈正文写入日志。',
    '本版接收服务尚未部署；浏览器预览仅模拟提交。正式启用前须核验服务地区、日志、恢复副本和删除设置，并更新这份草稿。未部署或服务不可用时，可继续通过联系邮箱反馈。',
  ],
  en: [
    'In-app text feedback includes the type, feature, message, optional contact email and random submission reference you provide. Attaching the app version, OS type and OS version is off by default. Enabling it reads and displays these three fields before you submit. Tasks, protocol, file paths, logs, screenshots and device identifiers are not automatically read or attached, and attachments are not supported. Do not enter secrets, real tasks or other people’s personal information; pattern checks cannot detect all sensitive information. Drafts and consent last only while this form is open.',
    'When enabled, the intake service sends the original message through Cloudflare to the developer’s mailbox. The temporary private GitHub issue contains only fixed categories, a random feedback reference, approved environment information and handling dates, not the message, contact email or attachments. The reference still links to email, so this record is not anonymous. Feedback is used only to handle the request, not for advertising or model training merely because it was submitted.',
    'The intake service uses short-lived references and delivery states to prevent duplicates, and a keyed IP digest to count requests for abuse prevention. These two business tables store no raw IP, message or contact email. Online records expire after 24 hours and are then periodically cleaned up. Failed cleanup can delay physical erasure, and provider recovery copies may last longer. Cloudflare and email providers still process network and delivery metadata. The application does not log feedback message content.',
    'The intake service is not yet deployed for this version; browser previews only simulate submission. Before launch, service regions, logs, recovery copies and deletion settings must be verified and this draft updated. Email remains available when the service is undeployed or unavailable.',
  ],
};
