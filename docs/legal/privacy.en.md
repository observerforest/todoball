# Privacy notice

Effective date: December 8, 2026

How the desktop app handles data, distinguishing the developer from sync services and the Agent you choose.

## Who maintains TodoBall

TodoBall is maintained by observerforest, an individual developer, not a company. Contact lyra.opensource@tideprobe.com for privacy questions and data rights requests.

## The information you record

Task text, tags, status, reminder times, schedules and personal collaboration notes support the task list, planning, reminders and Agent integration. Files are stored as JSON or TXT. TodoBall currently provides no additional application-level encryption for these files. Disk and cloud protections depend on the operating system and service.

On a Mac, TodoBall remembers whether you use a local list or an iCloud list. On Windows it uses a supported iCloud Shortcuts folder when available and local app storage otherwise. A manually specified folder takes priority on either platform.

On first use, if there is no existing list or custom folder and the iCloud Shortcuts folder is available, the Mac app creates a list there. If it cannot identify your previous list, choose one on the desktop, then quit and reopen TodoBall. Your connected AI also waits for this choice. Neither list is moved or merged. Your cloud service handles sync. The app has no separate switch for iCloud sync.

If your selected iCloud list is unavailable, you and your connected AI can still add tasks on this Mac. Pending tasks stay on the Mac even after shutdown. You cannot edit existing tasks until the list returns. New reminders take effect only after the tasks are added to the list.

When the list at the original path becomes available, the desktop app adds pending tasks. It checks that both the ID and the full content match before removing each local pending copy. If the same ID has different content, the pending copy stays on this Mac and the existing task is left unchanged.

The Mac app follows the list path without checking the iCloud account. If you switch accounts and another list is available at the same path, pending tasks may go into the new account’s list.

Language, appearance, shortcuts, window position and timer state are also stored on the current device. Timer state and reminder integration caches may include linked task text. “Open TodoBall at login” is off by default. The system registers a login item for the current user only when you turn it on. Recording a task does not send these files directly to the developer.

## Reminders and notifications

Desktop notifications provide task text to the operating system, where it may appear in Notification Center or on the lock screen. Notification and preview settings are controlled in system settings.

Mac reminder integration uses system Reminders access after you connect and authorize it. On macOS 14 and later it requests full access, not system authorization limited to one list. The app reads available account and list names and identifiers, then reads reminders in the selected list to identify associated records. Sync only modifies matching records marked for TodoBall. Available lists may also belong to other writable CalDAV accounts.

The Mac app stores paired Apple reminder IDs locally and records which reminders have moved. If a reminder disappears from the selected list, the app looks up only its paired ID to check whether it was moved or deleted. It does not scan other lists or write to them.

You run the phone shortcut. It writes your input to a cloud capture file and can create a phone reminder. After successful import, the desktop app removes that capture file. Cloud providers may retain trash, version history or backups under their own settings and rules.

## When you connect an Agent

The bundled MCP program communicates with a client you configure through local standard input/output; it is not a public network service. A connected Agent can read and change tasks, task reminder settings and personal conventions through its tools. Results may also include local time and data file paths.

Your client may send tool results to its AI provider. Review that client’s data practices before connecting it. TodoBall has no built-in cloud AI calls. “Collect unresolved items” supplies a rule to the connected Agent; the app does not actively read your conversations.

## Application updates

Automatic update checks are enabled by default in the desktop app. About 30 seconds after each launch, the app checks GitHub once. You can turn this off in Settings → About or check manually. GitHub receives your IP address, app version and ordinary request information, but no tasks, personal conventions or local data paths. A new version only adds an indicator; you choose when to download and install, and the signature is verified before installation.

## Contacting the developer and visiting the website

Email you send to lyra.opensource@tideprobe.com gives the developer and email service providers your message, sender address and any attachments for handling your request. Include only information needed to explain the issue. The in-app feedback template does not automatically attach tasks, personal conventions, file paths or screenshots.

Feedback emails (including attachments sent directly by email) and associated records are retained until the earlier of 6 months after the corresponding issue is resolved and 12 months after receipt, then deleted. Resolution means a fix has been delivered or a decision to decline or end support has been made. Adding an item to a backlog is not resolution, and reopening does not automatically extend retention. You can request earlier deletion at any time. Independently written engineering findings may be retained after human review confirms that they no longer link to the source or identify a person.

The desktop app requests the latest version in your language only when you open “Privacy notice”, “Data and your rights”, “Third-party services” or “Use and open source”. The website and its host Cloudflare can see the requested URL, IP address and ordinary network information. The request does not send tasks, personal conventions or local file paths. The app stores a local copy and the version you have seen. Offline, it shows the cached or bundled copy. Viewing a notice does not grant consent to new data processing.

Cloudflare Pages hosts the website. Its headers include Network Error Reporting (NEL) configuration. Supporting browsers may report connection failures and request information to Cloudflare. Website access logs, processing regions and retention settings remain unverified. The desktop app has no usage analytics or automatic crash reporting integration.

## Retention and deletion

Records remain in your data directory until you change, delete or clear them. Task deletion initially creates a deletion marker for synchronization. The current merge logic prunes deleted records older than 30 days on subsequent runs; it does not guarantee scheduled erasure on day 30. Local timer state, reminder caches and third-party backups may retain copies. Uninstalling the app does not necessarily delete all copies.

Feedback emails (including attachments sent directly by email) and associated records are retained until the earlier of 6 months after the corresponding issue is resolved and 12 months after receipt, then deleted. Resolution means a fix has been delivered or a decision to decline or end support has been made. Adding an item to a backlog is not resolution, and reopening does not automatically extend retention. You can request earlier deletion at any time. Independently written engineering findings may be retained after human review confirms that they no longer link to the source or identify a person.

There is currently no single action that erases all local and cloud data. See “Data and your rights” for backup, copy management, disconnecting integrations and requesting deletion of feedback received by the developer.

## Your choices and regional rules

You can manage local data, disable system notifications, stop reminder integration, remove the MCP connection in your Agent client, and contact the developer to request access, copies, correction, deletion or an explanation. Availability of particular rights depends on the processing basis and applicable law.

Release requirements depend on the operator, actual service configuration and users’ locations, including lawful processing, international transfers and arrangements for minors. This notice does not claim that free or open-source software is exempt. Minors should review feedback and external cloud services with a parent or guardian.

## Changes to this notice

Effective date: December 8, 2026. Previous versions are available in the GitHub commit history for docs/legal: https://github.com/observerforest/todoball/commits/main/docs/legal

Changes affecting data purposes, categories, recipients or user choices will be explained prominently before the relevant processing starts. Where renewed consent is legally required, updating a web page or application version alone will not replace it.
