# Data and your rights

Draft prepared: 2026-11-10

Pre-release draft: the website is live; in-app feedback intake is not open. Website logs and email-provider retention settings remain unverified. This is not an effective global compliance statement.

Find your storage location, keep your own copies and understand disconnecting or deleting data.

## Access, copies and corrections

Hover the date area in the desktop app to see its data directory. Tasks and schedules are stored in todos.json and personal conventions in protocol.json. TodoBall.txt is a text view of some tasks, not a complete backup. Browser previews use separate storage in that browser.

You can correct tasks and conventions in the app. Before backing up or moving data, quit the app and stop MCP clients that can write to the directory, then copy the entire directory. Timers, preferences and reminder integration caches are device-local and need separate consideration.

## Stop optional features

- Notifications: disable TodoBall notifications or content previews in system settings.
- Reminder integration: disable it in the phone section of Getting started, or revoke Reminders access in system settings. Disabling sync does not automatically remove previously created system reminders.
- Agents: disable or remove the TodoBall MCP configuration in your client. Turning off “Collect unresolved items” only changes collaboration rules; it does not revoke other MCP tool access.
- Cloud storage: a supported iCloud directory is selected automatically, with no separate in-app off switch. Back up before changing cloud settings or moving data, and prevent other devices from continuing to write or restoring old copies.

## Deleting tasks or all data

Deleting a task initially writes a sync marker. Subsequent merges prune deleted records older than 30 days. Linked timer state, reminder caches, system reminders and cloud trash or version history may retain copies. No single current control erases all these locations.

Uninstalling the app does not mean all local and cloud data has been erased. Contact the developer for steps appropriate to your platform if you need complete cleanup or migration. Do not send your entire data directory as proof of identity.

## Requests to the developer

Contact lyra.opensource@tideprobe.com with the type of request, such as access to or deletion of feedback you sent, and enough information to locate it. The developer can handle only data actually received and controlled, cannot remotely access your local tasks, and cannot directly erase all copies independently held by Apple, email providers or AI clients.

Feedback emails (including attachments sent directly by email), temporary GitHub issues and associated records are retained until the earlier of 6 months after the corresponding issue is resolved and 12 months after receipt, then deleted. Resolution means a fix has been delivered or a decision to decline or end support has been made. Adding an item to a backlog is not resolution, and reopening does not automatically extend retention. You can request earlier deletion at any time. Closing an issue is not deletion. Independently written engineering findings may be retained after human review confirms that they no longer link to the source or identify a person.

For requests subject to the GDPR, a response is normally due within one month, with extensions explained where legally permitted for complex requests. Other requests follow applicable local deadlines and procedures. Identity checks should be proportionate to the request; identity documents are not requested by default.

You may also complain to the applicable data protection authority. Conditions for particular rights, legally required retention and reasons for declining a request will be explained for the circumstances.
