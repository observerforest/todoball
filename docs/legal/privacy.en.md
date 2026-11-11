# Privacy notice

Draft prepared: 2026-11-10

Pre-release draft: the website is live; in-app feedback intake is not open. Website logs and email-provider retention settings remain unverified. This is not an effective global compliance statement.

How the desktop app handles data, distinguishing the developer from sync services and the Agent you choose.

## Who maintains TodoBall

TodoBall is maintained by observerforest, an individual developer, not a company. Contact lyra.opensource@tideprobe.com for privacy questions and data rights requests.

## The information you record

Task text, tags, status, reminder times, schedules and personal collaboration notes support the task list, planning, reminders and Agent integration. Files are stored as JSON or TXT. TodoBall currently provides no additional application-level encryption for these files. Disk and cloud protections depend on the operating system and service.

Unless a custom directory is specified, the app looks for a supported iCloud Shortcuts directory. If found, it automatically uses the TodoBall folder there; otherwise it uses local application data. Your device’s cloud service performs synchronization. There is currently no separate in-app switch to disable iCloud sync.

Language, appearance, shortcuts, window position and timer state are also stored on the current device. Timer state and reminder integration caches may include linked task text. Recording a task does not send these files directly to the developer.

## Reminders and notifications

Desktop notifications provide task text to the operating system, where it may appear in Notification Center or on the lock screen. Notification and preview settings are controlled in system settings.

Mac reminder integration uses system Reminders access after you connect and authorize it. On macOS 14 and later it requests full access, not system authorization limited to one list. The app reads available account and list names and identifiers, then reads reminders in the selected list to identify associated records. Sync only modifies matching records marked for TodoBall. Available lists may also belong to other writable CalDAV accounts.

You run the phone shortcut. It writes your input to a cloud capture file and can create a phone reminder. After successful import, the desktop app removes that capture file. Cloud providers may retain trash, version history or backups under their own settings and rules.

## When you connect an Agent

The bundled MCP program communicates with a client you configure through local standard input/output; it is not a public network service. A connected Agent can read and change tasks, task reminder settings and personal conventions through its tools. Results may also include local time and data file paths.

Your client may send tool results to its AI provider. Review that client’s data practices before connecting it. TodoBall has no built-in cloud AI calls. “Collect unresolved items” supplies a rule to the connected Agent; the app does not actively read your conversations.

## Application updates

Automatic update checks are enabled by default in the desktop app. About 30 seconds after each launch, the app checks GitHub once. You can turn this off in Settings → About or check manually. GitHub receives your IP address, app version and ordinary request information, but no tasks, personal conventions or local data paths. A new version only adds an indicator; you choose when to download and install, and the signature is verified before installation.

## Contacting the developer and visiting the website

Email you send to lyra.opensource@tideprobe.com gives the developer and email service providers your message, sender address and any attachments for handling your request. Include only information needed to explain the issue. The in-app feedback template does not automatically attach tasks, personal conventions, file paths or screenshots.

Feedback emails (including attachments sent directly by email), temporary GitHub issues and associated records are retained until the earlier of 6 months after the corresponding issue is resolved and 12 months after receipt, then deleted. Resolution means a fix has been delivered or a decision to decline or end support has been made. Adding an item to a backlog is not resolution, and reopening does not automatically extend retention. You can request earlier deletion at any time. Closing an issue is not deletion. Independently written engineering findings may be retained after human review confirms that they no longer link to the source or identify a person.

In-app text feedback includes your message, optional contact email and a random submission reference. You do not need to choose a type or feature. Attaching the app version, OS type and OS version is off by default. Enabling it reads and displays these three fields before you submit. Tasks, protocol, file paths, logs, screenshots and device identifiers are not automatically read or attached, and attachments are not supported. Do not enter secrets, real tasks or other people’s personal information; pattern checks cannot detect all sensitive information. Drafts and consent last only while this form is open.

When enabled, the intake service sends the original message through Cloudflare to the developer’s mailbox. The temporary private GitHub issue contains only a random feedback reference, approved environment information, handling dates and classification status (unclassified by default; older clients may supply a chosen category or feature), not the message, contact email or attachments. The reference still links to email, so this record is not anonymous. Feedback is used only to handle the request, not for advertising or model training merely because it was submitted.

The intake service uses short-lived references and delivery states to prevent duplicates, and a keyed IP digest to count requests for abuse prevention. These two business tables store no raw IP, message or contact email. Online records expire after 24 hours; expiry is not deletion. Daily cleanup is enabled at 12:00 UTC+08:00. Under normal operation, expired records wait up to another 24 hours for deletion, or about 48 hours from creation for records with a 24-hour validity period. Scheduling delays, a backlog or failed cleanup may delay physical erasure. The developer checks feedback mail and temporary issues weekly and manually deletes them by the deadlines above; the app does not delete them automatically.

As of 2026-11-11, the intake service is deployed and tested with synthetic data, but user intake remains disabled; browser previews only simulate submission. The D1 database has been verified as located in Western North America, with recovery copies retained for 7 days on the current free plan. Restoring a database may restore deleted records; cleanup must run before reopening intake. This location does not describe all Cloudflare processing, GitHub or email providers.

The application does not log feedback message content, and application logs and tracing for the intake Worker are disabled. Cloudflare and email providers still process network and delivery metadata. Email content previews, email-provider logs, backups and actual retention settings are not yet verified; we do not promise that the inbox is the only place where content persists. These settings and deletion behavior must be verified before launch and this draft updated. Email remains available while intake is disabled or unavailable.

The website is live on Cloudflare Pages, with feedback currently offered through an email link rather than a web form. Its response headers include Network Error Reporting (NEL) configuration; supporting browsers may report connection failures and request information to Cloudflare. Absence of an analytics plug-in does not mean absence of network reports or access logs. Website logs, processing regions and retention settings remain unverified; confirmed services and mechanisms are listed in Third-party services. The desktop app has no usage analytics or automatic crash reporting integration.

## Retention and deletion

Records remain in your data directory until you change, delete or clear them. Task deletion initially creates a deletion marker for synchronization. The current merge logic prunes deleted records older than 30 days on subsequent runs; it does not guarantee scheduled erasure on day 30. Local timer state, reminder caches and third-party backups may retain copies. Uninstalling the app does not necessarily delete all copies.

Feedback emails (including attachments sent directly by email), temporary GitHub issues and associated records are retained until the earlier of 6 months after the corresponding issue is resolved and 12 months after receipt, then deleted. Resolution means a fix has been delivered or a decision to decline or end support has been made. Adding an item to a backlog is not resolution, and reopening does not automatically extend retention. You can request earlier deletion at any time. Closing an issue is not deletion. Independently written engineering findings may be retained after human review confirms that they no longer link to the source or identify a person.

There is currently no single action that erases all local and cloud data. See “Data and your rights” for backup, copy management, disconnecting integrations and requesting deletion of feedback received by the developer.

## Your choices and regional rules

You can manage local data, disable system notifications, stop reminder integration, remove the MCP connection in your Agent client, and contact the developer to request access, copies, correction, deletion or an explanation. Availability of particular rights depends on the processing basis and applicable law.

Release requirements depend on the operator, actual service configuration and users’ locations, including lawful processing, international transfers and arrangements for minors. This draft does not claim that free or open-source software is exempt. Minors should review feedback and external cloud services with a parent or guardian.

## Changes to this notice

On publication, the notice will have an effective date and accessible previous versions. Changes affecting data purposes, categories, recipients or user choices will be explained prominently before the relevant processing starts. Where renewed consent is legally required, updating a web page or application version alone will not replace it.
