# Third-party services

Effective date: December 8, 2026

External services are distinguished by how they are connected. Open-source dependency licenses are listed separately.

## Apple iCloud and system Reminders

Purpose: cloud file sync, phone capture and user-authorized reminder integration. Data may include task text, times, tags, conventions and selected account, list and reminder identifiers.

On a Mac, TodoBall remembers whether you use a local list or an iCloud list. On Windows it uses a supported iCloud Shortcuts folder when available and local app storage otherwise. A manually specified folder takes priority on either platform.

The Mac app follows the list path without checking the iCloud account. If you switch accounts and another list is available at the same path, pending tasks may go into the new account’s list.

The Mac app stores paired Apple reminder IDs locally and records which reminders have moved. If a reminder disappears from the selected list, the app looks up only its paired ID to check whether it was moved or deleted. It does not scan other lists or write to them.

Reminder integration separately requires connection, authorization and enablement. Other writable CalDAV accounts may also appear as reminder lists. Processing regions, trash and backups depend on the actual account service and settings.

You can disable integration or revoke system access; this does not erase every synchronized copy. Apple privacy information: https://www.apple.com/legal/privacy/. Other account providers have their own rules.

## AI clients connected by the user

Purpose: manage tasks and read conventions over local MCP. You choose and configure the client; TodoBall does not designate a cloud AI provider.

Data: requested tool results may include tasks, task reminder settings, conventions, local time and data paths. Uploads to model services, retention and processing regions depend on the client and your settings. Remove the MCP configuration in that client to disconnect.

## GitHub

Purpose: the project page, releases, issue links and application updates. Automatic update checks are enabled by default in the desktop app. About 30 seconds after each launch, the app checks GitHub once. You can turn this off in Settings → About or check manually. GitHub receives your IP address, app version and ordinary request information, but no tasks, personal conventions or local data paths. A new version only adds an indicator; you choose when to download and install, and the signature is verified before installation.

GitHub may process visit and account information under its policy: https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement.

## Contact email and email providers

When you send feedback, the sending and receiving email providers process addresses, message content and attachments. The contact address is lyra.opensource@tideprobe.com. Incoming email is handled by Alibaba Cloud Enterprise Mail; the sending provider depends on the email service you use for direct email. Alibaba Cloud Legal Statement and Privacy Policy: https://terms.aliyun.com/legal-agreement/terms/suit_bu1_ali_cloud/suit_bu1_ali_cloud202107091605_49213.html.

## Cloudflare

Cloudflare Pages hosts https://todoball.com.

The desktop app requests the latest version in your language only when you open “Privacy notice”, “Data and your rights”, “Third-party services” or “Use and open source”. The website and its host Cloudflare can see the requested URL, IP address and ordinary network information. The request does not send tasks, personal conventions or local file paths. The app stores a local copy and the version you have seen. Offline, it shows the cached or bundled copy. Viewing a notice does not grant consent to new data processing.

Website access logs, processing regions and retention settings remain unverified.

As of 2026-11-11, website response headers include Cloudflare Network Error Reporting (NEL) configuration. Supporting browsers may report website connection failures and request information to Cloudflare. This is separate from desktop crash reporting. Mechanism: https://developers.cloudflare.com/network-error-logging/.

The website accepts feedback through an email link. The desktop app has no usage analytics or automatic crash reporting integration. Cloudflare privacy information: https://www.cloudflare.com/privacypolicy/.
