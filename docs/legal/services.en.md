# Third-party services

Draft prepared: 2026-11-10

Pre-release draft: the website is live; in-app feedback intake is not open. Website logs and email-provider retention settings remain unverified. This is not an effective global compliance statement.

External services are distinguished by how they are connected. Open-source dependency licenses are listed separately.

## Apple iCloud and system Reminders

Purpose: cloud file sync, phone capture and user-authorized reminder integration. Data may include task text, times, tags, conventions and selected account, list and reminder identifiers.

Activation: storage automatically prefers a supported iCloud Shortcuts directory when available. Reminder integration separately requires connection, authorization and enablement. Other writable CalDAV accounts may also appear as reminder lists. Processing regions, trash and backups depend on the actual account service and settings.

You can disable integration or revoke system access; this does not erase every synchronized copy. Apple privacy information: https://www.apple.com/legal/privacy/. Other account providers have their own rules.

## AI clients connected by the user

Purpose: manage tasks and read conventions over local MCP. You choose and configure the client; TodoBall does not designate a cloud AI provider.

Data: requested tool results may include tasks, task reminder settings, conventions, local time and data paths. Uploads to model services, retention and processing regions depend on the client and your settings. Remove the MCP configuration in that client to disconnect.

## GitHub

Purpose: the project page, releases, issue links and application updates. Automatic update checks are enabled by default in the desktop app. About 30 seconds after each launch, the app checks GitHub once. You can turn this off in Settings → About or check manually. GitHub receives your IP address, app version and ordinary request information, but no tasks, personal conventions or local data paths. A new version only adds an indicator; you choose when to download and install, and the signature is verified before installation.

Once the in-app intake service is enabled, GitHub also processes feedback references, approved environment information, handling dates and classification status (unclassified by default; older clients may supply a chosen category or feature) in temporary private issues. It receives no feedback message, contact email or attachments. Temporary issues remain subject to retention limits; private visibility does not justify indefinite retention.

The repository remains private before publication. Download availability depends on the actual release status. GitHub may process visit and account information under its policy: https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement.

## Contact email and email providers

When you send feedback, the sending and receiving email providers process addresses, message content and attachments. The contact address is lyra.opensource@tideprobe.com. Incoming email is handled by Alibaba Cloud Enterprise Mail; the sending provider depends on the email service you use for direct email. When enabled, the in-app form uses Cloudflare to send plain-text feedback and your optional contact information. Alibaba Cloud Legal Statement and Privacy Policy: https://terms.aliyun.com/legal-agreement/terms/suit_bu1_ali_cloud/suit_bu1_ali_cloud202107091605_49213.html.

## Cloudflare

In-app text feedback uses Cloudflare Workers for intake and email sending. The intake service is deployed and tested with synthetic data, but user intake remains disabled. D1 stores only short-lived delivery state and rate-limit counters, not messages, contact email or raw IP. Rate limiting uses a keyed IP digest and still involves network data processing. The 24-hour period describes online validity; daily cleanup is enabled at 12:00 UTC+08:00. Under normal operation, expired records wait up to another 24 hours for deletion. Scheduling delays, a backlog or failures may extend actual retention. The database has been verified as located in Western North America, with recovery copies retained for 7 days on the current free plan; this is not the location of all Cloudflare processing. Worker application logs and tracing are disabled; email content previews, delivery logs and email-provider retention remain to be verified.

The website is live at https://todoball.com, with static pages hosted by Cloudflare Pages. Visiting it sends requests through Cloudflare, involving your IP address and ordinary network request information; this does not read tasks or personal conventions stored in the desktop app. Website access logs, processing regions and retention settings remain unverified.

As of 2026-11-11, website response headers include Cloudflare Network Error Reporting (NEL) configuration. Supporting browsers may report website connection failures and request information to Cloudflare. This is separate from desktop crash reporting; disabling feedback Worker logs does not disable it. Mechanism: https://developers.cloudflare.com/network-error-logging/.

The website currently accepts feedback through an email link, with no web feedback form. The desktop app has no usage analytics or automatic crash reporting integration. Cloudflare privacy information: https://www.cloudflare.com/privacypolicy/.
